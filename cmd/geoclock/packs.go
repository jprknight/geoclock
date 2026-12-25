package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

const nasaTiles = "https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/"

var overviewLayers = map[string]string{
	"terrain": "BlueMarble_NextGeneration/default/500m",
	"night":   "VIIRS_Night_Lights/default/2016-01-01/500m",
}

type overviewObject struct {
	key, url           string
	bytes              int64
	validator, rawPath string
}

type overviewPack struct {
	State   string `json:"state"`
	Bytes   int64  `json:"bytes"`
	Saved   int    `json:"saved"`
	Count   int    `json:"count"`
	Error   string `json:"error,omitempty"`
	objects []overviewObject
	cancel  context.CancelFunc
	done    chan struct{}
}

func overviewObjects(dataset string) []overviewObject {
	result := make([]overviewObject, 0, 50)
	for row := 0; row < 5; row++ {
		for column := 0; column < 10; column++ {
			result = append(result, overviewObject{
				key: fmt.Sprintf("3-%d-%d", row, column),
				url: fmt.Sprintf("%s%s/3/%d/%d.%s", nasaTiles, overviewLayers[dataset], row, column, datasets[dataset]),
			})
		}
	}
	return result
}

func (c *imageryCache) packRequest(ctx context.Context, method, url, validator string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, method, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "GeoClock-Launcher")
	if validator != "" {
		req.Header.Set("If-Match", validator)
	}
	for attempt := 0; attempt < 3; attempt++ {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		delay := time.Second << attempt
		resp, err := c.upstream.Do(req)
		if err == nil {
			if resp.StatusCode == http.StatusOK {
				return resp, nil
			}
			if hint := resp.Header.Get("Retry-After"); hint != "" {
				if seconds, parseErr := strconv.ParseInt(hint, 10, 32); parseErr == nil && seconds > 0 {
					delay = max(delay, time.Duration(seconds)*time.Second)
				} else if until, parseErr := http.ParseTime(hint); parseErr == nil {
					delay = max(delay, time.Until(until))
				}
			}
			_ = resp.Body.Close()
			err = fmt.Errorf("Imagery provider returned HTTP %d", resp.StatusCode)
			if resp.StatusCode != http.StatusTooManyRequests && resp.StatusCode < 500 {
				return nil, err
			}
		}
		if attempt == 2 || delay > time.Minute {
			return nil, err
		}
		select {
		case <-time.After(delay):
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	panic("unreachable pack retry loop")
}

func (c *imageryCache) readPackPlan(ctx context.Context, dataset string, pack *overviewPack) error {
	objects := overviewObjects(dataset)
	if dataset == "modeled" {
		var err error
		objects, err = c.modeledCatalog(ctx)
		if err != nil {
			return err
		}
	}
	c.mu.Lock()
	pack.Count = len(objects)
	c.mu.Unlock()
	for _, object := range objects {
		if info, err := os.Stat(filepath.Join(c.root, dataset, object.key)); err == nil {
			if object.rawPath != "" && info.Size() != object.bytes {
				return errors.New("A saved SUPR-NTL object differs from the current inventory; remove the old pack first")
			}
			c.mu.Lock()
			pack.Saved++
			c.mu.Unlock()
			continue
		} else if !errors.Is(err, os.ErrNotExist) {
			return err
		}
		if object.bytes == 0 {
			resp, err := c.packRequest(ctx, http.MethodHead, object.url, "")
			if err != nil {
				return err
			}
			_ = resp.Body.Close()
			if resp.ContentLength <= 0 || resp.ContentLength > objectLimit {
				return errors.New("NASA tile returned an unknown or unsupported byte size")
			}
			object.bytes = resp.ContentLength
		}
		c.mu.Lock()
		pack.Bytes += object.bytes
		pack.objects = append(pack.objects, object)
		c.mu.Unlock()
	}
	return nil
}

func (c *imageryCache) downloadPack(ctx context.Context, dataset string, pack *overviewPack) error {
	for _, object := range pack.objects {
		path := filepath.Join(c.root, dataset, object.key)
		if _, err := os.Stat(path); errors.Is(err, os.ErrNotExist) {
			resp, err := c.packRequest(ctx, http.MethodGet, object.url, object.validator)
			if err != nil {
				return err
			}
			if object.rawPath != "" {
				err := c.saveModeledObject(ctx, object, path, resp)
				_ = resp.Body.Close()
				if err != nil {
					return err
				}
				c.advancePack(pack, object.bytes)
				continue
			}
			data, err := io.ReadAll(io.LimitReader(resp.Body, object.bytes+1))
			_ = resp.Body.Close()
			if err != nil || int64(len(data)) != object.bytes {
				return errors.New("NASA tile size changed; measure the remaining tiles again")
			}
			config, format, err := image.DecodeConfig(bytes.NewReader(data))
			if err != nil || format != datasets[dataset] || config.Width != 512 || config.Height != 512 {
				return errors.New("NASA GIBS returned an invalid overview image")
			}
			if err := c.savePackTile(ctx, dataset, path, data); err != nil {
				return err
			}
		} else if err != nil {
			return err
		}
		c.advancePack(pack, object.bytes)
	}
	return nil
}

func (c *imageryCache) advancePack(pack *overviewPack, size int64) {
	c.mu.Lock()
	defer c.mu.Unlock()
	pack.Saved++
	pack.Bytes -= size
	c.reserved -= size
}

func packDataset(dataset string) bool {
	return dataset == "modeled" || overviewLayers[dataset] != ""
}

func (c *imageryCache) modeledSaved() (count int) {
	entries, err := os.ReadDir(filepath.Join(c.root, "modeled"))
	if err != nil {
		return 0
	}
	for _, entry := range entries {
		if entry.Type().IsRegular() && modeledKeyName.MatchString(entry.Name()) {
			count++
		}
	}
	return
}
func (c *imageryCache) savePackTile(ctx context.Context, dataset, path string, data []byte) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if _, err := os.Lstat(path); err == nil {
		return nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if c.policy.Limit != nil && c.total()+int64(len(data)) > *c.policy.Limit {
		return errRangeQuota
	}
	if err := publishFile(path, data); err != nil {
		return err
	}
	c.used[dataset] += int64(len(data))
	return nil
}

func (c *imageryCache) packWorking() bool {
	for _, pack := range c.packs {
		if pack.cancel != nil {
			return true
		}
	}
	for _, pack := range c.regions {
		if pack.cancel != nil {
			return true
		}
	}
	return false
}

func (c *imageryCache) servePacks(w http.ResponseWriter, r *http.Request, parts []string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(parts) == 1 && r.Method == http.MethodGet {
		current := make(map[string]overviewPack)
		for dataset := range overviewLayers {
			if pack := c.packs[dataset]; pack != nil {
				current[dataset] = *pack
				continue
			}
			pack := overviewPack{State: "idle", Count: 50}
			for _, object := range overviewObjects(dataset) {
				if _, err := os.Stat(filepath.Join(c.root, dataset, object.key)); err == nil {
					pack.Saved++
				}
			}
			if pack.Saved == 50 {
				pack.State = "complete"
			}
			current[dataset] = pack
		}
		if pack := c.packs["modeled"]; pack != nil {
			current["modeled"] = *pack
		} else {
			saved, count := c.modeledSaved(), c.modeledComplete()
			state := "idle"
			if count > 0 && count == saved {
				state = "complete"
			}
			current["modeled"] = overviewPack{State: state, Saved: saved, Count: count}
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(current)
		return
	}
	if len(parts) == 2 && r.Method == http.MethodDelete && packDataset(parts[1]) {
		dataset := parts[1]
		if pack := c.packs[dataset]; pack != nil && pack.cancel != nil {
			http.Error(w, "Pause the active pack before removing it", http.StatusConflict)
			return
		}
		delete(c.packs, dataset)
		var keys []string
		if dataset == "modeled" {
			if err := c.clearModeledCompletion(); err != nil {
				cacheError(w, err)
				return
			}
			entries, err := os.ReadDir(filepath.Join(c.root, dataset))
			if err != nil {
				cacheError(w, err)
				return
			}
			for _, entry := range entries {
				if entry.Type().IsRegular() && modeledKeyName.MatchString(entry.Name()) {
					keys = append(keys, entry.Name())
				}
			}
		} else {
			for _, object := range overviewObjects(dataset) {
				keys = append(keys, object.key)
			}
		}
		for _, key := range keys {
			path := filepath.Join(c.root, dataset, key)
			info, err := os.Lstat(path)
			if errors.Is(err, os.ErrNotExist) {
				continue
			}
			if err == nil && info.Mode().IsRegular() {
				err = os.Remove(path)
				if err == nil {
					c.used[dataset] -= info.Size()
				}
			}
			if err != nil {
				cacheError(w, err)
				return
			}
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if len(parts) != 3 || r.Method != http.MethodPost || !packDataset(parts[1]) {
		http.NotFound(w, r)
		return
	}
	dataset, action := parts[1], parts[2]
	pack := c.packs[dataset]
	if action == "pause" && pack != nil && pack.cancel != nil {
		pack.cancel()
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if c.packWorking() {
		http.Error(w, "A pack is already working", http.StatusConflict)
		return
	}
	if !c.configured {
		http.Error(w, "Choose a storage budget before downloading imagery packs", http.StatusConflict)
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	switch {
	case action == "measure":
		pack = &overviewPack{State: "measuring", cancel: cancel, done: make(chan struct{})}
		c.packs[dataset] = pack
		go c.runPack(ctx, dataset, pack, true)
	case action == "download" && pack != nil && pack.State == "ready":
		free, err := freeDiskBytes(c.root)
		if (c.policy.Limit != nil && c.total()+pack.Bytes > *c.policy.Limit) || err == nil && free < uint64(pack.Bytes) {
			cancel()
			http.Error(w, "Not enough budget or free disk space; change storage settings or clear imagery", http.StatusInsufficientStorage)
			return
		}
		pack.State, pack.cancel = "downloading", cancel
		pack.done = make(chan struct{})
		c.reserved = pack.Bytes
		go c.runPack(ctx, dataset, pack, false)
	default:
		cancel()
		http.Error(w, "Measure the remaining overview tiles before downloading", http.StatusConflict)
		return
	}
	w.WriteHeader(http.StatusAccepted)
}

func (c *imageryCache) runPack(ctx context.Context, dataset string, pack *overviewPack, measure bool) {
	var err error
	if measure {
		err = c.readPackPlan(ctx, dataset, pack)
	} else {
		err = c.downloadPack(ctx, dataset, pack)
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	pack.cancel()
	pack.cancel = nil
	close(pack.done)
	if !measure {
		c.reserved = 0
	}
	switch {
	case errors.Is(err, context.Canceled):
		pack.State = "paused"
	case err != nil:
		pack.State, pack.Error = "paused", strings.TrimSpace(err.Error())
	case pack.Saved == pack.Count:
		if dataset == "modeled" {
			if err := publishFile(c.modeledCompletionPath(), []byte(strconv.Itoa(pack.Count))); err != nil {
				pack.State, pack.Error = "paused", "Could not save the completed SUPR-NTL inventory."
				return
			}
		}
		pack.State = "complete"
	default:
		pack.State = "ready"
	}
}

func (c *imageryCache) stopPacks(ctx context.Context) {
	c.mu.Lock()
	pending := make([]chan struct{}, 0, len(c.packs))
	for _, pack := range c.packs {
		if pack.cancel != nil {
			pack.cancel()
			pending = append(pending, pack.done)
		}
		for _, pack := range c.regions {
			if pack.cancel != nil {
				pack.cancel()
				pending = append(pending, pack.done)
			}
		}
	}
	c.mu.Unlock()
	for _, done := range pending {
		select {
		case <-done:
		case <-ctx.Done():
			return
		}
	}
}
