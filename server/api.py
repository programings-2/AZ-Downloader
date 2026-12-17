#!/usr/bin/env python3
"""AZ Downloader resolver: static files + yt-dlp extraction + media delivery.

/api/resolve?url=<page>   -> {"items": [...]} with signed /api/stream links
/api/stream?t=<token>&n=  -> streams the media (direct proxy, else yt-dlp fetch)
/api/img?t=<token>        -> thumbnails
"""
import concurrent.futures
import hashlib
import http.server
import base64
import json
import mimetypes
import os
import re
import shutil
import socketserver
import subprocess
import sys
import tempfile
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
MEDIA_EXT = {
    "mp4", "webm", "mkv", "mov", "m4v", "ts", "m3u8", "mpd",
    "mp3", "m4a", "aac", "ogg", "oga", "flac", "wav", "opus",
    "jpg", "jpeg", "png", "webp", "gif", "avif",
}
CTYPE_EXT = {
    "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov",
    "video/x-matroska": "mkv", "video/mp2t": "ts",
    "application/vnd.apple.mpegurl": "m3u8", "application/x-mpegurl": "m3u8",
    "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/aac": "aac",
    "audio/ogg": "ogg", "audio/wav": "wav", "audio/x-wav": "wav",
    "audio/flac": "flac", "image/jpeg": "jpg", "image/png": "png",
    "image/webp": "webp", "image/gif": "gif", "image/avif": "avif",
}
EMBED_HINT = (
    "youtube.com/embed", "player.vimeo.com", "dailymotion.com/embed",
    "streamable.com/e", "ok.ru/videoembed", "vk.com/video_ext",
    "player.twitch.tv", "facebook.com/plugins/video", "rumble.com/embed",
    "bitchute.com/embed", "sendvid.com/embed", "sibnet.ru", "vkvideo.ru",
)
EXTRACT_SLOTS = threading.Semaphore(2)
SNIFF_MAX = 1_500_000
COOKIES = os.path.join(ROOT, "server", "cookies.txt")


YOUTUBE_CLIENTS = [
    "default",
    "tv_simply",
    "web_safari",
    "tv_embedded",
    "android_music",
    "android_vr",
    "android",
    "ios",
    "mweb",
    "web_embedded",
    "tv",
]


# yt-dlp only enables deno by default; node works too when present.
JS_RUNTIMES = {"deno": {}, "node": {}}


COOKIE_HEADER = "# Netscape HTTP Cookie File\n"


def decode_cookies(raw):
    text = raw.strip()
    if not text:
        return ""
    if "\t" not in text and not text.startswith("#"):
        try:
            decoded = base64.b64decode(text, validate=True).decode("utf-8", "replace")
            if "\t" in decoded:
                text = decoded
        except Exception:
            pass
    text = text.replace("\\n", "\n").replace("\\t", "\t")
    if not text.lstrip().startswith("#"):
        text = COOKIE_HEADER + text
    return text if text.endswith("\n") else text + "\n"


def cookie_file():
    raw = os.environ.get("YT_COOKIES", "")
    path = os.path.join(tempfile.gettempdir(), "az-yt-cookies.txt")
    if raw.strip():
        with open(path, "w") as handle:
            handle.write(decode_cookies(raw))
        return path
    return COOKIES if os.path.exists(COOKIES) else ""


def cookie_lines(path):
    if not path or not os.path.exists(path):
        return 0
    with open(path, errors="replace") as handle:
        return sum(1 for line in handle if "youtube.com" in line)


def base_opts():
    opts = {
        "extractor_args": {"youtube": {"player_client": list(YOUTUBE_CLIENTS)}},
        "extractor_retries": 2,
        "js_runtimes": dict(JS_RUNTIMES),
    }
    cookies = cookie_file()
    if cookies:
        opts["cookiefile"] = cookies
    proxy = os.environ.get("YT_PROXY", "").strip()
    if proxy:
        opts["proxy"] = proxy
    return opts


MAX_MEMORY = 1500


def trim_memory():
    with GUARD:
        for store in (TOKENS, RESOLVED, LOCKS):
            while len(store) > MAX_MEMORY:
                store.pop(next(iter(store)))


TOKEN_TTL = 6 * 3600


