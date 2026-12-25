package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

const sentinelBlockSize = 262144

var regionPackName = regexp.MustCompile(`^Q[1-4]-(?:0[1-9]|[1-5][0-9]|60)[A-Z]{3}_0_0-[0-5]$`)

type regionBlock struct {
	Source string `json:"source"`
	Start  int64  `json:"start"`
	Total  int64  `json:"total"`
	ETag   string `json:"etag"`
	First  bool   `json:"first"`
}

type regionObject struct {
	regionBlock
	key, rangeValue, contentRange string
	bytes                         int64
}

type regionPack struct {
	overviewPack
	ID     string `json:"id"`
	keys   []string
	blocks []regionObject
}

func regionBlockExists(path string, size int64, meta []byte) (bool, error) {
	file, err := os.Open(path)
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return false, err
	}
	prefix := make([]byte, len(meta))
	if info.Size() != size {
		return false, errors.New("A cached regional block has an unexpected size; clear Sentinel-2 detail before retrying")
	}
	if _, err := io.ReadFull(file, prefix); err != nil {
		return false, err
	}
	if !bytes.Equal(prefix, meta) {
		return false, errors.New("A cached regional block has a different source revision; clear Sentinel-2 detail before retrying")
	}
	return true, nil
}

func (c *imageryCache) regionManifest(id string) string {
	return filepath.Join(c.root, "sentinel", "pack-"+id+".json")
}

func loadRegionKeys(path string) ([]string, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var keys []string
	if len(data) > 1<<20 || json.Unmarshal(data, &keys) != nil || len(keys) == 0 || len(keys) > 12_000 {
		return nil, errors.New("regional pack inventory is invalid")
	}
	for _, key := range keys {
		if !sentinelCacheName.MatchString(key) {
			return nil, errors.New("regional pack inventory contains an invalid object")
		}
	}
	return keys, nil
}

func (c *imageryCache) regionPlan(r *http.Request, w http.ResponseWriter, id string) (*regionPack, error) {
	var input []regionBlock
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil || decoder.Decode(new(any)) != io.EOF || len(input) < 3 || len(input) > 12_000 {
		return nil, errors.New("Invalid regional block plan")
	}
	pack := &regionPack{ID: id, overviewPack: overviewPack{State: "ready"}}
	seen := make(map[string]bool)
	bands := make(map[string]regionBlock)
	first := make(map[string]bool)
	prefix, _, _ := strings.Cut(id, "-")
	tile := strings.Split(id, "-")[1]
	for _, block := range input {
		if !sentinelPath.MatchString(block.Source) || !strings.HasPrefix(block.Source, prefix+"/"+tile+"/") ||
			block.Start < 0 || block.Start%sentinelBlockSize != 0 || block.Start >= block.Total || block.Total > 1<<30 ||
			!strongETag.MatchString(block.ETag) || block.First && block.Start != 0 {
			return nil, errors.New("Regional block is outside the selected imagery")
		}
		if previous, exists := bands[block.Source]; exists && (previous.ETag != block.ETag || previous.Total != block.Total) {
			return nil, errors.New("Regional plan mixes Sentinel source revisions")
		}
		bands[block.Source] = block
		if block.First {
			first[block.Source] = true
		}
		wanted := fmt.Sprintf("bytes=%d-%d", block.Start, block.Start+sentinelBlockSize-1)
		end := min(block.Start+sentinelBlockSize, block.Total) - 1
		content := fmt.Sprintf("bytes %d-%d/%d", block.Start, end, block.Total)
		meta, err := sentinelRecord(rangeHeader{block.ETag, content}, nil)
		if err != nil {
			return nil, err
		}
		pinned := block.ETag
		if block.First {
			pinned = ""
		}
		key := sentinelRangeKey(block.Source, wanted, pinned)
		if seen[key] {
			continue
		}
		seen[key] = true
		pack.keys = append(pack.keys, key)
		size := end - block.Start + 1 + int64(len(meta))
		present, err := regionBlockExists(filepath.Join(c.root, "sentinel", key), size, meta)
		if err != nil {
			return nil, err
		}
		if present {
			pack.Saved++
		} else {
			pack.Bytes += size
			pack.blocks = append(pack.blocks, regionObject{block, key, wanted, content, size})
		}
	}
	if len(bands) != 3 || len(first) != 3 {
		return nil, errors.New("Regional pack must include the initial metadata blocks for all three color bands")
	}
	pack.Count = len(pack.keys)
	return pack, nil
}

func (c *imageryCache) fetchRegionalBlock(ctx context.Context, block regionObject) (rangeHeader, []byte, error) {
	for attempt := 0; ; attempt++ {
		header, data, status, err := c.fetchSentinelRange(ctx, block.Source, block.rangeValue, block.ETag)
		if err == nil || attempt >= 2 || status != http.StatusTooManyRequests && status < 500 {
			return header, data, err
		}
		select {
		case <-ctx.Done():
			return rangeHeader{}, nil, ctx.Err()
		case <-time.After(time.Second << attempt):
		}
	}
}

