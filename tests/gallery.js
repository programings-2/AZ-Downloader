/* Design fixtures are injected only by the screenshot tool. They are never loaded on mobile. */
window.designFrame = (n, theme) => {
  gallery = true;
  state.lang = "ar";
  state.light = theme === "light";
  state.intro = true;
  const now = Date.UTC(2026, 10, 20, 12, 30);
  items = AZ.samples.map((s) => AZ.sample(s.id));
  item = items[0];
  variant = 0;
  state.jobs = items.map((m, i) => ({
    id: "gallery-" + i,
    media: m,
    option: m.options[0],
    name: m.title,
    folder: "AZ Downloads",
    date: now - i * 800000,
    status: "done",
    progress: 1,
    size: m.options[0].size,
  }));
  const current = {
    ...state.jobs[0],
    id: "gallery-active",
    status: "running",
    progress: 0.67,
    speed: 47000,
  };
  state.jobs.unshift(current);
  state.folders = ["AZ Downloads", "رحلاتي", "موسيقى"];
  state.folder = "AZ Downloads";
  state.clean = false;
  state.notify = true;
  state.history = ["az:sample/coast", "az:sample/falls", "az:sample/tone"];
  state.notices = state.jobs
    .slice(1)
    .map((j) => ({ id: j.id, name: j.name, ok: true }));
  input = n === 5 ? "" : "az:sample/coast";
  browserURL = "https://peertube.tv";
  browserTabs = ["https://peertube.tv", "https://mastodon.social"];
  batchText = "az:sample/coast\naz:sample/falls";
  batch = items.slice(0, 2).map((m) => ({ media: m, on: true, v: 0 }));
  jobFilter = "all";
  libFilter = "all";
  onlyFav = false;
  folderFilter = "";
  query = "";
  selected.clear();
  focusId =
    n === 11
      ? current.id
      : n === 16
        ? "gallery-2"
        : n === 17
          ? "gallery-1"
          : "gallery-0";
  failure = "unsupported";
  page = n;
  tab = sections.includes(n) ? n : 5;
  stack = [];
  objectURL =
    n === 16
      ? "media/tone.m4a"
      : n === 17
        ? "media/falls.webp"
        : "media/coast-720.mp4";
  render();
  scrollTo(0, 0);
};