def token_for(entry):
    key = entry.get("url") or f"{entry.get('page', '')}|{entry.get('format_id', '')}"
    digest = hashlib.sha256(key.encode()).hexdigest()[:24]
    with GUARD:
        TOKENS[digest] = (time.time(), entry)
    return digest


def token_entry(digest):
    with GUARD:
        row = TOKENS.get(digest)
        if not row:
            return None
        if time.time() - row[0] > TOKEN_TTL:
            TOKENS.pop(digest, None)
            return None
        return row[1]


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


def is_clean(fmt):
    note = str(fmt.get("format_note") or "").lower()
    fid = str(fmt.get("format_id") or "").lower()
    pref = fmt.get("preference")
    if "watermark" in note or "watermarked" in note:
        return False
    if fid.startswith(("download", "wm_", "watermark")):
        return False
    if isinstance(pref, (int, float)) and pref <= -2:
        return False
    return True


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
    ) and not f.get("has_drm")
    is_video = lambda f: (f.get("vcodec") != "none") and (
        (f.get("ext") or "").lower() in VIDEO_EXT
    )
    is_manifest = lambda f: "m3u8" in (f.get("protocol") or "") or "dash" in (
        f.get("protocol") or ""
    )
    has_audio = lambda f: bool(f.get("acodec")) and f.get("acodec") != "none"
    progressive = [f for f in formats if is_video(f) and has_audio(f) and usable(f)]
    videos = [f for f in formats if is_video(f) and usable(f)]
    # Keep the muxed stream next to the silent high-resolution ones so a pick never
    # silently drops the audio track.
    full = progressive + [f for f in videos if not has_audio(f)]
    clean = [f for f in full if is_clean(f)]
    watermarked = [f for f in full if not is_clean(f)]
    pool = clean or full
    compatible = [f for f in pool if codec_rank(f) == 0]
    pool = compatible or pool
    # HLS/DASH variants must be generated server-side before a byte can be sent,
    # so a plain https stream wins whenever the site offers one.
    direct = [f for f in pool if not is_manifest(f)]
    pool = direct or pool
    audio = [
        f
        for f in formats
        if f.get("vcodec") == "none"
        and has_audio(f)
        and (f.get("ext") or "").lower() in AUDIO_EXT
        and usable(f)
    ]
    best_audio = max(audio, key=lambda f: (f.get("abr") or 0), default=None)
    def best_by_height(cands):
        table = {}
        for fmt in cands:
            height = guess_height(fmt, info)
            current = table.get(height)
            if current is None:
                table[height] = fmt
            elif (
                0 if has_audio(fmt) else 1,
                codec_rank(fmt),
                -(fmt.get("preference") or 0),
                -(fmt.get("tbr") or 0),
            ) < (
                0 if has_audio(current) else 1,
                codec_rank(current),
                -(current.get("preference") or 0),
                -(current.get("tbr") or 0),
            ):
                table[height] = fmt
        return table

    best = best_by_height(pool)
    fallback = {}
    if clean and watermarked:
        fallback = best_by_height([f for f in watermarked if codec_rank(f) == 0])
    picks = []
    for height, fmt in best.items():
        picks.append((height, fmt))
        if height in fallback and codec_rank(fmt) != 0:
            picks.append((height, fallback[height]))
    picks.sort(key=lambda p: (-p[0], 0 if is_clean(p[1]) else 1))
    options = []
    for height, fmt in picks[:5]:
        ext = (fmt.get("ext") or "mp4").lower()
        merge = not has_audio(fmt)
        size = int(fmt.get("filesize") or fmt.get("filesize_approx") or 0)
        if merge and best_audio:
            size += int(
                best_audio.get("filesize") or best_audio.get("filesize_approx") or 0
            )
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
            "size": size,
            "expect_audio": bool(audio),
        }
        options.append(
            {
                "url": signed("/api/stream", entry, f"{name}.{entry['ext']}"),
                "ext": "mp4" if ext == "mkv" else entry["ext"],
                "height": height,
                "kind": "video",
                "size": entry["size"],
                "clean": is_clean(fmt),
                "prepare": merge or is_manifest(fmt),
                "direct": entry["url"]
                if entry["url"] and not merge and not is_manifest(fmt)
                else "",
                "headers": entry.get("headers") or {},
            }
        )
    if audio:
        fmt = best_audio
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
                "clean": True,
                "direct": entry["url"] if entry["url"] else "",
                "headers": entry.get("headers") or {},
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
    if not item["options"] and info.get("url") and ext in (VIDEO_EXT | AUDIO_EXT):
        entry = {
            "url": info["url"],
            "headers": format_headers(info, page),
            "page": page,
            "format_id": info.get("format_id"),
            "format_selector": None,
            "merge": False,
            "protocol": info.get("protocol") or "",
            "ext": ext,
            "size": int(info.get("filesize") or info.get("filesize_approx") or 0),
        }
        item["options"] = [
            {
                "url": signed("/api/stream", entry, f"{name}.{ext}"),
                "ext": ext,
                "height": int(info.get("height") or 0),
                "kind": "audio" if ext in AUDIO_EXT else "video",
                "size": entry["size"],
                "clean": True,
            }
        ]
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
                "clean": True,
            }
        ]
    return item



