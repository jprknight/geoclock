package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

const (
	objectLimit   = 4 << 20
	initialBudget = int64(10 << 30)
)

var tileName = regexp.MustCompile(`^[0-7]-[0-9]{1,5}-[0-9]{1,5}$`)
var datasets = map[string]string{"terrain": "jpeg", "night": "png", "modeled": "png", "sentinel": "range"}

func cacheObjectName(dataset, name string) bool {
	if dataset == "sentinel" {
		return sentinelCacheName.MatchString(name)
	}
	if dataset == "modeled" {
		return tileName.MatchString(name) || modeledKeyName.MatchString(name)
	}
	return tileName.MatchString(name)
}

type cachePolicy struct {
	Limit *int64          `json:"limit"`
	Keep  map[string]bool `json:"keep"`
}

type imageryCache struct {
	root       string
	mu         sync.Mutex
	policy     cachePolicy
	configured bool
	used       map[string]int64
	appBytes   int64
	upstream   *http.Client
	slots      chan struct{}
	packs      map[string]*overviewPack
	regions    map[string]*regionPack
	reserved   int64
}

func openImageryCache(root string) (*imageryCache, error) {
	limit := initialBudget
	c := &imageryCache{root: root, policy: cachePolicy{&limit, map[string]bool{}}, used: map[string]int64{}}
	c.upstream = &http.Client{Timeout: 25 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}}
	c.slots = make(chan struct{}, 12)
	c.packs = make(map[string]*overviewPack)
	c.regions = make(map[string]*regionPack)
	for dataset := range datasets {
		c.policy.Keep[dataset] = true
		c.used[dataset] = 0
		dir := filepath.Join(root, dataset)
		if err := os.MkdirAll(dir, 0700); err != nil {
			return nil, err
		}
		entries, err := os.ReadDir(dir)
		if err != nil {
			return nil, err
		}
		for _, entry := range entries {
			if strings.HasPrefix(entry.Name(), ".tile-") && entry.Type().IsRegular() {
				if err := os.Remove(filepath.Join(dir, entry.Name())); err != nil {
					return nil, err
				}
			} else if cacheObjectName(dataset, entry.Name()) && entry.Type().IsRegular() {
				stat, err := entry.Info()
				if err != nil {
					return nil, err
				}
				c.used[dataset] += stat.Size()
			}
		}
	}
	if err := cleanCacheTemps(root); err != nil {
		return nil, err
	}
	if err := c.loadRegionPacks(); err != nil {
		return nil, err
	}
	path := filepath.Join(root, "policy.json")
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return c, nil
	}
	if err != nil {
		return nil, err
	}
	var missingLimit int64 = -1
	policy := cachePolicy{Limit: &missingLimit}
	if err := json.Unmarshal(data, &policy); err != nil || !validPolicy(policy) {
		if err != nil || len(policy.Keep) != len(datasets)-1 {
			return nil, fmt.Errorf("invalid imagery cache policy: %s", path)
		}
		if _, exists := policy.Keep["sentinel"]; exists {
			return nil, fmt.Errorf("invalid imagery cache policy: %s", path)
		}
		policy.Keep["sentinel"] = false
		if !validPolicy(policy) {
			return nil, fmt.Errorf("invalid imagery cache policy: %s", path)
		}
	}

	c.policy, c.configured = policy, true
	return c, nil
}

func cleanCacheTemps(dir string) error {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), ".tile-") && entry.Type().IsRegular() {
			if err := os.Remove(filepath.Join(dir, entry.Name())); err != nil {
				return err
			}
		}
	}
	return nil
}

func validPolicy(p cachePolicy) bool {
	if (p.Limit != nil && (*p.Limit < 0 || *p.Limit > 1<<50)) || len(p.Keep) != len(datasets) {
		return false
	}
	for dataset := range datasets {
		if _, ok := p.Keep[dataset]; !ok {
			return false
		}
	}
	return true
}

func publishFile(path string, data []byte) error {
	file, err := os.CreateTemp(filepath.Dir(path), ".tile-")
	if err != nil {
		return err
	}
	defer func() {
		if err := os.Remove(file.Name()); err != nil && !errors.Is(err, os.ErrNotExist) {
			log.Printf("Could not clean a temporary cache file: %v", err)
		}
	}()
	_, writeErr := file.Write(data)
	if writeErr == nil {
		writeErr = file.Sync()
	}
	if err := errors.Join(writeErr, file.Close()); err != nil {
		return err
	}
	return os.Rename(file.Name(), path)
}

func cacheError(w http.ResponseWriter, err error) {
	log.Printf("Imagery cache: %v", err)
	http.Error(w, "Imagery cache disk operation failed", http.StatusInternalServerError)
}

func (c *imageryCache) total() (n int64) {
	for _, size := range c.used {
		n += size
	}
	return n
}

