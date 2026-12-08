//go:build darwin || linux

package main

// On macOS and Linux, config.json lives inside a 0700 user config directory
// with 0600 file permissions. Returning the bytes directly avoids blocking
// Keychain / Secret Service prompts on unsigned builds or headless Linux hosts.

func protect(data []byte) ([]byte, error) {
	out := make([]byte, len(data))
	copy(out, data)
	return out, nil
}

func unprotect(data []byte) ([]byte, error) {
	out := make([]byte, len(data))
	copy(out, data)
	return out, nil
}