class ResolveError(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.code = code


def classify_error(exc):
    text = str(exc).lower()
    if "not a bot" in text or "confirm you" in text or "sign in to confirm" in text:
        return "youtube"
    if any(k in text for k in ("drm", "widevine", "playready", "fairplay")):
        return "drm"
    if any(
        k in text
        for k in ("not available in your country", "geo", "region", "blocked in your")
    ):
        return "geo"
    if any(
        k in text
        for k in (
            "login",
            "sign in",
            "private",
            "authentication",
            "cookies",
            "members-only",
            "subscriber",
            "age",
        )
    ):
        return "login"
    if any(k in text for k in ("is live", "live event", "live stream", "livestream")):
        return "live"
    return "unsupported"


def probe_direct(url):
    ext = os.path.splitext(urllib.parse.urlparse(url).path)[1].lower().lstrip(".")
    req = urllib.request.Request(
        url,
        headers={"User-Agent": UA, "Accept": "*/*", "Range": "bytes=0-2047"},
    )
    try:
        with opener().open(req, timeout=15) as resp:
            ctype = (resp.headers.get("Content-Type") or "").split(";")[0].strip().lower()
            head = resp.read(2048)
            total = 0
            crange = resp.headers.get("Content-Range") or ""
            if "/" in crange:
                try:
                    total = int(crange.rsplit("/", 1)[1])
                except ValueError:
                    total = 0
            if not total:
                try:
                    total = int(resp.headers.get("Content-Length") or 0)
                except ValueError:
                    total = 0
    except Exception:
        return None
    if not ctype.startswith(("video/", "audio/", "image/")) and ext not in MEDIA_EXT:
        return None
    if head.lstrip()[:1] in (b"<", b"{"):
        return None
    kind_ext = CTYPE_EXT.get(ctype) or ext
    if kind_ext in {"m3u8", "mpd"}:
        return {"kind": "video", "ext": "mp4", "size": 0, "manifest": True}
    if not kind_ext:
        return None
    kind = (
        "image"
        if kind_ext in IMAGE_EXT
        else "audio" if kind_ext in AUDIO_EXT else "video"
    )
    return {"kind": kind, "ext": kind_ext, "size": total, "manifest": False}


def direct_item(url, meta):
    parsed = urllib.parse.urlparse(url)
    stem = urllib.parse.unquote(os.path.basename(parsed.path)) or "media"
    stem = os.path.splitext(stem)[0][:60] or "media"
    ext = meta["ext"]
    entry = {
        "url": url,
        "headers": {"Referer": f"{parsed.scheme}://{parsed.netloc}/"},
        "ext": ext,
        "protocol": "m3u8" if meta.get("manifest") else "https",
        "merge": bool(meta.get("manifest")),
        "size": meta.get("size") or 0,
    }
    return {
        "title": stem,
        "source": parsed.hostname or "direct",
        "art": None,
        "duration": 0,
        "options": [
            {
                "url": signed("/api/stream", entry, f"az-media.{ext}"),
                "ext": ext,
                "height": 0,
                "kind": meta["kind"],
                "size": entry["size"],
                "clean": True,
                "direct": "" if entry["merge"] else entry["url"],
                "headers": entry["headers"],
            }
        ],
    }


def is_youtube(raw):
    host = urllib.parse.urlparse(raw).hostname or ""
    return host.endswith("youtube.com") or host == "youtu.be"


def extract(raw, generic=False):
    opts = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "noplaylist": False,
        "socket_timeout": 15,
        "retries": 1,
        "nocheckcertificate": True,
        "cachedir": False,
    }
    if generic:
        opts["force_generic_extractor"] = True
    opts.update(base_opts())
    if is_youtube(raw):
        # YouTube rejects some clients per request while accepting others, so each
        # client is tried on its own instead of handing yt-dlp the whole list.
        failure = None
        for client in YOUTUBE_CLIENTS:
            opts["extractor_args"] = {"youtube": {"player_client": [client]}}
            try:
                with EXTRACT_SLOTS:
                    with yt_dlp.YoutubeDL(opts) as ydl:
                        return ydl.extract_info(raw, download=False)
            except Exception as exc:
                failure = exc
        raise failure if failure else ResolveError("youtube")
    with EXTRACT_SLOTS:
        with yt_dlp.YoutubeDL(opts) as ydl:
            return ydl.extract_info(raw, download=False)


