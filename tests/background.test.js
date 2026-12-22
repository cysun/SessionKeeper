import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";

// Execute the actual worker with only its browser APIs replaced. Requests are
// resolved manually so responses can arrive after switches have changed.
async function worker(t, saved = {}, existing = []) {
  const state = structuredClone(saved);
  const alarms = new Map(existing.map(alarm => [alarm.name, alarm]));
  const event = () => ({ addListener(fn) { this.fire = fn; } });
  const onMessage = event();
  const onAlarm = event();
  const onStartup = event();
  const requests = [];
  const badges = [];
  const scheduled = [];
  globalThis.chrome = {
    runtime: { id: "test", onMessage, onStartup, onInstalled: event(), getURL: name => "chrome-extension://test/" + name },
    storage: { local: {
      async get(keys) {
        return Object.fromEntries([keys].flat().map(key => [key, structuredClone(state[key])]));
      },
      async set(values) { Object.assign(state, structuredClone(values)); }
    } },
    action: {
      async setBadgeBackgroundColor() {},
      async setBadgeText({ text }) { badges.push(text); }
    },
    alarms: {
      onAlarm,
      async get(name) { return alarms.get(name); },
      async clear(name) { return alarms.delete(name); },
      async create(name, options) {
        scheduled.push(name);
        alarms.set(name, { name, ...options });
      }
    }
  };
  t.after(() => { delete globalThis.chrome; });
  t.mock.method(globalThis, "fetch", (url, options) => new Promise(resolve => {
    requests.push({
      url, signal: options.signal,
      reply: (body, status = 200) => resolve(new Response(body, {
        status,
        headers: { "Content-Type": "application/json" }
      }))
    });
  }));
  await import("../extension/background.js?case=" + encodeURIComponent(t.name));
  await setImmediate();

  async function configure(id, change) {
    const response = await new Promise(resolve =>
      onMessage.fire({ id, ...change }, { id: "test", url: chrome.runtime.getURL("popup.html") }, resolve)
    );
    return response.ok;
  }
  return {
    state, alarms, badges, requests, scheduled,
    frame(message, url = "https://cmsweb.calstatela.edu/psc/CLAPRD/EMPLOYEE/SA/c/page") {
      return new Promise(resolve => {
        const pending = onMessage.fire(message, { id: "test", tab: { id: 1 }, frameId: 0, url }, resolve);
        if (!pending) resolve(undefined);
      });
    },
    toggle: (id, enabled) => configure(id, { type: "toggle", enabled }),
    configure,
    interval: (id, minutes) => configure(id, { type: "interval", minutes }),
    tick: async alarm => { onAlarm.fire(alarm); await setImmediate(); },
    startup: () => onStartup.fire()
  };
}

test("GET waits for idle while the portal immediately starts its own schedule", async t => {
  const w = await worker(t);
  assert.equal(w.requests.length, 0);
  assert.equal(w.alarms.size, 0);
  assert.equal(await w.interval("portal", 15), true);
  assert.equal(w.alarms.size, 0);
  await w.toggle("portal", true);
  await w.toggle("get", true);
  assert.deepEqual(w.requests.map(r => r.url), ["https://csula.sharepoint.com/sites/MyCalStateLA/_api/web?$select=Id"]);
  const original = w.alarms.get("keep:portal");
  assert.equal(original.periodInMinutes, 15);
  assert.equal(w.alarms.get("keep:get").periodInMinutes, 5);
  assert.equal(w.badges.at(-1), "2");
  await w.tick(original);
  assert.equal(w.requests.length, 1, "no overlap");
  w.requests[0].reply('{"Id":"private-response"}');
  await setImmediate();
  assert.equal(w.state.portal.result, "ok");
  assert.ok(!JSON.stringify(w.state).includes("private-response"));
  await w.interval("portal", 10);
  assert.equal(w.alarms.get("keep:portal").periodInMinutes, 10);
  await w.tick(original);
  assert.equal(w.requests.length, 1, "stale alarm");
  await w.toggle("get", false);
  assert.equal(w.alarms.size, 1);
  await w.tick(w.alarms.get("keep:portal"));
  assert.equal(w.requests.length, 2);
  assert.equal(w.badges.at(-1), "1");
});

