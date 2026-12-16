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
    if (!nodes.has(s))
      nodes.set(s, { innerHTML: "", textContent: "", style: {} });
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
    for (let n = 1; n <= 27; n++) {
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
  assert.ok(!nav.includes(">الحالات<"), "the statuses tab is gone");
  assert.ok(!nav.includes('data-v="28"'), "page 28 left the router");
  assert.ok(!nav.includes(">المكتبة<"), "library left the bottom bar");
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

  run("AZ.native = false; page = 5; render();");
  assert.ok(
    !nodesFor("#app").innerHTML.includes("الحالات"),
    "the web build offers no statuses entry point",
  );
  run("AZ.native = true; page = 22; render();");
  const settings = nodesFor("#app").innerHTML;
  assert.ok(settings.includes('data-a="saveSpace"'), "settings expose the space-saving toggle");
  assert.ok(settings.includes('data-a="cleanCopies"'), "settings can drop the duplicate copies");
  assert.ok(settings.includes('data-a="serverUrl"'), "settings can point at another analysis server");
  assert.ok(settings.includes("سيرفر التحليل"), "the server row is labelled");
  run("page = 10; render();");
  const queueScreen = nodesFor("#app").innerHTML;
  const runningId = run("state.jobs[0].id");
  run("state.jobs[0].status = 'running';");
  run("render(true);");
  const painted = nodesFor("#app").innerHTML;
  run(`azProgress('${runningId}', 'running', 0.42, 0, 1048576)`);
  assert.equal(
    nodesFor("#app").innerHTML,
    painted,
    "a progress tick must not rebuild the screen",
  );
  assert.equal(run("state.jobs[0].progress"), 0.42, "progress still lands");
  assert.ok(
    nodesFor('[data-bar="' + runningId + '"]').style.width === "42%",
    "the bar is painted in place",
  );
  run("page = 10; render();");
  assert.ok(
    /\benter\b/.test(nodesFor("#app").innerHTML),
    "navigation still animates the page in",
  );
  run("render(true);");
  assert.ok(
    !/\benter\b/.test(nodesFor("#app").innerHTML),
    "an in-place refresh must not replay the entrance animation",
  );
  assert.ok(queueScreen.length > 0);
  console.log(
    "PASS 54 screen compositions, bilingual state, sample and publisher byte equality, queue release, batch filtering, direct MIME, social fixtures, clean-only and publisher-disabled checks, space-saving settings, no statuses entry and a flicker-free progress tick (" +
      requests +
      " fixture requests).",
  );
  fs.rmSync(temp, { recursive: true });
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
