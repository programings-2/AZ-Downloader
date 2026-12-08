#!/usr/bin/env python3
"""AZ Downloader resolver: static files + yt-dlp extraction + media delivery.

/api/resolve?url=<page>   -> {"items": [...]} with signed /api/stream links
/api/stream?t=<token>&n=  -> streams the media (direct proxy, else yt-dlp fetch)
/api/img?t=<token>        -> thumbnails
"""
import hashlib
import http.server
import json
import mimetypes
import os
import re
import socketserver
import sys
import threading
import time
import urllib.parse
import urllib.request

import yt_dlp

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE_DIR = "/tmp/azdl"
TOKENS = {}
RESOLVED = {}
LOCKS = {}
GUARD = threading.Lock()
TTL = 900
FILE_TTL = 3600
UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Mobile Safari/537.36"
VIDEO_EXT = {"mp4", "webm", "mov", "mkv"}
IMAGE_EXT = {"jpg", "jpeg", "png", "webp", "gif"}
AUDIO_EXT = {"m4a", "mp3", "ogg", "wav", "opus", "aac"}
COOKIE_ATTRS = {"domain", "path", "secure", "expires", "httponly", "samesite", "max-age"}
COOKIES = os.path.join(ROOT, "server", "cookies.txt")


def base_opts():
    opts = {}
    if os.path.exists(COOKIES):
        opts["cookiefile"] = COOKIES
    return opts


def token_for(entry):
    key = entry.get("url") or f"{entry.get('page', '')}|{entry.get('format_id', '')}"
    digest = hashlib.sha256(key.encode()).hexdigest()[:24]
    with GUARD:
        TOKENS[digest] = entry
    return digest


def signed(path, entry, name):
    query = urllib.parse.urlencode({"t": token_for(entry), "n": name})
    return f"{path}?{query}"


def clean_cookie(raw):
    parts = []
    for chunk in (raw or "").split(";"):
        chunk = chunk.strip()
        if not chunk or chunk.split("=")[0].strip().lower() in COOKIE_ATTRS:
            continue
        parts.append(chunk)
    return "; ".join(parts)


def format_headers(fmt, page):
    headers = {
        key: value
        for key, value in (fmt.get("http_headers") or {}).items()
        if value and key.lower() not in {"range", "accept-encoding", "host"}
    }
    headers.setdefault("Referer", page)
    cookies = fmt.get("cookies")
    if isinstance(cookies, str):
        cookies = clean_cookie(cookies)
        if cookies:
            headers["Cookie"] = cookies
    elif isinstance(cookies, list):
        joined = "; ".join(
            f"{c['name']}={c['value']}"
            for c in cookies
            if isinstance(c, dict) and c.get("name")
        )
        if joined:
            headers["Cookie"] = joined
    return headers


def codec_rank(fmt):
    codec = (fmt.get("vcodec") or "").lower()
    if codec.startswith(("h264", "avc")):
        return 0
    if codec.startswith(("vp9", "vp09", "vp8")):
        return 1
    if codec.startswith(("h265", "hevc", "bytevc1")):
        return 2
    if codec.startswith(("av01", "av1")):
        return 3
    return 1


def guess_height(fmt, info):
    height = int(fmt.get("height") or info.get("height") or 0)
    if height:
        return height
    label = f"{fmt.get('format_id') or ''} {fmt.get('format_note') or ''}".lower()
    for token in ("2160", "1440", "1080", "720", "480", "360", "240"):
        if token in label:
            return int(token)
    if "hd" in label:
        return 720
    if "sd" in label:
        return 360
    return 0


