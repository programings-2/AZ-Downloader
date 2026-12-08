# AZ Downloader PRO

Arabic-first media download manager. The Flutter app is a shell around the web UI in `assets/ui/`
(bridge protocol: JS calls `AZHost.postMessage(json)`, host replies through `azReply`/`azProgress`).

## Targets
- Android/iOS: `lib/main.dart` (WebView + `background_downloader` + `dart:io`).
- Web: `lib/main_web.dart` (iframe + `package:web` bridge; no native plugins).

## Commands
- Flutter SDK used here: 3.50.2 at `/workspace/flutter-sdk/flutter/bin`.
- Mobile: `flutter build apk` / `flutter run`.
- Web: `flutter build web -t lib/main_web.dart --release` then serve `build/web`.
- Web assets load from `assets/assets/ui/...`; the iframe entry is `assets/ui/index_web.html`
  (same UI plus `assets/ui/host-web.js` shim).

## Web limitations
- Files live in memory for the session; `restore` only reports current-session files.
- Remote downloads depend on the origin sending CORS headers.
- WebView browsing is replaced by an iframe page with manual link capture.

## Android APK
- Toolchain: JDK 21 (`/usr/lib/jvm/java-21-openjdk-amd64`), Android SDK at `/opt/android-sdk`
  (platform 36, build-tools 36.0.0, CMake 3.22.1), Flutter 3.50.2.
- Build: `flutter build apk --release` → `build/app/outputs/flutter-apk/app-release.apk`
  (signed with the debug key by default; package `com.azstudio.az_downloader_pro`, minSdk 24).
- Published copy: `download/az-downloader-pro-0.1.0.apk` (served by the static server on :12000).

## Extraction backend (yt-dlp)
- `server/api.py` runs on :12000 and serves the project root plus:
  - `GET /api/health` -> `{ok, ytdlp}`
  - `GET /api/resolve?url=` -> curated options (progressive mp4 first, merged `+bestaudio` when needed, best audio)
  - `GET /api/stream?t=&n=` -> direct proxy with replayed yt-dlp headers; falls back to a server-side yt-dlp fetch (handles HLS/DASH and 403 CDNs); supports Range
  - `GET /api/img?t=` -> thumbnails
- Media URLs are never exposed to the client: each option carries a sha256 token (`TOKENS` map), so the proxy cannot be used as an open SSRF relay.
- Requires `yt-dlp` (pip) and `ffmpeg` (merge). Optional `server/cookies.txt` unlocks login-gated sites (Instagram, YouTube PO tokens).
- The UI (`assets/ui/core.js`) calls the backend before its local resolvers; `AZ_SERVER` is the default base, `localStorage["az-server"]` overrides it.
- Verified working from this host: TikTok, X/Twitter, Facebook, YouTube extraction (YouTube media downloads are 403 from datacenter IPs without cookies), plus the existing PeerTube/Mastodon/direct paths.

## Downloads screen (v0.4.0)
- `downloads()` in `assets/ui/app.js` renders: stat tiles (done/active/queued/failed),
  storage total, search (`jobSearch`), counted filter chips (`jobMatch`), sort chips
  (`jobSort`: new/old/size) and grouped sections (in progress / completed / failed).
- `jobCard()` shows a thumbnail with a quality badge, source · size · duration · relative
  time, inline progress for active jobs, and per-item actions (play, share, retry, delete).
- Bulk actions: `clearDone` (deletes files then records) and `retryFailed` (re-queues).
- Styles for this screen live at the end of `assets/ui/style.css` (`.stats`, `.jcard`,
  `.jthumb`, `.pill`, `.grouphead`).