def extract_guarded(raw, generic):
    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
        return pool.submit(extract, raw, generic).result(timeout=75)


def items_from_info(info, raw):
    items = []
    if not info:
        return items
    if info.get("entries"):
        for index, entry in enumerate(info["entries"]):
            if not entry or entry.get("_type") == "url":
                continue
            try:
                item = item_from(entry, f"az-{index + 1}", raw)
            except Exception:
                continue
            if item["options"]:
                items.append(item)
            if len(items) >= 12:
                break
    else:
        item = item_from(info, "az-media", raw)
        if item["options"]:
            items.append(item)
    return items


def fetch_page(url):
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": UA,
            "Accept": "text/html,application/xhtml+xml,*/*",
            "Accept-Language": "en-US,en;q=0.9",
        },
    )
    with opener().open(req, timeout=20) as resp:
        ctype = (resp.headers.get("Content-Type") or "").lower()
        if "html" not in ctype and "xml" not in ctype:
            return ""
        body = resp.read(SNIFF_MAX)
    match = re.search(r"charset=([\w-]+)", ctype)
    return body.decode(match.group(1) if match else "utf-8", "ignore")


META_A = re.compile(
    r"""<meta[^>]+(?:property|name)\s*=\s*["'](og:video(?::url|:secure_url)?|twitter:player:stream|og:image|twitter:image|og:title)["'][^>]*?content\s*=\s*["']([^"']+)""",
    re.I,
)
META_B = re.compile(
    r"""<meta[^>]+content\s*=\s*["']([^"']+)["'][^>]*?(?:property|name)\s*=\s*["'](og:video(?::url|:secure_url)?|twitter:player:stream|og:image|twitter:image|og:title)["']""",
    re.I,
)


def sniff_page(url, depth=0):
    try:
        html = fetch_page(url)
    except Exception:
        return []
    if not html:
        return []
    media, images, embeds, title = [], [], [], ""
    for pattern in (META_A, META_B):
        for match in pattern.finditer(html):
            first, second = match.group(1), match.group(2)
            if first.lower().startswith(("og:", "twitter:")):
                key, value = first.lower(), second
            else:
                key, value = second.lower(), first
            if key == "og:title":
                title = title or value
            elif key.startswith(("og:image", "twitter:image")):
                images.append(value)
            else:
                media.append(value)
    for pattern in (
        r"""<(?:video|source)[^>]+src\s*=\s*["']([^"']+)["']""",
        r"""<(?:video|source)[^>]+data-src\s*=\s*["']([^"']+)["']""",
        r"""["'](?:contentUrl|contentURL|videoUrl|video_url)["']\s*:\s*["']([^"']+)["']""",
    ):
        media.extend(re.findall(pattern, html, re.I))
    embeds.extend(re.findall(r"""<iframe[^>]+src\s*=\s*["']([^"']+)["']""", html, re.I))
    seen = set()
    items = []
    for candidate in media:
        link = urllib.parse.urljoin(url, candidate.strip().replace("\\/", "/"))
        if not link.startswith(("http://", "https://")) or link in seen:
            continue
        seen.add(link)
        meta = probe_direct(link)
        if not meta or meta["kind"] == "image":
            continue
        item = direct_item(link, meta)
        if title:
            item["title"] = title[:160]
        if images:
            art = urllib.parse.urljoin(url, images[0])
            item["art"] = signed(
                "/api/img", {"url": art, "headers": {"Referer": url}}, "thumb.jpg"
            )
        items.append(item)
        if len(items) >= 3:
            break
    if not items and depth == 0:
        for candidate in embeds[:3]:
            link = urllib.parse.urljoin(url, candidate)
            if not link.startswith(("http://", "https://")):
                continue
            if not any(hint in link for hint in EMBED_HINT):
                continue
            try:
                found = items_from_info(extract_guarded(link, False), link)
            except Exception:
                found = []
            if found:
                items.extend(found)
                break
    return items


