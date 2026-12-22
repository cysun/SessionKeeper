// The outer GET page owns the idle clock. Events in a Faculty Center iframe
// do not bubble to its parent, so listen in each same-origin document too.
(() => {
  const events = [
    "keydown", "keyup", "input", "change", "click", "pointerdown", "pointerup",
    "pointermove", "wheel", "scroll", "touchstart", "touchmove", "focus", "pageshow"
  ];
  let controller;
  let minutes;
  let startedAt;
  let lastUsed;
  let watched;

  function activity(event) {
    if (event.isTrusted) lastUsed = Date.now();
  }

  function watch(doc) {
    if (!doc || watched.has(doc)) return;
    watched.add(doc);
    const options = { capture: true, passive: true, signal: controller.signal };
    for (const type of events) doc.defaultView.addEventListener(type, activity, options);
    doc.addEventListener("visibilitychange", event => {
      if (!doc.hidden) activity(event);
    }, options);
    doc.addEventListener("load", event => {
      if (event.target.matches?.("iframe, frame")) watch(event.target.contentDocument);
    }, options);
    for (const frame of doc.querySelectorAll("iframe, frame")) watch(frame.contentDocument);
  }

  function configure(state) {
    const enabled = state?.enabled === true && componentPage();
    if (enabled && controller && minutes === state.minutes) return;
    controller?.abort();
    controller = null;
    if (!enabled) return;
    minutes = state.minutes;
    startedAt = Date.now();
    lastUsed = document.hasFocus() ? startedAt : 0;
    controller = new AbortController();
    watched = new WeakSet();
    watch(document);
  }

  function componentPage() {
    if (!/^\/(psc|psp)\/CLAPRD\/EMPLOYEE\/SA\/c\/[\w.-]+\.GBL$/i.test(location.pathname)) return false;
    if (document.querySelector('input[type="password"], form[name="login"]')) return false;
    for (const name of new URLSearchParams(location.search).keys()) {
      if (/^(cmd|ICAction)$/i.test(name)) return false;
    }
    return true;
  }

  function eligible() {
    return document.readyState === "complete" && componentPage();
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || sender.tab || !controller || !eligible()) return;
    if (message?.type === "idleState") {
      reply({ startedAt, lastUsed });
    } else if (message?.type === "idleRefresh") {
      const monitor = controller;
      // Activity, navigation or a switch change can race the worker's decision.
      chrome.storage.local.get("get").then(({ get }) => {
        if (controller !== monitor || !Number.isFinite(message.deadline) || Date.now() >= message.deadline
          || get?.enabled !== true
          || get.minutes !== minutes || minutes !== message.minutes || !eligible()
          || Date.now() - Math.max(startedAt, lastUsed) < minutes * 60_000) {
          reply(false);
          return;
        }
        // Reopen the current component with a GET, never re-submit a form POST.
        // Drop the fragment so the browser doesn't just scroll within this document.
        startedAt = Date.now();
        location.replace(location.href.split("#")[0]);
        reply(true);
      }).catch(() => reply(false));
      return true;
    }
  });

  chrome.storage.local.onChanged.addListener(({ get }) => {
    if (get) configure(get.newValue);
  });
  chrome.storage.local.get("get").then(({ get }) => configure(get));
})();
