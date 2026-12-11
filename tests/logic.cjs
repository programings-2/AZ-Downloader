/* Headless service tests. Native bridges and IndexedDB persistence are separate device checks. */
const vm = require("node:vm"),
  fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict"),
  crypto = require("node:crypto"),
  os = require("node:os");
const root = path.resolve(__dirname, ".."),
  ui = path.join(root, "assets/ui"),
  temp = fs.mkdtempSync(path.join(os.tmpdir(), "az-tests-"));
const data = new Map(),
  nodes = new Map(),
  nodesFor = (s) => {
    if (!nodes.has(s)) nodes.set(s, { innerHTML: "", textContent: "" });
    return nodes.get(s);
  };
let requests = 0;
const file = fs.readFileSync(path.join(ui, "media/coast-720.mp4"));
async function fetchMedia(url, opts = {}) {
  if (url.startsWith("media/")) {
    const b = fs.readFileSync(path.join(ui, url));
    return new Response(b, {
      headers: {
        "content-length": String(b.length),
        "content-type": url.endsWith("mp4")
          ? "video/mp4"
          : url.endsWith("m4a")
            ? "audio/mp4"
            : "image/webp",
      },
    });
  }
  const u = new URL(url);
  assert.equal(u.host, "fixture.test");
  requests++;
  const link = "https://fixture.test/coast.mp4";
  if (u.pathname === "/coast.mp4")
    return new Response(opts.method === "HEAD" ? null : file, {
      headers: {
        "content-type": "video/mp4",
        "content-length": String(file.length),
      },
    });
  if (u.pathname.includes("/statuses/"))
    return Response.json({
      visibility: u.pathname.endsWith("99") ? "private" : "public",
      media_attachments: [{ url: link, description: "original" }],
    });
  if (u.pathname.includes("/videos/"))
    return Response.json({
      downloadEnabled: !u.pathname.includes("denied"),
      name: "coast",
      files: [
        { fileDownloadUrl: link, resolution: { id: 720 }, size: file.length },
      ],
    });
  if (u.pathname.endsWith(".az-media.json"))
    return Response.json({
      version: 1,
      downloadAllowed: true,
      title: "Author",
      post: "https://www.instagram.com/reel/az-demo/",
      variants: [{ file: link, watermarkFree: true, height: 720 }],
    });
  return new Response("page", { headers: { "content-type": "text/html" } });
}
const document = {
  querySelector: nodesFor,
  documentElement: {},
  body: {},
  addEventListener() {},
};
const ctx = vm.createContext({
  console,
  document,
  localStorage: {
    getItem: (k) => data.get(k) || null,
    setItem: (k, v) => data.set(k, v),
  },
  URL,
  AbortSignal,
  crypto: crypto.webcrypto,
  performance,
  Response,
  Blob,
  fetch: fetchMedia,
  scrollTo() {},
  setTimeout,
  clearTimeout,
  window: null,
});
ctx.window = ctx;
const run = (s) => vm.runInContext(s, ctx);
for (const name of ["icons", "core", "app"])
  run(fs.readFileSync(path.join(ui, name + ".js"), "utf8"));
