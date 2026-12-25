package main

import (
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type rangeTransport func(*http.Request) (*http.Response, error)

func (f rangeTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestSentinelRangeOfflineAndRevisionIsolation(t *testing.T) {
	cache, err := openImageryCache(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	cache.configured = true
	const source = "Q3/31UGP_0_0/B04.tif"
	calls := 0
	cache.upstream.Transport = rangeTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.URL.String() != sentinelSource+source {
			t.Fatalf("unexpected upstream URL: %s", r.URL)
		}
		if r.Header.Get("If-Match") == `"old"` {
			t.Fatal("offline cache miss unexpectedly requested a different revision")
		}
		return &http.Response{
			StatusCode: 206,
			Header:     http.Header{"Etag": {`"one"`}, "Content-Range": {"bytes 0-2/3"}},
			Body:       io.NopCloser(strings.NewReader("abc")),
		}, nil
	})
	get := func(path, requested, revision string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, "/_geoclock/storage/sentinel/"+path, nil)
		req.Header.Set("Range", requested)
		req.Header.Set("If-Match", revision)
		w := httptest.NewRecorder()
		cache.ServeHTTP(w, req)
		return w
	}
	saved := func(revision string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, "/_geoclock/storage/sentinel/"+source, nil)
		req.Header.Set("Range", "bytes=0-5")
		req.Header.Set("If-Match", revision)
		req.Header.Set("X-GeoClock-Cache-Only", "1")
		w := httptest.NewRecorder()
		cache.ServeHTTP(w, req)
		return w
	}
	if got := saved(""); got.Code != 404 || calls != 0 {
		t.Fatal("a missing saved range contacted the provider")
	}
	if got := get("Q3/../B04.tif", "bytes=0-5", ""); got.Code != 404 || calls != 0 {
		t.Fatal("accepted a non-catalog provider path")
	}
	if got := get(source, "bytes=0-5", ""); got.Code != 206 || got.Body.String() != "abc" || calls != 1 {
		t.Fatalf("range was not proxied: %d %s", got.Code, got.Body)
	}
	cache.upstream.Transport = rangeTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.Header.Get("If-Match") != `"different"` {
			t.Fatal("unexpected upstream request without the pinned revision")
		}
		return nil, errors.New("offline")
	})
	if got := get(source, "bytes=0-5", ""); got.Code != 206 || got.Header().Get("ETag") != `"one"` || calls != 1 {
		t.Fatal("saved range not served offline")
	}
	if got := saved(""); got.Code != 206 || got.Body.String() != "abc" || calls != 1 {
		t.Fatal("cache-only request did not read the saved range")
	}
	if got := get(source, "bytes=0-5", `"different"`); got.Code != 502 || calls != 2 {
		t.Fatal("served saved bytes from the wrong revision")
	}
}
