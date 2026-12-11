"use strict";
const $ = (s) => document.querySelector(s),
  esc = (v) =>
    String(v ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
const defaults = {
  lang: "ar",
  light: false,
  intro: false,
  jobs: [],
  history: [],
  folders: ["AZ Downloads"],
  folder: "AZ Downloads",
  notify: true,
  parallel: 3,
  retries: 2,
  wifi: false,
  clean: false,
  dateNames: false,
  saveSpace: false,
};
const state = {
  ...defaults,
  ...JSON.parse(localStorage.getItem("az-v1") || "{}"),
};
state.statuses = state.statuses || { list: [], loading: false, error: "" };
let statusPicked = new Set();
const save = () => {
  const { statuses, ...rest } = state;
  localStorage.setItem("az-v1", JSON.stringify(rest));
};
const t = (ar, en) => (state.lang === "ar" ? ar : en);
const VERSION = "0.9.7";
const sections = [5, 13, 10, 28, 25],
  navIcons = ["House", "Globe", "Download", "Camera", "Ellipsis"],
  navLabels = { 28: ["الحالات", "Statuses"] };
const titles = [
  null,
  ["مرحبًا", "Welcome"],
  ["المصادر المدعومة", "Supported sources"],
  ["الجودة والصيغة", "Quality & format"],
  ["مكتبة الوسائط", "Media library"],
  ["الرئيسية", "Home"],
  ["تحليل الرابط", "Link analysis"],
  ["معاينة الوسائط", "Media preview"],
  ["اختيار الجودة", "Choose quality"],
  ["تأكيد التنزيل", "Confirm download"],
  ["التنزيلات", "Downloads"],
  ["تفاصيل المهمة", "Task details"],
  ["التحميل الجماعي", "Batch downloads"],
  ["المتصفح", "Browser"],
  ["المكتبة", "Library"],
  ["مشغل الفيديو", "Video player"],
  ["مشغل الصوت", "Audio player"],
  ["عارض الصور", "Image viewer"],
  ["تفاصيل الملف", "File details"],
  ["إدارة المجلدات", "Folders"],
  ["السجل", "History"],
  ["الإشعارات", "Notifications"],
  ["الإعدادات", "Settings"],
  ["إعدادات متقدمة", "Advanced settings"],
  ["حول التطبيق", "About & privacy"],
  ["المزيد", "More"],
  ["الأذونات", "Permissions"],
  ["تعذّر إكمال العملية", "Unable to continue"],
  ["حالات واتساب", "WhatsApp statuses"],
];
let page = 1,
  tab = 5,
  stack = [],
  input = "",
  items = [],
  item = null,
  variant = 0,
  focusId = "",
  failure = "unsupported",
  analysisToken = 0,
  jobFilter = "all",
  jobQuery = "",
  jobSort = "new",
  libFilter = "all",
  query = "",
  histQuery = "",
  sort = "new",
  onlyFav = false,
  folderFilter = "",
  selected = new Set(),
  batchText = "",
  batch = [],
  busyBatch = false,
  browserURL = "",
  browserTabs = [],
  objectURL = "",
  toastTimer,
  active = new Map(),
  gallery = false;
const title = (n) => (titles[n] ? t(...titles[n]) : ""),
  icon = (n) =>
    '<span class="icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    (icons[n] || icons.File) +
    "</svg></span>";
const act = (a, v = "") => ' data-a="' + esc(a) + '" data-v="' + esc(v) + '"';
const button = (txt, a, v = "", ic = "", style = "primary") =>
  '<button class="' +
  style +
  '"' +
  act(a, v) +
  ">" +
  (ic ? icon(ic) : "") +
  esc(txt) +
  "</button>";
const round = (ic, a, label, v = "") =>
  '<button class="round" aria-label="' +
  esc(label) +
  '" title="' +
  esc(label) +
  '"' +
  act(a, v) +
  ">" +
  icon(ic) +
  "</button>";
const row = (ic, name, sub, a = "", v = "", end = "") =>
  "<" +
  (a ? "button" : "div") +
  ' class="row"' +
  (a ? act(a, v) : "") +
  '><span class="symbol">' +
  icon(ic) +
  '</span><span class="grow wrap"><b>' +
  esc(name) +
  "</b>" +
  (sub ? "<br><small>" + esc(sub) + "</small>" : "") +
  '</span><span class="end">' +
  (end ||
    (a === "nav" ? icon(state.lang === "ar" ? "ChevronLeft" : "ArrowRight") : "")) +
  "</span></" +
  (a ? "button" : "div") +
  ">";
const tile = (ic, label, a, v) =>
  '<button class="tile"' +
  act(a, v) +
  ">" +
  icon(ic) +
  esc(label) +
  "</button>";
const tag = (s) => '<span class="tag">' + esc(s) + "</span>";
const titleBlock = (n, sub = "") =>
  '<div class="title"><h1>' +
  esc(title(n)) +
  '</h1><p class="sub">' +
  esc(sub) +
  "</p></div>";
const empty = (ic, name, sub) =>
  '<div class="empty"><span class="symbol">' +
  icon(ic) +
  "</span><h3>" +
  esc(name) +
  '</h3><p class="sub">' +
  esc(sub) +
  "</p></div>";
const kv = (a, b) =>
  '<div class="keyval"><span>' +
  esc(a) +
  "</span><span>" +
  esc(b) +
  "</span></div>";
const field = (id, val, hint, action, ic, label) =>
  '<div class="field">' +
  icon("Link") +
  '<input id="' +
  id +
  '" autocomplete="off" dir="auto" value="' +
  esc(val) +
  '" placeholder="' +
  esc(hint) +
  '" aria-label="' +
  esc(hint) +
  '">' +
  (action ? round(ic, action, label) : "") +
  "</div>";
const chip = (name, a, v, on) =>
  button(name, a, v, "", "chip" + (on ? " active" : ""));
const bytes = (b) =>
  !b
    ? t("غير محدد", "Unknown")
    : b < 1048576
      ? Math.ceil(b / 1024) + " KB"
      : (b / 1048576).toFixed(1) + " MB";
const nameOf = (m) => (state.lang === "en" && m.titleEn ? m.titleEn : m.title);
const cleanIndex = (m) => {
  const i = m.options.findIndex((o) => o.clean === true);
  return i < 0 ? 0 : i;
};
const optLabel = (o) =>
  o.kind === "audio"
    ? t("صوت فقط", "Audio only")
    : o.kind === "image"
      ? t("صورة", "Image")
      : o.height
        ? o.height + "p"
        : t("جودة المصدر", "Source quality");
const kindName = (k) =>
  ({
    video: t("فيديو", "Video"),
    audio: t("صوت", "Audio"),
    image: t("صورة", "Image"),
  })[k] || k;
const kindIcon = (k) =>
  ({ video: "Video", audio: "Music", image: "Image" })[k] || "File";
const st = (k) =>
  ({
    all: t("الكل", "All"),
    running: t("قيد التنزيل", "Active"),
    queued: t("الانتظار", "Queued"),
    done: t("مكتمل", "Complete"),
    failed: t("فشل", "Failed"),
    held: t("مؤجل", "On hold"),
  })[k] || k;
const job = () => state.jobs.find((j) => j.id === focusId);
const errors = {
  igAccount: [
    "اربط حساب Instagram الاحترافي المصرّح به من الإعدادات، وتحقق من صلاحية الرمز.",
    "Connect your authorized Instagram professional account in Settings and check token validity.",
  ],
  igMissing: [
    "لم يُعثر على المنشور ضمن أحدث ألف منشور في الحساب المرتبط.",
    "Post not found in the latest 1,000 posts of the connected account.",
  ],
  invalid: [
    "أدخل رابطًا صالحًا يبدأ بـ http أو https.",
    "Enter a valid link starting with http or https.",
  ],
  unsupported: [
    "لم يُعثر على فيديو قابل للتنزيل في هذه الصفحة. جرّب رابط الملف الأصلي أو رابط HLS.",
    "No downloadable video was found on this page. Try the original file or an HLS link.",
  ],
  private: [
    "الوصول مقيّد أو عطّل الناشر التنزيل.",
    "Access is restricted or the publisher disabled downloads.",
  ],
  youtube: [
    "يوتيوب يرفض الطلب من الخادم مؤقتًا (فحص البوتات). أعد المحاولة بعد دقيقة.",
    "YouTube is temporarily blocking the server (bot check). Retry in a minute.",
  ],
  login: [
    "هذا المحتوى يتطلب تسجيل الدخول أو حسابًا مدفوعًا، ولا يمكن جلبه دون كوكيز.",
    "This content requires a login or paid account and cannot be fetched without cookies.",
  ],
  drm: [
    "الفيديو محمي بـDRM (Widevine/PlayReady) ولا يمكن تنزيله قانونيًا.",
    "The video is DRM-protected (Widevine/PlayReady) and cannot be downloaded.",
  ],
  geo: [
    "الفيديو محجوب جغرافيًا من موقع الخادم.",
    "The video is geo-blocked from the server's location.",
  ],
  live: [
    "هذا بث مباشر. انتظر انتهاءه أو نزّل التسجيل بعد نشره.",
    "This is a live stream. Wait until it ends or download the recording afterwards.",
  ],
  timeout: [
    "استغرق الاستخراج وقتًا طويلًا. أعد المحاولة أو جرّب رابطًا آخر.",
    "Extraction took too long. Retry or try another link.",
  ],
  empty: [
    "الصفحة لا تحتوي وسائط قابلة للتنزيل.",
    "The page contains no downloadable media.",
  ],
  network: [
    "تعذّر الاتصال بالمصدر. تحقق من الشبكة وأعد المحاولة.",
    "Could not reach the source. Check your network and retry.",
  ],
  clean: [
    "لم يؤكد المصدر وجود نسخة بلا علامة مائية.",
    "The source did not identify a watermark-free version.",
  ],
  storage: [
    "تعذّر حفظ الملف. تحقق من المساحة المتاحة.",
    "Could not save the file. Check available storage.",
  ],
};
function msg(e) {
  return t(...(errors[e] || errors.network));
}
function toast(s) {
  $("#toast").textContent = s;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("#toast").textContent = ""), 3400);
}
function switchTo(n) {
  if (sections.includes(n)) {
    stack = [];
    tab = n;
  } else if (n !== page) stack.push(page);
  page = n;
  render();
  scrollTo(0, 0);
  if (n === 28 && AZ.native) {
    pollStatuses();
    if (!state.statuses.loading) loadStatuses().catch(() => {});
  }
}
function back() {
  analysisToken++;
  if (page >= 2 && page <= 4 && !state.intro) {
    page = Math.max(2, page - 1);
  } else page = stack.pop() || tab;
  render();
}
window.azBack = () => {
  if (stack.length || page !== tab) {
    back();
    return true;
  }
  if (tab !== 5) {
    switchTo(5);
    return true;
  }
  return false;
};
function sourceCard() {
  return (
    '<div class="glass">' +
    (AZ.native
      ? row(
          "Camera",
          "Instagram",
          t(
            "فيديو وصور حسابك الاحترافي المرتبط",
            "Your connected professional account’s videos and photos",
          ),
        )
      : "") +
    row(
      "Globe",
      "PeerTube",
      t("فيديوهات يسمح ناشرها بالتنزيل", "Publisher-enabled downloads"),
    ) +
    row(
      "Share2",
      "Mastodon",
      t("مرفقات المنشورات العامة", "Public post attachments"),
    ) +
    row(
      "ShieldCheck",
      t("ملف الناشر", "Publisher manifest"),
      t(
        "نسخ وجودات يحددها الناشر في ملف AZ",
        "Publisher-declared versions and watermark status",
      ),
    ) +
    row(
      "Link",
      "HTTPS",
      t("روابط الملفات الأصلية المباشرة", "Direct original media files"),
    ) +
    "</div>"
  );
}
function home() {
  return (
    '<div class="hero"><img src="media/az.webp" alt="AZ"><h1 dir="ltr">AZ Downloader</h1><p class="sub">' +
    t(
      "أي رابط فيديو من أي موقع: صفحات، روابط مباشرة، أو بث HLS.",
      "Any video link from any site: pages, direct files, or HLS streams.",
    ) +
    "</p></div>" +
    field(
      "link",
      input,
      t("الصق رابط الفيديو أو الصفحة هنا…", "Paste a video or page link…"),
      "paste",
      "Clipboard",
      t("لصق", "Paste"),
    ) +
    button(
      t("تحليل الرابط", "Analyze link"),
      "analyze",
      "",
      "ArrowDownToLine",
    ) +
    '<div class="grid">' +
    tile("Share2", t("من مواقع التواصل", "Social sources"), "sources") +
    tile("Globe", t("من موقع ويب", "From the web"), "nav", 13) +
    '</div><div class="grid">' +
    tile("Layers", title(12), "nav", 12) +
    tile("CirclePlay", t("تجربة ملف محلي", "Try a sample"), "sample", "coast") +
    "</div><h2>" +
    t("الملفات الأخيرة", "Recent files") +
    "</h2>" +
    (state.jobs
      .filter((j) => j.status === "done")
      .slice(0, 2)
      .map((j) => fileRow(j))
      .join("") ||
      empty(
        "FolderOpen",
        t("مكتبتك جاهزة", "Your library is ready"),
        t(
          "ستجد ملفاتك هنا بعد أول تنزيل.",
          "Your first download will appear here.",
        ),
      ))
  );
}
function intro() {
  if (page === 1)
    return (
      '<div class="intro"><img class="biglogo" src="media/az.webp" alt="AZ"><h1 dir="ltr">AZ Downloader</h1>' +
      tag("PRO") +
      '<div class="spinner"></div></div>'
    );
  const i = page - 2;
  return (
    '<div class="intro"><img class="art" src="media/' +
    ["sources", "quality", "folders"][i] +
    '.webp" alt=""><h1>' +
    [
      t("حمّل من مصادرك", "Save from your sources"),
      t("اختر الجودة المناسبة", "Choose your quality"),
      t("مكتبة منظمة", "An organized library"),
    ][i] +
    '</h1><p class="sub">' +
    [
      t(
        "شارك رابطًا أو الصقه لاكتشاف الملفات التي يتيحها الناشر.",
        "Share or paste a link to discover files offered by the publisher.",
      ),
      t(
        "قارن دقة الملف وحجمه، واختر النسخة الأصلية المتاحة.",
        "Compare file size and resolution. Choose an available original.",
      ),
      t(
        "اجمع الفيديو والصور والصوت في مجلداتك وشغّلها وقتما تريد.",
        "Organize your files into folders and play them offline.",
      ),
    ][i] +
    '</p><div class="dots">' +
    [0, 1, 2]
      .map((k) => '<b class="' + (k === i ? "on" : "") + '"></b>')
      .join("") +
    "</div></div>" +
    button(
      page === 4 ? t("ابدأ الآن", "Get started") : t("التالي", "Next"),
      "next",
      "",
      "ArrowLeft",
    )
  );
}
function mediaArt(m) {
  return m.art
    ? '<img class="cover" src="' + esc(m.art) + '" alt="">'
    : '<div class="visual">' + icon(kindIcon(m.options[0].kind)) + "</div>";
}
let previewActive = false;
function preview(m, o) {
  if (!previewActive)
    return (
      '<button class="previewCover" aria-label="' +
      esc(t("فتح المعاينة", "Open preview")) +
      '"' +
      act("preview") +
      ">" +
      mediaArt(m) +
      "<span>" +
      icon("CirclePlay") +
      "</span></button>"
    );
  const url = esc(o.url);
  if (o.kind === "image")
    return '<img class="cover" src="' + url + '" alt="' + esc(nameOf(m)) + '">';
  const element = o.kind === "audio" ? "audio" : "video";
  return (
    "<" +
    element +
    ' class="player" controls playsinline preload="metadata" src="' +
    url +
    '"></' +
    element +
    ">"
  );
}
function mediaPage() {
  if (!item) return empty("Link", t("اختر ملفًا", "Choose a file"), title(5));
  const o = item.options[variant] || item.options[0];
  let h =
    titleBlock(page) +
    (page === 7 ? preview(item, o) : mediaArt(item)) +
    "<h2>" +
    esc(nameOf(item)) +
    '</h2><div class="meta">' +
    tag(item.source) +
    tag(kindName(o.kind)) +
    (item.duration ? tag(item.duration + " s") : "") +
    (o.clean === true
      ? tag(t("بلا علامة مائية", "No watermark"))
      : o.clean === false
        ? tag(t("بعلامة مائية", "Watermarked"))
        : "") +
    "</div>";
  if (page === 7)
    return (
      h +
      (items.length > 1
        ? items
            .map((x, i) =>
              row(
                kindIcon(x.options[0].kind),
                nameOf(x),
                x.source,
                "pickItem",
                i,
                i === items.indexOf(item) ? icon("Check") : "",
              ),
            )
            .join("")
        : "") +
      button(title(8), "nav", 8, "SlidersHorizontal")
    );
  if (page === 8)
    return (
      h +
      "<h2>" +
      t("النسخ المتاحة", "Available versions") +
      "</h2>" +
      item.options
        .map(
          (x, i) =>
            '<button class="row ' +
            (variant === i ? "selected" : "") +
            '"' +
            act("quality", i) +
            ">" +
            icon(variant === i ? "CircleCheck" : "Monitor") +
            '<b class="grow">' +
            esc(optLabel(x)) +
            " · " +
            esc(x.ext.toUpperCase()) +
            esc(wmTag(x)) +
            "</b><small>" +
            bytes(x.size) +
            "</small></button>",
        )
        .join("") +
      water(o) +
      row(
        "Folder",
        t("مجلد الحفظ", "Save folder"),
        state.folder,
        "chooseFolder",
      ) +
      button(title(9), "nav", 9, "Download")
    );
  return (
    h +
    '<div class="glass">' +
    kv(
      t("الصيغة والجودة", "Format and quality"),
      o.ext.toUpperCase() + " · " + optLabel(o),
    ) +
    kv(t("الحجم", "Size"), bytes(o.size)) +
    kv(t("الحفظ في", "Save in"), state.folder) +
    "</div>" +
    water(o) +
    button(t("تنزيل الآن", "Download now"), "enqueue", "now", "Download") +
    button(
      t("إضافة إلى الانتظار", "Hold in queue"),
      "enqueue",
      "hold",
      "Clock",
      "secondary",
    ) +
    button(t("إلغاء", "Cancel"), "nav", 5, "", "link")
  );
}
const wmTag = (o) =>
  o.clean === true
    ? t(" · بلا علامة", " · no watermark")
    : o.clean === false
      ? t(" · بعلامة مائية", " · watermarked")
      : "";
