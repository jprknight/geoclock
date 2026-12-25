package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestNASAOverviewPreflightDedupAndDelete(t *testing.T) {
	cache, err := openImageryCache(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	var pngFile bytes.Buffer
	if err := png.Encode(&pngFile, image.NewRGBA(image.Rect(0, 0, 512, 512))); err != nil {
		t.Fatal(err)
	}
	tile := pngFile.String()
	cache.upstream.Transport = rangeTransport(func(r *http.Request) (*http.Response, error) {
		if !strings.HasPrefix(r.URL.String(), nasaTiles+overviewLayers["night"]+"/3/") || strings.HasSuffix(r.URL.Path, "/3/0/0.png") {
			t.Errorf("unexpected overview request: %s", r.URL)
		}
		return &http.Response{StatusCode: 200, ContentLength: int64(len(tile)), Body: io.NopCloser(strings.NewReader(tile))}, nil
	})
	req := func(method, path, payload string, status int) string {
		t.Helper()
		res := storageRequest(cache, method, path, payload, "", "")
		if res.Code != status {
			t.Fatalf("%s %s returned %d, want %d: %s", method, path, res.Code, status, res.Body.String())
		}
		return res.Body.String()
	}
	policy := func(limit int) string {
		return fmt.Sprintf(`{"limit":%d,"keep":{"terrain":true,"night":true,"modeled":false,"sentinel":true}}`, limit)
	}
	read := func(wanted string) overviewPack {
		t.Helper()
		deadline := time.Now().Add(5 * time.Second)
		for time.Now().Before(deadline) {
			var packs map[string]overviewPack
			if err := json.Unmarshal([]byte(req("GET", "/packs", "", 200)), &packs); err != nil {
				t.Fatal(err)
			}
			if packs["night"].State == wanted {
				return packs["night"]
			}
			time.Sleep(10 * time.Millisecond)
		}
		t.Fatalf("overview did not become %s", wanted)
		return overviewPack{}
	}
	req("PUT", "", policy(2*len(tile)), 200)
	req("PUT", "/night/3-0-0", tile, 201)
	req("PUT", "/night/4-0-0", tile, 201)
	req("POST", "/packs/night/download", "", 409)
	req("POST", "/packs/night/measure", "", 202)
	if pack := read("ready"); pack.Saved != 1 || pack.Bytes != int64(49*len(tile)) {
		t.Fatalf("incorrect preflight: %+v", pack)
	}
	req("POST", "/packs/night/download", "", 507)
	req("PUT", "", policy(51*len(tile)), 200)
	req("POST", "/packs/night/download", "", 202)
	if pack := read("complete"); pack.Saved != 50 || pack.Bytes != 0 {
		t.Fatalf("incorrect completed overview: %+v", pack)
	}
	req("DELETE", "/packs/night", "", 204)
	req("GET", "/night/3-0-0", "", 404)
	req("GET", "/night/4-0-0", "", 200)
}
