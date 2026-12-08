# Rainy Companion (Presence & Bluetooth Lighting Bridge)

Cross-platform desktop companion (**macOS, Linux, and Windows**) for Rainy that:

1. **Publishes Discord Rich Presence** from Rainy Connect (what is playing on your web or mobile devices).
2. **Bridges local Bluetooth LE LED strips to Rainy Light Show** — connects directly to nearby **ELK-BLEDOB** (*LotusLamp X*) and **HappyLighting / QHM / Triones** strips from your Mac, Linux PC, or Windows PC and exposes them inside **Rainy → Settings → Light Show → Physical Lighting Bridge**. Useful whenever your Rainy server has no Bluetooth radio or lives in another room/Docker container.

## Requirements

- **macOS 12+**, **Linux** (with BlueZ / `bluetoothd` running for BLE), or **Windows 10/11**.
- **Go 1.26+** to build or run from source.
- For Bluetooth lighting bridge: sign in with a Rainy **sysadmin** account (and make sure your phone LED app like *HappyLighting* or *LotusLamp X* is closed so the strip is free to connect).

## Quick Start (macOS & Linux)

Run directly from the `companion/` directory:

```bash
go run .
```

Or build a native binary:

```bash
go build -o rainy-companion .
./rainy-companion
```

On first run, it walks you through a 2-step terminal setup (Rainy server URL → email & password with masked input). Once connected:

1. It automatically scans nearby Bluetooth LE strips and registers this machine as an online **Companion** in Rainy.
2. Open Rainy in your browser → **Settings → Light Show → Physical Lighting Bridge**.
3. Your computer and any nearby **HappyLighting / QHM** or **ELK-BLEDOB** strips appear automatically—click a strip to prefill it, add it, and press **Test**!

### Useful Flags

- `-scan` (and optionally `-scan-all`): scan nearby BLE light strips and print their addresses/protocols, then exit.
- `-server <host>`: prefill or override the Rainy server address (e.g. `-server 192.168.1.10:6969`).
- `-name <label>`: friendly name shown in Rainy Settings (defaults to your computer's hostname).
- `-setup`: re-run server & login setup.
- `-no-discord`: run only the Bluetooth LE lighting bridge.
- `-no-ble`: run only Discord Rich Presence.

> **macOS note:** The first time you scan or connect over Bluetooth, macOS will ask for Bluetooth permission for Terminal (or your built binary). Make sure Bluetooth is turned on in System Settings.

## Building on Windows

Build without a console window (runs in the system tray with GUI settings):

```bash
go build -ldflags "-H windowsgui" -o rainy-companion.exe .
```

## Tests

```bash
go test ./...
```