func (c *imageryCache) settings(w http.ResponseWriter, r *http.Request) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if r.Method == http.MethodPut {
		var missingLimit int64 = -1
		p := cachePolicy{Limit: &missingLimit}
		decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&p); err != nil || decoder.Decode(new(any)) != io.EOF || !validPolicy(p) {
			http.Error(w, "Invalid storage policy", http.StatusBadRequest)
			return
		}
		data, err := json.Marshal(p)
		if err != nil {
			cacheError(w, err)
			return
		}
		if err := publishFile(filepath.Join(c.root, "policy.json"), data); err != nil {
			cacheError(w, err)
			return
		}
		c.policy, c.configured = p, true
		if p.Limit != nil && c.total()+c.reserved > *p.Limit {
			for _, pack := range c.packs {
				if pack.cancel != nil {
					pack.cancel()
				}
				for _, pack := range c.regions {
					if pack.cancel != nil {
						pack.cancel()
					}
				}
			}
		}
	}
	w.Header().Set("Content-Type", "application/json")
	var available *uint64
	if size, err := freeDiskBytes(c.root); err == nil {
		available = &size
	}
	if err := json.NewEncoder(w).Encode(struct {
		cachePolicy
		Configured bool             `json:"configured"`
		Used       map[string]int64 `json:"used"`
		Total      int64            `json:"total"`
		AppBytes   int64            `json:"appBytes"`
		Available  *uint64          `json:"available"`
	}{c.policy, c.configured, c.used, c.total(), c.appBytes, available}); err != nil {
		log.Printf("Could not send cache settings: %v", err)
	}
}

func (c *imageryCache) clear(w http.ResponseWriter, dataset string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if pack := c.packs[dataset]; pack != nil && pack.cancel != nil {
		http.Error(w, "Pause the active pack before clearing this dataset", http.StatusConflict)
		return
	}
	delete(c.packs, dataset)
	if dataset == "sentinel" {
		for _, pack := range c.regions {
			if pack.cancel != nil {
				http.Error(w, "Pause the active regional pack before clearing Sentinel-2 detail", http.StatusConflict)
				return
			}
		}
		for id := range c.regions {
			if err := os.Remove(c.regionManifest(id)); err != nil && !errors.Is(err, os.ErrNotExist) {
				cacheError(w, err)
				return
			}
			delete(c.regions, id)
		}
	}
	if dataset == "modeled" {
		if err := c.clearModeledCompletion(); err != nil {
			cacheError(w, err)
			return
		}
	}
	dir := filepath.Join(c.root, dataset)
	entries, err := os.ReadDir(dir)
	if err != nil {
		cacheError(w, err)
		return
	}
	for _, entry := range entries {
		if !entry.Type().IsRegular() || !cacheObjectName(dataset, entry.Name()) {
			continue
		}
		info, err := entry.Info()
		if err == nil {
			err = os.Remove(filepath.Join(dir, entry.Name()))
		}
		if err != nil {
			cacheError(w, err)
			return
		}
		c.used[dataset] -= info.Size()
	}
	w.WriteHeader(http.StatusNoContent)
}

func (c *imageryCache) tile(w http.ResponseWriter, r *http.Request, dataset, key string) {
	path := filepath.Join(c.root, dataset, key)
	format := datasets[dataset]
	if r.Method == http.MethodGet {
		file, err := os.Open(path)
		if errors.Is(err, os.ErrNotExist) {
			http.NotFound(w, r)
			return
		}
		if err != nil {
			cacheError(w, err)
			return
		}
		defer file.Close()
		w.Header().Set("Content-Type", "image/"+format)
		http.ServeContent(w, r, "", time.Time{}, file)
		return
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, objectLimit))
	if err != nil {
		http.Error(w, "Could not read tile or tile exceeds the size limit", http.StatusBadRequest)
		return
	}
	config, actual, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || actual != format || config.Width != 512 || config.Height != 512 {
		http.Error(w, "Invalid imagery tile", http.StatusBadRequest)
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if !c.configured || !c.policy.Keep[dataset] {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if _, err := os.Lstat(path); err == nil {
		w.WriteHeader(http.StatusNoContent)
		return
	} else if !errors.Is(err, os.ErrNotExist) {
		cacheError(w, err)
		return
	}
	if c.policy.Limit != nil && c.total()+c.reserved+int64(len(data)) > *c.policy.Limit {
		http.Error(w, "Imagery cache storage limit reached", http.StatusInsufficientStorage)
		return
	}
	if err := publishFile(path, data); err != nil {
		cacheError(w, err)
		return
	}
	c.used[dataset] += int64(len(data))
	w.WriteHeader(http.StatusCreated)
}

func (c *imageryCache) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	path := strings.TrimPrefix(r.URL.Path, "/_geoclock/storage")
	if path == "" && (r.Method == http.MethodGet || r.Method == http.MethodPut) {
		c.settings(w, r)
		return
	}
	parts := strings.Split(strings.TrimPrefix(path, "/"), "/")
	if parts[0] == "packs" {
		c.servePacks(w, r, parts)
		return
	}
	if parts[0] == "region-packs" {
		c.serveRegionPacks(w, r, parts)
		return
	}
	if len(parts) > 1 && parts[0] == "modeled-raw" && r.Method == http.MethodGet {
		c.serveModeledObject(w, r, strings.Join(parts[1:], "/"))
		return
	}
	if len(parts) == 4 && parts[0] == "sentinel" && r.Method == http.MethodGet {
		c.sentinelRange(w, r, strings.Join(parts[1:], "/"))
		return
	}
	if datasets[parts[0]] != "" {
		if len(parts) == 1 && r.Method == http.MethodDelete {
			c.clear(w, parts[0])
			return
		}
		if parts[0] != "sentinel" && len(parts) == 2 && tileName.MatchString(parts[1]) && (r.Method == http.MethodGet || r.Method == http.MethodPut) {
			c.tile(w, r, parts[0], parts[1])
			return
		}
	}
	http.NotFound(w, r)
}
