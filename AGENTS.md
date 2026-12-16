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

## Universal link support (0.6.0)

`resolve()` runs a cascade, so no single extractor failure kills the request:

1. `probe_direct()` — Range request + content-type sniff; serves the file as-is (mp4/webm/mkv/mp3/images, `.m3u8` marked as manifest).
2. `extract()` — yt-dlp default extractors.
3. `extract(generic=True)` — `force_generic_extractor` for pages yt-dlp has no extractor for.
4. `sniff_page()` — og:video, twitter:player:stream, JSON-LD contentUrl, `<video>/<source>`, then known iframe embeds (`EMBED_HINT`).

HLS/DASH manifests go through `ffmpeg_remux()` (`-c copy`, `-t 900`, `+faststart`) before the yt-dlp fallback.
Errors are classified by `classify_error()` into `login`, `drm`, `geo`, `live`, `unsupported`; the UI maps each to an Arabic message in `errors` (app.js).

`EXTRACT_SLOTS` caps concurrent yt-dlp runs at 2 — the Render free tier has 512 MB RAM.
The UI propagates the server verdict: `remote()` in core.js stores `lastVerdict` and `resolve()` re-throws it when local fallbacks fail with a soft network error.

Deployed backend: https://az-downloader-api.onrender.com (Render blueprint `render.yaml`, service `az-downloader-api`).
GitHub repo is SHA-256, so GitHub Actions checkout fails there — workflows are disabled; Render builds on push instead.

## Watermark handling (0.6.1+)

