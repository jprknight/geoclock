package main

import (
	"archive/zip"
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

func signedRelease(t *testing.T, key ed25519.PrivateKey, version uint64, files map[string]string) (manifest, signature, archive []byte) {
	t.Helper()
	var out bytes.Buffer
	zipper := zip.NewWriter(&out)
	for name, body := range files {
		f, err := zipper.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := f.Write([]byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	if err := zipper.Close(); err != nil {
		t.Fatal(err)
	}
	archive = out.Bytes()
	var err error
	manifest, err = json.Marshal(releaseManifest{version, launcherProtocol, len(archive), fmt.Sprintf("%x", sha256.Sum256(archive))})
	if err != nil {
		t.Fatal(err)
	}
	return manifest, ed25519.Sign(key, manifest), archive
}

func TestSignedReleaseStagingRollbackAndPinnedTabs(t *testing.T) {
	root := t.TempDir()
	u, err := openReleases(root)
	if err != nil {
		t.Fatal(err)
	}
	public, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	index := `<head><meta name="geoclock-edition" content="local"></head>`
	first, sig, archive := signedRelease(t, private, 1, map[string]string{"index.html": index, "assets/map.js": "version 1"})
	if err := u.stage(public, first, sig, append(append([]byte{}, archive...), 0)); err == nil {
		t.Fatal("accepted a tampered archive")
	}
	bad, badSig, unsafe := signedRelease(t, private, 1, map[string]string{"index.html": index, "assets/../../escape.js": "unsafe"})
	if err := u.stage(public, bad, badSig, unsafe); err == nil {
		t.Fatal("accepted a signed archive with unsafe paths")
	}
	if err := u.stage(public, first, sig, archive); err != nil {
		t.Fatal(err)
	}
	read := func(path string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		u.serveApp(w, httptest.NewRequest(http.MethodGet, path, nil))
		return w
	}
	if got := read("/app/1/"); got.Code != http.StatusNotFound {
		t.Fatal("staged release accessible before consent")
	}
	if err := u.switchRelease(1, false); err != nil {
		t.Fatal(err)
	}
	second, sig2, archive2 := signedRelease(t, private, 2, map[string]string{"index.html": index, "assets/map.js": "version 2"})
	if err := u.stage(public, second, sig2, archive2); err != nil {
		t.Fatal(err)
	}
	if err := u.switchRelease(2, false); err != nil {
		t.Fatal(err)
	}
	if got := read("/"); got.Code != http.StatusTemporaryRedirect || got.Header().Get("Location") != "/app/2/" {
		t.Fatal("new tabs are not sent to the active release")
	}
	if got := read("/app/2/"); got.Code != http.StatusOK || got.Body.String() != index {
		t.Fatal("active release entry point not served")
	}
	if got := read("/app/1/assets/map.js"); got.Body.String() != "version 1" {
		t.Fatal("an older tab no longer sees its own assets")
	}
	u, err = openReleases(root)
	if err != nil {
		t.Fatal(err)
	}
	if err := u.switchRelease(1, true); err != nil {
		t.Fatal(err)
	}
	if got := read("/"); got.Header().Get("Location") != "/app/1/" {
		t.Fatal("rollback not active after restart")
	}
	if err := u.stage(public, first, sig, archive); err == nil {
		t.Fatal("rollback allowed an old update to be staged again")
	}
}
