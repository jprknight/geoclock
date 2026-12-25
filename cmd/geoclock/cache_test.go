package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func storageRequest(handler http.Handler, method, path, body, site, token string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, "http://"+address+"/_geoclock/storage"+path, strings.NewReader(body))
	req.Header.Set("X-GeoClock-Client", "storage")
	req.Header.Set("Sec-Fetch-Site", site)
	req.Header.Set("Authorization", "Bearer "+token)
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, req)
	return w
}

func TestStorageAuthorization(t *testing.T) {
	cache, err := openImageryCache(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s := &server{cache: cache, cacheToken: "storage-secret", token: "cli-secret"}
	for _, tc := range []struct {
		path, site, token string
		want              int
	}{
		{"/session", "cross-site", "", 403},
		{"/session", "same-origin", "", 200},
		{"", "same-origin", "", 401},
		{"", "same-origin", "cli-secret", 401},
		{"", "same-origin", "storage-secret", 200},
		{"", "cross-site", "storage-secret", 403},
		{"/night/../../policy.json", "same-origin", "storage-secret", 404},
	} {
		w := storageRequest(s, "GET", tc.path, "", tc.site, tc.token)
		if w.Code != tc.want {
			t.Errorf("%+v: got %d, want %d", tc, w.Code, tc.want)
		}
		if tc.path == "/session" && w.Code == 200 && w.Body.String() != "storage-secret" {
			t.Fatal("Invalid storage session token")
		}
	}
}

func TestStorageQuotaAccountingAndRestart(t *testing.T) {
	dir := t.TempDir()
	cache, err := openImageryCache(dir)
	if err != nil {
		t.Fatal(err)
	}
	req := func(method, path, body string, want int) *httptest.ResponseRecorder {
		t.Helper()
		w := storageRequest(cache, method, path, body, "", "")
		if w.Code != want {
			t.Fatalf("%s %s: got %d, want %d: %s", method, path, w.Code, want, w.Body)
		}
		return w
	}
	var pngFile bytes.Buffer
	if err := png.Encode(&pngFile, image.NewRGBA(image.Rect(0, 0, 512, 512))); err != nil {
		t.Fatal(err)
	}
	payload := pngFile.String()
	key := "/night/4-0-0"
	req("PUT", key, payload, 204)
	req("GET", key, "", 404)
	policy := func(limit int) string {
		return fmt.Sprintf(`{"limit":%d,"keep":{"terrain":true,"night":true,"modeled":false,"sentinel":true}}`, limit)
	}
	req("PUT", "", policy(len(payload)), 200)
	req("PUT", key, "not an image", 400)
	req("PUT", key, payload, 201)
	req("PUT", key, payload, 204)
	req("PUT", "/modeled/4-0-0", payload, 204)
	req("PUT", "/night/4-1-0", payload, 507)
	req("PUT", "", policy(0), 200)
	if err := os.WriteFile(filepath.Join(dir, "night", ".tile-interrupted"), []byte("incomplete"), 0600); err != nil {
		t.Fatal(err)
	}
	cache, err = openImageryCache(dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "night", ".tile-interrupted")); !os.IsNotExist(err) {
		t.Fatal("Interrupted write was not removed")
	}
	var status struct {
		Total int
		Limit *int
	}
	if err := json.Unmarshal(req("GET", "", "", 200).Body.Bytes(), &status); err != nil || status.Total != len(payload) || status.Limit == nil || *status.Limit != 0 {
		t.Fatalf("Invalid persisted limit or usage: %+v, %v", status, err)
	}
	if got := req("GET", key, "", 200).Body.String(); got != payload {
		t.Fatal("Cached object changed after restart")
	}
	req("DELETE", "/night", "", 204)
	req("GET", key, "", 404)
	if err := json.Unmarshal(req("GET", "", "", 200).Body.Bytes(), &status); err != nil || status.Total != 0 {
		t.Fatalf("Invalid usage after clear: %+v, %v", status, err)
	}
}