def pick_formats(info, name, page):
    formats = info.get("formats") or []
    usable = lambda f: bool(
        f.get("url") or f.get("manifest_url") or f.get("fragments")
    )
    is_video = lambda f: (f.get("vcodec") != "none") and (
        (f.get("ext") or "").lower() in VIDEO_EXT
    )
    progressive = [
        f for f in formats if is_video(f) and f.get("acodec") != "none" and usable(f)
    ]
    pool = progressive or [f for f in formats if is_video(f) and usable(f)]
    compatible = [f for f in pool if codec_rank(f) == 0]
    pool = compatible or pool
    best = {}
    for fmt in pool:
        height = guess_height(fmt, info)
        current = best.get(height)
        if current is None:
            best[height] = fmt
        elif (codec_rank(fmt), -(fmt.get("tbr") or 0)) < (
            codec_rank(current),
            -(current.get("tbr") or 0),
        ):
            best[height] = fmt
    options = []
    for height in sorted(best, reverse=True)[:5]:
        fmt = best[height]
        ext = (fmt.get("ext") or "mp4").lower()
        merge = fmt.get("acodec") == "none"
        entry = {
            "url": fmt.get("url") or "",
            "headers": format_headers(fmt, page),
            "page": page,
            "format_id": fmt.get("format_id"),
            "format_selector": (
                f"{fmt['format_id']}+bestaudio/{fmt['format_id']}" if merge else None
            ),
            "merge": merge,
            "protocol": fmt.get("protocol") or "",
            "ext": "mp4" if merge else ext,
            "size": int(fmt.get("filesize") or fmt.get("filesize_approx") or 0),
        }
        options.append(
            {
                "url": signed("/api/stream", entry, f"{name}.{entry['ext']}"),
                "ext": "mp4" if ext == "mkv" else entry["ext"],
                "height": height,
                "kind": "video",
                "size": entry["size"],
                "clean": None,
            }
        )
    audio = [
        f
        for f in formats
        if f.get("vcodec") == "none"
        and f.get("acodec") != "none"
        and (f.get("ext") or "").lower() in AUDIO_EXT
        and usable(f)
    ]
    if audio:
        fmt = max(audio, key=lambda f: (f.get("abr") or 0))
        ext = (fmt.get("ext") or "m4a").lower()
        entry = {
            "url": fmt.get("url") or "",
            "headers": format_headers(fmt, page),
            "page": page,
            "format_id": fmt.get("format_id"),
            "format_selector": None,
            "merge": False,
            "protocol": fmt.get("protocol") or "",
            "ext": "m4a" if ext in {"m4a", "aac"} else ext,
            "size": int(fmt.get("filesize") or fmt.get("filesize_approx") or 0),
        }
        options.append(
            {
                "url": signed("/api/stream", entry, f"{name}.{entry['ext']}"),
                "ext": entry["ext"],
                "height": 0,
                "kind": "audio",
                "size": entry["size"],
                "clean": None,
            }
        )
    return options


def item_from(info, name, page):
    ext = (info.get("ext") or "").lower()
    art = info.get("thumbnail")
    if art:
        art = signed("/api/img", {"url": art, "headers": {"Referer": page}}, "thumb.jpg")
    item = {
        "title": (info.get("title") or name or "media")[:160],
        "source": info.get("extractor_key") or info.get("extractor") or "web",
        "art": art,
        "duration": int(info.get("duration") or 0),
        "options": pick_formats(info, name, page),
    }
    if not item["options"] and info.get("url") and ext in IMAGE_EXT:
        item["options"] = [
            {
                "url": signed(
                    "/api/stream",
                    {"url": info["url"], "headers": {"Referer": page}, "ext": ext},
                    f"{name}.{ext}",
                ),
                "ext": "jpg" if ext == "jpeg" else ext,
                "height": 0,
                "kind": "image",
                "size": 0,
                "clean": None,
            }
        ]
    return item


def resolve(raw):
    now = time.time()
    cached = RESOLVED.get(raw)
    if cached and now - cached[0] < TTL:
        return cached[1]
    opts = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "noplaylist": False,
        "socket_timeout": 20,
        "retries": 2,
        "nocheckcertificate": True,
    }
    opts.update(base_opts())
    with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(raw, download=False)
    items = []
    if info.get("entries"):
        for index, entry in enumerate(info["entries"]):
            if not entry or entry.get("_type") == "url":
                continue
            item = item_from(entry, f"az-{index + 1}", raw)
            if item["options"]:
                items.append(item)
            if len(items) >= 12:
                break
    else:
        item = item_from(info, "az-media", raw)
        if item["options"]:
            items.append(item)
    if not items:
        raise ValueError("unsupported")
    RESOLVED[raw] = (now, items)
    return items


def prune():
    os.makedirs(CACHE_DIR, exist_ok=True)
    now = time.time()
    for name in os.listdir(CACHE_DIR):
        path = os.path.join(CACHE_DIR, name)
        try:
            if now - os.path.getmtime(path) > FILE_TTL:
                os.remove(path)
        except OSError:
            pass


def local_file(entry):
    key = hashlib.sha256(
        (entry["url"] + str(entry.get("format_id", ""))).encode()
    ).hexdigest()[:24]
    path = os.path.join(CACHE_DIR, f"{key}.{(entry.get('ext') or 'mp4')}")
    lock = LOCKS.setdefault(key, threading.Lock())
    with lock:
        if os.path.exists(path) and os.path.getsize(path) > 0:
            return path
        prune()
        opts = {
            "quiet": True,
            "no_warnings": True,
            "noprogress": True,
            "nocheckcertificate": True,
            "socket_timeout": 30,
            "outtmpl": path + ".%(ext)s",
            "overwrites": True,
        }
        opts.update(base_opts())
        selector = entry.get("format_selector") or entry.get("format_id")
        if selector:
            opts["format"] = selector
        if entry.get("merge"):
            opts["merge_output_format"] = "mp4"
        with yt_dlp.YoutubeDL(opts) as ydl:
            ydl.download([entry["page"]])
        if not os.path.exists(path):
            prefix = os.path.basename(path).rsplit(".", 1)[0]
            found = [
                os.path.join(CACHE_DIR, n)
                for n in os.listdir(CACHE_DIR)
                if n.startswith(prefix + ".")
            ]
            if not found:
                raise ValueError("download failed")
            os.replace(found[0], path)
        return path


