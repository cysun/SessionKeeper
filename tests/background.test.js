import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { sites } from "../extension/sites.js";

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
    runtime: { id: "test", onMessage, onStartup, onInstalled: event() },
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
      reply: (body, status = 200) => resolve(new Response(body, { status }))
    });
  }));
  await import("../extension/background.js?case=" + encodeURIComponent(t.name));
  await setImmediate();

  async function configure(id, change) {
    const response = await new Promise(resolve =>
      onMessage.fire({ id, ...change }, { id: "test" }, resolve)
    );
    return response.ok;
  }
  return {
    state, alarms, badges, requests, scheduled,
    toggle: (id, enabled) => configure(id, { type: "toggle", enabled }),
    interval: (id, minutes) => configure(id, { type: "interval", minutes }),
    tick: async alarm => { onAlarm.fire(alarm); await setImmediate(); },
    startup: () => onStartup.fire()
  };
}

test("enables sites independently, checks immediately and honors each period", async t => {
  const w = await worker(t);
  assert.equal(w.requests.length, 0);
  assert.equal(w.alarms.size, 0);
  assert.equal(await w.interval("get", 2), true);
  assert.equal(w.alarms.size, 0);
  await w.toggle("portal", true);
  await w.toggle("get", true);
  assert.deepEqual(w.requests.map(r => r.url), sites.map(site => site.url));
  const original = w.alarms.get("keep:get");
  assert.equal(original.periodInMinutes, 2);
  assert.equal(w.alarms.get("keep:portal").periodInMinutes, 5);
  assert.equal(w.badges.at(-1), "2");
  await w.tick(original);
  assert.equal(w.requests.length, 2, "no overlap");
  w.requests[0].reply('{"Id":"private-response"}');
  w.requests[1].reply('<input name="ICSID" value="private-response">');
  await setImmediate();
  assert.equal(w.state.portal.result, "ok");
  assert.equal(w.state.get.result, "ok");
  assert.ok(!JSON.stringify(w.state).includes("private-response"));
  await w.interval("get", 10);
  assert.equal(w.alarms.get("keep:get").periodInMinutes, 10);
  await w.tick(original);
  assert.equal(w.requests.length, 2, "stale alarm");
  await w.toggle("portal", false);
  assert.equal(w.alarms.size, 1);
  await w.tick(w.alarms.get("keep:get"));
  assert.equal(w.requests.length, 3);
  assert.equal(w.requests[2].url, sites[1].url);
  assert.equal(w.badges.at(-1), "1");
});

test("disabling aborts an in-flight request and a late response cannot undo re-enabling", async t => {
  const w = await worker(t);
  await w.toggle("get", true);
  const alarm = w.alarms.get("keep:get");
  await w.toggle("get", false);
  assert.equal(w.requests[0].signal.aborted, true);
  await w.tick(alarm);
  assert.equal(w.requests.length, 1);
  assert.equal(w.badges.at(-1), "");
  await w.toggle("get", true);
  w.requests[1].reply('<input name="ICStateNum">');
  w.requests[0].reply("signed out", 401);
  await setImmediate();
  assert.equal(w.state.get.enabled, true);
  assert.equal(w.state.get.result, "ok");
});

test("stops only the signed-out site, retries temporary issues and clears the badge on recovery", async t => {
  const w = await worker(t);
  await w.toggle("get", true);
  await w.toggle("portal", true);
  w.requests[0].reply('<title>Sign In</title>');
  w.requests[1].reply("busy", 503);
  await setImmediate();
  assert.equal(w.state.get.enabled, false);
  assert.equal(w.state.portal.enabled, true);
  assert.equal(w.alarms.has("keep:get"), false);
  assert.equal(w.badges.at(-1), "!");
  await w.tick(w.alarms.get("keep:portal"));
  w.requests[2].reply('{"Id":"test-site"}');
  await w.toggle("get", true);
  w.requests[3].reply('<input name="ICSID">');
  await setImmediate();
  assert.equal(w.badges.at(-1), "2");
});

test("worker startup restores missing alarms, preserves deadlines and drops stale alarms", async t => {
  const w = await worker(t, {
    get: { enabled: true, minutes: 10, result: "ok", checkedAt: 1000 }
  }, [{ name: "keep:portal", periodInMinutes: 5 }]);
  assert.equal(w.alarms.size, 1);
  assert.equal(w.alarms.get("keep:get").periodInMinutes, 10);
  await w.startup();
  assert.deepEqual(w.scheduled, ["keep:get"]);
  assert.equal(w.requests.length, 0);
});

test("rejects arbitrary target and interval messages", async t => {
  t.mock.method(console, "error", () => {});
  const w = await worker(t);
  assert.equal(await w.toggle("https://example.org", true), false);
  assert.equal(await w.interval("get", 0.01), false);
  assert.equal(await w.toggle("portal", "yes"), false);
  assert.equal(w.requests.length, 0);
  assert.equal(w.alarms.size, 0);
  assert.deepEqual(w.state, {});
});
