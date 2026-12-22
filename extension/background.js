import { getSite, outcomes, portal, requestPortal, settings, sites } from "./sites.js";
import { refreshWhenIdle } from "./idle-tabs.js";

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
  return settings(site, (await store.get(site.id))[site.id]);
}

async function updateBadge() {
  const values = await store.get(sites.map(site => site.id));
  const states = sites.map(site => settings(site, values[site.id]));
  const count = states.filter(state => state.enabled).length;
  const problem = states.some(state => state.result && state.result !== "ok");
  await chrome.action.setBadgeBackgroundColor({ color: problem ? "#ad4b10" : "#117565" });
  await chrome.action.setBadgeText({ text: problem ? "!" : count ? String(count) : "" });
}

async function schedule(site, state, when) {
  const name = alarmName(site);
  const alarm = await chrome.alarms.get(name);
  if (!state.enabled) {
    if (alarm) await chrome.alarms.clear(name);
  } else if (when || alarm?.periodInMinutes !== state.minutes) {
    await chrome.alarms.create(name, {
      ...(when ? { when } : { delayInMinutes: state.minutes }),
      periodInMinutes: state.minutes
    });
  }
}

function cancel(site) {
  active.get(site.id)?.abort();
  active.delete(site.id);
}

function check(site, initial) {
  if (active.has(site.id)) return;
  const controller = new AbortController();
  active.set(site.id, controller);
  const operation = site === getSite
    ? refreshWhenIdle(initial.minutes, controller.signal)
    : requestPortal(controller.signal);

  operation.then(result => enqueue(async () => {
    // Ignore late responses after off, even when immediately turned back on.
    if (active.get(site.id) !== controller) return;
    active.delete(site.id);
    const state = await read(site);
    if (!state.enabled) return;
    if (site === getSite) {
      if (state.minutes !== initial.minutes) return;
      // Check again at the last interaction plus the full idle interval.
      if (result.due) await schedule(site, state, result.due);
      const idleStatus = result.status ?? null;
      if (!result.requested && state.idleStatus === idleStatus) return;
      if (result.requested) state.checkedAt = Date.now();
      state.idleStatus = idleStatus;
      await store.set({ get: state });
      return;
    }

    if (outcomes[result].stop) state.enabled = false;
    state.result = result;
    state.checkedAt = Date.now();
    await store.set({ portal: state });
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
    state.checkedAt = null;
    if (site === portal) state.result = null;
    else state.idleStatus = null;
  } else if (message.type === "interval" && site.intervals.includes(message.minutes)) {
    if (site === getSite) cancel(site);
    state.minutes = message.minutes;
  } else {
    throw new Error("Invalid setting");
  }
  await store.set({ [site.id]: state });
  await schedule(site, state);
  if (toggle && site === portal && state.enabled) check(site, state);
  await updateBadge();
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL("popup.html")) return;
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
    if (state.enabled && state.minutes === alarm.periodInMinutes) check(site, state);
  });
});

// Alarms may disappear across browser restarts. Reconcile on every worker load,
// preserving existing deadlines so waking the worker never postpones a check.
function restore() {
  return enqueue(async () => {
    const values = await store.get(sites.map(site => site.id));
    for (const site of sites) {
      const saved = values[site.id];
      const state = settings(site, saved);
      // Persist interval upgrades and remove obsolete GET preferences and history.
      if (saved && Object.keys(saved).some(key => saved[key] !== state[key])) {
        await store.set({ [site.id]: state });
      }
      await schedule(site, state);
      if (site === portal && state.enabled && !state.checkedAt) check(site, state);
    }
    await updateBadge();
  });
}
chrome.runtime.onStartup.addListener(restore);
chrome.runtime.onInstalled.addListener(restore);
restore();
