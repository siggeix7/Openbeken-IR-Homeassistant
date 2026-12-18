import { $, dragHandle, icon, notify, words } from "./ui.js";

const storage = "openbeken-ir-interface";
const sections = [...$("#sections").children].map(el => el.id);
export const prefs = {
  theme: "auto", accent: "#5944d9", usage: "normal", haptic: 16, reopen: false,
  readyOnly: false, autoZoom: true, folded: {}, lastActivity: "",
  order: [], pinned: [], recent: [], modes: {}, sections, closed: [], list: false, sort: "custom",
};
try {
  Object.assign(prefs, JSON.parse(localStorage.getItem(storage)));
} catch { /* Local storage may be disabled in embedded browsers. */ }

export function savePrefs() {
  try { localStorage.setItem(storage, JSON.stringify(prefs)); }
  catch { notify("Preferenze disponibili solo per questa sessione."); }
}

const dark = matchMedia("(prefers-color-scheme: dark)");
function appearance() {
  const root = document.documentElement;
  root.dataset.theme = prefs.theme === "auto" ? dark.matches ? "dark" : "light" : prefs.theme;
  root.dataset.usage = prefs.usage;
  root.style.setProperty("--brand", prefs.accent);
  // Keep the text of primary buttons legible even with a very light user color.
  const rgb = prefs.accent.slice(1).match(/../g).map(hex => parseInt(hex, 16) / 255)
    .map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
  const light = rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722 > .179;
  root.style.setProperty("--on-brand", light ? "#000" : "#fff");
  root.style.setProperty("--accent", root.dataset.theme === "dark"
    ? "color-mix(in srgb, var(--brand) 48%, white)"
    : light ? "color-mix(in srgb, var(--brand) 52%, black)" : prefs.accent);
}
dark.addEventListener("change", appearance);
appearance();

let wake;
async function keepAwake() {
  if (prefs.usage !== "wall") {
    await wake?.release();
    return;
  }
  if (document.hidden || !navigator.wakeLock || (wake && !wake.released)) return;
  try { wake = await navigator.wakeLock.request("screen"); }
  catch { notify("Schermo sempre attivo non disponibile in questo browser."); }
}
document.addEventListener("visibilitychange", keepAwake);

function arrangeSections() {
  for (const id of prefs.sections) $("#sections").append($(`#${id}`));
  for (const id of sections) {
    const section = $(`#${id}`), control = section.querySelector(".fold");
    const closed = prefs.closed.includes(id);
    section.classList.toggle("closed", closed);
    control.setAttribute("aria-expanded", !closed);
  }
}

export function interfaceSettings(refresh) {
  for (const id of sections) {
    const heading = $(`#${id} .heading`);
    const button = document.createElement("button");
    button.className = "icon plain fold";
    button.setAttribute("aria-label", `Apri o chiudi ${heading.firstElementChild.textContent}`);
    button.append(icon("next"));
    button.onclick = () => {
      prefs.closed = prefs.closed.includes(id) ? prefs.closed.filter(x => x !== id) : [...prefs.closed, id];
      arrangeSections();
      savePrefs();
    };
    heading.prepend(button);
  }
  arrangeSections();
  keepAwake();
  const list = $("#section-order");
  $("#preferences").onclick = () => {
    $("#ready-only").checked = prefs.readyOnly;
    $("#auto-zoom").checked = prefs.autoZoom;
    for (const id of ["theme", "accent", "usage", "haptic"]) $(`#${id}`).value = prefs[id];
    $("#reopen").checked = prefs.reopen;
    list.replaceChildren(...prefs.sections.map(id => {
      const row = document.createElement("div");
      row.className = "row";
      row.dataset.id = id;
      const handle = document.createElement("span");
      handle.append(icon("drag"));
      dragHandle(handle, row, "#section-order > div", other => {
        if (row.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) other.after(row);
        else other.before(row);
      });
      const up = document.createElement("button");
      up.type = "button";
      up.className = "push";
      up.textContent = "Sposta su";
      up.onclick = () => row.previousElementSibling?.before(row);
      row.append(handle, $(`#${id} h1, #${id} h2`).textContent, up);
      return row;
    }));
    $("#prefs-dialog").showModal();
  };
  $("#prefs-form").onsubmit = e => {
    e.preventDefault();
    for (const id of ["theme", "accent", "usage"]) prefs[id] = $(`#${id}`).value;
    prefs.haptic = Number($("#haptic").value);
    prefs.reopen = $("#reopen").checked;
    prefs.readyOnly = $("#ready-only").checked;
    prefs.autoZoom = $("#auto-zoom").checked;
    prefs.sections = [...list.children].map(row => row.dataset.id);
    savePrefs();
    appearance();
    keepAwake();
    arrangeSections();
    $("#prefs-dialog").close();
    refresh();
  };
}

export function ordered(remotes, query = "", category = "") {
  const rank = ids => new Map(ids.map((id, i) => [id, i]));
  const positions = rank(prefs.sort === "recent" ? prefs.recent : prefs.order);
  const pinned = new Set(prefs.pinned);
  const matches = words(query);
  return remotes.filter(({ name, device, display: d }) =>
    (!category || category === `room:${d.room}` || category === `category:${d.category}`) &&
    matches(name, device, d.alias, d.room, d.category))
    .sort((a, b) => {
      if (pinned.has(a.id) !== pinned.has(b.id)) return pinned.has(a.id) ? -1 : 1;
      if (prefs.sort === "name") return a.name.localeCompare(b.name, "it");
      if (prefs.sort === "room") return (a.display.room || "").localeCompare(b.display.room || "", "it");
      return (positions.get(a.id) ?? positions.size) - (positions.get(b.id) ?? positions.size);
    });
}
