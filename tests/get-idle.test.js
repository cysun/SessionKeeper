import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { setImmediate } from "node:timers/promises";

const script = await readFile(new URL("../extension/get-idle.js", import.meta.url), "utf8");
const address = "https://cmsweb.calstatela.edu/psc/CLAPRD/EMPLOYEE/SA/c/NUI_FRAMEWORK.PT_AGSTARTPAGE_NUI.GBL?scname=Faculty";

function pageDocument(children = []) {
  const handlers = new Map();
  return {
    get defaultView() { return this; },
    readyState: "complete",
    hasFocus: () => true,
    querySelector: () => null,
    querySelectorAll: () => children.map(contentDocument => ({ contentDocument })),
    addEventListener(name, fn, { signal }) { handlers.set(name, { fn, signal }); },
    fire(name, event = {}) {
      const listener = handlers.get(name);
      if (listener && !listener.signal.aborted) listener.fn({ isTrusted: true, ...event });
    }
  };
}

async function page(url = address) {
  const frame = pageDocument();
  const document = pageDocument([frame]);
  const location = new URL(url);
  const visits = [];
  location.replace = href => visits.push(href);
  let now = 1_000_000, message, change;
  const state = { enabled: true, minutes: 5 };
  runInNewContext(script, {
    document, location, URLSearchParams, AbortController, Date: { now: () => now },
    chrome: {
      runtime: { id: "test", onMessage: { addListener(fn) { message = fn; } } },
      storage: { local: {
        async get() { return { get: { ...state } }; },
        onChanged: { addListener(fn) { change = fn; } }
      } }
    }
  });
  await setImmediate();
  return {
    frame, document, visits,
    tick(ms) { now += ms; },
    configure(changes) {
      Object.assign(state, changes);
      change({ get: { newValue: state } });
    },
    send(type = "idleRefresh", options = {}) {
      return new Promise(resolve => {
        const pending = message({ type, minutes: state.minutes, deadline: now + 5000, ...options }, { id: "test" }, resolve);
        if (!pending) resolve(undefined);
      });
    }
  };
}

test("edits in the GET iframe at 4:59 restart a full five minutes, with no extra grace period", async () => {
  const p = await page(address + "#section");
  p.tick(299_000);
  p.frame.fire("input");
  p.tick(1000);
  assert.equal(await p.send(), false);
  p.tick(298_999);
  assert.equal(await p.send(), false);
  p.tick(1);
  assert.equal(await p.send(), true);
  assert.deepEqual(p.visits, [address]);
  assert.equal(await p.send(), false, "no duplicate refresh during navigation");
});

test("activity in the outer page and newly loaded frames counts, without capturing field values", async () => {
  const p = await page();
  const child = pageDocument();
  p.document.fire("load", { target: { matches: () => true, contentDocument: child } });
  let last = (await p.send("idleState")).startedAt;
  for (const event of ["keydown", "click", "wheel", "pointermove", "touchstart", "scroll", "change"]) {
    p.tick(10_000);
    child.fire(event, { target: { value: "private" } });
    const state = await p.send("idleState");
    assert.deepEqual(Object.keys(state).sort(), ["lastUsed", "startedAt"]);
    assert.equal(state.lastUsed, last + 10_000);
    p.tick(10_000);
    p.document.fire(event);
    last = (await p.send("idleState")).lastUsed;
    assert.equal(last, state.lastUsed + 10_000);
  }
  const before = await p.send("idleState");
  p.tick(5000);
  p.document.fire("click", { isTrusted: false });
  assert.equal((await p.send("idleState")).lastUsed, before.lastUsed);
});

test("input, switching off or changing the interval cancels a pending refresh", async () => {
  for (const action of [null, { enabled: false }, { minutes: 10 }]) {
    const p = await page();
    p.tick(300_000);
    const pending = p.send();
    if (action) p.configure(action);
    else p.frame.fire("keydown");
    assert.equal(await pending, false);
    assert.deepEqual(p.visits, []);
  }
});

test("stale requests, sign-in pages and command URLs never navigate", async () => {
  for (const extra of ["&cmd=logout", "&ICAction=save", "&CMD=expire", ""]) {
    const p = await page(address + extra);
    p.tick(600_000);
    if (!extra) p.document.querySelector = () => ({ type: "password" });
    await p.send();
    assert.deepEqual(p.visits, []);
  }
  const p = await page();
  p.tick(600_000);
  assert.equal(await p.send("idleRefresh", { deadline: 5000 }), false);
  assert.equal(await p.send("idleRefresh", { deadline: undefined }), false);
  assert.deepEqual(p.visits, []);
});

test("a new idle interval starts on enabling, changing the interval or starting a new GET page", async () => {
  const p = await page();
  p.tick(300_000);
  p.configure({ enabled: false });
  p.tick(300_000);
  assert.equal(await p.send("idleState"), undefined);
  p.configure({ enabled: true });
  assert.equal(await p.send(), false);
  p.tick(240_000);
  p.configure({ minutes: 10 });
  p.tick(599_999);
  assert.equal(await p.send(), false);
  p.tick(1);
  assert.equal(await p.send(), true);
  assert.deepEqual(p.visits, [address]);
});