ctx.disk = async (op, id, blob) => {
  assert.match(id, /^[a-z0-9-]+$/);
  const p = path.join(temp, id);
  if (op === "put") fs.writeFileSync(p, Buffer.from(await blob.arrayBuffer()));
  if (op === "get")
    return fs.existsSync(p) ? new Blob([fs.readFileSync(p)]) : undefined;
  if (op === "delete") fs.unlinkSync(p);
};
run("AZ.blob=disk");
(async () => {
  await run("handle('finish','')");
  await run("handle('sample','coast')");
  assert.equal(run("page"), 7);
  await run("handle('nav','8')");
  await run("handle('quality','1')");
  await run("handle('nav','9')");
  await run("handle('enqueue','now')");
  const done = async () => {
    for (
      let i = 0;
      i < 300 &&
      !run("state.jobs.every(j=>['done','held'].includes(j.status))");
      i++
    )
      await new Promise((r) => setTimeout(r, 10));
    assert.ok(run("state.jobs.every(j=>['done','held'].includes(j.status))"));
  };
  await done();
  assert.deepEqual(
    fs.readFileSync(path.join(temp, run("state.jobs[0].id"))),
    fs.readFileSync(path.join(ui, "media/coast-360.mp4")),
  );
  await run("analyze('not a URL')");
  assert.equal(run("failure"), "invalid");
  for (const tail of [
    "/w/test",
    "/@name/123",
    "/original.az-media.json",
    "/coast.mp4",
  ]) {
    await run("analyze('https://fixture.test" + tail + "')");
    assert.equal(run("page"), 7);
  }
  await run("analyze('https://fixture.test/w/denied')");
  assert.equal(run("failure"), "private");
  await run("analyze('https://fixture.test/@name/99')");
  assert.equal(run("failure"), "private");
  await run("state.clean=true;analyze('https://fixture.test/coast.mp4')");
  assert.equal(run("failure"), "clean");
  await run("analyze('https://fixture.test/original.az-media.json')");
  assert.equal(run("page"), 7);
  await run("handle('enqueue','hold')");
  assert.equal(run("state.jobs[0].status"), "held");
  await run("handle('run',state.jobs[0].id)");
  await done();
  assert.deepEqual(
    fs.readFileSync(path.join(temp, run("state.jobs[0].id"))),
    file,
  );
  await run(
    "batchText='az:sample/tone\\naz:sample/falls\\nbad';handle('checkBatch','')",
  );
  assert.equal(run("batch.length"), 3);
  await run("handle('startBatch','')");
  await done();
  assert.equal(run("state.jobs.length"), 4);
  await run("handle('theme','')");
  await run("handle('lang','')");
  assert.equal(document.documentElement.dir, "ltr");
  assert.equal(JSON.parse(data.get("az-v1")).light, true);
  run(fs.readFileSync(path.join(__dirname, "gallery.js"), "utf8"));
  await run(
    "AZ.bind('https://www.instagram.com/reel/az-demo/','https://fixture.test/original.az-media.json')",
  );
  await run(
    "analyze('https://www.instagram.com/reel/az-demo/?utm_source=share')",
  );
  assert.equal(run("page"), 7);
  assert.equal(run("item.options[0].clean"), true);
  await assert.rejects(
    run(
      "AZ.bind('https://www.instagram.com/reel/other/','https://fixture.test/original.az-media.json')",
    ),
  );
  const frames = process.argv[2];
  if (frames) fs.mkdirSync(frames, { recursive: true });
  for (const theme of ["light", "dark"])
    for (let n = 1; n <= 28; n++) {
      run("designFrame(" + n + ",'" + theme + "')");
      assert.ok(nodesFor("#app").innerHTML.includes("<main"));
      if (frames)
        fs.writeFileSync(
          path.join(frames, theme + "-" + n + ".html"),
          nodesFor("#app").innerHTML,
        );
    }
  run("page = 5; render();");
  const nav = nodesFor("#app").innerHTML;
  assert.ok(nav.includes(">الحالات<"), "statuses tab sits in the bottom bar");
  assert.ok(!nav.includes(">المكتبة<"), "library left the bottom bar");
  assert.ok(nav.includes('data-a="nav" data-v="28"'), "statuses tab routes to page 28");
  const verdicts = [
    [{ list: [], info: { access: false, sources: [] }, error: "permission" }, "الصلاحية ناقصة"],
    [{ list: [], info: { access: true, sources: [] }, error: "" }, "لم يُعثر على واتساب"],
    [{ list: [], info: { access: true, sources: [{ app: "whatsapp", count: 0 }] }, error: "" }, "لا توجد حالات الآن"],
    [
      {
        list: [
          { path: "/wa/a.jpg", name: "a.jpg", kind: "image", time: 1, thumb: "" },
          { path: "/wa/b.mp4", name: "b.mp4", kind: "video", time: 2, thumb: "" },
        ],
        info: { access: true, sources: [{ app: "whatsapp", count: 2 }] },
        error: "",
      },
      "جاهز — 2 حالة قابلة للحفظ",
    ],
  ];
  run("AZ.native = true; page = 28;");
  for (const [status, text] of verdicts) {
    run("state.statuses = " + JSON.stringify(status) + "; render();");
    const html = nodesFor("#app").innerHTML;
    assert.ok(html.includes("wstatus"), "statuses verdict card renders");
    assert.ok(html.includes(text), "statuses verdict: " + text);
  }
  const ready = nodesFor("#app").innerHTML;
  assert.equal((ready.match(/class="wcell/g) || []).length, 2);
  assert.ok(ready.includes("حفظ الكل (2)"), "save-all carries the count");

  const live = [
    { path: "/wa/a.jpg", name: "a.jpg", kind: "image", time: 1, thumb: "" },
    { path: "/wa/b.mp4", name: "b.mp4", kind: "video", time: 2, thumb: "" },
  ];
  const info = {
    access: true,
    watching: true,
    sdk: 34,
    mode: "allfiles",
    sources: [{ app: "whatsapp", count: 2 }],
    dirs: [
      {
        app: "whatsapp",
        path: "/storage/emulated/0/Android/media/com.whatsapp/WhatsApp/Media/.Statuses",
        exists: true,
        readable: true,
        count: 2,
      },
    ],
  };
  run(
    "AZ.host = async (op) => { if (op === 'statusInfo') return Object.assign({}, " +
      JSON.stringify(info) +
      ", { total: globalThis.__live.length, newest: globalThis.__live.reduce((m, x) => Math.max(m, x.time), 0) }); if (op === 'statuses') { globalThis.__scans = (globalThis.__scans || 0) + 1; return globalThis.__live; } throw new Error('permission'); };",
  );
  run("globalThis.__live = " + JSON.stringify(live) + "; globalThis.__scans = 0;");
  await run("loadStatuses()");
  assert.equal(run("state.statuses.list.length"), 2, "full scan fills the grid");
  const scanned = nodesFor("#app").innerHTML;
  assert.ok(scanned.includes("مباشر"), "live marker shows while watching");
  assert.ok(!scanned.includes("المجلدات التي نفحصها"), "ready state stays clean");
  run("statusPicked = new Set(['/wa/a.jpg'])");
  const scans = run("globalThis.__scans");
  await run("loadStatuses(true)");
  assert.equal(run("state.statuses.list.length"), 2, "quiet scan keeps the grid");
  assert.equal(run("statusPicked.has('/wa/a.jpg')"), true, "selection survives refresh");
  assert.equal(run("globalThis.__scans"), scans, "unchanged folder skips the expensive scan");
  run(
    "globalThis.__live = " +
      JSON.stringify(live.concat([{ path: "/wa/c.jpg", name: "c.jpg", kind: "image", time: 3, thumb: "" }])) +
      ";",
  );
  await run("loadStatuses(true)");
  assert.equal(run("state.statuses.list.length"), 3, "new status appears without a manual refresh");
  assert.equal(run("globalThis.__scans"), scans + 1, "changed folder triggers one scan");
  run(
    "globalThis.__live = " +
      JSON.stringify(live) +
      ";",
  );
  await run("loadStatuses(true)");
  assert.equal(run("statusPicked.size"), 1, "saved-but-gone statuses leave the selection");
  run("globalThis.__live = [];");
  await run("loadStatuses(true)");
  const empty = nodesFor("#app").innerHTML;
  assert.ok(empty.includes("لا توجد حالات الآن"), "empty verdict after the statuses expire");
  assert.ok(empty.includes("كيف ينزل الحفظ"), "steps explain the flow when empty");
  assert.ok(empty.includes("المجلدات التي نفحصها"), "diagnostics list renders when empty");
  assert.ok(empty.includes("Android/media/com.whatsapp/WhatsApp/Media/.Statuses"), "diagnostics names the folder");
  assert.ok(empty.includes("أندرويد 34"), "diagnostics reports the Android level");
  assert.ok(empty.includes("الوصول إلى جميع الملفات"), "diagnostics reports the access model");
  assert.ok(empty.includes("انسخ تقرير الفحص"), "diagnostics can be copied off the device");
  // Android 10 with targetSdk 36: the folder exists but scoped storage refuses to list it.
  const blindInfo = {
    access: true,
    total: 0,
    newest: 0,
    sdk: 29,
    mode: "storage",
    tree: false,
    watching: true,
    sources: [],
    dirs: [
      { app: "whatsapp", path: "/storage/emulated/0/Android/media/com.whatsapp/WhatsApp/Media/.Statuses", exists: true, readable: false, count: 0 },
      { app: "business", path: "/storage/emulated/0/Android/media/com.whatsapp.w4b/WhatsApp Business/Media/.Statuses", exists: true, readable: false, count: 0 },
    ],
  };
  run(
    "AZ.host = async (op) => { if (op === 'statusInfo') return " +
      JSON.stringify(blindInfo) +
      "; if (op === 'statuses') return []; throw new Error('permission'); };",
  );
  await run("loadStatuses()");
  const blind = nodesFor("#app").innerHTML;
  assert.ok(blind.includes("أندرويد يمنع قراءته"), "unreadable folder is not reported as empty");
  assert.ok(blind.includes('data-a="statusFolder"'), "the page offers the folder picker");
  assert.ok(!blind.includes("لا توجد حالات الآن"), "an unreadable folder never claims zero statuses");
  const treeInfo = Object.assign({}, blindInfo, {
    tree: true,
    total: 1,
    sources: [{ app: "manual", count: 1 }],
    dirs: blindInfo.dirs.concat([
      { app: "manual", path: "content://tree/statuses", exists: true, readable: true, count: 1 },
    ]),
  });
  run(
    "AZ.host = async (op) => { if (op === 'statusInfo') return " +
      JSON.stringify(treeInfo) +
      "; if (op === 'statuses') return [{ path: 'content://tree/a.jpg', name: 'a.jpg', kind: 'image', time: 5, thumb: '', app: 'manual' }]; throw new Error('permission'); };",
  );
  await run("loadStatuses()");
  const picked = nodesFor("#app").innerHTML;
  assert.ok(!picked.includes("أندرويد يمنع قراءته"), "a chosen folder clears the warning");
  assert.ok(picked.includes("content://tree/a.jpg"), "SAF statuses render like file ones");
  run("AZ.native = true; state.jobs = []; createJob({ title: 'clip', source: 's', options: [{ url: 'https://fixture.test/coast.mp4', ext: 'mp4', kind: 'video', size: 1, clean: null }] }, 0, true);");
  const jobId = run("state.jobs[0].id");
  run(
    "window.azProgress(" +
      JSON.stringify(jobId) +
      ", 'complete', 1, 10, 0, '', '')",
  );
  assert.equal(
    run("state.jobs[0].status"),
    "failed",
    "a completed task without a saved file is reported as failed",
  );
  run("state.jobs[0].status = 'running';");
  run(
    "window.azProgress(" +
      JSON.stringify(jobId) +
      ", 'complete', 1, 10, 0, '', 'content://media/1')",
  );
  assert.equal(run("state.jobs[0].status"), "done", "a saved task completes");

  run("AZ.native = false; page = 28; state.statuses = { list: [], info: null, loading: false, error: '' }; render();");
  assert.ok(
    nodesFor("#app").innerHTML.includes("المتابعة من التطبيق فقط"),
    "web build explains that statuses need the app",
  );
  assert.ok(
    !nodesFor("#app").innerHTML.includes("المجلدات التي نفحصها"),
    "web build shows no native folder diagnostics",
  );
  run("AZ.native = true; page = 22; render();");
  const settings = nodesFor("#app").innerHTML;
  assert.ok(settings.includes('data-a="saveSpace"'), "settings expose the space-saving toggle");
  assert.ok(settings.includes('data-a="cleanCopies"'), "settings can drop the duplicate copies");
  assert.ok(settings.includes('data-a="serverUrl"'), "settings can point at another analysis server");
  assert.ok(settings.includes("سيرفر التحليل"), "the server row is labelled");
  console.log(
    "PASS 56 screen compositions, bilingual state, sample and publisher byte equality, queue release, batch filtering, direct MIME, social fixtures, clean-only and publisher-disabled checks, statuses verdicts, live refresh and folder diagnostics (" +
      requests +
      " fixture requests).",
  );
  fs.rmSync(temp, { recursive: true });
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
