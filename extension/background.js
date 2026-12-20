import { intervals, outcomes, requestSite, settings, sites } from "./sites.js";

const store = chrome.storage.local;
const active = new Map();
const alarmName = site => "keep:" + site.id;

// Serialize short state changes, never the network. A slow request to one site
// must not block a switch or a request for the other site.
let pending = Promise.resolve();
function enqueue(operation) {
  const task = pending.then(operation);
  pending = task.catch(error => console.error("SessionKeeper", error));
  return task;
}

async function read(site) {
  return settings((await store.get(site.id))[site.id]);
}

async function updateBadge() {
  const values = await store.get(sites.map(site => site.id));
  const states = sites.map(site => settings(values[site.id]));
  const count = states.filter(state => state.enabled).length;
  const problem = states.some(state => state.result && state.result !== "ok");
  await chrome.action.setBadgeBackgroundColor({ color: problem ? "#ad4b10" : "#117565" });
  await chrome.action.setBadgeText({ text: problem ? "!" : count ? String(count) : "" });
}

async function schedule(site, state) {
  const name = alarmName(site);
  const alarm = await chrome.alarms.get(name);
  if (!state.enabled) {
    if (alarm) await chrome.alarms.clear(name);
  } else if (alarm?.periodInMinutes !== state.minutes) {
    await chrome.alarms.create(name, {
      delayInMinutes: state.minutes,
      periodInMinutes: state.minutes
    });
  }
}

function cancel(site) {
  active.get(site.id)?.abort();
  active.delete(site.id);
}

function check(site) {
  if (active.has(site.id)) return;
  const controller = new AbortController();
  active.set(site.id, controller);
  requestSite(site, controller.signal).then(result => enqueue(async () => {
    // Ignore late responses after off, even when immediately turned back on.
    if (active.get(site.id) !== controller) return;
    active.delete(site.id);
    const state = await read(site);
    if (!state.enabled) return;
    if (outcomes[result].stop) state.enabled = false;
    await store.set({ [site.id]: { ...state, result, checkedAt: Date.now() } });
    if (!state.enabled) await schedule(site, state);
    await updateBadge();
  })).catch(error => console.error("SessionKeeper check failed", error));
}

async function configure(message) {
  const site = sites.find(item => item.id === message?.id);
  if (!site) throw new Error("Unknown site");
  const state = await read(site);
  const toggle = message.type === "toggle" && typeof message.enabled === "boolean";
  if (toggle) {
    cancel(site);
    state.enabled = message.enabled;
    state.result = null;
    state.checkedAt = null;
  } else if (message.type === "interval" && intervals.includes(message.minutes)) {
    state.minutes = message.minutes;
  } else {
    throw new Error("Invalid setting");
  }
  await store.set({ [site.id]: state });
  await schedule(site, state);
  if (toggle && state.enabled) check(site);
  await updateBadge();
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  enqueue(() => configure(message)).then(
    () => reply({ ok: true }),
    () => reply({ ok: false })
  );
  return true;
});

chrome.alarms.onAlarm.addListener(alarm => {
  const site = sites.find(item => alarmName(item) === alarm.name);
  if (!site) return;
  enqueue(async () => {
    const state = await read(site);
    if (state.enabled && state.minutes === alarm.periodInMinutes) check(site);
  });
});

// Alarms may disappear across browser restarts. Reconcile on every worker load,
// preserving existing deadlines so waking the worker never postpones a check.
function restore() {
  return enqueue(async () => {
    for (const site of sites) {
      const state = await read(site);
      await schedule(site, state);
      if (state.enabled && !state.checkedAt) check(site);
    }
    await updateBadge();
  });
}
chrome.runtime.onStartup.addListener(restore);
chrome.runtime.onInstalled.addListener(restore);
restore();