def upstream(url, extra=None):
    headers = {"User-Agent": UA, "Accept": "*/*"}
    if extra:
        headers.update(extra)
    req = urllib.request.Request(url, headers=headers)
    return urllib.request.urlopen(req, timeout=30)


class Handler(http.server.SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def log_message(self, fmt, *args):
        sys.stderr.write("%s %s\n" % (self.log_date_time_string(), fmt % args))

    def cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header(
            "Access-Control-Expose-Headers",
            "Content-Length, Content-Range, Accept-Ranges",
        )

    def send_json(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.cors()
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_HEAD(self):
        self.route(head=True)

    def do_GET(self):
        self.route(head=False)

    def route(self, head):
        parsed = urllib.parse.urlparse(self.path)
        query = urllib.parse.parse_qs(parsed.query)
        if parsed.path == "/api/health":
            return self.send_json(200, {"ok": True, "ytdlp": yt_dlp.version.__version__})
        if parsed.path == "/api/resolve":
            raw = (query.get("url") or [""])[0].strip()
            if not re.match(r"^https://", raw):
                return self.send_json(400, {"error": "invalid"})
            try:
                return self.send_json(200, {"items": resolve(raw)})
            except yt_dlp.utils.DownloadError as exc:
                text = str(exc).lower()
                code = (
                    "private"
                    if ("login" in text or "private" in text or "sign in" in text)
                    else "unsupported"
                )
                return self.send_json(422, {"error": code})
            except Exception:
                return self.send_json(422, {"error": "unsupported"})
        if parsed.path in ("/api/stream", "/api/img"):
            entry = TOKENS.get((query.get("t") or [""])[0])
            if not entry:
                return self.send_json(404, {"error": "invalid"})
            name = (query.get("n") or [""])[0]
            return self.media(entry, head, name)
        if parsed.path == "/":
            self.send_response(302)
            self.send_header("Location", "/assets/ui/index.html")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        return super().do_GET() if not head else super().do_HEAD()

    def media(self, entry, head, name):
        ext = (entry.get("ext") or "").split(".")[-1] or "mp4"
        ctype = (
            mimetypes.guess_type(name or f"file.{ext}")[0]
            or "application/octet-stream"
        )
        rng = self.headers.get("Range")
        if head:
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(entry.get("size") or 0))
            self.send_header("Accept-Ranges", "bytes")
            self.cors()
            self.end_headers()
            return
        protocol = entry.get("protocol") or ""
        manifest = "m3u8" in protocol or "dash" in protocol
        if entry.get("url") and not entry.get("merge") and not manifest:
            try:
                return self.stream_remote(entry, rng, ctype)
            except Exception:
                pass
        try:
            path = local_file(entry)
        except Exception:
            return self.send_json(502, {"error": "network"})
        self.stream_local(path, rng, ctype)

    def stream_remote(self, entry, rng, ctype):
        extra = dict(entry.get("headers") or {})
        if rng:
            extra["Range"] = rng
        up = upstream(entry["url"], extra)
        head_bytes = up.read(65536)
        if not head_bytes or head_bytes.startswith(b"#EXTM3U"):
            up.close()
            raise ValueError("manifest")
        self.send_response(206 if rng and up.status == 200 else up.status)
        self.send_header("Content-Type", up.headers.get("Content-Type") or ctype)
        for header in ("Content-Length", "Content-Range"):
            if up.headers.get(header):
                self.send_header(header, up.headers[header])
        self.send_header("Accept-Ranges", "bytes")
        self.cors()
        self.end_headers()
        try:
            self.wfile.write(head_bytes)
            while True:
                chunk = up.read(262144)
                if not chunk:
                    break
                self.wfile.write(chunk)
        finally:
            up.close()

    def stream_local(self, path, rng, ctype):
        size = os.path.getsize(path)
        start, end = 0, size - 1
        status = 200
        if rng and rng.startswith("bytes="):
            span = rng[6:].split(",")[0].split("-")
            try:
                if span[0]:
                    start = int(span[0])
                if len(span) > 1 and span[1]:
                    end = int(span[1])
            except ValueError:
                start, end = 0, size - 1
            end = min(end, size - 1)
            if start > end:
                start = 0
            status = 206
        length = end - start + 1
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(length))
        self.send_header("Accept-Ranges", "bytes")
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.cors()
        self.end_headers()
        with open(path, "rb") as handle:
            handle.seek(start)
            left = length
            while left > 0:
                chunk = handle.read(min(262144, left))
                if not chunk:
                    break
                self.wfile.write(chunk)
                left -= len(chunk)


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


if __name__ == "__main__":
    os.makedirs(CACHE_DIR, exist_ok=True)
    port = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get("PORT", 12000))
    print(
        f"serving {ROOT} on :{port} with yt-dlp {yt_dlp.version.__version__}",
        flush=True,
    )
    Server(("0.0.0.0", port), Handler).serve_forever()