function water(o) {
  if (o.clean === true)
    return row(
      "ShieldCheck",
      t("نسخة نظيفة بلا علامة مائية", "Clean version, no watermark"),
      t(
        "الملف كما نشره المصدر دون علامة التطبيق أو اسم الحساب.",
        "The file exactly as published, without app or account watermark.",
      ),
    );
  if (o.clean === false)
    return row(
      "TriangleAlert",
      t("النسخة المتاحة تحمل علامة مائية", "Available version is watermarked"),
      t(
        "لم يوفّر المصدر نسخة نظيفة لهذا الرابط.",
        "The source offers no watermark-free version for this link.",
      ),
    );
  return row(
    "ShieldCheck",
    t("حالة العلامة غير مؤكدة", "Watermark status unknown"),
    t(
      "يُحفظ الملف كما أتاحه المصدر.",
      "Saved exactly as supplied by the source.",
    ),
  );
}
function fileRow(j) {
  return row(
    kindIcon(j.option.kind),
    j.name,
    optLabel(j.option) +
      " · " +
      bytes(j.size || j.option.size) +
      (j.saved ? t(" · في الاستوديو", " · in gallery") : ""),
    "file",
    j.id,
  );
}
function relTime(ts) {
  const s = Math.max(0, (Date.now() - (ts || Date.now())) / 1000);
  if (s < 60) return t("الآن", "now");
  if (s < 3600) return Math.floor(s / 60) + t(" د", "m");
  if (s < 86400) return Math.floor(s / 3600) + t(" س", "h");
  if (s < 604800) return Math.floor(s / 86400) + t(" ي", "d");
  return new Date(ts).toLocaleDateString(state.lang === "en" ? "en" : "ar");
}
const clockOf = (s) =>
  Math.floor(s / 60) + ":" + String(Math.round(s % 60)).padStart(2, "0");
const jobMatch = (j, k) =>
  k === "all" || j.status === k || (k === "queued" && j.status === "held");