test("upgrading a two-minute portal schedule replaces the alarm and preserves the last result", async t => {
  const oldAlarm = { name: "keep:portal", periodInMinutes: 2 };
  const portal = { enabled: true, minutes: 2, result: "ok", checkedAt: 1000 };
  const w = await worker(t, { portal }, [oldAlarm]);
  assert.deepEqual(w.state.portal, { ...portal, minutes: 5 });
  assert.equal(w.alarms.get("keep:portal").periodInMinutes, 5);
  await w.tick(oldAlarm);
  assert.equal(w.requests.length, 0);
  await w.tick(w.alarms.get("keep:portal"));
  assert.equal(w.requests.length, 1);
});

test("upgrading a two-minute idle schedule keeps GET enabled at five minutes and erases the old log", async t => {
  const oldAlarm = { name: "keep:get", periodInMinutes: 2 };
  const w = await worker(t, { get: {
    enabled: true, minutes: 2, mode: "refresh", result: null, checkedAt: 200,
    autoRenew: true, idleStatus: "requested", activity: [{ event: "requested", at: 200 }]
  } }, [oldAlarm]);
  assert.deepEqual(w.state.get, { enabled: true, minutes: 5, checkedAt: 200, idleStatus: null });
  assert.equal(w.alarms.get("keep:get").periodInMinutes, 5);
  await w.tick(oldAlarm);
  assert.equal(w.state.get.idleStatus, null);
  assert.equal(w.requests.length, 0);
  await w.startup();
  assert.equal(w.state.get.enabled, true);
  assert.deepEqual(w.scheduled, ["keep:get"]);
});

test("a legacy GET background schedule cannot start reloading pages on upgrade", async t => {
  const w = await worker(t, {
    get: { enabled: true, minutes: 10, result: "ok", checkedAt: 1000, autoRenew: true }
  }, [{ name: "keep:get", periodInMinutes: 10 }]);
  assert.deepEqual(w.state.get, { enabled: false, minutes: 10, checkedAt: null, idleStatus: null });
  assert.equal(w.alarms.size, 0);
  await w.toggle("get", true);
  assert.equal(w.alarms.get("keep:get").delayInMinutes, 10);
  assert.equal(w.requests.length, 0);
});

test("GET documents cannot change settings or add activity entries", async t => {
  const w = await worker(t);
  await w.toggle("get", true);
  const saved = structuredClone(w.state);
  await w.frame({ type: "toggle", id: "portal", enabled: true });
  await w.frame({ type: "getEvent", event: "warning" });
  assert.deepEqual(w.state, saved);
  assert.equal(w.requests.length, 0);
});

test("disabling aborts an in-flight request and a late response cannot undo re-enabling", async t => {
  const w = await worker(t);
  await w.toggle("portal", true);
  const alarm = w.alarms.get("keep:portal");
  await w.toggle("portal", false);
  assert.equal(w.requests[0].signal.aborted, true);
  await w.tick(alarm);
  assert.equal(w.requests.length, 1);
  assert.equal(w.badges.at(-1), "");
  await w.toggle("portal", true);
  w.requests[1].reply('{"Id":"test-site"}');
  w.requests[0].reply("signed out", 401);
  await setImmediate();
  assert.equal(w.state.portal.enabled, true);
  assert.equal(w.state.portal.result, "ok");
});

test("portal errors retry or stop as appropriate without changing GET", async t => {
  const w = await worker(t);
  await w.toggle("get", true);
  await w.toggle("portal", true);
  w.requests[0].reply("busy", 503);
  await setImmediate();
  assert.equal(w.state.portal.enabled, true);
  assert.equal(w.badges.at(-1), "!");
  await w.tick(w.alarms.get("keep:portal"));
  w.requests[1].reply('{"Id":"test-site"}');
  await setImmediate();
  assert.equal(w.badges.at(-1), "2");
  await w.tick(w.alarms.get("keep:portal"));
  w.requests[2].reply("<title>Sign In</title>");
  await setImmediate();
  assert.equal(w.state.portal.enabled, false);
  assert.equal(w.alarms.has("keep:portal"), false);
  assert.equal(w.state.get.enabled, true);
  assert.equal(w.alarms.has("keep:get"), true);
});

