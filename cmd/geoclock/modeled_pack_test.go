package main

import (
	"context"
	"encoding/binary"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
)

func TestModeledCatalogAndStoredSuffixRange(t *testing.T) {
	cache, err := openImageryCache(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	cache.upstream.Transport = rangeTransport(func(r *http.Request) (*http.Response, error) {
		body := "{}"
		if prefix := r.URL.Query().Get("prefix"); prefix != "" {
			body = fmt.Sprintf(`<ListBucketResult><Prefix>%s</Prefix><Contents><Key>%s0/0</Key><ETag>&quot;one&quot;</ETag><Size>6</Size></Contents></ListBucketResult>`, prefix, prefix)
		} else if strings.HasSuffix(r.URL.Path, "/time/c/0") {
			body = string(binary.LittleEndian.AppendUint64(nil, 20089))
		}
		return &http.Response{StatusCode: 200, ContentLength: int64(len(body)), Header: http.Header{"Etag": {`"one"`}},
			Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	objects, err := cache.modeledCatalog(context.Background())
	if err != nil || len(objects) != 32 {
		t.Fatalf("unexpected inventory: %d objects, %v", len(objects), err)
	}
	object := objects[3]
	if object.bytes != 6 || object.rawPath != "0/me-DNB/c/0/0/0" {
		t.Fatalf("unexpected catalog shard: %+v", object)
	}
	response := &http.Response{ContentLength: 6, Header: http.Header{"Etag": {`"one"`}}, Body: io.NopCloser(strings.NewReader("abcdef"))}
	path := filepath.Join(cache.root, "modeled", object.key)
	if err := cache.saveModeledObject(context.Background(), object, path, response); err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodGet, "/_geoclock/storage/modeled-raw/"+object.rawPath, nil)
	request.Header.Set("Range", "bytes=-2")
	out := httptest.NewRecorder()
	cache.ServeHTTP(out, request)
	if out.Code != 206 || out.Body.String() != "ef" || cache.used["modeled"] != 6 {
		t.Fatalf("saved shard suffix range or accounting failed: %d %s", out.Code, out.Body)
	}
}
