package main

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

//go:embed web
var bundled embed.FS

const address = "127.0.0.1:47781"

type server struct {
	token      string
	shutdown   func()
	files      http.Handler
	cache      *imageryCache
	cacheToken string
	releases   *releases
}

func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Host != address {
		http.Error(w, "Invalid host", http.StatusBadRequest)
		return
	}
	if origin := r.Header.Get("Origin"); origin != "" && origin != "http://"+address {
		http.Error(w, "Invalid origin", http.StatusForbidden)
		return
	}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Frame-Options", "DENY")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	if (s.cache != nil || s.releases != nil) && (r.URL.Path == "/_geoclock/storage" || strings.HasPrefix(r.URL.Path, "/_geoclock/storage/")) {
		if r.Header.Get("Sec-Fetch-Site") != "same-origin" {
			http.Error(w, "Storage requires a same-origin request", http.StatusForbidden)
			return
		}
		if r.URL.Path == "/_geoclock/storage/session" && r.Method == http.MethodGet && r.Header.Get("X-GeoClock-Client") == "storage" {
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("Content-Type", "text/plain")
			fmt.Fprint(w, s.cacheToken)
			return
		}
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+s.cacheToken)) != 1 {
			http.Error(w, "Unauthorized", http.StatusUnauthorized)
			return
		}
		if s.releases != nil && (r.URL.Path == "/_geoclock/storage/updates" || strings.HasPrefix(r.URL.Path, "/_geoclock/storage/updates/")) {
			s.releases.ServeHTTP(w, r)
		} else if s.cache != nil {
			s.cache.ServeHTTP(w, r)
		} else {
			http.Error(w, "Imagery storage unavailable", http.StatusServiceUnavailable)
		}
		return
	}
	if strings.HasPrefix(r.URL.Path, "/_geoclock/") {
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+s.token)) != 1 {
			http.Error(w, "Unauthorized", http.StatusUnauthorized)
			return
		}
		switch {
		case r.URL.Path == "/_geoclock/status" && r.Method == http.MethodGet:
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("Cache-Control", "no-store")
			_ = json.NewEncoder(w).Encode(map[string]string{"service": "geoclock"})
		case r.URL.Path == "/_geoclock/quit" && r.Method == http.MethodPost:
			w.WriteHeader(http.StatusNoContent)
			go s.shutdown()
		default:
			http.NotFound(w, r)
		}
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if s.releases != nil && s.releases.serveApp(w, r) {
		return
	}
	s.files.ServeHTTP(w, r)
}

func dataDir() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "GeoClock"), nil
}

func requestService(token, method, path string) error {
	req, err := http.NewRequest(method, "http://"+address+path, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	client := &http.Client{
		Timeout: 2 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusNoContent && resp.StatusCode != http.StatusOK {
		return fmt.Errorf("local service returned HTTP %d", resp.StatusCode)
	}
	return nil
}

func openBrowser() error {
	url := "http://" + address + "/"
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	case "darwin":
		cmd = exec.Command("open", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() {
		if err := cmd.Wait(); err != nil {
			log.Printf("Browser launcher exited with an error: %v", err)
		}
	}()
	return nil
}

func run() error {
	dir, err := dataDir()
	if err != nil {
		return err
	}
	tokenPath := filepath.Join(dir, "service-token")
	open := true
	if len(os.Args) > 1 {
		if len(os.Args) != 2 {
			return errors.New("usage: geoclock [--no-browser|quit]")
		}
		switch os.Args[1] {
		case "--no-browser":
			open = false
		case "quit":
			token, err := os.ReadFile(tokenPath)
			if err != nil {
				return fmt.Errorf("cannot find the running service: %w", err)
			}
			return requestService(string(token), http.MethodPost, "/_geoclock/quit")
		default:
			return errors.New("usage: geoclock [--no-browser|quit]")
		}
	}
	listener, err := net.Listen("tcp4", address)
	if err != nil {
		token, readErr := os.ReadFile(tokenPath)
		if readErr != nil || requestService(string(token), http.MethodGet, "/_geoclock/status") != nil {
			return fmt.Errorf("GeoClock cannot use %s; the port is occupied by another service", address)
		}
		if open {
			return openBrowser()
		}
		return nil
	}
	defer listener.Close()
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return err
	}
	token := base64.RawURLEncoding.EncodeToString(secret)
	if err := os.WriteFile(tokenPath, []byte(token), 0600); err != nil {
		return err
	}
	defer func() {
		if err := os.Remove(tokenPath); err != nil && !errors.Is(err, os.ErrNotExist) {
			log.Printf("Could not remove the service token: %v", err)
		}
	}()
	web, err := fs.Sub(bundled, "web")
	if err != nil {
		return err
	}
	cache, err := openImageryCache(filepath.Join(dir, "imagery-v1"))
	if err != nil {
		log.Printf("Managed imagery storage is unavailable: %v", err)
	} else {
		cache.appBytes = launcherBytes()
	}
	if _, err := rand.Read(secret); err != nil {
		return err
	}
	updates, err := openReleases(filepath.Join(dir, "app-releases"))
	if err != nil {
		log.Printf("Saved application releases are unavailable; serving the bundled application: %v", err)
	} else if key, err := trustedReleaseKey(); err == nil {
		updates.key = key
	} else if releasePublicKey != "" {
		log.Printf("Application updates disabled: %v", err)
	}
	httpServer := &http.Server{ReadHeaderTimeout: 5 * time.Second}
	stopped := make(chan struct{})
	var shutdownOnce sync.Once
	handler := &server{
		token:      token,
		cache:      cache,
		cacheToken: base64.RawURLEncoding.EncodeToString(secret),
		releases:   updates,
		files:      http.FileServer(http.FS(web)),
		shutdown: func() {
			shutdownOnce.Do(func() {
				defer close(stopped)
				ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
				defer cancel()
				if err := httpServer.Shutdown(ctx); err != nil {
					log.Printf("Local server shutdown: %v", err)
				}
				if cache != nil {
					cache.stopPacks(ctx)
				}
			})
		},
	}
	httpServer.Handler = handler
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	go func() {
		select {
		case <-ctx.Done():
			handler.shutdown()
		case <-stopped:
		}
	}()
	if open {
		if err := openBrowser(); err != nil {
			log.Printf("Could not open a browser: %v. Open http://%s/ manually.", err, address)
		}
	}
	log.Printf("GeoClock is running at http://%s/. Use 'geoclock quit' to stop it.", address)
	err = httpServer.Serve(listener)
	if errors.Is(err, http.ErrServerClosed) {
		<-stopped
		return nil
	}
	return err
}

func launcherBytes() int64 {
	path, err := os.Executable()
	if err == nil {
		var info fs.FileInfo
		info, err = os.Stat(path)
		if err == nil {
			return info.Size()
		}
	}
	log.Printf("Could not measure the bundled launcher: %v", err)
	return -1
}

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}
