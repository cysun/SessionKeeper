// Requests use fixed destinations, independent of popup messages and open tabs.
export const sites = [
  {
    id: "portal",
    name: "MyCalStateLA",
    url: "https://csula.sharepoint.com/sites/MyCalStateLA/_api/web?$select=Id",
    accept: "application/json;odata=nometadata",
    identify: identifySharePoint
  },
  {
    id: "get",
    name: "GET",
    url: "https://cmsweb.calstatela.edu/psc/CLAPRD/EMPLOYEE/SA/c/NUI_FRAMEWORK.PT_LANDINGPAGE.GBL?",
    accept: "text/html",
    identify: identifyPeopleSoft
  }
];

export const intervals = [2, 5, 10, 15];
export const defaults = { enabled: false, minutes: 5, result: null, checkedAt: null };

export function settings(value) {
  return {
    ...defaults,
    ...value,
    enabled: value?.enabled === true,
    minutes: intervals.includes(value?.minutes) ? value.minutes : defaults.minutes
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

function identifyPeopleSoft(text) {
  if (isLogin(text)) return "login";
  // No DOM insertion or script execution. Check for PeopleSoft page/form markers.
  const form = /\b(?:id|name)\s*=\s*["'](?:ICSID|ICStateNum|PTNUI_LAND_WRK[^"']*|PT_LOGOUT_MENU)["']/i.test(text);
  const homepage = /<title[^>]*>\s*Homepage\s*<\/title>/i.test(text) && /PeopleSoft|PTNUI_|PT_LANDINGPAGE/i.test(text);
  return form || homepage ? "ok" : "unknown";
}

export async function requestSite(site, signal) {
  const timeout = AbortSignal.timeout(15_000);
  try {
    const response = await fetch(site.url, {
      method: "GET",
      credentials: "include",
      cache: "no-store",
      redirect: "manual",
      referrerPolicy: "no-referrer",
      headers: { Accept: site.accept },
      signal: AbortSignal.any([signal, timeout])
    });
    // Never follow an authentication redirect or claim an arbitrary 200 is a success.
    if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
      return "redirect";
    }
    if ([401, 403].includes(response.status)) return "login";
    if (response.status === 429) return "limited";
    if (!response.ok) return response.status >= 500 ? "server" : "rejected";
    return site.identify(await response.text());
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