EMBED_PAGES = (
    # Public pages that still expose media without an account.
    (
        re.compile(
            r"^https?://(?:www\.)?vimeo\.com/(?:channels/[^/]+/|groups/[^/]+/videos/)?(\d+)"
        ),
        "https://player.vimeo.com/video/{0}",
    ),
    (
        re.compile(
            r"^https?://(?:www\.)?instagram\.com/(?:[^/]+/)?(?:p|reel|reels|tv)/([A-Za-z0-9_-]+)"
        ),
        "https://www.instagram.com/p/{0}/embed/captioned/",
    ),
)


def public_variant(url):
    for pattern, template in EMBED_PAGES:
        match = pattern.match(url)
        if match:
            return template.format(*match.groups())
    return ""


IG_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36"
IG_APP_ID = "936619743392459"
IG_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
IG_PATH = re.compile(
    r"^https?://(?:www\.)?(?:instagram\.com|instagr\.am)/(?:[^/]+/)?(?:p|reel|reels|tv)/([A-Za-z0-9_-]+)"
)


def ig_media_id(code):
    value = 0
    for char in code:
        if char not in IG_ALPHABET:
            return 0
        value = value * 64 + IG_ALPHABET.index(char)
    return value


def instagram_media(code):
    """The media endpoint still answers without an account on ordinary networks.
    Datacenter IPs get require_login, which surfaces as the login verdict."""
    media_id = ig_media_id(code)
    if not media_id:
        return None
    headers = {
        "User-Agent": IG_UA,
        "Accept": "*/*",
        "Accept-Language": "en-US,en;q=0.9",
        "x-ig-app-id": IG_APP_ID,
        "x-ig-www-claim": "0",
        "x-requested-with": "XMLHttpRequest",
        "Referer": "https://www.instagram.com/",
    }
    for host in ("i.instagram.com", "www.instagram.com"):
        req = urllib.request.Request(
            f"https://{host}/api/v1/media/{media_id}/info/", headers=headers
        )
        try:
            with opener().open(req, timeout=15) as resp:
                doc = json.loads(resp.read().decode("utf-8", "ignore"))
        except Exception:
            continue
        found = doc.get("items") or []
        if found:
            return found[0]
    return None


def instagram_item(media, page):
    caption = media.get("caption") or {}
    title = (caption.get("text") or "Instagram").strip().splitlines()[0][:160] or "Instagram"
    art = None
    candidates = (media.get("image_versions2") or {}).get("candidates") or []
    if candidates:
        art = signed(
            "/api/img", {"url": candidates[0]["url"], "headers": {"Referer": page}}, "thumb.jpg"
        )
    options = []
    for node in [media] + list(media.get("carousel_media") or []):
        for version in node.get("video_versions") or []:
            entry = {
                "url": version.get("url") or "",
                "headers": {"Referer": page},
                "protocol": "https",
                "merge": False,
                "ext": "mp4",
                "size": int(version.get("size") or 0),
            }
            if not entry["url"]:
                continue
            options.append(
                {
                    "url": signed("/api/stream", entry, "az-media.mp4"),
                    "ext": "mp4",
                    "height": int(version.get("height") or 0),
                    "kind": "video",
                    "size": entry["size"],
                    "clean": True,
                    "direct": entry["url"],
                    "headers": entry["headers"],
                }
            )
        for image in (node.get("image_versions2") or {}).get("candidates") or []:
            entry = {
                "url": image.get("url") or "",
                "headers": {"Referer": page},
                "ext": "jpg",
                "size": int(image.get("size") or 0),
            }
            if not entry["url"]:
                continue
            options.append(
                {
                    "url": signed("/api/stream", entry, "az-media.jpg"),
                    "ext": "jpg",
                    "height": int(image.get("height") or 0),
                    "kind": "image",
                    "size": entry["size"],
                    "clean": True,
                }
            )
    options.sort(key=lambda o: (o["kind"] != "video", -(o["height"] or 0)))
    return {
        "title": title,
        "source": "Instagram",
        "art": art,
        "duration": int(media.get("video_duration") or 0),
        "options": options[:6],
    }