test("worker startup restores missing alarms, preserves deadlines and drops stale alarms", async t => {
  const w = await worker(t, {
    get: { enabled: true, minutes: 10, mode: "refresh", result: null, checkedAt: 1000 }
  }, [{ name: "keep:portal", periodInMinutes: 5 }]);
  assert.equal(w.alarms.size, 1);
  assert.equal(w.alarms.get("keep:get").periodInMinutes, 10);
  await w.startup();
  assert.deepEqual(w.scheduled, ["keep:get"]);
  assert.equal(w.requests.length, 0);
});

test("rejects invalid messages, removed GET controls and two-minute intervals for either site", async t => {
  t.mock.method(console, "error", () => {});
  const w = await worker(t);
  assert.equal(await w.toggle("https://example.org", true), false);
  assert.equal(await w.interval("get", 2), false);
  assert.equal(await w.interval("portal", 2), false);
  assert.equal(await w.interval("get", 0.01), false);
  assert.equal(await w.toggle("portal", "yes"), false);
  assert.equal(await w.configure("get", { type: "mode", mode: "ping" }), false);
  assert.equal(await w.configure("get", { type: "autoRenew", enabled: true }), false);
  assert.equal(w.requests.length, 0);
  assert.equal(w.alarms.size, 0);
  assert.deepEqual(w.state, {});
});

test("GET waits for the last interaction across tabs and refreshes only that tab", async t => {
  let now = 1_000_000;
  t.mock.method(Date, "now", () => now);
  const w = await worker(t);
  const lastUsed = now + 299_000;
  const refreshes = [];
  chrome.tabs = {
    async query({ url }) {
      assert.ok(url.every(pattern => pattern.startsWith("https://cmsweb.calstatela.edu/")));
      return [1, 2].map(id => ({
        status: "complete", id, url: "https://cmsweb.calstatela.edu/psc/CLAPRD/EMPLOYEE/SA/c/TEST.GBL",
        lastAccessed: id === 1 ? 950_000 : 900_000
      }));
    },
    async sendMessage(id, message, options) {
      assert.equal(options.frameId, 0);
      if (message.type === "idleState") return { startedAt: 1_000_000, lastUsed: id === 2 ? lastUsed : 0 };
      refreshes.push([id, message.type, message.minutes]);
      return true;
    }
  };
  await w.toggle("get", true);
  await w.startup();
  assert.equal(w.requests.length, 0);
  assert.equal(w.state.get.enabled, true);
  assert.equal(w.alarms.get("keep:get").delayInMinutes, 5);
  now += 300_000;
  await w.tick(w.alarms.get("keep:get"));
  assert.deepEqual(refreshes, []);
  assert.equal(w.alarms.get("keep:get").when, lastUsed + 300_000);
  now = lastUsed + 300_000;
  await w.tick(w.alarms.get("keep:get"));
  assert.deepEqual(refreshes, [[2, "idleRefresh", 5]]);
  assert.deepEqual(w.state.get, { enabled: true, minutes: 5, checkedAt: now, idleStatus: null });
  assert.equal(w.requests.length, 0);
});

test("GET startup, missing pages and cancellation never trigger a background request", async t => {
  const w = await worker(t, { get: { enabled: true, minutes: 5 } });
  const tab = { id: 1, status: "complete", url: "https://cmsweb.calstatela.edu/psc/CLAPRD/EMPLOYEE/SA/c/TEST.GBL" };
  const alarm = w.alarms.get("keep:get");
  chrome.tabs = { async query() { return []; } };
  await w.tick(alarm);
  assert.equal(w.state.get.idleStatus, "noTab");
  chrome.tabs.query = async () => [tab];
  chrome.tabs.sendMessage = async () => { throw new Error("No content script"); };
  await w.tick(alarm);
  assert.equal(w.state.get.idleStatus, "paused");
  let resolve;
  const sent = [];
  chrome.tabs.sendMessage = (_, message) => {
    sent.push(message.type);
    return new Promise(done => { resolve = done; });
  };
  await w.tick(alarm);
  await w.toggle("get", false);
  resolve({ startedAt: 1, lastUsed: 1 });
  await setImmediate();
  assert.deepEqual(sent, ["idleState"]);
  assert.equal(w.requests.length, 0);
  assert.equal(w.alarms.size, 0);
});
