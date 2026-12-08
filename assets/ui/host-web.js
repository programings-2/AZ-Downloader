/* Web host bridge: forwards the native channel protocol over JSON calls. */
window.AZHost = {
  postMessage: (s) => parent.postMessage(s, location.origin),
};
window.azReplyJson = (id, ok, json) => window.azReply(id, ok, JSON.parse(json));
window.azProgressJson = (json) => window.azProgress(...JSON.parse(json));
window.addEventListener("message", (e) => {
  if (e.source !== parent || typeof e.data !== "string") return;
  const m = JSON.parse(e.data);
  if (m.az === "shared") window.azShared(m.url);
});
