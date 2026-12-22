import { getSite, outcomes, settings, sites } from "./sites.js";

const count = document.querySelector("#count");
const error = document.querySelector("#error");
const cards = new Map();
const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

async function change(message) {
  error.hidden = true;
  try {
    const reply = await chrome.runtime.sendMessage(message);
    if (!reply?.ok) throw new Error("Setting failed");
  } catch {
    error.hidden = false;
    await refresh();
  }
}

for (const site of sites) {
  const { id, name, host, intervals } = site;
  const card = document.querySelector("template").content.firstElementChild.cloneNode(true);
  card.dataset.site = id;
  card.querySelector("use").setAttribute("href", "#" + id);
  card.querySelector("h2").textContent = name;
  card.querySelector(".host").textContent = host;

  const toggle = card.querySelector(".switch input");
  toggle.setAttribute("aria-label", "Keep " + name + " active");
  toggle.onchange = () => change({ type: "toggle", id, enabled: toggle.checked });

  const select = card.querySelector(".schedule select");
  select.setAttribute("aria-label", site === getSite ? "GET idle interval" : name + " request interval");
  for (const minutes of intervals) {
    const label = site === getSite ? `After ${minutes} min idle` : `Every ${minutes} min`;
    select.add(new Option(label, minutes));
  }
  select.onchange = () => change({ type: "interval", id, minutes: Number(select.value) });

  cards.set(id, card);
  document.querySelector("main").append(card);
}

function statusLabel(site, { enabled, result, checkedAt, idleStatus }) {
  if (!enabled) return "Off";
  if (site === getSite) {
    if (idleStatus === "noTab") return "No GET tab";
    if (idleStatus === "paused") return "Refresh paused";
    return checkedAt ? "Refresh " + time.format(checkedAt) : "";
  }
  if (result && result !== "ok") return "Retry scheduled";
  return checkedAt ? "Sent " + time.format(checkedAt) : "Sending…";
}

async function refresh() {
  const all = await chrome.storage.local.get([...cards.keys()]);
  let enabledCount = 0;
  for (const site of sites) {
    const card = cards.get(site.id);
    const state = settings(site, all[site.id]);
    const { enabled, minutes, checkedAt, result, idleStatus } = state;
    if (enabled) enabledCount++;
    card.querySelector(".switch input").checked = enabled;
    card.querySelector(".schedule select").value = String(minutes);
    const status = card.querySelector(".status");
    const issue = card.querySelector(".issue");
    const problem = result && result !== "ok";
    issue.textContent = problem ? outcomes[result]?.label : "";
    if (enabled && idleStatus === "paused") issue.textContent = "If this persists, save your work and reopen the GET tabs.";
    issue.hidden = !issue.textContent;
    status.className = "status" + (problem || idleStatus ? " warn" : enabled ? " on" : "");
    status.textContent = statusLabel(site, state);
    status.title = checkedAt ? new Date(checkedAt).toLocaleString() : "";
  }
  count.textContent = enabledCount + " of " + cards.size + " on";
  count.classList.toggle("active", enabledCount > 0);
}

chrome.storage.local.onChanged.addListener(refresh);
refresh();
