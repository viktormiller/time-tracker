package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"

	"github.com/vmiller/timetracker-cli/internal/config"
)

func TestClientAutoRefreshesOn401(t *testing.T) {
	// Redirect HOME so config.Save writes into a temporary directory
	tmpHome := t.TempDir()
	t.Setenv("HOME", tmpHome)
	if err := os.MkdirAll(filepath.Join(tmpHome, ".timetracker"), 0o700); err != nil {
		t.Fatal(err)
	}

	var refreshed atomic.Int32
	var getCalls atomic.Int32

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/entries/summary/today":
			getCalls.Add(1)
			if r.Header.Get("Authorization") != "Bearer fresh-token" {
				w.WriteHeader(http.StatusUnauthorized)
				_, _ = w.Write([]byte(`{"error":"Unauthorized"}`))
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"totalHours": 4.5})
		case "/api/auth/cli-refresh":
			refreshed.Add(1)
			_ = json.NewEncoder(w).Encode(RefreshResponse{
				AccessToken:  "fresh-token",
				RefreshToken: "fresh-refresh",
				ExpiresIn:    900,
			})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	cfg := &config.Config{
		APIURL:       srv.URL,
		AccessToken:  "expired-token",
		RefreshToken: "valid-refresh",
	}
	client := NewClient(cfg)

	var out struct {
		TotalHours float64 `json:"totalHours"`
	}
	if err := client.Get("/api/entries/summary/today", &out); err != nil {
		t.Fatalf("expected automatic refresh + retry to succeed, got error: %v", err)
	}
	if out.TotalHours != 4.5 {
		t.Fatalf("expected totalHours 4.5, got %v", out.TotalHours)
	}
	if refreshed.Load() != 1 {
		t.Fatalf("expected exactly 1 refresh call, got %d", refreshed.Load())
	}
	if getCalls.Load() != 2 {
		t.Fatalf("expected 2 GET attempts (initial 401 + retry), got %d", getCalls.Load())
	}
}
