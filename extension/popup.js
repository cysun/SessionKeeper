import { intervals, outcomes, settings, sites } from "./sites.js";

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

for (const { id, name, url } of sites) {
  const card = document.querySelector("template").content.firstElementChild.cloneNode(true);
  card.dataset.site = id;
  card.querySelector("use").setAttribute("href", "#" + id);
  card.querySelector("h2").textContent = name;
  card.querySelector(".host").textContent = new URL(url).hostname;

  const toggle = card.querySelector("input");
  toggle.setAttribute("aria-label", "Keep " + name + " active");
  toggle.onchange = () => change({ type: "toggle", id, enabled: toggle.checked });

  const select = card.querySelector("select");
  select.setAttribute("aria-label", name + " request interval");
  for (const minutes of intervals) select.add(new Option("Every " + minutes + " min", minutes));
  select.onchange = () => change({ type: "interval", id, minutes: Number(select.value) });

  cards.set(id, card);
  document.querySelector("main").append(card);
}

async function refresh() {
  const all = await chrome.storage.local.get([...cards.keys()]);
  let enabledCount = 0;
  for (const [id, card] of cards) {
    const { enabled, minutes, checkedAt, result } = settings(all[id]);
    if (enabled) enabledCount++;
    card.querySelector("input").checked = enabled;
    card.querySelector("select").value = String(minutes);
    const status = card.querySelector(".status");
    const issue = card.querySelector(".issue");
    const problem = result && result !== "ok";
    issue.hidden = !problem;
    issue.textContent = problem ? outcomes[result]?.label : "";
    status.className = "status" + (problem ? " warn" : enabled ? " on" : "");
    status.textContent = !enabled ? "Off" : problem ? "Retry scheduled"
      : checkedAt ? "Sent " + time.format(checkedAt) : "Sending…";
    status.title = checkedAt ? new Date(checkedAt).toLocaleString() : "";
  }
  count.textContent = enabledCount + " of " + cards.size + " on";
  count.classList.toggle("active", enabledCount > 0);
}

chrome.storage.local.onChanged.addListener(refresh);
refresh();
