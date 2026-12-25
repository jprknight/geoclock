package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestLocalRequestGuards(t *testing.T) {
	stopped := make(chan struct{}, 1)
	s := &server{
		token:    "secret",
		shutdown: func() { stopped <- struct{}{} },
		files:    http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) }),
	}
	cases := []struct {
		name, method, path, host, origin, token string
		want                                    int
	}{
		{"page", "GET", "/", address, "", "", http.StatusOK},
		{"bad host", "GET", "/", "attacker.example", "", "", http.StatusBadRequest},
		{"cross-site origin", "GET", "/", address, "https://attacker.example", "", http.StatusForbidden},
		{"unauthenticated", "GET", "/_geoclock/status", address, "", "", http.StatusUnauthorized},
		{"invalid token", "GET", "/_geoclock/status", address, "", "wrong", http.StatusUnauthorized},
		{"status", "GET", "/_geoclock/status", address, "", "secret", http.StatusOK},
		{"quit requires post", "GET", "/_geoclock/quit", address, "", "secret", http.StatusNotFound},
		{"static mutation", "POST", "/", address, "", "", http.StatusMethodNotAllowed},
		{"cross-site quit", "POST", "/_geoclock/quit", address, "https://attacker.example", "secret", http.StatusForbidden},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest(tc.method, "http://"+address+tc.path, nil)
			r.Host = tc.host
			if tc.origin != "" {
				r.Header.Set("Origin", tc.origin)
			}
			if tc.token != "" {
				r.Header.Set("Authorization", "Bearer "+tc.token)
			}
			w := httptest.NewRecorder()
			s.ServeHTTP(w, r)
			if w.Code != tc.want {
				t.Fatalf("got status %d, want %d", w.Code, tc.want)
			}
		})
	}
	r := httptest.NewRequest(http.MethodPost, "http://"+address+"/_geoclock/quit", strings.NewReader(""))
	r.Header.Set("Authorization", "Bearer secret")
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	if w.Code != http.StatusNoContent {
		t.Fatalf("quit status %d", w.Code)
	}
	select {
	case <-stopped:
	case <-time.After(time.Second):
		t.Fatal("shutdown was not requested")
	}
}