def resolve(raw):
    now = time.time()
    cached = RESOLVED.get(raw)
    if cached and now - cached[0] < TTL:
        return cached[1]
    items, code = [], "unsupported"
    ig_code = IG_PATH.match(raw)
    if ig_code:
        media = instagram_media(ig_code.group(1))
        if media:
            candidate = instagram_item(media, raw)
            if candidate["options"]:
                items = [candidate]
    meta = probe_direct(raw) if not items else None
    if meta:
        items = [direct_item(raw, meta)]
    if not items:
        for generic in (False, True):
            try:
                items = items_from_info(extract_guarded(raw, generic), raw)
            except Exception as exc:
                code = classify_error(exc)
            if items:
                break
    if not items and ig_code:
        media = instagram_media(ig_code.group(1))
        if media:
            candidate = instagram_item(media, raw)
            if candidate["options"]:
                items = [candidate]
    if not items:
        # Some sites hand media to anonymous visitors only through their public
        # player or embed page, which yt-dlp handles once pointed at it.
        variant = public_variant(raw)
        if variant:
            try:
                items = items_from_info(extract_guarded(variant, False), variant)
            except Exception as exc:
                code = classify_error(exc)
            if not items:
                items = sniff_page(variant)
    if not items:
        items = sniff_page(raw)
    if not items:
        raise ResolveError(code)
    RESOLVED[raw] = (now, items)
    trim_memory()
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


def ffmpeg_remux(entry, path):
    headers = entry.get("headers") or {}
    extra = "".join(
        f"{k}: {v}\r\n"
        for k, v in headers.items()
        if k.lower() in {"referer", "cookie", "origin"}
    )
    base = ["ffmpeg", "-y", "-loglevel", "error", "-nostdin"]
    if extra:
        base += ["-headers", extra]
    base += [
        "-user_agent",
        UA,
        "-i",
        entry["url"],
        "-t",
        "900",
        "-map",
        "0:v:0?",
        "-map",
        "0:a:0?",
        "-c",
        "copy",
        "-movflags",
        "+faststart",
    ]
    for tail in (["-bsf:a", "aac_adtstoasc"], [], ["-map", "0"]):
        try:
            subprocess.run(
                base + tail + [path], check=True, timeout=900, capture_output=True
            )
        except Exception:
            continue
        if usable_file(path):
            return True
        if os.path.exists(path):
            try:
                os.remove(path)
            except OSError:
                pass
    return False


MIN_MEDIA_BYTES = 1024


def usable_file(path):
    """A failed fetch can still leave a few bytes behind; those must never be
    cached or served, or the task sits at zero percent forever."""
    try:
        return os.path.getsize(path) >= MIN_MEDIA_BYTES
    except OSError:
        return False


def has_audio(path):
    probe = shutil.which("ffprobe")
    if not probe:
        return True
    try:
        out = subprocess.run(
            [probe, "-v", "error", "-select_streams", "a",
             "-show_entries", "stream=codec_type", "-of", "csv=p=0", path],
            capture_output=True, text=True, timeout=30,
        ).stdout
    except Exception:
        return True
    return "audio" in out


def place_output(path):
    if usable_file(path):
        return True
    prefix = os.path.basename(path).rsplit(".", 1)[0]
    for name in os.listdir(CACHE_DIR):
        if not name.startswith(prefix + "."):
            continue
        if name.endswith((".part", ".ytdl", ".temp")):
            continue
        src = os.path.join(CACHE_DIR, name)
        if usable_file(src):
            os.replace(src, path)
            return True
    return False


