package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
)

const sentinelSource = "https://data.source.coop/tge-labs/sentinel-2-quarterly-cloudless-mosaics/2025/"

var (
	sentinelPath      = regexp.MustCompile(`^Q[1-4]/(?:0[1-9]|[1-5][0-9]|60)[A-Z]{3}_0_0/B0[234]\.tif$`)
	sentinelCacheName = regexp.MustCompile(`^[a-f0-9]{64}$`)
	requestRange      = regexp.MustCompile(`^bytes=([0-9]{1,12})-([0-9]{1,12})$`)
	contentRange      = regexp.MustCompile(`^bytes ([0-9]{1,12})-([0-9]{1,12})/([0-9]{1,12})$`)
	strongETag        = regexp.MustCompile(`^"[!#-~]{1,128}"$`)
)

type rangeHeader struct {
	ETag  string
	Range string
}

func sentinelRangeKey(source, requested, pinned string) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte(source+"\n"+requested+"\n"+pinned)))
}

func (c *imageryCache) fetchSentinelRange(ctx context.Context, source, requested, pinned string) (rangeHeader, []byte, int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, sentinelSource+source, nil)
	if err != nil {
		return rangeHeader{}, nil, http.StatusBadGateway, err
	}
	req.Header.Set("Range", requested)
	if pinned != "" {
		req.Header.Set("If-Match", pinned)
	}
	resp, err := c.upstream.Do(req)
	if err != nil {
		return rangeHeader{}, nil, http.StatusBadGateway, err
	}
	defer resp.Body.Close()
	header := rangeHeader{resp.Header.Get("ETag"), resp.Header.Get("Content-Range")}
	if resp.StatusCode != http.StatusPartialContent {
		return header, nil, resp.StatusCode, fmt.Errorf("Sentinel-2 returned HTTP %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, objectLimit+1))
	start, end := rangeBounds(requestRange.FindStringSubmatch(requested))
	if err != nil || !validRange(header, body, start, end, pinned) {
		return header, nil, http.StatusBadGateway, errors.New("Sentinel provider returned an invalid or changed byte range")
	}
	return header, body, http.StatusPartialContent, nil
}

func rangeBounds(values []string) (start, end int64) {
	start, _ = strconv.ParseInt(values[1], 10, 64)
	end, _ = strconv.ParseInt(values[2], 10, 64)
	return start, end
}

func validRange(header rangeHeader, body []byte, first, last int64, pinned string) bool {
	rangeParts := contentRange.FindStringSubmatch(header.Range)
	if len(rangeParts) == 0 || !strongETag.MatchString(header.ETag) || pinned != "" && pinned != header.ETag {
		return false
	}
	start, end := rangeBounds(rangeParts)
	total, _ := strconv.ParseInt(rangeParts[3], 10, 64)
	return start == first && end >= start && end == min(last, total-1) && int64(len(body)) == end-start+1
}

func writeRange(w http.ResponseWriter, header rangeHeader, body []byte) {
	w.Header().Set("ETag", header.ETag)
	w.Header().Set("Content-Range", header.Range)
	w.Header().Set("Accept-Ranges", "bytes")
	w.Header().Set("Content-Type", "image/tiff")
	w.WriteHeader(http.StatusPartialContent)
	_, _ = w.Write(body)
}

func (c *imageryCache) sentinelRange(w http.ResponseWriter, r *http.Request, source string) {
	if !sentinelPath.MatchString(source) {
		http.NotFound(w, r)
		return
	}
	pinned := r.Header.Get("If-Match")
	requested := requestRange.FindStringSubmatch(r.Header.Get("Range"))
	if len(requested) == 0 || pinned != "" && !strongETag.MatchString(pinned) {
		http.Error(w, "Expected a single explicit range and optional strong source validator", http.StatusBadRequest)
		return
	}
	start, end := rangeBounds(requested)
	if end < start || end-start >= objectLimit {
		http.Error(w, "Requested range exceeds the size limit", http.StatusRequestedRangeNotSatisfiable)
		return
	}
	key := sentinelRangeKey(source, requested[0], pinned)
	path := filepath.Join(c.root, "sentinel", key)
	file, err := os.Open(path)
	if err == nil {
		record, readErr := io.ReadAll(io.LimitReader(file, objectLimit+1025))
		_ = file.Close()
		meta, data, found := bytes.Cut(record, []byte{'\n'})
		var header rangeHeader
		if readErr == nil && found && len(meta) <= 1024 && json.Unmarshal(meta, &header) == nil && validRange(header, data, start, end, pinned) {
			writeRange(w, header, data)
			return
		}
		cacheError(w, fmt.Errorf("invalid saved Sentinel range %s; clear the dataset to recover", key))
		return
	}
	if !errors.Is(err, os.ErrNotExist) {
		cacheError(w, err)
		return
	}
	if r.Header.Get("X-GeoClock-Cache-Only") == "1" {
		http.Error(w, "Sentinel range is not saved locally", http.StatusNotFound)
		return
	}

	select {
	case c.slots <- struct{}{}:
		defer func() { <-c.slots }()
	case <-r.Context().Done():
		return
	}
	header, body, status, err := c.fetchSentinelRange(r.Context(), source, requested[0], pinned)
	if err != nil {
		if status != http.StatusRequestedRangeNotSatisfiable && status != http.StatusPreconditionFailed && status != http.StatusNotFound {
			status = http.StatusBadGateway
		}
		if status == http.StatusRequestedRangeNotSatisfiable {
			w.Header().Set("Content-Range", header.Range)
		}
		http.Error(w, "Sentinel range unavailable and not saved locally", status)
		return
	}

	if r.Header.Get("X-GeoClock-No-Retain") != "1" {
		switch err := c.saveRange(path, header, body); {
		case errors.Is(err, errRangeQuota):
			w.Header().Set("X-GeoClock-Storage", "full")
		case err != nil:
			w.Header().Set("X-GeoClock-Storage", "failed")
		}
	}
	writeRange(w, header, body)
}

func sentinelRecord(header rangeHeader, body []byte) ([]byte, error) {
	meta, err := json.Marshal(header)
	if err != nil {
		return nil, err
	}
	return append(append(meta, '\n'), body...), nil
}

var errRangeQuota = errors.New("imagery storage limit reached")

func (c *imageryCache) saveRange(path string, header rangeHeader, body []byte) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if !c.configured || !c.policy.Keep["sentinel"] {
		return nil
	}
	if _, err := os.Lstat(path); err == nil {
		return nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	record, err := sentinelRecord(header, body)
	if err != nil {
		return err
	}
	if c.policy.Limit != nil && c.total()+c.reserved+int64(len(record)) > *c.policy.Limit {
		return errRangeQuota
	}
	if err := publishFile(path, record); err != nil {
		return err
	}
	c.used["sentinel"] += int64(len(record))
	return nil
}
