const intervals = [5, 10, 15];

export const portal = {
  id: "portal",
  name: "MyCalStateLA",
  host: "csula.sharepoint.com",
  intervals
};

export const getSite = {
  id: "get",
  name: "GET",
  host: "cmsweb.calstatela.edu",
  intervals
};

export const sites = [portal, getSite];

export function settings(site, value = {}) {
  const minutes = site.intervals.includes(value?.minutes) ? value.minutes : 5;
  const enabled = value?.enabled === true;
  const checkedAt = Number.isFinite(value?.checkedAt) ? value.checkedAt : null;
  if (site === portal) return { enabled, minutes, checkedAt, result: value?.result ?? null };

  // Older GET settings included a request result even when no method was
  // selected. Only users who opted into page refresh should inherit it.
  const legacyRequest = (value?.result !== undefined || value?.mode !== undefined) && value.mode !== "refresh";
  const idleStatus = ["noTab", "paused"].includes(value?.idleStatus) ? value.idleStatus : null;
  return {
    enabled: enabled && !legacyRequest,
    minutes,
    checkedAt: legacyRequest ? null : checkedAt,
    idleStatus
  };
}

function isLogin(text) {
  return /<input\b[^>]*\btype\s*=\s*["']?password\b|<title[^>]*>\s*(?:oracle peoplesoft )?(?:sign[- ]?in|log[- ]?in|session (?:expired|timed out))\b|<form\b[^>]*\bname=["']login["']/i.test(text);
}

function identifySharePoint(text) {
  try {
    const json = JSON.parse(text);
    const id = json?.Id ?? json?.d?.Id;
    return typeof id === "string" && id.length > 0 ? "ok" : "unknown";
  } catch {
    return isLogin(text) ? "login" : "unknown";
  }
}

export async function requestPortal(signal) {
  const timeout = AbortSignal.timeout(15_000);
  try {
    const response = await fetch(`https://${portal.host}/sites/MyCalStateLA/_api/web?$select=Id`, {
      method: "GET",
      credentials: "include",
      cache: "no-store",
      redirect: "manual",
      referrerPolicy: "no-referrer",
      headers: { Accept: "application/json;odata=nometadata" },
      signal: AbortSignal.any([signal, timeout])
    });
    // Never follow an authentication redirect or claim an arbitrary 200 is a success.
    if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
      return "redirect";
    }
    if ([401, 403].includes(response.status)) return "login";
    if (response.status === 429) return "limited";
    if (!response.ok) return response.status >= 500 ? "server" : "rejected";
    return identifySharePoint(await response.text());
  } catch {
    return timeout.aborted ? "timeout" : "network";
  }
}

export const outcomes = {
  ok:       { label: "Request succeeded" },
  login:    { label: "Sign in, then turn on again", stop: true },
  redirect: { label: "Redirected. Open the site and retry", stop: true },
  rejected: { label: "Request refused. Check the site", stop: true },
  limited:  { label: "Rate limited. Try again later", stop: true },
  unknown:  { label: "Unrecognized page. Check the site", stop: true },
  network:  { label: "Network error. Will retry" },
  server:   { label: "Site unavailable. Will retry" },
  timeout:  { label: "Request timed out. Will retry" }
};