def local_file(entry):
    key = hashlib.sha256(
        (entry["url"] + str(entry.get("format_id", ""))).encode()
    ).hexdigest()[:24]
    path = os.path.join(CACHE_DIR, f"{key}.{(entry.get('ext') or 'mp4')}")
    lock = LOCKS.setdefault(key, threading.Lock())
    with lock:
        if os.path.exists(path):
            if usable_file(path):
                return path
            os.remove(path)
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
        opts["merge_output_format"] = "mp4"

        def fetch():
            with yt_dlp.YoutubeDL(opts) as ydl:
                ydl.download([entry["page"]])
            return place_output(path)

        failure = None
        try:
            ok = fetch()
        except Exception as exc:
            failure = exc
            ok = False
            # A pinned format id can be DRM protected or gone; the generic selector
            # lets yt-dlp choose a working pair instead of failing outright.
            opts["format"] = "bestvideo+bestaudio/best"
            try:
                ok = fetch()
            except Exception as exc2:
                failure = exc2
        if not ok:
            # Remuxing a manifest directly is a last resort: it can keep only the
            # video track, so it never runs when the source is known to carry audio.
            if (
                not entry.get("expect_audio")
                and (entry.get("manifest") or "m3u8" in (entry.get("protocol") or ""))
                and ffmpeg_remux(entry, path)
            ):
                return path
            raise ValueError(str(failure or "download failed")[:180])
        if ok and entry.get("expect_audio") and not has_audio(path):
            os.remove(path)
            opts["format"] = "bestvideo+bestaudio/best"
            ok = fetch()
        if not ok:
            raise ValueError("download failed")
        return path


_OPENER = None


def opener():
    """One opener for every outbound request so YT_PROXY also covers the page
    sniffing and direct probing that yt-dlp never sees."""
    global _OPENER
    if _OPENER is None:
        proxy = os.environ.get("YT_PROXY", "").strip()
        handlers = [urllib.request.ProxyHandler({"http": proxy, "https": proxy})] if proxy else []
        _OPENER = urllib.request.build_opener(*handlers)
    return _OPENER


def upstream(url, extra=None):
    headers = {"User-Agent": UA, "Accept": "*/*"}
    if extra:
        headers.update(extra)
    req = urllib.request.Request(url, headers=headers)
    return opener().open(req, timeout=30)


def entry_size(entry):
    """Real byte length. YouTube DASH formats ship no filesize, so ask upstream once."""
    size = int(entry.get("size") or 0)
    if size:
        return size
    url = entry.get("url") or ""
    if not url or entry.get("merge") or "m3u8" in (entry.get("protocol") or ""):
        return 0
    headers = {"User-Agent": UA, "Accept": "*/*"}
    headers.update(entry.get("headers") or {})
    headers["Range"] = "bytes=0-0"
    try:
        req = urllib.request.Request(url, headers=headers)
        with opener().open(req, timeout=10) as resp:
            crange = resp.headers.get("Content-Range") or ""
            total = int(crange.rsplit("/", 1)[1]) if "/" in crange else 0
            if not total:
                total = int(resp.headers.get("Content-Length") or 0)
    except Exception:
        return 0
    if total > 0:
        entry["size"] = total
    return total


