package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	modeledInventory = "https://s3.eu-central-1.amazonaws.com/eu-central-1.opendata.source.coop/"
	modeledPrefix    = "mindearth/supr-ntl/supr-ntl-world.zarr/"
	modeledSource    = "https://data.source.coop/" + modeledPrefix
	modeledLimit     = 160 << 20
)

var modeledPath = regexp.MustCompile(`^[0-7]/(?:me-DNB/(?:zarr\.json|c/0/[0-9]{1,2}/[0-9]{1,2})|time/(?:zarr\.json|c/0))$`)
var modeledKeyName = regexp.MustCompile(`^raw-[a-f0-9]{64}$`)

func (c *imageryCache) modeledCompletionPath() string {
	return filepath.Join(c.root, "modeled", "pack-2025")
}

func (c *imageryCache) clearModeledCompletion() error {
	err := os.Remove(c.modeledCompletionPath())
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

func (c *imageryCache) modeledComplete() int {
	data, err := os.ReadFile(c.modeledCompletionPath())
	if err != nil {
		return 0
	}
	count, err := strconv.Atoi(string(data))
	if err != nil || count < 24 || count > 10_000 {
		return 0
	}
	return count
}

func modeledObjectKey(name string) string {
	return fmt.Sprintf("raw-%x", sha256.Sum256([]byte("supr-ntl-2025/"+name)))
}

func (c *imageryCache) modeledCatalog(ctx context.Context) ([]overviewObject, error) {
	var objects []overviewObject
	paths := make(map[string]bool)
	appendObject := func(path, validator string, size int64) error {
		if !modeledPath.MatchString(path) || paths[path] || size <= 0 || size > modeledLimit || !strongETag.MatchString(validator) {
			return errors.New("SUPR-NTL inventory contains an invalid object")
		}
		paths[path] = true
		objects = append(objects, overviewObject{key: modeledObjectKey(path), url: modeledSource + path,
			bytes: size, validator: validator, rawPath: path})
		return nil
	}
	for level := 0; level < 8; level++ {
		for _, suffix := range []string{"time/c/0", "time/zarr.json", "me-DNB/zarr.json"} {
			path := fmt.Sprintf("%d/%s", level, suffix)
			method := http.MethodHead
			if suffix == "time/c/0" {
				method = http.MethodGet
			}
			resp, err := c.packRequest(ctx, method, modeledSource+path, "")
			if err != nil {
				return nil, err
			}
			if method == http.MethodGet {
				body, err := io.ReadAll(io.LimitReader(resp.Body, 9))
				resp.Body.Close()
				if err != nil || len(body) != 8 || binary.LittleEndian.Uint64(body) != 20089 {
					return nil, errors.New("SUPR-NTL first time step is no longer 2025")
				}
			} else {
				resp.Body.Close()
			}
			if err := appendObject(path, resp.Header.Get("ETag"), resp.ContentLength); err != nil {
				return nil, err
			}
		}
		prefix := fmt.Sprintf("%s%d/me-DNB/c/0/", modeledPrefix, level)
		query := url.Values{"list-type": {"2"}, "prefix": {prefix}}
		shards := len(objects)
		for page := 0; ; page++ {
			if page == 4 {
				return nil, errors.New("SUPR-NTL inventory exceeds the supported number of pages")
			}
			resp, err := c.packRequest(ctx, http.MethodGet, modeledInventory+"?"+query.Encode(), "")
			if err != nil {
				return nil, err
			}
			data, err := io.ReadAll(io.LimitReader(resp.Body, (2<<20)+1))
			resp.Body.Close()
			var page struct {
				Prefix                string
				IsTruncated           bool
				NextContinuationToken string
				Contents              []struct {
					Key, ETag string
					Size      int64
				}
			}
			if err != nil || len(data) > 2<<20 || xml.Unmarshal(data, &page) != nil || page.Prefix != prefix {
				return nil, errors.New("Invalid SUPR-NTL shard inventory")
			}
			for _, entry := range page.Contents {
				if !strings.HasPrefix(entry.Key, prefix) {
					return nil, errors.New("Unexpected SUPR-NTL shard path")
				}
				if err := appendObject(strings.TrimPrefix(entry.Key, modeledPrefix), entry.ETag, entry.Size); err != nil {
					return nil, err
				}
			}
			if !page.IsTruncated {
				break
			}
			if page.NextContinuationToken == "" || page.NextContinuationToken == query.Get("continuation-token") {
				return nil, errors.New("SUPR-NTL inventory pagination is invalid")
			}
			query.Set("continuation-token", page.NextContinuationToken)
		}
		if shards == len(objects) {
			return nil, errors.New("SUPR-NTL inventory is missing a pyramid level")
		}
	}
	return objects, nil
}

func (c *imageryCache) saveModeledObject(ctx context.Context, object overviewObject, path string, response *http.Response) error {
	if response.ContentLength != object.bytes || response.Header.Get("ETag") != object.validator {
		return errors.New("SUPR-NTL object changed; measure remaining objects again")
	}
	file, err := os.CreateTemp(filepath.Dir(path), ".tile-")
	if err != nil {
		return err
	}
	defer func() { _ = os.Remove(file.Name()) }()
	n, copyErr := io.Copy(file, io.LimitReader(response.Body, object.bytes+1))
	if err := errors.Join(copyErr, file.Sync(), file.Close()); err != nil {
		return err
	}
	if n != object.bytes {
		return errors.New("SUPR-NTL download differs from its listed size")
	}
	if strings.HasSuffix(object.rawPath, "/zarr.json") {
		data, err := os.ReadFile(file.Name())
		if err != nil || !json.Valid(bytes.TrimSpace(data)) {
			return errors.New("SUPR-NTL catalog returned invalid Zarr metadata")
		}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if c.policy.Limit != nil && c.total()+n > *c.policy.Limit {
		return errRangeQuota
	}
	if err := os.Rename(file.Name(), path); err != nil {
		return err
	}
	c.used["modeled"] += n
	return nil
}

func (c *imageryCache) serveModeledObject(w http.ResponseWriter, r *http.Request, name string) {
	if !modeledPath.MatchString(name) {
		http.NotFound(w, r)
		return
	}
	file, err := os.Open(filepath.Join(c.root, "modeled", modeledObjectKey(name)))
	if errors.Is(err, os.ErrNotExist) {
		c.mu.Lock()
		if count := c.modeledComplete(); count > 0 && c.modeledSaved() == count {
			w.Header().Set("X-GeoClock-Pack-Complete", "1")
		}
		c.mu.Unlock()
		http.NotFound(w, r)
		return
	}
	if err != nil {
		cacheError(w, err)
		return
	}
	defer file.Close()
	w.Header().Set("Content-Type", "application/octet-stream")
	http.ServeContent(w, r, "", time.Time{}, file)
}