func (c *imageryCache) runRegion(ctx context.Context, pack *regionPack) {
	var runErr error
	for _, block := range pack.blocks {
		path := filepath.Join(c.root, "sentinel", block.key)
		meta, err := sentinelRecord(rangeHeader{block.ETag, block.contentRange}, nil)
		if err != nil {
			runErr = err
			break
		}
		present, err := regionBlockExists(path, block.bytes, meta)
		if err != nil {
			runErr = err
			break
		}
		if !present {
			var header rangeHeader
			var body []byte
			header, body, runErr = c.fetchRegionalBlock(ctx, block)
			if runErr != nil {
				break
			}
			if header.Range != block.contentRange {
				runErr = errors.New("Sentinel-2 source size changed; measure again")
				break
			}
			var record []byte
			record, runErr = sentinelRecord(header, body)
			if runErr == nil {
				runErr = c.savePackTile(ctx, "sentinel", path, record)
			}
			if runErr != nil {
				break
			}
		}
		c.advancePack(&pack.overviewPack, block.bytes)
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	pack.cancel()
	pack.cancel = nil
	close(pack.done)
	c.reserved = 0
	if runErr != nil {
		pack.State = "paused"
		if !errors.Is(runErr, context.Canceled) {
			pack.Error = runErr.Error()
		}
	} else {
		pack.State = "complete"
	}
}

func (c *imageryCache) loadRegionPacks() error {
	folder := filepath.Join(c.root, "sentinel")
	entries, err := os.ReadDir(folder)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		name := entry.Name()
		if !entry.Type().IsRegular() || !strings.HasPrefix(name, "pack-") || !strings.HasSuffix(name, ".json") {
			continue
		}
		id := strings.TrimSuffix(strings.TrimPrefix(name, "pack-"), ".json")
		if !regionPackName.MatchString(id) {
			continue
		}
		keys, err := loadRegionKeys(c.regionManifest(id))
		if err != nil {
			return err
		}
		saved := 0
		for _, key := range keys {
			if _, err := os.Stat(filepath.Join(folder, key)); err == nil {
				saved++
			} else if !errors.Is(err, os.ErrNotExist) {
				return err
			}
		}
		state := "paused"
		if saved == len(keys) {
			state = "complete"
		}
		c.regions[id] = &regionPack{ID: id, keys: keys, overviewPack: overviewPack{State: state, Count: len(keys), Saved: saved}}
	}
	return nil
}

func (c *imageryCache) removeRegion(id string) error {
	pack := c.regions[id]
	if pack == nil {
		return nil
	}
	keep := make(map[string]bool)
	for other, item := range c.regions {
		if other != id {
			for _, key := range item.keys {
				keep[key] = true
			}
		}
	}
	path := c.regionManifest(id)
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	delete(c.regions, id)
	for _, key := range pack.keys {
		if keep[key] {
			continue
		}
		path := filepath.Join(c.root, "sentinel", key)
		info, err := os.Stat(path)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return err
		}
		if err := os.Remove(path); err != nil {
			return err
		}
		c.used["sentinel"] -= info.Size()
	}
	return nil
}

func (c *imageryCache) serveRegionPacks(w http.ResponseWriter, r *http.Request, parts []string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(parts) == 1 && r.Method == http.MethodGet {
		result := make([]*regionPack, 0, len(c.regions))
		for _, pack := range c.regions {
			result = append(result, pack)
		}
		sort.Slice(result, func(i, j int) bool { return result[i].ID < result[j].ID })
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(result)
		return
	}
	if len(parts) < 2 || !regionPackName.MatchString(parts[1]) {
		http.NotFound(w, r)
		return
	}
	id := parts[1]
	pack := c.regions[id]
	if len(parts) == 3 && parts[2] == "pause" && r.Method == http.MethodPost && pack != nil && pack.cancel != nil {
		pack.cancel()
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if c.packWorking() {
		http.Error(w, "Pause the active pack before changing other packs", http.StatusConflict)
		return
	}
	switch {
	case len(parts) == 2 && r.Method == http.MethodDelete:
		if err := c.removeRegion(id); err != nil {
			cacheError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	case len(parts) == 3 && parts[2] == "measure" && r.Method == http.MethodPost:
		if !c.configured || pack == nil && len(c.regions) >= 100 {
			http.Error(w, "Choose a storage budget or remove an existing regional pack", http.StatusConflict)
			return
		}
		newPack, err := c.regionPlan(r, w, id)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		c.regions[id] = newPack
		w.WriteHeader(http.StatusAccepted)
	case len(parts) == 3 && parts[2] == "download" && r.Method == http.MethodPost && pack != nil && pack.State == "ready":
		free, err := freeDiskBytes(c.root)
		if c.policy.Limit != nil && c.total()+pack.Bytes > *c.policy.Limit || err == nil && free < uint64(pack.Bytes) {
			http.Error(w, "Not enough budget or free disk space", http.StatusInsufficientStorage)
			return
		}
		manifest, err := json.Marshal(pack.keys)
		if err == nil {
			err = publishFile(c.regionManifest(pack.ID), manifest)
		}
		if err != nil {
			cacheError(w, err)
			return
		}
		ctx, cancel := context.WithCancel(context.Background())
		pack.State, pack.cancel, pack.done = "downloading", cancel, make(chan struct{})
		c.reserved = pack.Bytes
		go c.runRegion(ctx, pack)
		w.WriteHeader(http.StatusAccepted)
	default:
		http.Error(w, "Measure the regional pack before downloading", http.StatusConflict)
	}
}
