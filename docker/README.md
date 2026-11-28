# Docker Deployment — ADB Master

## Quick Start (Linux with USB devices)

```bash
cd docker
docker compose up -d
```

Open `http://localhost:3000`. Android devices connected via USB will be detected automatically.

## macOS / Windows (Network ADB only)

Docker on macOS/Windows cannot access USB devices. Use network ADB instead:

1. On the Android device: enable **Wireless debugging** (Settings > Developer options)
2. Start the container:

```bash
cd docker
docker compose -f docker-compose.network.yml up -d
```

3. Connect to the device from inside the container:

```bash
docker compose -f docker-compose.network.yml exec app adb connect <device-ip>:5555
```

4. Open `http://localhost:3000`

## Access from another network

Use your own WireGuard connection, VPN, or Tunely setup to reach the app's
published port. Open the same app URL in the browser; API and WebSocket traffic
use that server automatically. A reverse proxy must forward `/api` and
`/socket.io`, including WebSocket upgrades.

Access control belongs at the VPN, firewall, or authenticated proxy layer. The
app has no login and provides ADB control to everyone who can reach it.

## Raspberry Pi Notes

The Docker image used (`node:20-alpine`) supports `linux/arm64`. On a Raspberry Pi 4/5 running a 64-bit OS, everything works out of the box.

If you encounter architecture issues, add `platform: linux/arm64` to the service definitions in the compose file.

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3000` | App port |
| `CORS_ORIGIN` | `*` | Allowed CORS origins |
| `ADB_PATH` | `adb` | Path to adb binary |
