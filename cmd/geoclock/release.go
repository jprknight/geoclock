package main

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

const releaseLimit = 64 << 20
const launcherProtocol = 1

// Set at build time to the base64-encoded release publisher's raw Ed25519 public key.
var releasePublicKey string
var releaseFileName = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._-]*(/[a-zA-Z0-9][a-zA-Z0-9._-]*)*$`)
var windowsDeviceName = regexp.MustCompile(`^(?:aux|con|nul|prn|com[0-9]|lpt[0-9])$`)

func validReleasePath(path string) bool {
	if !releaseFileName.MatchString(path) || !fs.ValidPath(path) {
		return false
	}
	for _, component := range strings.Split(path, "/") {
		stem, _, _ := strings.Cut(strings.ToLower(component), ".")
		if strings.HasSuffix(component, ".") || windowsDeviceName.MatchString(stem) {
			return false
		}
	}
	return true
}

type releaseManifest struct {
	Sequence uint64 `json:"sequence"`
	Protocol int    `json:"protocol"`
	Bytes    int    `json:"bytes"`
	SHA256   string `json:"sha256"`
}

type releaseState struct {
	Active   uint64 `json:"active"`
	Previous uint64 `json:"previous"`
	Staged   uint64 `json:"staged"`
	Highest  uint64 `json:"highest"`
}

type releases struct {
	root         string
	mu           sync.Mutex
	state        releaseState
	served       map[uint64]bool
	key          ed25519.PublicKey
	checking     bool
	lastCheck    time.Time
	checkError   string
	releaseBytes int64
	stagedBytes  int64
}

func openReleases(root string) (*releases, error) {
	u := &releases{root: root, served: make(map[uint64]bool)}
	if err := os.MkdirAll(root, 0700); err != nil {
		return nil, err
	}
	data, err := os.ReadFile(filepath.Join(root, "active.json"))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if err == nil {
		if err := json.Unmarshal(data, &u.state); err != nil {
			return nil, fmt.Errorf("invalid saved release state: %w", err)
		}
	}
	if u.state.Highest > 1<<53-1 || max(u.state.Active, u.state.Previous, u.state.Staged) > u.state.Highest {
		return nil, errors.New("saved release state contains invalid sequence numbers")
	}
	for _, version := range []uint64{u.state.Active, u.state.Previous, u.state.Staged} {
		if version == 0 {
			continue
		}
		if _, err := os.Stat(filepath.Join(u.dir(version), "index.html")); err != nil {
			return nil, fmt.Errorf("release %d is missing its entry point: %w", version, err)
		}
	}
	u.served[u.state.Active], u.served[u.state.Previous] = true, true
	if err := u.cleanAbandonedReleases(); err != nil {
		fmt.Fprintf(os.Stderr, "Could not clean unused app versions: %v\n", err)
	}
	u.measureReleases()
	return u, nil
}

func (u *releases) measureReleases() {
	u.releaseBytes, u.stagedBytes = 0, 0
	err := filepath.WalkDir(u.root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if !entry.Type().IsRegular() || filepath.Dir(path) == u.root {
			return nil
		}
		stat, err := entry.Info()
		if err != nil {
			return err
		}
		u.releaseBytes += stat.Size()
		if u.state.Staged != 0 {
			relative, err := filepath.Rel(u.dir(u.state.Staged), path)
			if err != nil {
				return err
			}
			if filepath.IsLocal(relative) {
				u.stagedBytes += stat.Size()
			}
		}
		return nil
	})
	if err != nil {
		fmt.Fprintf(os.Stderr, "Could not measure saved app releases: %v\n", err)
		u.releaseBytes, u.stagedBytes = -1, -1
	}
}

func (u *releases) cleanAbandonedReleases() error {
	if err := cleanCacheTemps(u.root); err != nil {
		return err
	}
	entries, err := os.ReadDir(u.root)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		name := entry.Name()
		sequence, err := strconv.ParseUint(name, 10, 64)
		abandoned := strings.HasPrefix(name, ".stage-") || err == nil && sequence != 0 &&
			strconv.FormatUint(sequence, 10) == name && !u.served[sequence] && sequence != u.state.Staged
		if abandoned {
			if err := os.RemoveAll(filepath.Join(u.root, name)); err != nil {
				return err
			}
		}
	}
	return nil
}

func (u *releases) dir(version uint64) string {
	return filepath.Join(u.root, strconv.FormatUint(version, 10))
}

func (u *releases) persist(state releaseState) error {
	data, err := json.Marshal(state)
	if err != nil {
		return err
	}
	if err := publishFile(filepath.Join(u.root, "active.json"), data); err != nil {
		return err
	}
	u.state = state
	return nil
}

func verifyRelease(publicKey ed25519.PublicKey, manifest, signature, archive []byte) (releaseManifest, error) {
	var entry releaseManifest
	if len(publicKey) != ed25519.PublicKeySize || !ed25519.Verify(publicKey, manifest, signature) {
		return entry, errors.New("release signature does not match the trusted publisher")
	}
	decoder := json.NewDecoder(bytes.NewReader(manifest))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&entry); err != nil || decoder.Decode(new(any)) != io.EOF || entry.Sequence == 0 ||
		entry.Sequence > 1<<53-1 || entry.Protocol != launcherProtocol || entry.Bytes <= 0 || entry.Bytes > releaseLimit {
		return entry, errors.New("invalid or incompatible release manifest")
	}
	digest := sha256.Sum256(archive)
	if entry.Bytes != len(archive) || entry.SHA256 != hex.EncodeToString(digest[:]) {
		return entry, errors.New("release archive does not match the signed manifest")
	}
	return entry, nil
}

func extractRelease(dir string, data []byte) error {
	archive, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return err
	}
	if len(archive.File) > 1000 {
		return errors.New("too many release files")
	}
	var expanded uint64
	seen := map[string]bool{}
	for _, entry := range archive.File {
		name := strings.ToLower(entry.Name)
		if !entry.Mode().IsRegular() || !validReleasePath(entry.Name) || seen[name] {
			return fmt.Errorf("invalid or duplicate archive path: %q", entry.Name)
		}
		seen[name] = true
		if entry.UncompressedSize64 > releaseLimit-expanded {
			return errors.New("expanded release exceeds its size limit")
		}
		expanded += entry.UncompressedSize64
		path := filepath.Join(dir, filepath.FromSlash(entry.Name))
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			return err
		}
		source, err := entry.Open()
		if err != nil {
			return err
		}
		file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			_ = source.Close()
			return err
		}
		n, copyErr := io.Copy(file, io.LimitReader(source, int64(entry.UncompressedSize64)+1))
		if err := errors.Join(copyErr, source.Close(), file.Sync(), file.Close()); err != nil {
			return err
		}
		if uint64(n) != entry.UncompressedSize64 {
			return errors.New("expanded release file differs from its declared length")
		}
	}
	index, err := os.ReadFile(filepath.Join(dir, "index.html"))
	if err != nil || !bytes.Contains(index, []byte(`<meta name="geoclock-edition" content="local">`)) {
		return errors.New("release is missing a local application entry point")
	}
	if _, exists := seen["sw.js"]; exists {
		return errors.New("local app archives must not include the hosted service worker")
	}
	return nil
}

func (u *releases) stage(key ed25519.PublicKey, manifest, signature, archive []byte) error {
	entry, err := verifyRelease(key, manifest, signature, archive)
	if err != nil {
		return err
	}
	u.mu.Lock()
	defer u.mu.Unlock()
	if entry.Sequence <= u.state.Highest {
		return errors.New("release is not newer than the highest previously accepted release")
	}
	target := u.dir(entry.Sequence)
	if available, err := freeDiskBytes(u.root); err == nil && available < uint64(releaseLimit) {
		return errors.New("not enough free disk space to stage an application release")
	}
	temp, err := os.MkdirTemp(u.root, ".stage-")
	if err != nil {
		return err
	}
	defer func() { _ = os.RemoveAll(temp) }()
	if err := extractRelease(temp, archive); err != nil {
		return err
	}
	if err := os.Rename(temp, target); err != nil {
		return err
	}
	next := u.state
	next.Staged, next.Highest = entry.Sequence, entry.Sequence
	if err := u.persist(next); err != nil {
		return errors.Join(err, os.RemoveAll(target))
	}
	u.measureReleases()
	return nil
}

func (u *releases) switchRelease(version uint64, rollback bool) error {
	u.mu.Lock()
	defer u.mu.Unlock()
	next := u.state
	if rollback {
		if next.Active == next.Previous || version != next.Previous {
			return errors.New("the requested rollback is not the previous release")
		}
		next.Active, next.Previous = next.Previous, next.Active
	} else {
		if version == 0 || version != next.Staged {
			return errors.New("the requested staged release is no longer available")
		}
		next.Active, next.Previous, next.Staged = version, next.Active, 0
	}
	if err := u.persist(next); err != nil {
		return err
	}
	u.served[next.Active] = true
	u.measureReleases()
	return nil
}

func (u *releases) serveApp(w http.ResponseWriter, r *http.Request) bool {
	u.mu.Lock()
	active := u.state.Active
	u.mu.Unlock()
	if active != 0 && r.URL.Path == "/" {
		w.Header().Set("Cache-Control", "no-store")
		http.Redirect(w, r, "/app/"+strconv.FormatUint(active, 10)+"/", http.StatusTemporaryRedirect)
		return true
	}
	if !strings.HasPrefix(r.URL.Path, "/app/") {
		return false
	}
	name, file, ok := strings.Cut(strings.TrimPrefix(r.URL.Path, "/app/"), "/")
	sequence, err := strconv.ParseUint(name, 10, 64)
	if !ok || err != nil || sequence == 0 || strconv.FormatUint(sequence, 10) != name {
		http.NotFound(w, r)
		return true
	}
	u.mu.Lock()
	published := u.served[sequence]
	u.mu.Unlock()
	if !published {
		http.NotFound(w, r)
		return true
	}
	if file == "" {
		file = "index.html"
	}
	if !validReleasePath(file) {
		http.NotFound(w, r)
		return true
	}
	path := filepath.Join(u.dir(sequence), filepath.FromSlash(file))
	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() {
		http.NotFound(w, r)
		return true
	}
	http.ServeFile(w, r, path)
	return true
}

func trustedReleaseKey() (ed25519.PublicKey, error) {
	key, err := base64.StdEncoding.DecodeString(releasePublicKey)
	if err != nil || len(key) != ed25519.PublicKeySize {
		return nil, errors.New("this launcher was not built with a trusted release publisher")
	}
	return ed25519.PublicKey(key), nil
}

const repositoryURL = "https://github.com/jprknight/geoclock"
const githubReleaseAPI = "https://api.github.com/repos/jprknight/geoclock/releases/latest"

var webReleaseTag = regexp.MustCompile(`^web-([1-9][0-9]{0,15})$`)

func releaseDownload(ctx context.Context, location string, limit int64) ([]byte, error) {
	client := &http.Client{Timeout: 30 * time.Second, CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) >= 4 || req.URL.Scheme != "https" || req.URL.User != nil || req.URL.Port() != "" {
			return errors.New("invalid app release redirect")
		}
		switch req.URL.Host {
		case "github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com":
			return nil
		default:
			return errors.New("app release redirected outside GitHub release hosting")
		}
	}}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, location, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "GeoClock-Launcher")
	response, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("GitHub release download returned HTTP %d", response.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, limit+1))
	if err == nil && int64(len(data)) > limit {
		return nil, errors.New("release download exceeded its size limit")
	}
	return data, err
}

func (u *releases) downloadLatest(highest uint64) error {
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	raw, err := releaseDownload(ctx, githubReleaseAPI, 256<<10)
	if err != nil {
		return err
	}
	var latest struct {
		Tag string `json:"tag_name"`
	}
	if err := json.Unmarshal(raw, &latest); err != nil {
		return err
	}
	tag := webReleaseTag.FindStringSubmatch(latest.Tag)
	if len(tag) == 0 {
		return errors.New("GitHub's latest release is not an application release")
	}
	sequence, err := strconv.ParseUint(tag[1], 10, 64)
	if err != nil {
		return err
	}
	if sequence <= highest {
		return nil
	}
	base := repositoryURL + "/releases/download/" + tag[0] + "/"
	manifest, err := releaseDownload(ctx, base+"geoclock-web.json", 4096)
	if err != nil {
		return err
	}
	signature, err := releaseDownload(ctx, base+"geoclock-web.sig", ed25519.SignatureSize)
	if err != nil {
		return err
	}
	if !ed25519.Verify(u.key, manifest, signature) {
		return errors.New("app release signature does not match the trusted publisher")
	}
	var entry releaseManifest
	if err := json.Unmarshal(manifest, &entry); err != nil || entry.Sequence != sequence ||
		entry.Protocol != launcherProtocol || entry.Bytes <= 0 || entry.Bytes > releaseLimit {
		return errors.New("signed release is incompatible or does not match its GitHub tag")
	}
	archive, err := releaseDownload(ctx, base+"geoclock-web.zip", int64(entry.Bytes))
	if err != nil {
		return err
	}
	return u.stage(u.key, manifest, signature, archive)
}

func (u *releases) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	switch {
	case r.URL.Path == "/_geoclock/storage/updates" && r.Method == http.MethodGet:
		u.mu.Lock()
		defer u.mu.Unlock()
		if len(u.key) == ed25519.PublicKeySize && !u.checking && time.Since(u.lastCheck) >= 30*time.Minute {
			u.checking, u.lastCheck, u.checkError = true, time.Now(), ""
			go func(highest uint64) {
				err := u.downloadLatest(highest)
				u.mu.Lock()
				defer u.mu.Unlock()
				u.checking = false
				if err != nil {
					u.checkError = "Could not verify or download the latest application release."
					fmt.Fprintf(os.Stderr, "App update check: %v\n", err)
				}
			}(u.state.Highest)
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(struct {
			releaseState
			Enabled      bool   `json:"enabled"`
			Checking     bool   `json:"checking"`
			Error        string `json:"error"`
			ReleaseBytes int64  `json:"releaseBytes"`
			StagedBytes  int64  `json:"stagedBytes"`
		}{u.state, len(u.key) == ed25519.PublicKeySize, u.checking, u.checkError, u.releaseBytes, u.stagedBytes})
	case (r.URL.Path == "/_geoclock/storage/updates/activate" || r.URL.Path == "/_geoclock/storage/updates/rollback") && r.Method == http.MethodPost:
		var version uint64
		decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 128))
		if err := decoder.Decode(&version); err != nil || decoder.Decode(new(any)) != io.EOF {
			http.Error(w, "Invalid application release number", http.StatusBadRequest)
			return
		}
		if err := u.switchRelease(version, strings.HasSuffix(r.URL.Path, "/rollback")); err != nil {
			fmt.Fprintf(os.Stderr, "App release switch: %v\n", err)
			http.Error(w, "Could not switch the local application release", http.StatusConflict)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	default:
		http.NotFound(w, r)
	}
}