const jobHit = (j) => {
  if (!jobQuery) return true;
  const q = jobQuery.trim().toLowerCase();
  return (j.name + " " + (j.media.source || "") + " " + (j.option.ext || ""))
    .toLowerCase()
    .includes(q);
};
function jobCard(j) {
  const progress = Math.max(
    0,
    Math.min(100, Math.round(100 * (j.progress || 0))),
  );
  const badge =
    j.option.kind === "audio"
      ? "MP3"
      : j.option.height
        ? j.option.height + "p"
        : j.option.ext.toUpperCase();
  const busy = ["running", "queued", "held"].includes(j.status);
  return (
    '<article class="glass jcard" data-job="' +
    esc(j.id) +
    '"><span class="jthumb">' +
    (j.media.art
      ? '<img src="' + esc(j.media.art) + '" alt="">'
      : icon(kindIcon(j.option.kind))) +
    '<span class="jbadge">' +
    esc(badge) +
    "</span></span>" +
    '<div class="jbody"><b>' +
    esc(j.name) +
    "</b>" +
    '<div class="jmeta">' +
    esc(j.media.source || "") +
    " · " +
    bytes(j.size || j.option.size) +
    (j.media.duration ? " · " + clockOf(j.media.duration) : "") +
    " · " +
    relTime(j.date) +
    "</div>" +
    (busy
      ? '<div class="bar"><i data-bar="' +
        esc(j.id) +
        '" style="width:' +
        progress +
        '%"></i></div><div class="jmeta"><b class="num" data-pct="' +
        esc(j.id) +
        '">' +
        progress +
        '%</b><span data-speed="' +
        esc(j.id) +
        '">' +
        (j.speed ? " · " + bytes(j.speed) + "/s" : "") +
        "</span></div>"
      : "") +
    '<div class="jactions">' +
    (j.status === "done"
      ? '<button class="mini"' +
        act("play", j.id) +
        ">" +
        icon("Play") +
        t("تشغيل", "Play") +
        "</button>" +
        '<button class="mini"' +
        act("shareFile", j.id) +
        ">" +
        icon("Share2") +
        t("مشاركة", "Share") +
        "</button>"
      : j.status === "failed"
        ? '<button class="mini"' +
          act("run", j.id) +
          ">" +
          icon("RotateCcw") +
          t("إعادة", "Retry") +
          "</button>"
        : "") +
    '<button class="mini"' +
    act("deleteJob", j.id) +
    ">" +
    icon("Trash2") +
    t("حذف", "Delete") +
    "</button></div></div>" +
    '<span class="pill ' +
    j.status +
    '">' +
    esc(st(j.status)) +
    "</span></article>"
  );
}
function downloads() {
  const all = state.jobs;
  const done = all.filter((j) => j.status === "done");
  const active = all.filter((j) =>
    ["running", "queued", "held"].includes(j.status),
  );
  const failed = all.filter((j) => j.status === "failed");
  const queued = all.filter((j) => ["queued", "held"].includes(j.status));
  const used = done.reduce((n, j) => n + (j.size || j.option.size || 0), 0);
  const ordered = all.filter((j) => jobMatch(j, jobFilter) && jobHit(j));
  ordered.sort((a, b) =>
    jobSort === "size"
      ? (b.size || b.option.size) - (a.size || a.option.size)
      : jobSort === "old"
        ? (a.date || 0) - (b.date || 0)
        : (b.date || 0) - (a.date || 0),
  );
  const sections =
    jobFilter === "all"
      ? [
          [t("جاري التنزيل", "In progress"), active.filter(jobHit)],
          [t("مكتمل", "Completed"), done.filter(jobHit)],
          [t("فشل", "Failed"), failed.filter(jobHit)],
        ]
      : [[st(jobFilter), ordered]];
  const body = sections
    .filter(([, list]) => list.length)
    .map(
      ([head, list]) =>
        '<div class="grouphead">' + esc(head) + "</div>" +
        list.map(jobCard).join(""),
    )
    .join("");
  return (
    titleBlock(
      10,
      t(
        "تابع ملفاتك من الانتظار حتى الاكتمال.",
        "Follow your files from queue to completion.",
      ),
    ) +
    '<div class="stats">' +
    [
      ["ok", done.length, t("مكتمل", "Done")],
      ["", active.length, t("نشط", "Active")],
      ["", queued.length, t("بالانتظار", "Queued")],
      ["fail", failed.length, t("فشل", "Failed")],
    ]
      .map(
        ([cls, n, label]) =>
          '<div class="stat ' +
          cls +
          '"><b>' +
          n +
          "</b><small>" +
          esc(label) +
          "</small></div>",
      )
      .join("") +
    "</div>" +
    '<div class="storage">' +
    icon("HardDrive") +
    "<span>" +
    esc(t("المساحة المستخدمة", "Storage used")) +
    "</span><b>" +
    (used ? bytes(used) : "0 MB") +
    "</b></div>" +
    field("jobSearch", jobQuery, t("بحث في التنزيلات", "Search downloads")) +
    '<div class="chips scroll">' +
    ["all", "running", "queued", "done", "failed"]
      .map((k) => chip(st(k), "filterJob", k, jobFilter === k))
      .join("") +
    "</div>" +
    '<div class="chips scroll">' +
    chip(t("الأحدث", "Newest"), "jobSort", "new", jobSort === "new") +
    chip(t("الأقدم", "Oldest"), "jobSort", "old", jobSort === "old") +
    chip(t("الأكبر", "Largest"), "jobSort", "size", jobSort === "size") +
    "</div>" +
    (body ||
      empty(
        "Download",
        t("لا توجد مهام هنا", "No tasks here"),
        t(
          "أضف رابطًا من الرئيسية أو من المتصفح.",
          "Add a link from Home or Browser.",
        ),
      )) +
    (done.length || failed.length
      ? '<div class="actions">' +
        (done.length
          ? button(
              t("مسح المكتملة", "Clear completed"),
              "clearDone",
              "",
              "Trash2",
              "link",
            )
          : "") +
        (failed.length
          ? button(
              t("إعادة محاولة الفاشلة", "Retry failed"),
              "retryFailed",
              "",
              "RotateCcw",
              "link",
            )
          : "") +
        "</div>"
      : "") +
    button(title(12), "nav", 12, "Layers", "secondary")
  );
}
function library() {
  let list = state.jobs.filter(
    (j) =>
      j.status === "done" &&
      (!onlyFav || j.fav) &&
      (!folderFilter || j.folder === folderFilter) &&
      (libFilter === "all" || j.option.kind === libFilter) &&
      j.name.toLowerCase().includes(query.toLowerCase()),
  );
  if (sort === "name") list.sort((a, b) => a.name.localeCompare(b.name));
  return (
    titleBlock(
      14,
      onlyFav
        ? t("المفضلة", "Favorites")
        : folderFilter ||
            t(
              "جميع ملفاتك المحفوظة في مكان واحد.",
              "All your saved files in one place.",
            ),
    ) +
    field("search", query, t("بحث في الملفات", "Search files")) +
    '<div class="chips">' +
    ["all", "video", "image", "audio"]
      .map((k) =>
        chip(
          k === "all" ? st(k) : kindName(k),
          "filterLib",
          k,
          k === libFilter,
        ),
      )
      .join("") +
    '</div><div class="actions">' +
    button(
      sort === "new"
        ? t("الأحدث أولًا", "Newest first")
        : t("حسب الاسم", "By name"),
      "sort",
      "",
      "",
      "link",
    ) +
    button(title(19), "nav", 19, "Folder", "link") +
    "</div>" +
    (onlyFav || folderFilter
      ? button(t("كل الملفات", "All files"), "resetLib", "", "", "link")
      : "") +
    (selected.size
      ? button(
          t("نقل المحدد", "Move selected") + " (" + selected.size + ")",
          "moveSelected",
          "",
          "Folder",
        )
      : "") +
    (list.length
      ? '<div class="grid">' +
        list
          .map(
            (j) =>
              '<article class="media"><button class="wide sectionbtn"' +
              act("file", j.id) +
              ">" +
              mediaArt(j.media) +
              "<b>" +
              esc(j.name) +
              "</b><br><small>" +
              esc(j.option.ext.toUpperCase()) +
              " · " +
              bytes(j.size || j.option.size) +
              '</small></button><div><label><input type="checkbox" class="check"' +
              act("select", j.id) +
              (selected.has(j.id) ? " checked" : "") +
              "> " +
              t("تحديد", "Select") +
              "</label></div></article>",
          )
          .join("") +
        "</div>"
      : empty(
          "Library",
          t("لا توجد ملفات مطابقة", "No matching files"),
          t(
            "جرّب تنزيل ملف أو تغيير البحث.",
            "Download a file or adjust your search.",
          ),
        ))
  );
}
function details() {
  const j = job();
  if (!j) return empty("Folder", t("الملف غير متاح", "File unavailable"), "");
  let h =
    titleBlock(page) +
    mediaArt(j.media) +
    '<h2 class="wrap">' +
    esc(j.name) +
    '</h2><div class="glass">' +
    kv(t("المصدر", "Source"), j.media.source) +
    kv(t("الصيغة", "Format"), j.option.ext.toUpperCase()) +
    kv(t("الجودة", "Quality"), optLabel(j.option)) +
    kv(t("الحجم", "Size"), bytes(j.size || j.option.size)) +
    kv(
      t("تاريخ الإضافة", "Added"),
      new Date(j.date).toLocaleDateString(state.lang),
    ) +
    kv(t("المجلد", "Folder"), j.folder) +
    kv(t("الحالة", "Status"), st(j.status)) +
    "</div>";
  if (page === 11)
    return (
      h +
      jobCard(j) +
      '<div class="glass">' +
      kv(
        t("المنقول", "Transferred"),
        bytes((j.size || j.option.size) * (j.progress || 0)),
      ) +
      kv(
        t("سرعة النقل", "Transfer speed"),
        j.speed ? bytes(j.speed) + "/s" : "—",
      ) +
      "</div>" +
      (AZ.native && j.status === "running" && j.option.url.startsWith("https:")
        ? button(
            t("إيقاف مؤقت عند دعم المصدر", "Pause if supported"),
            "pauseNative",
            j.id,
            "Pause",
            "secondary",
          )
        : "") +
      (j.error ? '<p class="warn">' + esc(msg(j.error)) + "</p>" : "") +
      (["failed", "held"].includes(j.status)
        ? button(t("إعادة التشغيل", "Start again"), "run", j.id, "RotateCcw")
        : "")
    );
  return (
    h +
    button(t("فتح الملف", "Open file"), "play", j.id, "Play") +
    '<div class="grid">' +
    tile(
      "Star",
      j.fav
        ? t("إزالة من المفضلة", "Unfavorite")
        : t("إضافة للمفضلة", "Favorite"),
      "fav",
      j.id,
    ) +
    tile("Share2", t("مشاركة الملف", "Share file"), "shareFile", j.id) +
    tile("FileText", t("إعادة تسمية", "Rename"), "rename", j.id) +
    tile("Trash2", t("حذف الملف", "Delete file"), "delete", j.id) +
    "</div>"
  );
}
function batchPage() {
  return (
    titleBlock(
      12,
      t(
        "أدخل رابطًا في كل سطر ثم حدّد الملفات.",
        "Enter one link per line, then select files.",
      ),
    ) +
    '<div class="glass"><textarea id="batch" dir="ltr" aria-label="URLs" placeholder="https://…">' +
    esc(batchText) +
    "</textarea>" +
    button(
      busyBatch ? t("جارٍ الفحص…", "Checking…") : title(6),
      "checkBatch",
      "",
      "Search",
    ) +
    "</div>" +
    batch
      .map((r, i) =>
        r.error
          ? row("TriangleAlert", r.url, msg(r.error))
          : '<div class="glass"><label><input type="checkbox" class="check"' +
            act("batchToggle", i) +
            (r.on ? " checked" : "") +
            "> <b>" +
            esc(nameOf(r.media)) +
            '</b></label><select class="wide" data-batch-option="' +
            i +
            '">' +
            r.media.options
              .map(
                (o, k) =>
                  '<option value="' +
                  k +
                  '" ' +
                  (k === r.v ? "selected" : "") +
                  ">" +
                  esc(optLabel(o) + " · " + bytes(o.size)) +
                  "</option>",
              )
              .join("") +
            "</select></div>",
      )
      .join("") +
    (batch.some((r) => r.on)
      ? button(
          t("تنزيل المحدد", "Download selected"),
          "startBatch",
          "",
          "Layers",
        )
      : "")
  );
}
function browserPage() {
  return (
    titleBlock(
      13,
      t(
        "افتح الموقع واختر رابط التنزيل الذي يتيحه الناشر.",
        "Open a website and select a publisher-provided download.",
      ),
    ) +
    field("address", browserURL, t("عنوان الموقع", "Website address")) +
    button(t("فتح تبويب", "Open tab"), "browse", "", "Globe") +
    "<h2>" +
    t("التبويبات", "Tabs") +
    "</h2>" +
    (browserTabs.length
      ? browserTabs
          .map((u, i) => row("Globe", new URL(u).hostname, u, "reopen", i))
          .join("")
      : empty(
          "Compass",
          t("ابدأ بعنوان موقع", "Start with a website"),
          t(
            "تُعرض روابط التنزيل الصريحة في المتصفح المدمج.",
            "The built-in browser lists explicit download links.",
          ),
        )) +
    button(
      t("تحليل العنوان الحالي", "Analyze current address"),
      "analyzeAddress",
      "",
      "Link",
      "secondary",
    )
  );
}
function player() {
  const j = job();
  if (!j) return "";
  let body = "";
  if (page === 15)
    body =
      '<video class="player" controls playsinline poster="' +
      esc(j.media.art || "") +
      '" src="' +
      esc(objectURL) +
      '"></video>';
  if (page === 16)
    body =
      '<div class="visual">' +
      icon("Headphones") +
      '<div class="wave">' +
      Array.from(
        { length: 29 },
        (_, i) =>
          '<i style="height:' +
          (14 + Math.abs(Math.sin(i * 1.8)) * 52) +
          'px"></i>',
      ).join("") +
      '</div></div><audio class="wide" controls src="' +
      esc(objectURL) +
      '"></audio>';
  if (page === 17)
    body =
      '<div class="pan"><img class="zoom" src="' +
      esc(objectURL || j.media.art) +
      '" alt="' +
      esc(j.name) +
      '"></div><label>' +
      t("تكبير", "Zoom") +
      ' <input id="zoom" type="range" min="100" max="300" value="100"></label><div class="grid">' +
      tile("ArrowRight", t("السابق", "Previous"), "nextImage", -1) +
      tile("ArrowLeft", t("التالي", "Next"), "nextImage", 1) +
      "</div>";
  return (
    titleBlock(page) +
    body +
    "<h2>" +
    esc(j.name) +
    '</h2><div class="meta">' +
    tag(j.option.ext.toUpperCase()) +
    tag(optLabel(j.option)) +
    "</div>" +
    button(t("مشاركة", "Share"), "shareFile", j.id, "Share2", "secondary")
  );
}
function settings() {
  const on = (v) => (v ? t("مفعّل", "On") : t("متوقف", "Off"));
  return (
    titleBlock(
      22,
      t(
        "المظهر والتنزيل والتخزين في صفحة واحدة.",
        "Appearance, downloads and storage in one page.",
      ),
    ) +
    '<div class="section"><h2>' + t("عام", "General") + "</h2></div>" +
    (AZ.native
      ? row(
          "Camera",
          "Instagram",
          t("ربط حساب منشئ المحتوى", "Connect a creator account"),
          "igAccount",
        )
      : "") +
    row(
      "Palette",
      t("المظهر", "Appearance"),
      state.light ? t("فاتح", "Light") : t("داكن", "Dark"),
      "theme",
    ) +
    row(
      "Languages",
      t("لغة التطبيق", "Language"),
      state.lang === "ar" ? "العربية" : "English",
      "lang",
    ) +
    row(
      "Folder",
      t("مجلد الحفظ", "Save folder"),
      state.folder,
      "chooseFolder",
    ) +
    row(
      "Bell",
      t("تنبيهات داخل التطبيق", "In-app alerts"),
      state.notify ? t("مفعّلة", "Enabled") : t("متوقفة", "Off"),
      "notify",
    ) +
    '<div class="section"><h2>' + t("التنزيل", "Downloads") + "</h2></div>" +
    row(
      "Layers",
      t("التنزيلات المتزامنة", "Concurrent downloads"),
      String(state.parallel),
      "parallel",
    ) +
    row(
      "RotateCcw",
      t("محاولات إعادة التنزيل", "Retry attempts"),
      String(state.retries),
      "retries",
    ) +
    row(
      "ShieldCheck",
      t("نسخ بلا علامة فقط", "Watermark-free only"),
      on(state.clean),
      "clean",
    ) +
    row(
      "Wifi",
      t("Wi-Fi فقط للمهام الأصلية", "Wi-Fi only for native tasks"),
      on(state.wifi),
      "wifi",
    ) +
    row(
      "FileText",
      t("إضافة التاريخ إلى الأسماء", "Date-prefixed names"),
      on(state.dateNames),
      "dateNames",
    ) +
    row(
      "HardDrive",
      t("وفّر المساحة بعد الحفظ", "Free space after saving"),
      on(state.saveSpace),
      "saveSpace",
    ) +
    (AZ.native
      ? row(
          "Trash2",
          t("تنظيف الملفات المؤقتة", "Clean temporary files"),
          t(
            "الأجزاء المتروكة للعينات المحلية",
            "Abandoned local sample fragments",
          ),
          "cleanTemp",
        ) +
        row(
          "Eraser",
          t("حذف نسخ التطبيق", "Delete app copies"),
          t(
            "يُبقي ملفات الاستوديو ويحرّر المساحة المكررة",
            "Keeps the gallery files, frees the duplicates",
          ),
          "cleanCopies",
        )
      : "") +
    row(
      "Server",
      t("سيرفر التحليل", "Analysis server"),
      AZ.serverConfig() || t("تلقائي", "Automatic"),
      "serverUrl",
    ) +
    '<div class="section"><h2>' + t("التطبيق", "App") + "</h2></div>" +
    row("Download", title(10), "", "nav", 10) +
    row("Info", title(24), "", "nav", 24)
  );
}
function pageBody() {
  if (page <= 4) return intro();
  if ([7, 8, 9].includes(page)) return mediaPage();
  if ([11, 18].includes(page)) return details();
  if ([15, 16, 17].includes(page)) return player();
  switch (page) {
    case 5:
      return home();
    case 6:
      return (
        titleBlock(6) +
        '<div class="glass center"><div class="spinner"></div><h2>' +
        t("جارٍ فحص المصدر…", "Checking source…") +
        '</h2><p class="sub wrap">' +
        esc(input) +
        "</p></div>" +
        row("Link", t("فحص الرابط", "Validate URL"), "") +
        row("Layers", t("قراءة نسخ المصدر", "Read available versions"), "")
      );
    case 10:
      return downloads();
    case 12:
      return batchPage();
    case 13:
      return browserPage();
    case 14:
      return library();
    case 19:
      return (
        titleBlock(19) +
        button(
          t("إنشاء مجلد", "Create folder"),
          "newFolder",
          "",
          "FolderPlus",
        ) +
        state.folders
          .map(
            (f) =>
              '<div class="glass">' +
              row(
                "Folder",
                f,
                state.jobs.filter((j) => j.folder === f && j.status === "done")
                  .length +
                  " " +
                  t("ملفات", "files"),
                "openFolder",
                f,
              ) +
              (f !== "AZ Downloads"
                ? button(
                    t("إعادة تسمية", "Rename"),
                    "renameFolder",
                    f,
                    "",
                    "link",
                  ) +
                  button(
                    t("حذف المجلد الفارغ", "Delete empty folder"),
                    "deleteFolder",
                    f,
                    "",
                    "link",
                  )
                : "") +
              "</div>",
          )
          .join("")
      );
    case 20:
      return (
        titleBlock(20) +
        field("histSearch", histQuery, t("بحث في السجل", "Search history")) +
        (state.history.length
          ? button(
              t("مسح السجل", "Clear history"),
              "clearHistory",
              "",
              "Trash2",
              "link",
            )
          : "") +
        (state.history
          .filter((x) => x.includes(histQuery))
          .map((u) =>
            row("Clock", u, t("تحليل مجددًا", "Analyze again"), "retryLink", u),
          )
          .join("") || empty("Clock", t("السجل فارغ", "History is empty"), ""))
      );
    case 22:
      return settings();
    case 24:
      return (
        titleBlock(24) +
        '<div class="hero"><img src="media/az.webp" alt="AZ"><h1>AZ Downloader</h1>' +
        tag("PRO · " + VERSION) +
        "</div>" +
        row(
          "Shield",
          t("الخصوصية", "Privacy"),
          t(
            "تُحفظ المكتبة والسجل على جهازك. يتصل التطبيق بالمصدر عند تحليل رابط أو تنزيله.",
            "Library and history stay on your device. Links are sent to the source when you analyze or download.",
          ),
        ) +
        row(
          "Info",
          t("الملفات الأصلية", "Original files"),
          t(
            "تُحفظ الوسائط كما يوفرها صاحب المصدر. حالة العلامة قد تكون غير معروفة.",
            "Media is saved as supplied. Watermark status may be unknown.",
          ),
        ) +
        row(
          "FileText",
          t("التراخيص", "Licenses"),
          "Flutter · BSD / Lucide · ISC & MIT",
          "licenses",
        ) +
        row(
          "Folder",
          t("ملفات التطبيق", "App files"),
          t(
            "تُحفظ الملفات في مساحة التطبيق الخاصة.",
            "Files are kept in private app storage.",
          ),
        ) +
        row(
          "Image",
          t("الصور ومشاركة الملفات", "Photos and sharing"),
          t(
            "اختر وجهة التصدير من قائمة المشاركة عند فتح ملف.",
            "Choose the destination in the share sheet when exporting a file.",
          ),
        ) +
        row(
          "Bell",
          t("إشعارات المكتبة", "Library alerts"),
          t(
            "تظهر داخل التطبيق ويمكن إيقافها من الإعدادات.",
            "Shown in-app and can be turned off in Settings.",
          ),
        )
      );
    case 25:
      return (
        titleBlock(25) +
        '<div class="section"><h2>' + t("الأدوات", "Tools") + "</h2></div>" +
        row("Library", title(14), t("كل ما نزّلته، بالمجلدات", "Everything you saved, by folder"), "nav", 14) +
        row("Star", t("المفضلة", "Favorites"), "", "favorites") +
        row("Layers", title(12), "", "nav", 12) +
        row("Folder", title(19), "", "nav", 19) +
        row("Clock", title(20), "", "nav", 20) +
        '<div class="section"><h2>' +
        t("متقدم", "Advanced") +
        "</h2></div>" +
        row(
          "Link",
          t("ربط منشور بالأصل", "Connect a post to its original"),
          t(
            "نسخ الناشر بلا علامة وبجودات مختلفة",
            "Publisher-supplied clean versions and qualities",
          ),
          "bindPost",
        ) +
        Object.keys(AZ.bindings())
          .map((url) =>
            row("Link", url, t("إلغاء الربط", "Disconnect"), "unbindPost", url),
          )
          .join("") +
        '<div class="section"><h2>' + t("التطبيق", "App") + "</h2></div>" +
        row("Settings", title(22), "", "nav", 22) +
        row("Info", title(24), "", "nav", 24) +
        row(
          "Share2",
          t("مشاركة اسم التطبيق", "Share app name"),
          "AZ Downloader PRO",
          "shareApp",
        )
      );
    case 28:
      return statusesPage();
    case 27:
      return (
        titleBlock(27) +
        empty(
          "TriangleAlert",
          t("لم يكتمل الطلب", "Request incomplete"),
          msg(failure),
        ) +
        button(t("تعديل الرابط", "Edit link"), "nav", 5, "Link") +
        button(
          t("إعادة المحاولة", "Try again"),
          "analyze",
          "",
          "RotateCcw",
          "secondary",
        )
      );
  }
}
let lastAppearance = "";
function badge() {
  const failed = state.jobs.filter((j) => j.status === "failed").length;
  const running = state.jobs.filter((j) =>
    ["running", "queued"].includes(j.status),
  ).length;
  if (!failed && !running) return "";
  return (
    '<i class="dot' +
    (failed ? " bad" : "") +
    '">' +
    (failed || running) +
    "</i>"
  );
}
function render() {
  const appearance = state.lang + state.light;
  if (AZ.native && lastAppearance !== appearance) {
    lastAppearance = appearance;
    AZ.host("appearance", { lang: state.lang, light: state.light }).catch(
      () => {},
    );
  }
  document.documentElement.className = state.light ? "light" : "";
  document.documentElement.dir = state.lang === "ar" ? "rtl" : "ltr";
  document.documentElement.lang = state.lang;
  const main = sections.includes(page);
  const header =
    page === 1
      ? ""
      : "<header>" +
        (page <= 4
          ? button(t("تخطي", "Skip"), "finish", "", "", "link")
          : main
            ? round("Bell", "bell", t("النتائج", "Results"))
            : round(
                state.lang === "ar" ? "ArrowRight" : "ArrowLeft",
                "back",
                t("رجوع", "Back"),
              )) +
        '<div class="brand"><img class="logo" src="media/az.webp" alt="">AZ Downloader</div><span class="pro">' +
        icon("Crown") +
        " PRO</span></header>";
  $("#app").innerHTML =
    '<div class="shell">' +
    header +
    '<main class="page ' +
    (main ? "" : "non") +
    '">' +
    pageBody() +
    "</main>" +
    (main
      ? '<nav class="nav">' +
        sections
          .map(
            (n, i) =>
              '<button class="' +
              (n === tab ? "active" : "") +
              '" ' +
              act("nav", n) +
              (n === tab ? ' aria-current="page"' : "") +
              ">" +
              icon(navIcons[i]) +
              esc(navLabels[n] ? t(...navLabels[n]) : title(n)) +
              (n === 10 ? badge() : "") +
              "</button>",
          )
          .join("") +
        "</nav>"
      : "") +
    "</div>";
  document.title = title(page) + " · AZ PRO";
}
function dialog(label, { value, choices, html = "", confirmText } = {}) {
  return new Promise((resolve) => {
    const d = document.createElement("dialog");
    d.innerHTML =
      "<h2>" +
      esc(label) +
      "</h2>" +
      html +
      (value !== undefined
        ? '<input class="wide" id="answer" value="' + esc(value) + '">'
        : "") +
      (choices
        ? choices
            .map((x, i) => button(x, "choice", i, "", "secondary"))
            .join("")
        : button(confirmText || t("تأكيد", "Confirm"), "yes")) +
      button(t("إغلاق", "Close"), "no", "", "", "link");
    document.body.append(d);
    d.showModal();
    const finish = (v) => {
      d.close();
      d.remove();
      resolve(v);
    };
    d.onclick = (e) => {
      const b = e.target.closest("[data-a]");
      if (!b) return;
      e.stopPropagation();
      finish(
        b.dataset.a === "choice"
          ? choices[+b.dataset.v]
          : b.dataset.a === "yes"
            ? (d.querySelector("input")?.value ?? true)
            : null,
      );
    };
    d.oncancel = (e) => {
      e.preventDefault();
      finish(null);
    };
  });
}
async function analyze(raw) {
  previewActive = false;
  input = raw.trim();
  const token = ++analysisToken;
  switchTo(6);
  let found;
  try {
    found = await AZ.resolve(input);
    if (state.clean)
      found = found
        .map((x) => ({
          ...x,
          options: x.options.filter((o) => o.clean === true),
        }))
        .filter((x) => x.options.length);
    if (!found.length) throw Error("clean");
    if (token !== analysisToken || page !== 6) return;
    items = found;
    item = found[0];
    variant = cleanIndex(item);
    state.history = [input, ...state.history.filter((x) => x !== input)].slice(
      0,
      150,
    );
    save();
    page = 7;
    render();
  } catch (e) {
    if (token !== analysisToken || page !== 6) return;
    failure = e.message;
    page = 27;
    render();
  }
}
function createJob(m, v, held) {
  const j = {
    id: crypto.randomUUID
      ? crypto.randomUUID()
      : Date.now().toString(36) + Math.random().toString(36).slice(2),
    media: m,
    option: m.options[v],
    name:
      (state.dateNames ? new Date().toISOString().slice(0, 10) + " · " : "") +
      nameOf(m),
    folder: state.folder,
    date: Date.now(),
    status: held ? "held" : "queued",
    progress: 0,
    size: 0,
    speed: 0,
    attempt: 0,
  };
  state.jobs.unshift(j);
  return j;
}
function changed() {
  save();
  if (
    [10, 11, 14, 18].includes(page) &&
    !document.activeElement?.matches("input")
  )
    render();
}
function statusBanner(kind, ic, head, sub, extra = "") {
  return (
    '<div class="wstatus is-' +
    kind +
    '"><span class="symbol">' +
    icon(ic) +
    '</span><span class="grow wrap"><b>' +
    esc(head) +
    "</b><small>" +
    esc(sub) +
    "</small></span>" +
    (extra || "") +
    "</div>"
  );
}
function statusDirsBlock(info, appName) {
  const dirs = Array.isArray(info.dirs) ? info.dirs : [];
  if (!dirs.length) return "";
  return (
    '<div class="section"><h2>' +
    t("المجلدات التي نفحصها", "Folders we check") +
    "</h2></div>" +
    (info.sdk
      ? row(
          "Smartphone",
          t("أندرويد " + info.sdk, "Android " + info.sdk),
          info.mode === "allfiles"
            ? t("الصلاحية: الوصول إلى جميع الملفات", "Access: all files")
            : t("الصلاحية: قراءة التخزين", "Access: storage read"),
        )
      : "") +
    dirs
      .map((d) =>
        row(
          d.exists ? "FolderOpen" : "Folder",
          appName(d.app),
          d.path.replace(/^\/storage\/emulated\/0\//, "") +
            " · " +
            (!d.exists
              ? t("غير موجود", "not found")
              : !d.readable
                ? t("غير مقروء — الصلاحية ناقصة", "not readable — access missing")
                : d.count + t(" ملف", " files")),
        ),
      )
      .join("") +
    row(
      "Copy",
      t("انسخ تقرير الفحص", "Copy the scan report"),
      t(
        "إن لم تظهر الحالات، أرسل لنا هذا التقرير.",
        "If statuses stay empty, send us this report.",
      ),
      "statusCopy",
    )
  );
}
function statusesPage() {
  const s = state.statuses;
  const info = s.info || {};
  const sources = Array.isArray(info.sources) ? info.sources : [];
  const appName = (k) =>
    k === "manual"
      ? t("المجلد المختار", "Chosen folder")
      : k === "business"
        ? t("واتساب بزنس", "WhatsApp Business")
        : t("واتساب", "WhatsApp");
  const count = s.list.length;
  const refresh = round("RotateCcw", "statuses", t("تحديث", "Refresh"));
  const dirs = Array.isArray(info.dirs) ? info.dirs : [];
  const auto = dirs.filter((d) => d.app !== "manual");
  const blind = auto.length > 0 && auto.every((d) => !d.readable) && !count;
  let banner;
  if (!AZ.native)
    banner = statusBanner(
      "info",
      "Info",
      t("المتابعة من التطبيق فقط", "App only"),
      t(
        "حفظ الحالات يحتاج تطبيق أندرويد للوصول إلى مجلد واتساب.",
        "Saving statuses needs the Android app to reach the WhatsApp folder.",
      ),
      refresh,
    );
  else if (s.error === "permission" || info.access === false)
    banner = statusBanner(
      "warn",
      "Shield",
      t("غير جاهز: الصلاحية ناقصة", "Not ready: access missing"),
      t(
        "أندرويد يمنع قراءة مجلد الحالات دون «الوصول إلى جميع الملفات»: الإعدادات ← التطبيقات ← AZ Downloader.",
        "Android blocks the statuses folder without “All files access”: Settings → Apps → AZ Downloader.",
      ),
      button(t("منح الصلاحية", "Grant access"), "statusPerm", "", "Shield", "secondary"),
    );
  else if (s.loading)
    banner = statusBanner(
      "info",
      "RotateCcw",
      t("جارٍ الفحص…", "Checking…"),
      t("نقرأ مجلد الحالات الآن.", "Reading the statuses folder."),
    );
  else if (s.error)
    banner = statusBanner(
      "bad",
      "TriangleAlert",
      t("تعذّر قراءة المجلد", "Could not read the folder"),
      t("أعد المحاولة بعد لحظات.", "Try again in a moment."),
      refresh,
    );
  else if (blind)
    banner = statusBanner(
      "warn",
      "FolderOpen",
      info.tree
        ? t("لا حالات في المجلد المختار", "No statuses in the chosen folder")
        : t("المجلد موجود لكن أندرويد يمنع قراءته", "The folder exists but Android blocks reading it"),
      info.tree
        ? t(
            "افتح حالة في واتساب ثم اضغط تحديث، أو اختر مجلدًا آخر.",
            "Open a status in WhatsApp and refresh, or pick another folder.",
          )
        : t(
            "أندرويد " +
              (info.sdk || "") +
              " لا يمنح التطبيقات قراءة مجلد تطبيق آخر. اختر مجلد الحالات مرة واحدة وسنحفظ الصلاحية.",
            "Android " +
              (info.sdk || "") +
              " does not let an app read another app's folder. Pick the statuses folder once and we keep the permission.",
          ),
      button(
        info.tree ? t("مجلد آخر", "Another folder") : t("اختر المجلد", "Pick the folder"),
        "statusFolder",
        "",
        "FolderOpen",
      ),
    );
  else if (!sources.length)
    banner = statusBanner(
      "bad",
      "TriangleAlert",
      t("لم يُعثر على واتساب", "WhatsApp not found"),
      t(
        "ثبّت واتساب وافتح حالة واحدة على الأقل، ثم اضغط تحديث.",
        "Install WhatsApp and open at least one status, then refresh.",
      ),
      refresh,
    );
  else if (!count)
    banner = statusBanner(
      "info",
      "Camera",
      t("واتساب موجود، لا توجد حالات الآن", "WhatsApp found, no statuses yet"),
      t(
        "افتح واتساب وشاهد حالة، وستظهر هنا خلال ثوانٍ. الحالات تنتهي بعد 24 ساعة.",
        "Open WhatsApp and view a status; it lands here within seconds. Statuses expire after 24 hours.",
      ),
      refresh,
    );
  else
    banner = statusBanner(
      "ok",
      "CircleCheck",
      t("جاهز — " + count + " حالة قابلة للحفظ", "Ready — " + count + " statuses to save"),
      t(
        "اختر ما تريد ثم اضغط حفظ، وستظهر في الاستوديو داخل مجلد AZ Downloader.",
        "Pick what you want, then save; they land in the gallery under AZ Downloader.",
      ),
      refresh,
    );
  const srcRows = sources.length
    ? '<div class="section"><h2>' +
      t("المصادر المكتشفة", "Detected sources") +
      "</h2></div>" +
      sources
        .map((x) =>
          row(
            x.app === "business" ? "Smartphone" : "Camera",
            appName(x.app),
            x.count
              ? x.count + " " + t("ملف في مجلد الحالات", "files in the statuses folder")
              : t("مجلد موجود بلا ملفات", "folder exists, empty"),
          ),
        )
        .join("")
    : "";
  const steps =
    '<div class="section"><h2>' +
    t("كيف ينزل الحفظ", "How saving works") +
    "</h2></div>" +
    row(
      "Camera",
      t("١. شاهد حالة في واتساب", "1. View a status in WhatsApp"),
      t("الحالات تبقى ٢٤ ساعة ثم تختفي.", "Statuses stay 24 hours, then expire."),
    ) +
    row(
      "Zap",
      t("٢. تظهر هنا تلقائيًا", "2. It shows up here by itself"),
      t(
        "نراقب مجلد الحالات، فلا تحتاج إلى تحديث يدوي.",
        "We watch the statuses folder, so no manual refresh.",
      ),
    ) +
    row(
      "Download",
      t("٣. اختر الحالات ثم احفظ", "3. Pick the statuses and save"),
      t("تُحفظ في الاستوديو دون علامة مائية.", "Saved to your gallery, no watermark."),
    );
  const head =
    titleBlock(28, t("من واتساب إلى الاستوديو", "From WhatsApp to your gallery")) +
    banner +
    srcRows;
  if (!count) return head + (AZ.native ? steps + statusDirsBlock(info, appName) : "");
  const all = statusPicked.size === count;
  return (
    head +
    '<div class="section"><h2>' +
    t("الحالات المتاحة", "Available statuses") +
    "</h2>" +
    (AZ.native && info.watching
      ? '<span class="hint">' + t("مباشر", "Live") + "</span>"
      : "") +
    (statusPicked.size
      ? '<span class="hint">' +
        t(statusPicked.size + " محدد", statusPicked.size + " selected") +
        "</span>"
      : "") +
    "</div>" +
    '<div class="wgrid">' +
    s.list
      .map(
        (x) =>
          '<button class="wcell' +
          (statusPicked.has(x.path) ? " on" : "") +
          '"' +
          act("statusPick", x.path) +
          ">" +
          (x.thumb
            ? '<img src="' + esc(x.thumb) + '" alt="">'
            : '<span class="wfallback">' +
              icon(x.kind === "video" ? "Video" : "Image") +
              "</span>") +
          (x.kind === "video" ? '<span class="wplay">' + icon("Play") + "</span>" : "") +
          '<span class="wcheck">' +
          (statusPicked.has(x.path) ? icon("Check") : "") +
          "</span></button>",
      )
      .join("") +
    "</div>" +
    '<div class="wbar">' +
    button(
      t(
        "حفظ المحدد (" + statusPicked.size + ")",
        "Save selected (" + statusPicked.size + ")",
      ),
      "statusSave",
      "",
      "Download",
      statusPicked.size ? "primary" : "secondary",
    ) +
    button(
      all
        ? t("إلغاء الكل", "Clear all")
        : t("حفظ الكل (" + count + ")", "Save all (" + count + ")"),
      all ? "statusNone" : "statusAll",
      "",
      all ? "X" : "Download",
      "secondary",
    ) +
    "</div>"
  );
}
let statusBusy = false;
let statusSig = "";
let statusQuick = "";
let statusTimer = 0;
const statusSigOf = (list, error) =>
  error + "|" + list.map((x) => x.path + ":" + x.time).sort().join("|");

function pollStatuses() {
  if (!AZ.native || statusTimer) return;
  statusTimer = setInterval(() => {
    if (page !== 28 || document.hidden || statusBusy) return;
    if (state.statuses.error === "permission") return;
    loadStatuses(true).catch(() => {});
  }, 3000);
  if (statusTimer.unref) statusTimer.unref();
}

async function loadStatuses(quiet) {
  if (statusBusy) return;
  statusBusy = true;
  if (!quiet) {
    state.statuses = { list: [], info: null, loading: true, error: "" };
    statusPicked = new Set();
    render();
  }
  const before = state.statuses.info;
  let info = before;
  try {
    info = await AZ.host("statusInfo");
  } catch (e) {}
  const quick =
    info && typeof info.total === "number"
      ? "q|" + info.access + "|" + info.total + "|" + info.newest
      : "";
  if (quiet && quick && quick === statusQuick && !state.statuses.error) {
    statusBusy = false;
    state.statuses.info = info;
    return;
  }
  let list = quiet ? state.statuses.list : [];
  let error = "";
  try {
    const r = await AZ.host("statuses");
    list = Array.isArray(r) ? r : [];
  } catch (e) {
    error = e.message === "permission" ? "permission" : "storage";
    list = [];
  }
  statusBusy = false;
  const sig = statusSigOf(list, error);
  if (quiet && sig === statusSig) {
    state.statuses.info = info;
    if ((before && before.access) !== (info && info.access)) render();
    return;
  }
  statusSig = sig;
  statusQuick = quick;
  state.statuses = { list, info, loading: false, error };
  const live = new Set(list.map((x) => x.path));
  statusPicked = new Set([...statusPicked].filter((p) => live.has(p)));
  render();
}
async function saveStatuses(paths) {
  const picked = state.statuses.list.filter((x) => paths.includes(x.path));
  if (!picked.length) {
    toast(t("اختر حالة أولًا", "Pick a status first"));
    return;
  }
  let ok = 0;
  for (const x of picked) {
    const ext = (x.name.split(".").pop() || "jpg").toLowerCase();
    const stamp = new Date(x.time || Date.now())
      .toISOString()
      .replace(/[-:T]/g, "")
      .slice(0, 14);
    try {
      await AZ.host("saveStatus", {
        path: x.path,
        name: "WA-" + stamp + "." + ext,
        kind: x.kind,
      });
      ok++;
    } catch (e) {}
  }
  toast(
    ok
      ? t("تم حفظ " + ok + " في الاستوديو", "Saved " + ok + " to the gallery")
      : msg("storage"),
  );
  if (ok) statusPicked = new Set();
  render();
}
function paint(j) {
  const bar = document.querySelector('[data-bar="' + j.id + '"]');
  if (!bar) return false;
  const p = Math.max(0, Math.min(100, Math.round(100 * (j.progress || 0))));
  bar.style.width = p + "%";
  const pct = document.querySelector('[data-pct="' + j.id + '"]');
  if (pct) pct.textContent = p + "%";
  const speed = document.querySelector('[data-speed="' + j.id + '"]');
  if (speed) speed.textContent = j.speed ? " · " + bytes(j.speed) + "/s" : "";
  return true;
}
function finishJob(j, ok, error = "network") {
  if (j.status === "done") return;
  j.status = ok ? "done" : "failed";
  j.speed = 0;
  j.error = ok ? "" : error;
  if (ok) j.progress = 1;
  if (state.notify)
    toast((ok ? t("اكتمل", "Saved") : t("فشل", "Failed")) + " · " + j.name);
  active.delete(j.id);
  changed();
  pump();
}
function pump() {
  if (gallery) return;
  let slots =
    state.parallel - state.jobs.filter((j) => j.status === "running").length;
  for (const j of [...state.jobs].reverse()) {
    if (slots <= 0) break;
    if (j.status !== "queued") continue;
    slots--;
    j.status = "running";
    j.error = "";
    active.set(j.id, true);
    save();
    transfer(j);
  }
}
async function transfer(j) {
  try {
    if (AZ.native) {
      if (j.pausedNative) {
        const resumed = await AZ.host("resume", { id: j.id });
        if (!resumed) throw Error("network");
        j.pausedNative = false;
        return;
      }
      await AZ.host("download", {
        id: j.id,
        url: j.option.url,
        ext: j.option.ext,
        name: j.name,
        retries: state.retries,
        wifi: state.wifi,
      });
      return;
    }
    const r = await fetch(j.option.url, {
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    if (!r.ok) throw Error("network");
    const typ = (r.headers.get("content-type") || "").split(";")[0];
    if (!AZ.formats[typ] && typ !== "application/octet-stream")
      throw Error("unsupported");
    const reader = r.body.getReader(),
      parts = [];
    let count = 0,
      last = performance.now(),
      lastBytes = 0,
      total = Number(r.headers.get("content-length")) || j.option.size;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      count += value.length;
      const now = performance.now();
      if (now - last > 350) {
        j.speed = ((count - lastBytes) * 1000) / (now - last);
        j.progress = total ? count / total : 0;
        lastBytes = count;
        last = now;
        changed();
      }
    }
    if (
      !count ||
      (total &&
        r.headers.get("content-length") &&
        count !== Number(r.headers.get("content-length")) &&
        !r.headers.get("content-encoding"))
    )
      throw Error("network");
    const file = new Blob(parts, { type: typ });
    await AZ.blob("put", j.id, file);
    j.size = count;
    finishJob(j, true);
  } catch (e) {
    if (
      !AZ.native &&
      j.attempt++ < state.retries &&
      !(e.name === "QuotaExceededError")
    ) {
      j.status = "queued";
      active.delete(j.id);
      changed();
      pump();
    } else
      finishJob(
        j,
        false,
        e.name === "QuotaExceededError" ? "storage" : e.message,
      );
  }
}
window.azProgress = (id, status, p, size, speed, reason, saved) => {
  const j = state.jobs.find((x) => x.id === id);
  if (!j || j.status === "done") return;
  if (p >= 0) j.progress = p;
  if (size > 0) j.size = size;
  j.speed = speed || 0;
  if (typeof saved === "string" && saved) j.saved = saved;
  if (status === "paused") {
    j.pausedNative = true;
    j.status = "held";
    active.delete(id);
    changed();
    pump();
    return;
  }
  if (status === "complete")
    saved ? finishJob(j, true) : finishJob(j, false, "storage");
  else if (["failed", "notFound", "canceled"].includes(status))
    finishJob(j, false, reason || "network");
  else if (!paint(j)) changed();
};
window.azShared = (url) => {
  if (typeof url === "string" && url.trim()) {
    state.intro = true;
    save();
    analyze(url);
  }
};
function releaseURL() {
  if (objectURL.startsWith("blob:")) URL.revokeObjectURL(objectURL);
  objectURL = "";
}
async function play(j) {
  if (!j) return;
  focusId = j.id;
  releaseURL();
  if (AZ.native) {
    await AZ.host("play", {
      id: j.id,
      ext: j.option.ext,
      kind: j.option.kind,
      name: j.name,
    });
    return;
  }
  const file = await AZ.blob("get", j.id);
  if (!file) throw Error("storage");
  objectURL = URL.createObjectURL(file);
  switchTo({ video: 15, audio: 16, image: 17 }[j.option.kind]);
}
async function shareFile(j) {
  if (AZ.native)
    return AZ.host("share", { id: j.id, ext: j.option.ext, name: j.name });
  const blob = await AZ.blob("get", j.id);
  if (!blob) throw Error("storage");
  const f = new File([blob], j.name + "." + j.option.ext, { type: blob.type });
  if (navigator.canShare?.({ files: [f] }))
    return navigator.share({ files: [f] });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = f.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
async function handle(a, v) {
  let j = state.jobs.find((x) => x.id === v);
  switch (a) {
    case "nav":
      switchTo(+v);
      return;
    case "statuses":
      await loadStatuses();
      return;
    case "statusPerm": {
      let opened = true;
      try {
        opened = await AZ.host("statusPermission");
      } catch (e) {
        opened = false;
      }
      toast(
        opened
          ? t("فعّل «الوصول إلى جميع الملفات» ثم ارجع", "Turn on “All files access”, then come back")
          : t("افتح الإعدادات ← التطبيقات ← AZ Downloader", "Open Settings → Apps → AZ Downloader"),
      );
      await loadStatuses();
      return;
    }
    case "statusFolder": {
      let uri = null;
      try {
        uri = await AZ.host("statusPick");
      } catch (e) {
        toast(t("تعذّر فتح منتقي المجلدات", "Could not open the folder picker"));
        return;
      }
      if (!uri) return;
      toast(t("تم اختيار المجلد", "Folder selected"));
      await loadStatuses();
      return;
    }
    case "statusPick":
      statusPicked.has(v) ? statusPicked.delete(v) : statusPicked.add(v);
      render();
      return;
    case "statusCopy": {
      const i = state.statuses.info || {};
      const lines = [
        "AZ " +
          VERSION +
          " · Android " +
          (i.sdk || "?") +
          " · " +
          (i.mode || "?") +
          " · access=" +
          (i.access ? "yes" : "no") +
          " · watching=" +
          (i.watching ? "yes" : "no"),
        "statuses=" +
          state.statuses.list.length +
          " · error=" +
          (state.statuses.error || "-"),
      ].concat(
        (Array.isArray(i.dirs) ? i.dirs : []).map(
          (d) =>
            d.app +
            ": " +
            d.path +
            " · exists=" +
            d.exists +
            " · readable=" +
            d.readable +
            " · files=" +
            d.count,
        ),
      );
      try {
        await AZ.host("copy", { text: lines.join("\n") });
        toast(t("تم النسخ", "Copied"));
      } catch (e) {
        toast(t("تعذر النسخ", "Could not copy"));
      }
      return;
    }
    case "statusSave":
      await saveStatuses([...statusPicked]);
      return;
    case "statusAll":
      await saveStatuses(state.statuses.list.map((x) => x.path));
      return;
    case "statusNone":
      statusPicked = new Set();
      render();
      return;
    case "back":
      back();
      return;
    case "bell":
      jobFilter = state.jobs.some((j) => j.status === "failed")
        ? "failed"
        : "all";
      switchTo(10);
      return;
    case "next":
      if (page < 4) {
        switchTo(page + 1);
        return;
      }
    case "finish":
      state.intro = true;
      save();
      switchTo(5);
      return;
    case "igAccount":
      await AZ.host("igAccount");
      return;
    case "paste":
      input = AZ.native
        ? await AZ.host("paste")
        : await navigator.clipboard.readText();
      render();
      return;
    case "analyze":
      await analyze(input);
      return;
    case "sample":
      await analyze("az:sample/" + v);
      return;
    case "bindPost": {
      const post = await dialog(t("رابط منشور التواصل", "Social post URL"), {
        value: "",
      });
      if (!post) return;
      const manifest = await dialog(
        t("رابط ملف الناشر ‎.az-media.json", "Publisher .az-media.json URL"),
        { value: "" },
      );
      if (!manifest) return;
      await AZ.bind(post.trim(), manifest.trim());
      toast(
        t(
          "تم ربط المنشور بالنسخ الأصلية",
          "Post connected to original versions",
        ),
      );
      break;
    }
    case "unbindPost":
      if (await dialog(t("إلغاء ربط هذا المنشور؟", "Disconnect this post?")))
        AZ.unbind(v);
      break;
    case "sources":
      await dialog(t("المصادر المدعومة", "Supported sources"), {
        html: sourceCard(),
        confirmText: t("تم", "Done"),
      });
      return;
    case "retryLink":
      await analyze(v);
      return;
    case "preview":
      previewActive = true;
      break;
    case "pickItem":
      previewActive = false;
      item = items[+v];
      variant = cleanIndex(item);
      break;
    case "quality":
      variant = +v;
      break;
    case "chooseFolder": {
      let f = await dialog(t("اختر مجلد الحفظ", "Choose save folder"), {
        choices: state.folders,
      });
      if (f) state.folder = f;
      break;
    }
    case "enqueue":
      createJob(item, variant, v === "hold");
      save();
      switchTo(10);
      pump();
      return;
    case "task":
    case "file":
      if (!j) return;
      focusId = v;
      switchTo(a === "task" ? 11 : 18);
      return;
    case "pauseNative": {
      const ok = await AZ.host("pause", { id: v });
      if (!ok)
        toast(
          t(
            "الاستئناف غير متاح لهذه المهمة",
            "This task does not support resuming",
          ),
        );
      break;
    }
    case "filterJob":
      jobFilter = v;
      break;
    case "jobSort":
      jobSort = v;
      break;
    case "deleteJob": {
      const target = state.jobs.find((x) => x.id === v);
      if (!target) return;
      if (
        await dialog(
          t("حذف هذا العنصر من الجهاز؟", "Delete this item from your device?"),
        )
      ) {
        if (AZ.native)
          await AZ.host("delete", { id: v, ext: target.option.ext });
        else await AZ.blob("delete", v);
        state.jobs = state.jobs.filter((x) => x.id !== v);
        selected.delete(v);
        save();
      }
      break;
    }
    case "clearDone": {
      const list = state.jobs.filter((x) => x.status === "done");
      if (!list.length) return;
      if (
        await dialog(
          t(
            "حذف كل الملفات المكتملة من الجهاز؟",
            "Delete every completed file from your device?",
          ),
        )
      ) {
        for (const item of list) {
          if (AZ.native)
            await AZ.host("delete", { id: item.id, ext: item.option.ext });
          else await AZ.blob("delete", item.id);
        }
        const gone = new Set(list.map((x) => x.id));
        state.jobs = state.jobs.filter((x) => !gone.has(x.id));
        save();
      }
      break;
    }
    case "retryFailed": {
      const list = state.jobs.filter((x) => x.status === "failed");
      if (!list.length) return;
      for (const item of list) {
        item.status = "queued";
        item.attempt = 0;
        item.progress = 0;
        item.speed = 0;
      }
      save();
      pump();
      break;
    }
    case "hold":
      if (j?.status === "queued") j.status = "held";
      break;
    case "run":
      if (j && ["held", "failed"].includes(j.status)) {
        j.status = "queued";
        j.attempt = 0;
        j.progress = 0;
        save();
        pump();
      }
      break;
    case "checkBatch":
      if (busyBatch) return;
      busyBatch = true;
      batch = [];
      render();
      try {
        for (const url of [
          ...new Set(
            batchText
              .split(/\n/)
              .map((x) => x.trim())
              .filter(Boolean),
          ),
        ]) {
          try {
            for (let m of await AZ.resolve(url)) {
              if (state.clean)
                m = {
                  ...m,
                  options: m.options.filter((o) => o.clean === true),
                };
              if (!m.options.length) throw Error("clean");
              batch.push({ url, media: m, v: 0, on: true });
            }
          } catch (e) {
            batch.push({ url, error: e.message });
          }
        }
      } finally {
        busyBatch = false;
      }
      break;
    case "batchToggle":
      batch[+v].on = !batch[+v].on;
      break;
    case "startBatch":
      for (const r of batch.filter((x) => x.on)) createJob(r.media, r.v, false);
      batch = [];
      save();
      switchTo(10);
      pump();
      return;
    case "analyzeAddress":
      await analyze(browserURL);
      return;
    case "reopen":
    case "browse": {
      const u = AZ.https(a === "reopen" ? browserTabs[+v] : browserURL).href;
      browserURL = u;
      browserTabs = [u, ...browserTabs.filter((x) => x !== u)].slice(0, 12);
      if (AZ.native) {
        const link = await AZ.host("browse", { url: u, lang: state.lang });
        if (link) {
          await analyze(link);
          return;
        }
      } else window.open(u, "_blank", "noopener,noreferrer");
      break;
    }
    case "filterLib":
      libFilter = v;
      break;
    case "sort":
      sort = sort === "new" ? "name" : "new";
      break;
    case "resetLib":
      onlyFav = false;
      folderFilter = "";
      break;
    case "favorites":
      onlyFav = true;
      folderFilter = "";
      switchTo(14);
      return;
    case "openFolder":
      folderFilter = v;
      onlyFav = false;
      switchTo(14);
      return;
    case "select":
      if (selected.has(v)) selected.delete(v);
      else selected.add(v);
      break;
    case "moveSelected": {
      const f = await dialog(t("نقل إلى مجلد", "Move to folder"), {
        choices: state.folders,
      });
      if (f) {
        state.jobs
          .filter((x) => selected.has(x.id))
          .forEach((x) => (x.folder = f));
        selected.clear();
      }
      break;
    }
    case "newFolder":
    case "renameFolder": {
      let n = await dialog(
        a === "newFolder"
          ? t("اسم المجلد الجديد", "New folder name")
          : t("الاسم الجديد", "New name"),
        { value: a === "newFolder" ? "" : v },
      );
      n = n?.trim();
      if (!n || n === v) break;
      if (state.folders.includes(n)) {
        toast(t("الاسم مستخدم", "Name already in use"));
        return;
      }
      if (a === "newFolder") state.folders.push(n);
      else {
        state.folders[state.folders.indexOf(v)] = n;
        state.jobs.filter((x) => x.folder === v).forEach((x) => (x.folder = n));
        if (state.folder === v) state.folder = n;
      }
      break;
    }
    case "deleteFolder":
      if (state.jobs.some((x) => x.folder === v)) {
        toast(t("انقل الملفات أولًا", "Move its files first"));
        return;
      }
      if (await dialog(t("حذف المجلد الفارغ؟", "Delete empty folder?"))) {
        state.folders = state.folders.filter((x) => x !== v);
        if (state.folder === v) state.folder = "AZ Downloads";
      }
      break;
    case "fav":
      j.fav = !j.fav;
      break;
    case "rename": {
      const n = (
        await dialog(t("اسم الملف", "File name"), { value: j.name })
      )?.trim();
      if (n) j.name = n;
      break;
    }
    case "delete":
      if (
        await dialog(
          t("حذف هذا الملف من الجهاز؟", "Delete this file from your device?"),
        )
      ) {
        if (AZ.native) await AZ.host("delete", { id: v, ext: j.option.ext });
        else await AZ.blob("delete", v);
        state.jobs = state.jobs.filter((x) => x.id !== v);
        selected.delete(v);
        save();
        switchTo(14);
        return;
      }
      break;
    case "play":
      await play(j);
      return;
    case "shareFile":
      await shareFile(j);
      return;
    case "nextImage": {
      const images = state.jobs.filter(
        (x) => x.status === "done" && x.option.kind === "image",
      );
      await play(
        images[
          (images.indexOf(job()) + Number(v) + images.length) % images.length
        ],
      );
      return;
    }
    case "clearHistory":
      if (await dialog(t("مسح سجل الروابط؟", "Clear link history?")))
        state.history = [];
      break;
    case "theme":
      state.light = !state.light;
      break;
    case "lang":
      state.lang = state.lang === "ar" ? "en" : "ar";
      break;
    case "cleanTemp": {
      const n = await AZ.host("cleanTemp");
      toast(t("تم تنظيف ", "Removed ") + n);
      return;
    }
    case "dateNames":
    case "notify":
    case "wifi":
    case "clean":
      state[a] = !state[a];
      break;
    case "saveSpace":
      state.saveSpace = !state.saveSpace;
      if (AZ.native) await AZ.host("prefs", { saveSpace: state.saveSpace });
      break;
    case "cleanCopies": {
      try {
        const freed = await AZ.host("cleanCopies");
        toast(
          freed > 0
            ? t("حُرّر ", "Freed ") + Math.round(freed / 1048576) + " MB"
            : t("لا نسخ مكررة", "No duplicate copies"),
        );
      } catch (e) {
        toast(t("تعذّر الحذف", "Could not delete"));
      }
      return;
    }
    case "serverUrl": {
      const val = await dialog(t("عنوان سيرفر التحليل", "Analysis server URL"), {
        value: AZ.serverConfig(),
        confirmText: t("حفظ", "Save"),
      });
      if (val === null) return;
      AZ.setServer(val);
      toast(t("سيُستخدم عند التحليل القادم", "Used for the next analysis"));
      render();
      return;
    }
    case "parallel":
    case "retries": {
      const val = await dialog(
        a === "parallel"
          ? t("عدد المهام", "Concurrent tasks")
          : t("عدد المحاولات", "Retry count"),
        { choices: (a === "parallel" ? [1, 2, 3] : [0, 1, 2, 3]).map(String) },
      );
      if (val !== null) state[a] = +val;
      pump();
      break;
    }
    case "shareApp":
      if (AZ.native) await AZ.host("shareApp");
      else if (navigator.share)
        await navigator.share({ text: "AZ Downloader PRO" });
      else {
        await navigator.clipboard.writeText("AZ Downloader PRO");
        toast(t("تم النسخ", "Copied"));
      }
      return;
    case "licenses":
      if (AZ.native) await AZ.host("licenses");
      else
        await dialog(t("التراخيص", "Licenses"), {
          html: "<p>Lucide · ISC &amp; MIT. See LICENSE-lucide.</p>",
        });
      return;
  }
  save();
  render();
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-a]");
  if (b && !b.closest("dialog"))
    handle(b.dataset.a, b.dataset.v).catch((e) => toast(msg(e.message)));
});
document.addEventListener("change", (e) => {
  if (e.target.dataset.batchOption !== undefined)
    batch[+e.target.dataset.batchOption].v = +e.target.value;
});
document.addEventListener("input", (e) => {
  const el = e.target;
  switch (el.id) {
    case "link":
      input = el.value;
      break;
    case "address":
      browserURL = el.value;
      break;
    case "batch":
      batchText = el.value;
      break;
    case "zoom":
      $(".zoom").style.width = el.value + "%";
      break;
    case "jobSearch":
      jobQuery = el.value;
      break;
    case "search":
    case "histSearch": {
      if (el.id === "search") query = el.value;
      else histQuery = el.value;
      const end = el.selectionStart;
      render();
      const next = document.getElementById(el.id);
      next.focus();
      next.setSelectionRange(end, end);
      break;
    }
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && ["link", "address"].includes(e.target.id))
    handle(e.target.id === "link" ? "analyze" : "browse", "").catch((x) =>
      toast(msg(x.message)),
    );
  if (e.key === "Escape" && !document.querySelector("dialog[open]")) back();
});
async function boot() {
  render();
  if (AZ.native) {
    AZ.host("prefs", { saveSpace: state.saveSpace }).catch(() => {});
    try {
      const records = await AZ.host("restore");
      for (const j of state.jobs.filter((x) => x.status === "running")) {
        const r = records[j.id];
        if (r) window.azProgress(j.id, r.status, r.progress, r.size || 0, 0);
        else {
          j.status = "failed";
          j.error = "network";
        }
      }
    } catch {}
  } else
    for (const j of state.jobs.filter((x) => x.status === "running")) {
      const f = await AZ.blob("get", j.id);
      if (f) {
        j.size = f.size;
        j.progress = 1;
        j.status = "done";
      } else j.status = "queued";
    }
  save();
  pump();
  setTimeout(() => {
    if (page === 1 && !gallery) switchTo(state.intro ? 5 : 2);
  }, 850);
  AZ.warm();
  if (AZ.native) {
    const shared = await AZ.host("ready");
    if (shared) window.azShared(shared);
  }
}
const viewport = window.visualViewport;
if (viewport) {
  let full = viewport.height;
  const sync = () => {
    if (viewport.height > full) full = viewport.height;
    const typing = full - viewport.height > 120;
    document.documentElement.classList.toggle("kb", typing);
    const el = document.activeElement;
    if (typing && el && el.tagName === "INPUT")
      el.scrollIntoView({ block: "center", behavior: "smooth" });
  };
  viewport.addEventListener("resize", sync);
  viewport.addEventListener("scroll", sync);
}
boot().catch(() => toast(msg("storage")));

window.azStatusesChanged = () => {
  if (page === 28 && AZ.native && !statusBusy) loadStatuses(true).catch(() => {});
};
window.azResume = () => {
  AZ.warm();
  if (page === 28 && AZ.native && !statusBusy) loadStatuses(true).catch(() => {});
};
