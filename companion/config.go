package main

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

type config struct {
	Server string `json:"server"`
	// Session holds the protected session cookie in base64 (DPAPI on Windows,
	// 0600 per-user config file on macOS/Linux). The password is never saved.
	Session    string `json:"session"`
	BridgeID   string `json:"bridge_id,omitempty"`
	BridgeName string `json:"bridge_name,omitempty"`
}

var bridgeSlugRe = regexp.MustCompile(`[^a-zA-Z0-9._-]+`)

func configDir() string {
	dir, err := os.UserConfigDir()
	if err != nil {
		dir = "."
	}
	return filepath.Join(dir, "RainyPresence")
}

func loadConfig() config {
	var cfg config
	data, err := os.ReadFile(filepath.Join(configDir(), "config.json"))
	if err == nil {
		_ = json.Unmarshal(data, &cfg)
	}
	return cfg
}

func saveConfig(cfg config) error {
	if err := os.MkdirAll(configDir(), 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(configDir(), "config.json"), data, 0o600)
}

// ensureBridgeIdentity guarantees a stable BridgeID and human-readable BridgeName.
// Returns true if cfg was modified and should be persisted.
func (cfg *config) ensureBridgeIdentity() bool {
	changed := false
	host, _ := os.Hostname()
	host = strings.TrimSpace(strings.TrimSuffix(host, ".local"))
	if host == "" {
		host = "rainy-bridge"
	}
	if strings.TrimSpace(cfg.BridgeName) == "" {
		cfg.BridgeName = host
		changed = true
	}
	if strings.TrimSpace(cfg.BridgeID) == "" {
		slug := strings.ToLower(bridgeSlugRe.ReplaceAllString(host, "-"))
		slug = strings.Trim(slug, "-._")
		if slug == "" {
			slug = "bridge"
		}
		if len(slug) > 28 {
			slug = slug[:28]
		}
		var rnd [4]byte
		_, _ = rand.Read(rnd[:])
		cfg.BridgeID = slug + "-" + hex.EncodeToString(rnd[:])
		changed = true
	}
	return changed
}

// sessionToken descifra la cookie guardada. Vacío si no hay ninguna.
func (cfg config) sessionToken() (string, error) {
	if cfg.Session == "" {
		return "", nil
	}
	blob, err := base64.StdEncoding.DecodeString(cfg.Session)
	if err != nil {
		return "", err
	}
	plain, err := unprotect(blob)
	if err != nil {
		return "", err
	}
	return string(plain), nil
}

// setSessionToken cifra la cookie y la deja lista en cfg (sin guardar en disco).
func (cfg *config) setSessionToken(token string) error {
	blob, err := protect([]byte(token))
	if err != nil {
		return err
	}
	cfg.Session = base64.StdEncoding.EncodeToString(blob)
	return nil
}
