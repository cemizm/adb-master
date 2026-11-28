# ADB Master

Web interface for managing Android devices via ADB. Control your device from a browser — locally or remotely.

## Quick Start

**Prerequisites:** [Node.js](https://nodejs.org) >= 20 and [ADB](https://developer.android.com/tools/adb) on your PATH (`adb version` should work). The F-Droid catalog also requires OpenSSL (`openssl version`); the Docker image includes it.

**One-line install** (Mac / Linux — installs git, Node.js, and ADB if missing, then clones and builds):

```bash
curl -fsSL https://raw.githubusercontent.com/cemizm/adb-master/main/install.sh | bash
```

**Or install manually:**

```bash
git clone https://github.com/cemizm/adb-master.git
cd adb-master
npm install      # install all workspace dependencies
npm run build    # build server + client
```

**Run it:**

```bash
npm start
```

Then open **http://localhost:3000** — the server serves both the API and the web UI.

> **Developing?** Use `npm run dev` instead for hot-reload (server on `:3000`, client on `:5173`).
> **Windows?** Use [WSL](https://learn.microsoft.com/en-us/windows/wsl/install) or [Docker](#docker-deployment) — the install script supports Mac and Linux only.

See [Installation](#installation) and [Connecting a Device](#connecting-a-device) for full details.

## Features

### Device Management
- **Device Info Dashboard** — model, manufacturer, Android version, battery, memory, CPU, screen info
- **Wireless ADB** — connect/disconnect devices over WiFi directly from the UI
- **Multi-device Actions** — select multiple devices, bulk install APK, run commands, reboot
- **Device Reboot** — reboot to system, recovery, or bootloader with confirmation
- **Bugreport Capture** — generate and download full bugreport zip

### App Management
- **Browse Apps** — list installed apps with filters (user, system, preinstalled)
- **App Catalog** — search and browse F-Droid by name, package or category; install a compatible stable APK directly on one or several tablets
- **Install from URL** — paste a direct HTTPS APK link (including GitHub release downloads); the server downloads and installs it
- **Upload APK** — choose or drop a local APK; see upload progress and per-tablet installation results
- **Uninstall / Disable / Force Stop** — manage app lifecycle
- **Launch Apps** — start any app from the browser
- **Clear Data** — wipe app data and cache
- **Extract APK** — pull installed APK from device
- **Permissions Manager** — view, grant, and revoke runtime permissions
- **Backup / Restore** — backup and restore app data via `adb backup`

### File Management
- **Browse Files** — navigate the device filesystem
- **Upload Files** — push files from PC to device with progress
- **Download Files** — pull files from device to PC
- **Large Files Finder** — find and clean up files over 1MB
- **Storage Summary** — visual storage usage breakdown
- **Delete Files** — remove files and directories

### Screen
- **Screenshot Capture** — take screenshots, preview, and download as PNG
- **Screen Recording** — start/stop recording with timer, download as MP4
- **Live Screen Stream** — scrcpy H.264 video in the browser (up to 60 fps, device-dependent), adjustable bitrate and capture resolution
- **Interactive Control** — click to tap, drag to swipe, type to send text; Home/Back/Recents/Volume key bar; low-latency input via WebSocket

### Network
- **WiFi Toggle** — enable/disable WiFi
- **Proxy Settings** — set/clear HTTP proxy
- **Port Forwarding** — manage `adb forward` and `adb reverse` mappings

### Input Control
- **Text Input** — type text on the device remotely
- **Tap / Swipe** — send touch events by coordinates
- **Key Events** — send Home, Back, Volume, Power, and other key events

### System
- **Settings Editor** — browse and edit system/secure/global settings
- **Quick Toggles** — disable animations, show taps (useful for testing)
- **Intent Launcher** — send custom intents with action, data, component, extras

### Logs & Shell
- **Logcat Viewer** — real-time log streaming with level/tag/search filters
- **Saved Filter Presets** — save and load logcat filter combinations
- **ADB Shell** — interactive terminal with command history
- **Script Upload** — upload and execute shell scripts

### Remote Access
- **Relay Server** — run on a VPS to bridge remote clients to a local ADB server
- **Remote Mode** — connect to any relay from the browser with a session code
- **Session Display** — when relay is active, the web UI shows the session share URL with a copy button (header badge + connection modal)
- **Password Protection** — optional password per relay session

## Install apps from the browser

Click **Install apps** on a tablet card or the Applications page. To install on
both tablets, select their checkboxes on Devices and use the same button in the
bulk toolbar. The dialog lists the target tablets before anything is installed.

- **F-Droid catalog:** search by app name/package or filter by category, select
  an app and click Install. The server chooses the newest stable version that
  supports each tablet's Android SDK and CPU architecture. The displayed version
  is the newest catalog version; an older compatible build may be installed.
- **APK URL:** paste a public HTTPS link to the APK itself, such as a GitHub
  release asset. Redirects are supported. A download website or Google Play
  product page is not a direct APK link.
- **Upload APK:** choose or drop a single APK up to 500 MB. Upload progress and
  installation status are shown separately.

Results stay visible for each tablet; **Retry failed tablets** retries failures
without reinstalling on tablets that already succeeded. Installation updates an
existing app with `adb install -r`; Android still enforces signature and version
compatibility. APK bundles (`.apks`, `.xapk`) and Google Play account downloads are
not supported. F-Droid is a catalog of free and open source apps, so commercial
Play Store apps generally need a direct APK from their publisher.

The server verifies F-Droid's signed `entry.jar` against the pinned repository
certificate, verifies the index hash and checks the downloaded APK's SHA-256
before installing. The index is cached under `~/.adb-master/fdroid/` and refreshed
at most every six hours; an authenticated cache can be used during an outage
until it expires after 14 days. Temporary APKs are removed after installation or
failure. URL downloads allow public HTTPS destinations only, including after
redirects, and have a five-minute download timeout and a 500 MB size limit.

## Pair wireless debugging in the browser

On the Devices page, choose **Pair WiFi**. On the tablet open Developer options
→ Wireless debugging → Pair device with pairing code. Enter that dialog's IP,
pairing port and six-digit code, and keep it open until pairing succeeds.

The app then opens **Connect WiFi** with the IP filled in. Return to the tablet's
main Wireless debugging screen and enter its connection port. Pairing and
connection use different ports; the pairing port cannot be reused for this step.
An already paired tablet can use **Connect WiFi** directly.

Docker Compose preserves ADB pairing keys in the `adbmaster_adb` volume. Custom
deployments should persist `/home/adbmaster/.android` as well.

## Tablet names and selection

Use **Edit name** on a device card to assign a display name. Names appear on the
cards and in the header selector. An empty name restores the model name. They
are shared by browsers using this instance and stored by hardware serial, so a
different Wi-Fi IP/port or switching between USB and Wi-Fi retains the name.
The device must be connected when assigning its name.

Names are saved in `~/.adb-master/device-names.json`. Docker Compose persists
this directory in the `adbmaster_data` volume; custom deployments should mount
`/home/adbmaster/.adb-master` to preserve names when replacing containers.

Choosing another device in the header immediately switches the current page.
An active Screen stream reconnects to the chosen tablet automatically. Other
device pages reset their forms and load the newly selected tablet's data.

## Screen streaming in this fork

The Screen page uses scrcpy 3.3.4 instead of repeated PNG screenshots. The
Android device encodes H.264 video; the Node.js server forwards encoded packets
through the existing Socket.IO connection. App management, screenshots and screen
recordings remain available through their existing interfaces.

- Default: 30 fps maximum, 4 Mbit/s, longest video edge limited to 1280 pixels.
- Frame rate, bitrate and capture resolution can be changed while streaming.
- HTTPS/localhost uses WebCodecs. Plain LAN HTTP uses a TinyH264 WebAssembly
  worker, so the existing HTTP deployment also works. Its maximum selectable
  video edge is 1600 pixels; WebCodecs also offers 1920 pixels.
- Touch, swipe, keyboard and navigation controls remain on the Screen page.
- Scroll over the video with a mouse wheel or trackpad. Horizontal scrolling and
  Shift+wheel are supported too; Ctrl/Command+wheel keeps browser zoom behavior.
- Actual FPS counts decoded frames. Static screens produce fewer frames because
  scrcpy only encodes screen changes; the selected FPS is a ceiling.

`npm install` downloads the pinned scrcpy server and verifies its SHA-256 digest.
The Docker image includes it too. The server is temporarily pushed to the tablet
at stream startup and executed through ADB; no Android app installation or root
is needed. Stopping the stream closes its connection and removes its ADB forward.
The existing ADB pairing keys are reused. The scrcpy version and checksum are in
`server/scrcpy-server.json`; its Apache-2.0 license is in `server/licenses/`.

```bash
npm test -w server
npm run test:e2e -w client -- screen.spec.ts
npm run build
```

## Architecture

```
Client (React + Vite)  ←→  Server (Express + Socket.IO)  ←→  ADB binary
       ↕                           ↕
  Relay (optional, on VPS — enables remote access)
```

Monorepo with npm workspaces: `server/`, `client/`, and `relay/`.

## Prerequisites

- **Node.js** >= 20
- **ADB** installed and on PATH (`adb version` should work)
- **OpenSSL** on PATH for F-Droid catalog signature verification (`openssl version`); included in the Docker image

> **Windows users:** Use [WSL](https://learn.microsoft.com/en-us/windows/wsl/install) or [Docker](#docker-deployment). The install script supports Mac and Linux only.

## Installation

### Quick Install (Mac / Linux)

Installs git, Node.js, and ADB if missing, clones the repo, builds, and is ready to run:

```bash
curl -fsSL https://raw.githubusercontent.com/cemizm/adb-master/main/install.sh | bash
```

Or download and inspect first:

```bash
curl -fsSL https://raw.githubusercontent.com/cemizm/adb-master/main/install.sh -o install.sh
bash install.sh
```

Then start:

```bash
cd adb-master
npm start
```

Open `http://localhost:3000` — the server serves both the API and the web UI.

### Manual

```bash
git clone https://github.com/cemizm/adb-master.git
cd adb-master
npm install
npm run build
npm start
```

### Development Mode

If you want to develop or modify the code, use dev mode instead — it enables hot-reload for both server and client:

```bash
npm run dev
```

- Server: `http://localhost:3000` (API only)
- Client: `http://localhost:5173` (proxies API requests to server)

### Available Commands

```bash
npm start            # production mode (http://localhost:3000)
npm run dev          # dev mode: server + client with hot-reload
npm run dev:server   # server only (tsx watch)
npm run dev:client   # client only (vite)
npm run dev:relay    # relay server only (:8080)
npm run build        # production build (server + client)
npm run build:relay  # production build (relay)
```

## Connecting a Device

1. Enable **Developer Options** on Android (Settings > About Phone > tap Build Number 7 times)
2. Enable **USB Debugging** (Settings > Developer Options)
3. Connect via USB cable
4. Accept the debugging prompt on the device

**Wireless:** Use the "Connect WiFi" button on the Devices page, or:
```bash
adb tcpip 5555
adb connect <device-ip>:5555
```

> **Xiaomi / MIUI / HyperOS users:** If the device connects but **taps, swipes and typing don't work** (Screen and Input pages), enable **"USB debugging (Security settings)"** in Developer Options. This is a *separate* switch from the normal "USB debugging" toggle and is required to simulate input. It can auto-revert and may require a signed-in Xiaomi account and a SIM card to turn on. The app will now show an explanatory error instead of failing silently when this is the cause.

## Remote Access Setup

For remote device management (e.g., helping another user):

```bash
# 1. On VPS — start the relay server
RELAY_PORT=8080 npm run dev:relay

# 2. On PC with device — connect to relay
RELAY_URL=https://your-vps.com RELAY_PASSWORD=optional npm run dev:server
# → Session info appears in the web UI (green "Relay" badge in header)
# → Click the badge or connection indicator to see the share URL and copy it

# 3. Remote user — open client in browser
#    Click connection indicator in header
#    Enter relay URL + session code → Connect
```

### Docker Deployment

Run the relay in Docker — no Node.js installation required.

**Basic:**

```bash
cd docker && docker compose up -d
```

**With ngrok** (for home servers / Raspberry Pi — no VPS needed):

```bash
cd docker
cp .env.example .env
# Edit .env — set NGROK_AUTHTOKEN (get one at https://dashboard.ngrok.com)
docker compose -f docker-compose.ngrok.yml up -d
```

Get the public ngrok URL:

```bash
curl -s http://localhost:4040/api/tunnels | jq '.tunnels[0].public_url'
```

Works on Raspberry Pi (arm64) out of the box. See [`docker/README.md`](./docker/README.md) for full details.

Environment variables for relay:

| Variable | Default | Description |
|----------|---------|-------------|
| `RELAY_PORT` | `8080` | Relay server port |
| `MAX_SESSIONS` | `50` | Max concurrent sessions |
| `SESSION_TIMEOUT` | `86400000` | Session expiry (ms, default 24h) |
| `RELAY_URL` | — | Relay URL (enables relay mode on server) |
| `RELAY_PASSWORD` | — | Optional session password |

## API

The server API is documented in OpenAPI 3.0 format: [`openapi.yaml`](./openapi.yaml)

Key endpoints:

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/devices` | List connected devices |
| POST | `/api/devices/connect` | Connect wireless device |
| GET | `/api/devices/:serial/info` | Device info dashboard |
| GET | `/api/devices/:serial/screen/capture` | Take screenshot |
| POST | `/api/devices/:serial/reboot` | Reboot device |
| GET | `/api/devices/:serial/bugreport` | Capture bugreport |
| GET | `/api/devices/:serial/apps` | List installed apps |
| POST | `/api/devices/:serial/apps/install` | Install APK |
| GET | `/api/app-catalog` | Search F-Droid apps and categories |
| POST | `/api/devices/:serial/apps/install-url` | Download and install a direct APK URL |
| POST | `/api/devices/:serial/apps/install-catalog` | Install a compatible F-Droid app |
| GET | `/api/devices/:serial/apps/:pkg/permissions` | App permissions |
| GET | `/api/devices/:serial/apps/:pkg/apk` | Extract APK |
| GET | `/api/devices/:serial/files` | Browse files |
| POST | `/api/devices/:serial/files/upload` | Upload file to device |
| GET | `/api/devices/:serial/files/download` | Download file from device |
| GET | `/api/devices/:serial/ports` | List port forwards |
| POST | `/api/devices/:serial/input/text` | Send text input |
| POST | `/api/devices/:serial/input/tap` | Send tap event |
| GET | `/api/devices/:serial/settings/:ns` | List settings |
| PUT | `/api/devices/:serial/settings/:ns` | Update setting |
| POST | `/api/devices/:serial/intent` | Send intent |
| POST | `/api/devices/:serial/shell` | Execute command |
| GET | `/api/relay/status` | Relay session info (if active) |

Real-time events via Socket.IO namespaces: `/devices`, `/logcat`, `/shell`, `/screen`.

## Project Structure

```
adb-master/
├── server/src/
│   ├── services/        # ADB command services
│   ├── routes/          # Express route handlers
│   ├── middleware/       # device-guard, validate, sanitize
│   ├── validators/      # Zod request validators
│   ├── relay/           # Relay client for remote mode
│   ├── socket/          # Socket.IO handlers
│   ├── types/           # TypeScript interfaces
│   └── utils/           # Parsers, logger, command whitelist
├── client/src/
│   ├── pages/           # React page components
│   ├── components/      # Shared UI components
│   ├── api/             # Axios API functions
│   ├── socket/          # Socket.IO client connections
│   ├── store/           # Zustand state stores
│   ├── types/           # TypeScript interfaces (mirrors server)
│   └── i18n/            # en.json, ru.json translations
├── relay/src/
│   ├── relay-server.ts  # HTTP + WebSocket relay
│   ├── session-manager.ts
│   └── types.ts         # Tunnel protocol types
├── openapi.yaml         # API contract
└── package.json         # Monorepo root
```

## Security

- All ADB calls use `execFile` (not `exec`) — no shell injection possible
- Device serials validated: `/^[a-zA-Z0-9.:_-]+$/`
- Package names validated: `/^[a-zA-Z][a-zA-Z0-9_.]*$/`
- File paths reject `..` traversal
- Shell inputs sanitized — dangerous characters blocked (`;|`$(){}`)
- Dangerous commands blocked: `reboot`, `format`, `rm -rf /`, `dd`, `mkfs`
- Script uploads: max 64KB, line-by-line validation, 5min timeout
- Relay sessions use UUID tokens with separate agent secrets
- Optional password protection for remote sessions

## Tech Stack

**Server:** Express, Socket.IO, TypeScript, Zod, Winston, Multer, Sharp

**Client:** React 19, React Router 7, Vite, Axios, Socket.IO Client, Zustand, i18next, xterm.js

**Relay:** Express, ws (WebSocket), UUID

## Localization

UI is fully localized in English and Russian. All strings go through i18next.

To add a language:
1. Create `client/src/i18n/<lang>.json` (copy `en.json` as template)
2. Register it in `client/src/i18n/index.ts`
3. Add option to language selector in `Header.tsx`

## License

Licensed under the [ISC License](./LICENSE).
