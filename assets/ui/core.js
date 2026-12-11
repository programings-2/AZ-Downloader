const sampleSizes = {
  "folders.webp": 5404,
  "coast-720.mp4": 290562,
  "az.webp": 8456,
  "sources.webp": 7122,
  "falls.webp": 11064,
  "coast.webp": 22586,
  "tone.m4a": 27683,
  "quality.webp": 6616,
  "lake.webp": 23854,
  "coast-360.mp4": 133966,
  "city.webp": 13322,
};
/* A resolver returns only variants exposed by the source. Unknown watermark state is explicit. */
const AZ = (() => {
  const formats = {
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov",
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "audio/mpeg": "mp3",
    "audio/mp4": "m4a",
    "audio/ogg": "ogg",
    "audio/wav": "wav",
  };
  const err = (code) => {
    throw new Error(code);
  };
  function https(raw) {
    let u;
    try {
      u = new URL(raw);
    } catch {
      err("invalid");
    }
    if (u.protocol !== "https:" || !u.hostname || u.username || u.password)
      err("invalid");
    return u;
  }
  const native = typeof AZHost !== "undefined";
  let seq = 0;
  const calls = new Map();
  function host(op, args = {}) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      calls.set(id, { resolve, reject });
      AZHost.postMessage(JSON.stringify({ op, args, id }));
    });
  }
  window.azReply = (id, ok, value) => {
    const p = calls.get(id);
    if (!p) return;
    calls.delete(id);
    ok ? p.resolve(value) : p.reject(new Error(value));
  };
  async function request(url, method) {
    https(url);
    if (native) return host("request", { url, method });
    const r = await fetch(url, {
      method,
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) err([401, 403].includes(r.status) ? "private" : "network");
    return method === "HEAD"
      ? {
          type: (r.headers.get("content-type") || "").split(";")[0],
          size: Number(r.headers.get("content-length")) || 0,
        }
      : r.json();
  }
  const samples = [
    {
      id: "coast",
      ar: "شاطئ استوائي",
      en: "The tropical coast",
      art: "coast",
      kind: "video",
      duration: 4,
      files: [
        [720, "coast-720.mp4"],
        [360, "coast-360.mp4"],
      ],
    },
    {
      id: "falls",
      ar: "شلالات الجبل",
      en: "Mountain falls",
      art: "falls",
      kind: "image",
      files: [[0, "falls.webp"]],
    },
    {
      id: "tone",
      ar: "نغمة هادئة",
      en: "A quiet tone",
      art: "lake",
      kind: "audio",
      duration: 3,
      files: [[0, "tone.m4a"]],
    },
  ];
  function sample(id) {
    const s = samples.find((x) => x.id === id);
    if (!s) err("invalid");
    return {
      title: s.ar,
      titleEn: s.en,
      source: "AZ Studio",
      input: "az:sample/" + id,
      art: "media/" + s.art + ".webp",
      duration: s.duration,
      options: s.files.map(([height, file]) => ({
        url: "media/" + file,
        ext: file.split(".").pop(),
        height,
        kind: s.kind,
        clean: true,
        size: sampleSizes[file],
      })),
    };
  }
  async function direct(url, title, source, extra = {}) {
    const h = await request(url, "HEAD");
    if (!formats[h.type]) err("unsupported");
    return {
      title,
      source,
      options: [
        {
          url,
          kind: h.type.split("/")[0],
          ext: formats[h.type],
          size: h.size,
          clean: null,
          ...extra,
        },
      ],
    };
  }
  function postKey(raw) {
    const u = https(raw);
    u.hash = "";
    for (const k of [...u.searchParams.keys()])
      if (/^(utm_|igsh$|fbclid$|si$)/i.test(k)) u.searchParams.delete(k);
    u.searchParams.sort();
    u.pathname = u.pathname.replace(/\/$/, "");
    return u.href;
  }
  function bindings() {
    try {
      return JSON.parse(localStorage.getItem("az-publisher-posts") || "{}");
    } catch {
      return {};
    }
  }
  async function bind(post, manifest) {
    const key = postKey(post),
      u = https(manifest);
    if (!u.pathname.endsWith(".az-media.json")) err("invalid");
    const list = await resolve(u.href, key);
    if (!list.some((m) => m.options.length)) err("unsupported");
    const map = bindings();
    map[key] = u.href;
    localStorage.setItem("az-publisher-posts", JSON.stringify(map));
  }
  function unbind(post) {
    const map = bindings();
    delete map[postKey(post)];
    localStorage.setItem("az-publisher-posts", JSON.stringify(map));
  }
  const AZ_SERVER = "https://az-downloader-api.onrender.com";
  let apiBasePromise;
  let lastVerdict = "";
  function timeoutSignal(ms) {
    return typeof AbortSignal !== "undefined" && AbortSignal.timeout
      ? AbortSignal.timeout(ms)
      : undefined;
  }
  function serverBase() {
    if (!apiBasePromise)
      apiBasePromise = (async () => {
        const fromQuery =
          typeof location !== "undefined" && location.search
            ? new URLSearchParams(location.search).get("server")
            : null;
        if (fromQuery) return fromQuery.replace(/\/+$/, "");
        const configured =
          (typeof localStorage !== "undefined" &&
            localStorage.getItem("az-server")) ||
          "";
        if (configured) return configured.replace(/\/+$/, "");
        const origin = /^https?:$/.test(location.protocol) ? location.origin : "";
        if (origin) {
          try {
            const probe = await fetch(origin + "/api/health", {
              signal: timeoutSignal(2500),
            });
            if (probe.ok) return origin;
          } catch (_) {}
        }
        return AZ_SERVER;
      })();
    return apiBasePromise;
  }
  function serverConfig() {
    try {
      return (localStorage.getItem("az-server") || "").replace(/\/+$/, "");
    } catch (_) {
      return "";
    }
  }

  function setServer(value) {
    try {
      const clean = String(value || "").trim().replace(/\/+$/, "");
      if (clean) localStorage.setItem("az-server", clean);
      else localStorage.removeItem("az-server");
    } catch (_) {}
    apiBasePromise = null;
  }

  async function remote(input) {
    let base;
    let verdict = "";
    try {
      base = await serverBase();
      const res = await fetch(
        base + "/api/resolve?url=" + encodeURIComponent(input),
        { signal: timeoutSignal(90000) },
      );
      if (!res.ok) {
        let code = "";
        try {
          code = (await res.json()).error || "";
        } catch (_) {}
        lastVerdict = code || lastVerdict;
        if (code && code !== "unsupported") {
          verdict = code;
          return null;
        }
        return null;
      }
      const doc = await res.json();
      if (!Array.isArray(doc.items) || !doc.items.length) return null;
      return doc.items
        .map((item) => ({
          title: String(item.title || input).slice(0, 160),
          source: item.source || new URL(input).hostname,
          duration: Number(item.duration) || 0,
          art: item.art ? new URL(item.art, base).href : null,
          options: (item.options || [])
            .filter((option) => option && option.url)
            .map((option) => ({
              url: new URL(option.url, base).href,
              ext: option.ext || "mp4",
              height: Number(option.height) || 0,
              kind: option.kind || "video",
              size: Number(option.size) || 0,
              clean:
                option.clean === true
                  ? true
                  : option.clean === false
                    ? false
                    : null,
            })),
        }))
        .filter((item) => item.options.length);
    } catch (_) {
      return null;
    } finally {
      if (verdict) {
        const code = verdict;
        verdict = "";
        throw Error(code);
      }
    }
  }
  async function resolveInner(input, expectedPost) {
    input = input.trim();
    if (input.startsWith("az:sample/")) return [sample(input.slice(10))];
    const u = https(input),
      p = u.pathname;
    if (!p.endsWith(".az-media.json")) {
      const extracted = await remote(u.href);
      if (extracted) return extracted.map((x) => ({ ...x, input }));
    }
    if (!expectedPost && !p.endsWith(".az-media.json")) {
      const mapped = bindings()[postKey(input)];
      if (mapped) {
        const list = await resolve(mapped, postKey(input));
        return list.map((m) => ({ ...m, input, post: u.hostname }));
      }
    }
    const pt = p.match(/^\/(?:w|videos\/watch)\/([A-Za-z0-9-]+)\/?$/);
    let items;
    if (p.endsWith(".az-media.json")) {
      const doc = await request(u.href, "GET");
      if (expectedPost && (!doc.post || postKey(doc.post) !== expectedPost))
        err("unsupported");
      if (
        doc.version !== 1 ||
        doc.downloadAllowed !== true ||
        !Array.isArray(doc.variants)
      )
        err("private");
      const options = [];
      for (const entry of doc.variants.slice(0, 24)) {
        const url = https(new URL(entry.file, u).href);
        if (url.origin !== u.origin) continue;
        const asset = await direct(url.href, "", u.hostname);
        options.push({
          ...asset.options[0],
          height:
            Number.isInteger(entry.height) && entry.height > 0
              ? entry.height
              : 0,
          clean: entry.watermarkFree === true ? true : null,
        });
      }
      if (!options.length) err("unsupported");
      items = [
        { title: String(doc.title || u.hostname), source: u.hostname, options },
      ];
    } else if (
      native &&
      ["instagram.com", "www.instagram.com"].includes(u.hostname) &&
      /^\/(p|reel|tv)\/[A-Za-z0-9_-]+\/?$/.test(p)
    ) {
      const originals = await host("instagram", { url: u.href });
      items = [];
      for (const original of originals) {
        const m = await direct(
          https(original.url).href,
          String(original.title).slice(0, 160),
          "Instagram",
        );
        if (original.art) m.art = https(original.art).href;
        items.push(m);
      }
    } else if (pt) {
      const v = await request(u.origin + "/api/v1/videos/" + pt[1], "GET");
      if (v.downloadEnabled !== true) err("private");
      const options = (v.files || [])
        .filter(
          (f) =>
            f.fileDownloadUrl &&
            /\.mp4$/i.test(https(f.fileDownloadUrl).pathname),
        )
        .map((f) => ({
          url: https(f.fileDownloadUrl).href,
          height: Number(f.resolution?.id) || 0,
          kind: "video",
          ext: "mp4",
          clean: null,
          size: Number(f.size) || 0,
        }));
      if (!options.length) err("unsupported");
      items = [
        { title: v.name, source: u.hostname, duration: v.duration, options },
      ];
    } else if (/^\/@[^/]+\/\d+\/?$/.test(p)) {
      const v = await request(
        u.origin + "/api/v1/statuses/" + p.split("/").filter(Boolean).pop(),
        "GET",
      );
      if (v.visibility !== "public") err("private");
      items = [];
      for (const a of v.media_attachments || []) {
        if (!a.url) continue;
        items.push(
          await direct(
            https(a.url).href,
            a.description || u.hostname,
            u.hostname,
            { height: a.meta?.original?.height || 0 },
          ),
        );
      }
      if (!items.length) err("unsupported");
    } else {
      const name = decodeURIComponent(
        p.split("/").filter(Boolean).pop() || u.hostname,
      );
      items = [await direct(u.href, name, u.hostname)];
    }
    return items.map((x) => ({ ...x, input }));
  }
  async function resolve(input, expectedPost) {
    lastVerdict = "";
    try {
      return await resolveInner(input, expectedPost);
    } catch (e) {
      const soft =
        !e.message ||
        e.message === "network" ||
        /failed to fetch|networkerror|load failed/i.test(e.message);
      if (lastVerdict && soft) throw Error(lastVerdict);
      throw e;
    }
  }
  let db;
  function open() {
    return (db ||= new Promise((yes, no) => {
      const r = indexedDB.open("az-files", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("blobs");
      r.onsuccess = () => yes(r.result);
      r.onerror = () => no(r.error);
    }));
  }
  async function blob(op, id, value) {
    const d = await open();
    return new Promise((yes, no) => {
      const tx = d.transaction(
          "blobs",
          op === "get" ? "readonly" : "readwrite",
        ),
        store = tx.objectStore("blobs");
      const r = op === "put" ? store.put(value, id) : store[op](id);
      tx.oncomplete = () => yes(r.result);
      tx.onabort = () => no(tx.error);
      tx.onerror = () => no(tx.error);
    });
  }
  let warmed = false;
  async function warm() {
    if (warmed) return;
    warmed = true;
    try {
      const base = await serverBase();
      await fetch(base + "/api/health", {
        cache: "no-store",
        signal: timeoutSignal(75000),
      });
    } catch (_) {}
  }
  return {
    warm,
    serverConfig,
    setServer,
    resolve,
    bind,
    unbind,
    bindings,
    sample,
    samples,
    host,
    native,
    https,
    blob,
    formats,
  };
})();
