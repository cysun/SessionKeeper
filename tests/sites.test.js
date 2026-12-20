import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { defaults, intervals, outcomes, requestSite, settings, sites } from "../extension/sites.js";

const [portal, get] = sites;
const portalFixture = JSON.stringify({ Id: "test-site-id" });
const getFixture = '<html><title>Homepage</title><form><input name="ICSID" type="hidden" value="test"></form></html>';

test("manifest is limited to the configured HTTPS hosts and required permissions", async () => {
  const read = async file => JSON.parse(await readFile(new URL(file, import.meta.url), "utf8"));
  const manifest = await read("../extension/manifest.json");
  assert.equal(manifest.version, (await read("../package.json")).version);
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ["alarms", "storage"]);
  const origins = sites.map(site => new URL(site.url).origin);
  assert.ok(origins.every(origin => origin.startsWith("https://")));
  assert.deepEqual(manifest.host_permissions, origins.map(origin => origin + "/*"));
  assert.equal(manifest.incognito, "not_allowed");
  assert.ok(manifest.content_security_policy.extension_pages.endsWith("connect-src " + origins.join(" ")));
  assert.equal(new Set(sites.map(site => site.id)).size, sites.length);
});

test("new sites start off and invalid stored values cannot enable them", () => {
  assert.deepEqual(settings(), defaults);
  assert.deepEqual(settings({ enabled: "yes", minutes: 0 }), defaults);
  for (const minutes of intervals) assert.equal(settings({ minutes }).minutes, minutes);
});

test("site adapters distinguish recognized responses from sign-in and unexpected pages", () => {
  assert.equal(portal.identify(portalFixture), "ok");
  assert.equal(portal.identify('{"d":{"Id":"web"}}'), "ok");
  assert.equal(portal.identify("{}"), "unknown");
  assert.equal(get.identify(getFixture), "ok");
  assert.equal(get.identify("<title>Homepage</title> PeopleSoft"), "ok");
  assert.equal(get.identify("<title>Homepage</title>"), "unknown");
  for (const site of sites) {
    assert.equal(site.identify('<title>Sign in to your account</title>'), "login");
    assert.equal(site.identify('<input type="password" name="pw">'), "login");
    assert.equal(site.identify('<title>Oracle PeopleSoft Sign-in</title>'), "login");
    assert.equal(site.identify("<html>Unexpected</html>"), "unknown");
  }
});

test("only sends read-only requests with current browser credentials, no cache or redirects", async t => {
  for (const site of sites) {
    const mock = t.mock.method(globalThis, "fetch", async (url, options) => {
      assert.equal(url, site.url);
      assert.equal(options.credentials, "include");
      assert.equal(options.redirect, "manual");
      assert.equal(options.referrerPolicy, "no-referrer");
      assert.equal(options.cache, "no-store");
      assert.equal(options.method, "GET");
      assert.deepEqual(options.headers, { Accept: site.accept });
      assert.ok(!options.body);
      assert.ok(options.signal instanceof AbortSignal);
      return new Response(site === portal ? portalFixture : getFixture);
    });
    assert.equal(await requestSite(site, new AbortController().signal), "ok");
    assert.equal(mock.mock.callCount(), 1);
    mock.mock.restore();
  }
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
    assert.equal(await requestSite(get, new AbortController().signal), result);
    assert.equal(Boolean(outcomes[result].stop), stop);
  }
});
