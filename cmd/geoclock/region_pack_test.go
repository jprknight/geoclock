package main

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestRegionalPackQuotaOfflineAndSharedBlocks(t *testing.T) {
	root := t.TempDir()
	cache, err := openImageryCache(root)
	if err != nil {
		t.Fatal(err)
	}
	cache.configured = true
	fail := true
	transport := rangeTransport(func(r *http.Request) (*http.Response, error) {
		if r.Header.Get("If-Match") != `"one"` || r.Header.Get("Range") != "bytes=0-262143" {
			t.Errorf("region did not carry the measured range and validator")
		}
		if fail && strings.HasSuffix(r.URL.Path, "/B03.tif") {
			return &http.Response{StatusCode: 412, Body: http.NoBody}, nil
		}
		return &http.Response{
			StatusCode: 206, Body: io.NopCloser(strings.NewReader("abc")),
			Header: http.Header{"Etag": {`"one"`}, "Content-Range": {"bytes 0-2/3"}},
		}, nil
	})
	cache.upstream.Transport = transport
	revision := `"one"`
	var plan []regionBlock
	for _, band := range []string{"B02", "B03", "B04"} {
		plan = append(plan, regionBlock{"Q3/31UGP_0_0/" + band + ".tif", 0, 3, revision, true})
	}
	input, err := json.Marshal(plan)
	if err != nil {
		t.Fatal(err)
	}
	request := func(method, path, payload string, status int) string {
		t.Helper()
		res := storageRequest(cache, method, path, payload, "", "")
		if res.Code != status {
			t.Fatalf("%s %s returned %d, want %d: %s", method, path, res.Code, status, res.Body.String())
		}
		return res.Body.String()
	}
	read := func(id, state string) regionPack {
		t.Helper()
		for deadline := time.Now().Add(3 * time.Second); time.Now().Before(deadline); {
			var packs []regionPack
			if err := json.Unmarshal([]byte(request("GET", "/region-packs", "", 200)), &packs); err != nil {
				t.Fatal(err)
			}
			for _, pack := range packs {
				if pack.ID == id && pack.State == state {
					return pack
				}
			}
			time.Sleep(10 * time.Millisecond)
		}
		t.Fatalf("Pack %s did not reach state %s", id, state)
		return regionPack{}
	}
	first, second := "Q3-31UGP_0_0-5", "Q3-31UGP_0_0-4"
	path := "/region-packs/"
	request("POST", path+first+"/measure", string(input), 202)
	initial := read(first, "ready")
	low := initial.Bytes - 1
	cache.policy.Limit = &low
	request("POST", path+first+"/download", "", 507)
	exact := initial.Bytes
	cache.policy.Limit = &exact
	request("POST", path+first+"/download", "", 202)
	if paused := read(first, "paused"); paused.Saved != 1 {
		t.Fatalf("unexpected interrupted pack: %+v", paused)
	}
	cache, err = openImageryCache(root)
	if err != nil {
		t.Fatal(err)
	}
	cache.configured, cache.policy.Limit = true, &exact
	fail = false
	cache.upstream.Transport = transport
	if paused := read(first, "paused"); paused.Saved != 1 || paused.Count != 3 {
		t.Fatalf("interrupted pack did not survive restart: %+v", paused)
	}
	changed := strings.ReplaceAll(string(input), `\"one\"`, `\"two\"`)
	request("POST", path+first+"/measure", changed, 400)
	request("POST", path+first+"/measure", string(input), 202)
	if resumed := read(first, "ready"); resumed.Saved != 1 || resumed.Bytes != exact*2/3 {
		t.Fatalf("remeasure did not reuse previously saved bytes: %+v", resumed)
	}
	request("POST", path+first+"/download", "", 202)
	if done := read(first, "complete"); done.Saved != 3 || cache.used["sentinel"] != exact {
		t.Fatalf("unexpected pack usage: %+v", done)
	}
	request("POST", path+second+"/measure", string(input), 202)
	if shared := read(second, "ready"); shared.Bytes != 0 || shared.Saved != 3 {
		t.Fatal("second pack did not reuse shared ranges")
	}
	request("POST", path+second+"/download", "", 202)
	read(second, "complete")
	cache, err = openImageryCache(root)
	if err != nil {
		t.Fatal(err)
	}
	request("DELETE", path+first, "", 204)
	read(second, "complete")
	if cache.used["sentinel"] != exact {
		t.Fatal("shared blocks were deleted")
	}
	request("DELETE", path+second, "", 204)
	if cache.used["sentinel"] != 0 {
		t.Fatal("unshared pack blocks remained")
	}
}
