import { $, bindKey, dragHandle, icon, notify, remoteTitle } from "./ui.js";
import { ordered, prefs, savePrefs } from "./preferences.js";

export const states = { online: "Online", offline: "Offline", unknown: "Stato non noto" };

export function updateCards(status) {
  for (const el of document.querySelectorAll(".card .state")) {
    const state = status.mqtt ? status.devices[el.dataset.device] || "unknown" : "offline";
    el.dataset.state = state;
    el.lastChild.textContent = status.mqtt ? states[state] : "MQTT off";
  }
}

function remoteIcon(remote) {
  const badge = document.createElement("i");
  badge.className = "remote-icon";
  badge.append(icon(remote.display.icon || "ir"));
  return badge;
}

export function gallery(remotes, open, menu, status) {
  const cards = $("#cards");
  const category = $("#category");
  const previous = category.value;
  category.replaceChildren(new Option("Tutti", ""));
  for (const [field, label, datalist] of [["room", "Stanza", "#rooms"], ["category", "Categoria", "#categories"]]) {
    const options = [...new Set(remotes.map(r => r.display[field]).filter(Boolean))].sort();
    category.append(...options.map(s => new Option(`${label}: ${s}`, `${field}:${s}`)));
    $(datalist).replaceChildren(...options.map(s => new Option(s, s)));
  }
  category.hidden = category.length === 1;
  category.value = previous;
  if (!category.value) category.value = "";
  $("#sort").value = prefs.sort;

  function move(remote, target) {
    if (prefs.pinned.includes(remote.id) !== prefs.pinned.includes(target)) {
      return notify("I telecomandi fissati restano in alto. Cambia prima la puntina dal menu ⋯.");
    }
    const order = ordered(remotes).map(r => r.id);
    const index = order.indexOf(target);
    order.splice(order.indexOf(remote.id), 1);
    order.splice(index, 0, remote.id);
    prefs.order = order;
    prefs.sort = $("#sort").value = "custom";
    savePrefs();
    draw();
  }

  function options(remote, visible, index) {
    menu(remote);
    const pinned = prefs.pinned.includes(remote.id);
    $("#pin span").textContent = pinned ? "Rimuovi puntina" : "Fissa in alto";
    $("#pin").onclick = () => {
      prefs.pinned = pinned ? prefs.pinned.filter(id => id !== remote.id) : [...prefs.pinned, remote.id];
      savePrefs();
      $("#menu").close();
      draw();
    };
    for (const [id, delta] of [["#earlier", -1], ["#later", 1]]) {
      const target = visible[index + delta];
      $(id).disabled = !target || pinned !== prefs.pinned.includes(target.id);
      $(id).onclick = () => { $("#menu").close(); move(remote, target.id); };
    }
  }

  function card(remote, index, visible) {
    const el = document.createElement("article");
    el.className = "card";
    el.dataset.id = remote.id;
    el.innerHTML = `<button class="open-card"><span class="cover"></span><span class="caption">
      <strong></strong><small class="meta"></small><small class="state"><i class="dot"></i><span></span></small>
      <small class="count"></small></span></button><button class="icon"></button>`;
    const d = remote.display;
    const cover = el.querySelector(".cover");
    if (d.virtual || (prefs.list && d.icon)) cover.append(remoteIcon(remote));
    else {
      const img = new Image();
      img.loading = "lazy";
      img.alt = "";
      img.src = `api/remotes/${remote.id}/image?thumb=true&v=${remote.revision}`;
      cover.append(img);
    }
    const title = el.querySelector("strong");
    if (prefs.pinned.includes(remote.id)) title.append(icon("pin"));
    if (!d.virtual && d.icon && !prefs.list) title.append(icon(d.icon));
    title.append(d.alias || remote.name);
    title.title = remote.name;
    el.querySelector(".meta").textContent = [d.room, d.category, remote.device].filter(Boolean).join(" · ");
    el.querySelector(".count").textContent = remote.count ? `${remote.ready}/${remote.count} programmati` : "Da configurare";
    el.querySelector(".state").dataset.device = remote.device;
    el.firstElementChild.onclick = () => open(remote, !remote.count && prefs.usage === "normal");
    const more = el.lastElementChild;
    more.setAttribute("aria-label", `Opzioni ${remote.name}`);
    more.append(icon("more"));
    more.onclick = () => options(remote, visible, index);
    if (remotes.length > 1) {
      const handle = document.createElement("span");
      handle.title = "Trascina per riordinare";
      handle.append(icon("drag"));
      el.append(handle);
      dragHandle(handle, el, ".card", target => move(remote, target.dataset.id));
    }
    return el;
  }

  function draw() {
    const visible = ordered(remotes, $("#search").value, category.value);
    cards.classList.toggle("as-list", prefs.list);
    $("#view-list").setAttribute("aria-pressed", prefs.list);
    $("#no-results").hidden = !!visible.length;
    cards.replaceChildren(...visible.map(card));
    updateCards(status());
  }
  $("#view-list").onclick = () => { prefs.list = !prefs.list; savePrefs(); draw(); };
  $("#sort").onchange = e => { prefs.sort = e.target.value; savePrefs(); draw(); };
  $("#search").oninput = category.onchange = draw;
  draw();
}

export function switcher(remotes, current, open) {
  const search = $("#rail-search");
  search.oninput = () => {
    const rows = ordered(remotes, search.value).map(remote => {
      const b = document.createElement("button");
      b.setAttribute("aria-current", remote.id === current.id);
      const text = document.createElement("span"), detail = document.createElement("small");
      text.textContent = remote.display.alias || remote.name;
      detail.textContent = [remote.display.room, remote.device].filter(Boolean).join(" · ");
      text.append(detail);
      b.append(remoteIcon(remote), text, icon("next"));
      b.onclick = () => open(remote, false);
      return b;
    });
    $("#switcher").replaceChildren(...(rows.length ? rows : ["Nessun risultato"]));
  };
  search.oninput();
  const favorites = $("#rail-favorites");
  favorites.replaceChildren();
  for (const remote of ordered(remotes)) {
    if (!remote.favorites.length) continue;
    const title = document.createElement("strong");
    title.textContent = remoteTitle(remote);
    favorites.append(title);
    for (const key of remote.favorites) {
      const button = document.createElement("button");
      if (key.icon) button.append(icon(key.icon));
      button.append(key.alias || key.name);
      button.setAttribute("aria-label", `${key.name} · ${remoteTitle(remote)}`);
      bindKey(button, remote, key, prefs.haptic);
      favorites.append(button);
    }
  }
  $("#rail-heading").hidden = !favorites.childElementCount;
}
