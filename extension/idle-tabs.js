import { getSite } from "./sites.js";

const origin = "https://" + getSite.host;
const components = [
  origin + "/psc/CLAPRD/EMPLOYEE/SA/c/*",
  origin + "/psp/CLAPRD/EMPLOYEE/SA/c/*"
];

// A suspended tab may never answer. Do not hold the next check open or
// deliver a stale navigation when that tab wakes up.
async function ask(tab, message) {
  const deadline = Date.now() + 5000;
  let timer;
  try {
    return await Promise.race([
      chrome.tabs.sendMessage(tab.id, { ...message, deadline }, { frameId: 0 }),
      new Promise(resolve => { timer = setTimeout(resolve, 5000); })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function refreshWhenIdle(minutes, signal) {
  try {
    const tabs = (await chrome.tabs.query({ url: components })).filter(tab =>
      !tab.discarded && tab.url?.startsWith(origin + "/"));
    if (!tabs.length) return { status: "noTab" };
    if (tabs.some(tab => tab.frozen || tab.pendingUrl || tab.status !== "complete")) return { status: "paused" };

    // Check the whole GET session. Never reload a different tab while the
    // user is interacting with GET, even in a second window.
    const readings = await Promise.all(tabs.map(tab => ask(tab, { type: "idleState" })));
    let target, latest = -1, idleSince = 0;
    for (const [i, tab] of tabs.entries()) {
      const reading = readings[i];
      if (!Number.isFinite(reading?.lastUsed) || !Number.isFinite(reading.startedAt)) return { status: "paused" };
      const used = Math.max(reading.lastUsed, tab.lastAccessed ?? 0);
      if (used > latest || (used === latest && tab.active)) {
        target = tab;
        latest = used;
      }
      idleSince = Math.max(idleSince, used, reading.startedAt);
    }
    const due = idleSince + minutes * 60_000;
    if (due > Date.now() || signal.aborted) return { due };
    const requested = await ask(target, { type: "idleRefresh", minutes });
    // A false reply means the page cancelled during the final check.
    return typeof requested === "boolean" ? { requested } : { status: "paused" };
  } catch {
    // The tab may have navigated away, closed or predated the content script.
    return { status: "paused" };
  }
}
