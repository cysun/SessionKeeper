import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { getSite, outcomes, requestPortal, settings, sites } from "../extension/sites.js";

test("manifest is limited to the configured HTTPS hosts and required permissions", async () => {
  const read = async file => JSON.parse(await readFile(new URL(file, import.meta.url), "utf8"));
  const manifest = await read("../extension/manifest.json");
  assert.equal(manifest.version, (await read("../package.json")).version);
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ["alarms", "storage"]);
  assert.deepEqual(manifest.host_permissions, sites.map(site => "https://" + site.host + "/*"));
  assert.deepEqual(manifest.content_scripts, [{
    matches: [
      "https://cmsweb.calstatela.edu/psc/CLAPRD/EMPLOYEE/SA/c/*",
      "https://cmsweb.calstatela.edu/psp/CLAPRD/EMPLOYEE/SA/c/*"
    ],
    js: ["get-idle.js"]
  }]);
  assert.equal(manifest.incognito, "not_allowed");
  assert.ok(manifest.content_security_policy.extension_pages.endsWith("connect-src https://csula.sharepoint.com"));
  assert.equal(new Set(sites.map(site => site.id)).size, sites.length);
});

test("both sites default to five minutes and offer only five, ten and fifteen minutes", () => {
  for (const site of sites) {
    assert.deepEqual(site.intervals, [5, 10, 15]);
    assert.equal(settings(site).enabled, false);
    assert.equal(settings(site).minutes, 5);
    assert.equal(settings(site, { minutes: 2 }).minutes, 5);
    assert.deepEqual(settings(site, { enabled: "yes", minutes: 0 }), settings(site));
    for (const minutes of site.intervals) assert.equal(settings(site, { minutes }).minutes, minutes);
  }
  assert.equal(settings(getSite, { enabled: true, mode: "ping" }).enabled, false);
});

test("portal recognizes valid SharePoint responses, sign-in and unexpected pages", async t => {
  for (const [body, result] of [
    ['{"Id":"test-site-id"}', "ok"],
    ['{"d":{"Id":"test-site-id"}}', "ok"],
    ["{}", "unknown"],
    ["<title>Sign in to your account</title>", "login"],
    ['<input type="password" name="pw">', "login"],
    ["<html>Unexpected</html>", "unknown"]
  ]) {
    const mock = t.mock.method(globalThis, "fetch", async () => new Response(body));
    assert.equal(await requestPortal(new AbortController().signal), result, body);
    mock.mock.restore();
  }
});

test("the portal uses a read-only request with current browser credentials, no cache or redirects", async t => {
  const mock = t.mock.method(globalThis, "fetch", async () => new Response('{"Id":"test-site-id"}'));
  assert.equal(await requestPortal(new AbortController().signal), "ok");
  assert.equal(mock.mock.callCount(), 1);
  const [url, options] = mock.mock.calls[0].arguments;
  assert.equal(url, "https://csula.sharepoint.com/sites/MyCalStateLA/_api/web?$select=Id");
  assert.equal(options.credentials, "include");
  assert.equal(options.redirect, "manual");
  assert.equal(options.referrerPolicy, "no-referrer");
  assert.equal(options.cache, "no-store");
  assert.equal(options.method, "GET");
  assert.deepEqual(options.headers, { Accept: "application/json;odata=nometadata" });
  assert.ok(!options.body);
  assert.ok(options.signal instanceof AbortSignal);
});

test("classifies redirects, throttling, access failures and retryable errors", async t => {
  let response;
  t.mock.method(globalThis, "fetch", async () => {
    if (response instanceof Error) throw response;
    return response;
  });
  for (const [value, result, stop] of [
    [{ type: "opaqueredirect", status: 0 }, "redirect", true],
    [new Response(null, { status: 302 }), "redirect", true],
    [new Response(null, { status: 401 }), "login", true],
    [new Response(null, { status: 403 }), "login", true],
    [new Response(null, { status: 404 }), "rejected", true],
    [new Response(null, { status: 429 }), "limited", true],
    [new Response(null, { status: 503 }), "server", false],
    [new TypeError("offline"), "network", false],
    [new Response("<html>unknown</html>"), "unknown", true]
  ]) {
    response = value;
    assert.equal(await requestPortal(new AbortController().signal), result);
    assert.equal(Boolean(outcomes[result].stop), stop);
  }
});