class Handler(http.server.SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def log_message(self, fmt, *args):
        sys.stderr.write("%s %s\n" % (self.log_date_time_string(), fmt % args))

    ALLOWED_ORIGINS = ("localhost", "127.0.0.1", "github.io", "all-hands.dev")

    def origin_ok(self, origin):
        if not origin:
            return False
        if origin == "null":
            return True
        host = urllib.parse.urlparse(origin).hostname or ""
        host = host.lower()
        if not host:
            return False
        if host in {"localhost", "127.0.0.1"}:
            return True
        own = (self.headers.get("Host") or "").split(":")[0].lower()
        if own and host == own:
            return True
        return any(host == suffix or host.endswith("." + suffix) for suffix in self.ALLOWED_ORIGINS)

    def cors(self):
        origin = self.headers.get("Origin") or ""
        if self.origin_ok(origin):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        else:
            self.send_header("Access-Control-Allow-Origin", "null")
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
            runtimes = [r for r in ("deno", "node") if shutil.which(r)]
            return self.send_json(200, {
                "ok": True,
                "rev": (os.environ.get("RENDER_GIT_COMMIT") or "")[:7],
                "ytdlp": yt_dlp.version.__version__,
                "js": runtimes,
                "cookies": cookie_lines(cookie_file()),
            })
        if parsed.path == "/api/clients":
            target = (query.get("url") or [""])[0].strip()
            if not is_youtube(target):
                return self.send_json(400, {"error": "unsupported"})
            report = {}
            for client in YOUTUBE_CLIENTS:
                opts = {
                    "quiet": True,
                    "no_warnings": True,
                    "skip_download": True,
                    "socket_timeout": 8,
                    "retries": 0,
                    "nocheckcertificate": True,
                    "cachedir": False,
                }
                opts.update(base_opts())
                opts["extractor_args"] = {"youtube": {"player_client": [client]}}
                try:
                    with yt_dlp.YoutubeDL(opts) as ydl:
                        info = ydl.extract_info(target, download=False)
                    report[client] = f"{len(info.get('formats') or [])} formats"
                except Exception as exc:
                    report[client] = str(exc)[:70]
            return self.send_json(200, report)
        if parsed.path == "/api/resolve":
            raw = (query.get("url") or [""])[0].strip()
            if not re.match(r"^https?://", raw):
                return self.send_json(400, {"error": "invalid"})
            try:
                return self.send_json(200, {"items": resolve(raw)})
            except ResolveError as exc:
                return self.send_json(422, {"error": exc.code})
            except yt_dlp.utils.DownloadError as exc:
                return self.send_json(422, {"error": classify_error(exc)})
            except Exception:
                return self.send_json(422, {"error": "unsupported"})
        if parsed.path in ("/api/stream", "/api/img"):
            entry = token_entry((query.get("t") or [""])[0])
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
            size = entry_size(entry)
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            if size:
                self.send_header("Content-Length", str(size))
            else:
                # An unknown length must not be reported as 0: clients treat that
                # as an empty file and never start the transfer.
                self.send_header("Connection", "close")
                self.close_connection = True
            self.send_header("Accept-Ranges", "bytes")
            self.cors()
            self.end_headers()
            return
        protocol = entry.get("protocol") or ""
        manifest = "m3u8" in protocol or "dash" in protocol
        remote = None
        if entry.get("url") and not entry.get("merge") and not manifest:
            try:
                return self.stream_remote(entry, rng, ctype)
            except Exception as exc:
                remote = exc
        try:
            path = local_file(entry)
        except Exception as exc:
            detail = str(exc)[:160]
            if remote is not None:
                detail = f"{detail} | upstream: {str(remote)[:80]}"
            return self.send_json(502, {"error": "network", "detail": detail})
        self.stream_local(path, rng, ctype)

    def stream_remote(self, entry, rng, ctype):
        extra = dict(entry.get("headers") or {})
        if rng:
            extra["Range"] = rng
        try:
            up = upstream(entry["url"], extra)
        except urllib.error.HTTPError as exc:
            raise ValueError(f"upstream {exc.code}")
        head_bytes = up.read(65536)
        if not head_bytes or head_bytes.startswith(b"#EXTM3U"):
            up.close()
            raise ValueError("manifest")
        status = up.status
        length = up.headers.get("Content-Length")
        if not rng and length and int(length) < MIN_MEDIA_BYTES:
            up.close()
            raise ValueError("empty upstream")
        if rng and status == 200:
            # The upstream ignored the range. Claiming 206 here would hand the
            # client a partial answer with a full body, which corrupts resumes.
            rng = None
            extra.pop("Range", None)
        self.send_response(status)
        self.send_header("Content-Type", up.headers.get("Content-Type") or ctype)
        if length:
            self.send_header("Content-Length", length)
        else:
            # No length from upstream: the body ends when the socket closes.
            self.send_header("Connection", "close")
            self.close_connection = True
        if up.headers.get("Content-Range"):
            self.send_header("Content-Range", up.headers["Content-Range"])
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