`is_clean(fmt)` flags yt-dlp formats as watermarked when `format_note` contains `watermark`,
the id starts with `download`/`wm_`, or `preference <= -2` (yt-dlp's own signal for TikTok `download_addr`).
`pick_formats()` selects from the clean pool first, marks every option with `clean: true|false`,
and adds a watermarked H.264 alternative only when the clean pick is HEVC. The UI preselects the first clean
option (`cleanIndex`), tags each quality, and warns on the confirm sheet when no clean variant exists.

## APK signing (0.6.3+)

`android/key.properties` (gitignored) points at `android/az-release.jks` (alias `az`, 4096-bit RSA, valid to 2054).
`app/build.gradle.kts` loads it and enables v2+v3 signing; it falls back to the debug key only when the file is absent.
Backup copy lives in `/workspace/keys/`. Losing the keystore forces uninstall/reinstall for the next update,
because Android refuses same-package APKs signed with a different key.
APKs before 0.6.3 were debug-signed, so installing 0.6.3 over them requires uninstalling first.

## Gallery publishing (0.7.0+)

Downloads land in app-private storage (`/data/user/0/<pkg>/app_flutter/AZ`), invisible to the gallery.
After each completed task the Dart side calls `MethodChannel('az/media').save` with `{path,name,mime,kind}`;
`MainActivity.publish()` inserts into `MediaStore.Video/Images/Audio/Downloads` under `.../AZ Downloader`
(API 29+, `IS_PENDING` handshake) or copies to `getExternalStoragePublicDirectory()` and runs `MediaScannerConnection.scanFile` (API ≤28,
one-time `WRITE_EXTERNAL_STORAGE` request). Display names come from `AZ/.index.json`, written by `Transfers.enqueue`.
The private copy is kept for in-app playback/sharing, so a download uses twice its size on disk.

## 0.8.0: UI stability, share intake, statuses, YouTube blocking

- `app.js` paints progress in place: each job card carries `data-job="<id>"` and `renderProgress()` patches
  `style.width`/`textContent` instead of re-rendering the list. Never reintroduce full re-render per progress event.
- The bottom nav (`#nav`) and `#toast` are hidden while `html.kb` is set (visualViewport shrinks >120px),
  so the keyboard cannot push them over the form.
- `MainActivity` forwards `ACTION_SEND` `text/*` to the WebView via `MethodChannel('az/incoming')`; Dart pulls the
  URL from prefs (`take()`) and calls `window.azShared(url)`.
- WhatsApp statuses: `Transfers.statuses()` scans `Android/media/com.whatsapp{,.w4b}/WhatsApp/Media/.Statuses`
  and `Transfers.saveStatus()` publishes a copy through the same MediaStore path as downloads.
- yt-dlp only enables the `deno` JS runtime by default; without a runtime its `n`/`s` challenge solver
  silently drops formats ("Signature solving failed"). The Dockerfile installs deno and `requirements.txt`
  asks for `yt-dlp[default]` (the `yt_dlp_ejs` solver scripts); `base_opts()` passes `js_runtimes`.
  Dropping either halves the available formats, so keep all three pieces.
- YouTube: YouTube blocks datacenter IPs (Render included) for every player client, so `YT_COOKIES`
  (cookie jar text) or `YT_PROXY` must be set on the host; `server/cookies.txt` is the file fallback.
  `YOUTUBE_CLIENTS` is tried in order by one `yt-dlp` call, so a blocked IP still yields `{"error": "youtube"}`.

## 0.9.0: production pass (dedupe + one visual rhythm)

- Navigation is five tabs only (`sections = [5, 13, 10, 14, 25]`): home, browser, downloads,
  library, more. Removed pages stay out of the router; `title()` returns "" for unknown indices,
  so a stale deep link degrades to an empty heading instead of `undefined`.
- The header bell is a shortcut to downloads, pre-filtered to failed jobs; `badge()` on the
  downloads tab shows the failed/running count (`.dot`, `.dot.bad`).
- Settings is a single merged page (appearance, downloads, storage); permission/legal info lives on
  About. Do not add a second settings route.
- `row()` renders a chevron only for `a === "nav"`; action rows (toggle, sheet, share) stay chevron-free.
- Section labels are `<h2>` inside `.section` (label + optional trailing control) or standalone;
  link-button groups use `.actions` so they sit together instead of being pushed to both edges.
- `state.notices` was write-only after the notifications page was removed; the in-app notification
  toggle now raises a toast from `finishJob()`.

## 0.9.1: statuses tab + verdict card

- `sections = [5, 13, 10, 28, 25]` — WhatsApp statuses (page 28) took the library slot in the bottom
  bar; library is reachable from More (`row("Library", …, "nav", 14)`). `navLabels[28]` keeps the tab
  label short ("الحالات") while the page heading stays "حالات واتساب".
- The statuses page answers one question before anything else: can it save right now? `statusBanner()`
  renders one of five verdicts (web-only, permission missing, reading, WhatsApp not found, found but
  empty, ready with a count). Never drop the verdict — it is the only signal a user gets.
- `MethodChannel('az/media')` gained `statusInfo`, which returns `{access, sources:[{app,count}]}`
  from `MainActivity.statusInfo()`. `statuses()` alone cannot tell "WhatsApp absent" from "no statuses
  today"; keep both calls in `loadStatuses()` (info first, then the list) and swallow info failures.
- `.wbar` (save selected / save all) is fixed above the bottom nav:
  `bottom: calc(max(7px, env(safe-area-inset-bottom)) + 78px)`. `.wgrid` reserves 160px so the last row
  never hides behind the bar.
- Verdict modifiers are namespaced (`is-ok`, `is-warn`, `is-bad`, `is-info`) because the global
  `.warn { color: var(--red) }` utility would otherwise repaint the whole card.

## 0.9.2: live statuses + folder diagnostics

- `statusInfo` also returns `dirs` (`path`, `exists`, `readable`, `count` per candidate) and `watching`, so the page can name the folder it looked at instead of guessing.
- `MainActivity` keeps `FileObserver`s on every `.Statuses` dir plus its `Media` parent. Any change calls `media.invokeMethod("statusesChanged")` (debounced 700 ms); Dart forwards it as `js('azStatusesChanged')`.
- `loadStatuses(quiet)` is the single entry point: quiet reloads keep the grid, skip `render()` unless the `path:time` signature changes, and prune `statusPicked` to paths that still exist. Manual refresh reuses it with `quiet` unset.
- `switchTo(28)` starts `pollStatuses()` — a 3 s interval (`unref`'d for Node tests) that covers devices where `FileObserver` stays silent. `window.azResume` refreshes when the app returns from WhatsApp or the All-files-access screen.
- Status dirs are discovered by scanning `Android/media/<pkg>/<app>/Media/.Statuses` on every volume under `/storage` (primary + SD card), with the known WhatsApp / Business / legacy paths as fallback.
- Empty states show the three steps plus "المجلدات التي نفحصها"; the ready state stays clean and only carries the "مباشر" badge.

## 0.9.3: permission hardening

- `openAllFiles()` returns `false` when neither settings intent resolves, and JS toasts the manual path (`Settings → Apps → AZ Downloader`) instead of pretending it worked.
- `onRequestPermissionsResult` now reacts to `REQUEST_READ` (API ≤ 29) by firing `notifyStatuses()`, so the page reloads the moment the dialog is answered.
- `statusInfo` reports `sdk` and `mode` (`allfiles` ≥ API 30, `storage` below); the diagnostics block prints them next to the folder list, and each folder is labelled found / unreadable / N files.

## 0.9.4: downloads that finish, and a cheap status poll

- Android 14+ refuses a `dataSync` foreground service unless the app declares the permission and the
  service type. The manifest now carries `FOREGROUND_SERVICE_DATA_SYNC`, `RUN_USER_INITIATED_JOBS` and
  `POST_NOTIFICATIONS`, plus `<service android:name="androidx.work.impl.foreground.SystemForegroundService"
  android:foregroundServiceType="dataSync" tools:node="merge" />`. Without these every background_downloader
  task died with a SecurityException, which reads as "the download is broken".
- `MainActivity.onResume` asks for `POST_NOTIFICATIONS` once on API 33+.
- `FileDownloader().configure` raises `requestTimeout`/`resourceTimeout` to 15 min and runs files over
  8 MB in the foreground service, so a long proxy transfer is not killed at the 3 min default.
- `TaskStatus.complete` is verified before publishing: `intact()` rejects an empty file, a size that
  misses the expected length by more than 2%, and anything that starts with `<!doctype`/`<html`/`<?xml`
  (a proxy error page saved as media). Broken files are deleted so a retry re-downloads.
- `publish()` copies on a worker thread and answers on the UI thread; a 200 MB copy no longer freezes the UI.
- Thumbnails are cached by `path@mtime@size` and only the newest 40 files get one, so repeated scans are
  cheap. `statusInfo` returns `total` and `newest`; `loadStatuses(quiet)` skips the expensive `statuses`
  call when both are unchanged — the 3 s poll now costs two directory listings.
- Status discovery walks up to two levels below `Android/media/<pkg>/<app>` and accepts `.Statuses` or
  `Statuses`, so renamed or nested folders are found instead of silently missing.
- `azProgress` treats `complete` without a saved URI as a failure instead of a silent success.
- The statuses diagnostics block ends with «انسخ تقرير الفحص», which puts the whole scan report on the
  clipboard through the new `copy` op — the fastest way to debug a device we cannot see.
- `AZ.warm()` pings `/api/health` at boot and on resume, so the free-tier server is awake before the
  first analysis instead of adding 30-60 s to it.
- Defaults: `parallel` 3, `retries` 2.

## 0.9.5: audit fixes

- `/api/stream` no longer answers `206` when the upstream ignored the `Range` header (it returned the
  full body under a partial status, which corrupts resumed downloads), and it sends `Connection: close`
  when the upstream has no `Content-Length` instead of leaving the client waiting on a keep-alive socket.
- `TOKENS` / `RESOLVED` / `LOCKS` are capped at 1500 entries (`trim_memory`) so a long-lived free
  instance does not grow without bound.
- A download that fails `intact()` also drops its database record, otherwise `restore()` reports a
  deleted file as complete after a restart.
- `test/widget_test.dart` was the Flutter counter template (`MyApp` does not exist) and `flutter test`
  could not run; it now covers `webUri` and the extension→kind map. `test/transfers_test.dart` counted
  the hidden `.index.json` as a duplicate media file; it now ignores dotfiles, matching `restore()`.
- `flutter_lints` is declared, `web` is declared, `curly_braces_in_flow_control_structures` is off, so
  `flutter analyze` is clean.

## 0.9.6: statuses on Android 10 (scoped storage)

Report from a real device:

    AZ 0.9.5 · Android 29 · storage · access=yes · watching=yes
    whatsapp: .../Android/media/com.whatsapp/WhatsApp/Media/.Statuses · exists=true · readable=false · files=0

- The folder exists, the permission is granted, and `listFiles()` still returns null. With `targetSdk`
  36 on Android 10 the app runs in scoped storage, so it cannot list another app's directory under
  `Android/media`; `MANAGE_EXTERNAL_STORAGE` does not exist before API 30 and
  `requestLegacyExternalStorage` is ignored for `targetSdk >= 30`. There is no filesystem path to
  `.Statuses` on API 29. Do not "fix" this with a manifest flag.
- The only route is SAF: `statusPick` opens `ACTION_OPEN_DOCUMENT_TREE`, keeps the grant with
  `takePersistableUriPermission` in `az.incoming`/`statusTree`, and every later read goes through
  `DocumentsContract`. This also covers Android 11+ devices that refuse all-files access.
- The picker hides dot-folders, so `treeDirs()` searches up to six levels below the chosen tree (300
  node budget, `Android/data` and `Android/obb` skipped) for `.Statuses`/`Statuses`, and falls back to
  the tree itself when it holds media files. Picking the storage root therefore works.
- `statusInfo.readable` is now `dir.listFiles() != null` — `canRead()` returns true on a folder the
  process is not allowed to list, which is exactly the trap that produced "found but empty".
- The statuses page gained a "blind" verdict: when every automatic folder is unreadable and the list is
  empty it explains scoped storage and offers `statusFolder`. `statusFolder` must stay distinct from
  `statusPick`, which is the per-thumbnail selection toggle.
- SAF rows carry `app: "manual"` and `path: content://…`; `saveStatus` stages content URIs in
  `cacheDir` before `deliver()` and deletes the copy afterwards, and the temp file is checked for zero
  length before publishing.

## 0.9.7: the remaining audit gaps

- **Double storage.** A finished task lived twice: `app_flutter/AZ/<id>.<ext>` and the gallery copy.
  The index (`AZ/.index.json`) now stores `{"name":…, "saved":"content://…"}` per task and still reads
  the plain-string values written before 0.9.7. `release()` deletes the private copy only when a
  gallery URI exists, `releaseSaved()` sweeps them all, and the `saveSpace` pref (sent from JS at boot
  and on toggle) makes it automatic after a publish.
  Playback must not break: `restore()` re-lists released items from the index, `play` falls back to
  `VideoPlayerController.contentUri` for video and the system viewer for images, and `share` falls
  back to the `shareUri` channel op. `delete` also drops the index entry.
- **Empty files.** `publish()` refuses a zero-length source, so a truncated download cannot land in the
  gallery as a valid file.
- **Tokens.** `TOKENS[digest]` is now `(created, entry)` with `TOKEN_TTL` (6 h); `token_entry()` evicts
  on read. Any new reader must go through `token_entry`, not `TOKENS`.
- **CORS.** `cors()` reflects `Origin` only for the app's own hosts (same host, localhost, github.io,
  all-hands.dev, `null` for the file:// shell) and answers `null` otherwise. `*.github.io.evil.com`
  must stay refused — the suffix check uses `host == suffix or host.endswith("." + suffix)`.
- **CI.** The workflow runs analyze + tests before building and names the artifact
  `…-debug-signed`, because no release keystore exists in Actions.
- `tests/requirements.txt` pins Playwright for `tests/check.py`, which still cannot run here.

## 0.9.8: the statuses tab is gone

Saving WhatsApp statuses was removed at the user's request — code, UI and permissions.
- JS: `statusesPage`, `statusBanner`, `statusDirsBlock`, `pollStatuses`, `loadStatuses`,
  `saveStatuses`, `state.statuses`, `statusPicked`, the `status*` action cases, page 28 and the
  fifth tab are deleted; `sections` is `[5, 13, 10, 25]` and the nav renders `title(n)` directly.
- Dart: `statuses`, `statusInfo`, `saveStatus`, `requestAllFiles`, `pickStatusFolder` and the
  `statusesChanged` handler are gone. `view`, `shareUri`, `copy` and `save` remain — the download
  flow depends on them.
- Kotlin: every FileObserver, SAF tree walk, MediaStore status scan, thumbnail encoder and
  `allFiles`/`statusPick` op is removed; `hasStorageAccess` went with them because `save()` only
  needs `needsLegacyPermission()` (pre-Q). `startStatusWatch`/`stopStatusWatch` calls in
  `onResume`/`onDestroy` and the `REQUEST_READ` branch were removed too — leaving either behind
  breaks `compileReleaseKotlin`.
- Manifest: `MANAGE_EXTERNAL_STORAGE` and `READ_EXTERNAL_STORAGE` deleted. Only
  `WRITE_EXTERNAL_STORAGE` (maxSdk 28) stays, for pre-Q saves.
- Tests: `logic.cjs` renders 27 pages (54 compositions) and asserts the tab and page 28 are gone.
- Trimming `MainActivity.kt` with line ranges needs care: the file ends
  `<uses-permission …/></manifest>` on one line, so a `sed` delete can swallow the closing tag.

### Push blocker (2026-12-11)

`$GITHUB_TOKEN` in this environment is a GitHub App user token (`ghu_`) with read-only
access: `git push` returns 403 and `POST /git/blobs` returns "Resource not accessible by
integration". The classic PAT that used to sit in the remote URL no longer works. Build and
commit locally; the user must push or supply a token with `repo`/contents-write.

### Download triage (2026-12-12)

`/api/resolve` + `/api/stream` were verified healthy from the sandbox: YouTube, Shorts,
TikTok, Facebook and X resolve and stream without cookies (real MP4 bytes, Range works).
Instagram, Facebook and TikTok were re-tested with real links and all download without
cookies (see the verification table below). An earlier note here claimed Instagram needed
login: that came from testing a dead shortcode, not from a real restriction.

Real defect found and fixed: `HEAD /api/stream` reported `Content-Length: 0` whenever the
format carried no filesize (every YouTube DASH video, and most TikTok formats). A client
that trusts HEAD sees an empty file. `entry_size()` now asks the upstream for the total via
`Range: bytes=0-0` and caches it on the entry; when the length truly cannot be known the
header is omitted instead of claiming zero.

If a user reports a broken download, ask for the link and the exact Arabic message on
page 27 — the codes (`youtube`, `login`, `geo`, `drm`, `live`, `unsupported`, `network`)
identify the cause immediately.

### Public-player fallback (2026-12-16)

Sites that answer "login required" to the plain watch URL often still serve the same video
through their public player or embed page. `public_variant()` rewrites the URL and the normal
extractor runs again:

- `vimeo.com/<id>` → `player.vimeo.com/video/<id>` (verified: 720/540/360/270 resolve, title
  and thumb come through). Before this, Vimeo returned 422 `login`.
- `instagram.com/{p,reel,tv}/<code>` → `instagram.com/p/<code>/embed/captioned/`, then
  `sniff_page` picks `video_url` out of the embed JSON. Works only where the network is not
  blocked; from datacenter IPs Instagram answers with an empty body.

`pick_formats` now drops formats flagged `has_drm`; Vimeo's HLS for staff picks is AES
encrypted, so those videos correctly end as `drm` instead of a broken download.

`YT_PROXY` used to reach yt-dlp only. All outbound requests (`fetch_page`, `probe_direct`,
`entry_size`, `upstream`) now go through `opener()`, so one proxy setting covers the whole
resolver — that is the only way to reach Reddit/Instagram/Snapchat from a datacenter IP.

Verified end to end locally with ffmpeg present: YouTube 240p download = 5,693,553 bytes,
valid MP4 with both a video and an audio stream; TikTok 2,953,029 bytes; Vimeo resolves.

### Verified download matrix (2026-12-16, no cookies)

| Source | Resolve | Bytes | Video | Audio |
|---|---|---|---|---|
| Instagram reel `DelvqtyyXy9` | 1s | 10,826,664 | yes | yes |
| Instagram reel `Dft9iuNq8VQ` | 1s | 10,354,480 | yes | yes |
| Facebook `watch/?v=10153231379946729` | 1s | 5,388,007 | yes | yes |
| TikTok `@scout2015/6718335390845095173` | 2s | 2,953,029 | yes | yes |
| YouTube 240p (DASH merge) | 3s | 5,693,553 | yes | yes |
| Vimeo `76979871` | 2s | resolves 720/540/360/270 | — | — |

Every file was decoded with ffmpeg to confirm both streams exist. Reddit (403 on all
anonymous routes) and Snapchat remain blocked from datacenter IPs; the fix there is a
proxy, which `YT_PROXY` now applies to every outbound request.

The Instagram API fallback (`instagram_media`) only runs after yt-dlp fails, so it costs
nothing on the happy path and rescues networks where IG answers `require_login` to yt-dlp.

### 0.9.9: progress updates no longer rebuild the screen (2026-12-16)

Symptom reported: the app shook and flickered while a video downloaded.

Cause: `azProgress` fell back to `changed()` whenever `paint()` could not find the bar
element. `changed()` calls `render()`, which replaces `#app.innerHTML`, and `.page` carried
`animation: enter` — so every progress event rebuilt the whole screen, reloaded every
thumbnail and replayed a fade/slide animation. Visible on the library and file-detail pages,
which show no progress bar at all.

Fix:
- a progress tick only paints the bar (`paint`), never renders; when the bar is absent it
  schedules one refresh, throttled to 500 ms, and only on pages 10 and 11.
- `render(keep)` restores the scroll offset and skips the entrance animation for in-place
  refreshes; navigation still animates.
- `.bar i` gets a 0.3 s width transition, and the percent/speed cells reserve width so the
  row does not jiggle.

`tests/logic.cjs` now asserts that a progress tick leaves `#app.innerHTML` untouched, that
the bar reaches 42%, and that only navigation adds the `enter` class.

Version 0.9.9 (versionCode 21). Built with `/workspace/flutter-sdk/flutter` and
`/workspace/tools/android-sdk`, signed by `android/az-release.jks`.

## 0.9.10
- Manifests and merged picks are built by yt-dlp; ffmpeg_remux is only a fallback.
  Remuxing a DASH manifest kept only the video track, which is where the silent
  videos came from.
- Progressive and silent variants are both offered, and the muxed one wins a height
  tie, so a download never loses its audio.
- HLS/DASH variants are deprioritised when the site exposes a plain https stream, and
  every option reports `prepare` so the app shows "يُجهّز" instead of a stuck 0%.
- Cached media under 1 KB is deleted instead of served; a failed fetch used to leave a
  tiny file that every later request happily returned.
