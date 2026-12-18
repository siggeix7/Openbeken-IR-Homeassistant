import { $, api, chooseAction, confirmAction, describe, icon, notify, remoteTitle, run, stopHold, testSignal } from "./ui.js";
import { Pad } from "./pad.js";
import { learn } from "./learn.js";
import { editorTools, keyOptions } from "./editor.js";
import { History, discard } from "./history.js";
import { archive, download, macroStatus, monitor, shortcuts } from "./library.js";
import { gallery, states, switcher, updateCards } from "./gallery.js";
import { interfaceSettings, ordered, prefs, savePrefs } from "./preferences.js";
import { template } from "./commands.js";
import { Activities } from "./activities.js";
import { quick } from "./catalog.js";

const pad = new Pad(renderSelection);
const edits = new History(pad, updateTitle);
const activities = new Activities(refreshLibrary, refreshStatus);
let status = { devices: {} };
let remotes = [];
let menuRemote;
let scroll = 0, previewIndex = null, opening = false;
let pollTimer;

function renderDevices() {
  updateCards(status);
  const connected = status.mqtt;
  $("#connection").dataset.state = connected ? "online" : "offline";
  $("#connection span").textContent = connected ? "MQTT" : "MQTT off";
  $("#mqtt-detail").textContent = connected
    ? status.discovery_error || "MQTT connesso. Aggiungi un dispositivo per usarlo con i tuoi telecomandi."
    : status.reason;
  for (const [selector, manage] of [["#devices", false], ["#device-list", true]]) {
    const list = $(selector);
    list.replaceChildren();
    for (const [device, state] of Object.entries(status.devices)) {
      const row = document.createElement(manage ? "div" : "button");
      row.className = "device row";
      row.dataset.state = state;
      row.innerHTML = `<span></span><span><strong></strong><small class="state"></small></span>`;
      row.firstElementChild.append(icon("ir"));
      row.querySelector("strong").textContent = device;
      row.querySelector("small").textContent = states[state];
      row.querySelector("small").prepend(Object.assign(document.createElement("i"), { className: "dot" }));
      if (manage) {
        const remove = document.createElement("button");
        remove.className = "plain icon push";
        remove.setAttribute("aria-label", `Rimuovi ${device}`);
        remove.append(icon("trash"));
        remove.onclick = () => run(remove, async () => {
          if (!await confirmAction("Rimuovi dispositivo?", `Rimuovi ${device} dall’app.`, "Rimuovi")) return;
          await api(`devices/${encodeURIComponent(device)}`, "DELETE");
          await refreshStatus();
        });
        row.append(remove);
      } else {
        row.append(icon("next"));
        row.lastElementChild.classList.add("push");
        row.onclick = manageDevices;
      }
      list.append(row);
    }
  }
}

function updateTitle() {
  if ($("#workspace").hidden) return;
  const { name, device, display } = pad.remote;
  $("#remote-name").textContent = display.alias || name;
  $("#remote-title").setAttribute("aria-label", `${pad.editing ? "Modifica" : "Cambia"} telecomando · ${remoteTitle(pad.remote)}`);
  const connection = status.mqtt ? states[status.devices[device]] || "Non presente" : "MQTT disconnesso";
  const detail = [pad.editing ? "" : display.room, device].filter(Boolean).join(" · ");
  $("#remote-status span").textContent = detail;
  $("#remote-status span:last-child").textContent = ` · ${connection}`;
  $("#remote-title").title = `${name} · ${detail} · ${connection}`;
}

async function refreshStatus() {
  const next = await api("status");
  if (JSON.stringify(status) !== JSON.stringify(next)) {
    status = next;
    renderDevices();
    updateTitle();
    macroStatus(status.macro);
    if (status.macro?.state === "running") scheduleStatus(600);
  }
}

function manageDevices() {
  $("#device-dialog").showModal();
  run(null, refreshStatus);
}

$("#refresh-log").onclick = e => run(e.currentTarget, async () => {
  const { version, activity } = await api("diagnostics");
  $("#version").textContent = `OpenBeken IR ${version} · MQTT ${status.mqtt ? "connesso" : "disconnesso"}`;
  $("#activity").replaceChildren(...activity.map(entry => {
    const row = document.createElement("small");
    row.textContent = `${new Date(entry.time * 1000).toLocaleTimeString("it-IT")} · ${entry.direction} · ${entry.device} · ${entry.detail}`;
    return row;
  }));
  if (!activity.length) $("#activity").textContent = "Nessuna attività dall’avvio.";
});
$("#diagnostics").ontoggle = () => { if ($("#diagnostics").open) $("#refresh-log").click(); };
for (const id of ["#settings", "#connection", "#manage"]) $(id).onclick = manageDevices;
$("#device-form").onsubmit = event => {
  event.preventDefault();
  run(event.submitter, async () => {
    const device = $("#topic").value.trim();
    if (!/^[\w-][\w.-]{0,63}$/.test(device)) throw new Error("Usa solo lettere, numeri, punti, trattini e trattini bassi.");
    await api("devices", "POST", { device });
    $("#topic").value = "";
    await refreshStatus();
  });
};

function fillDevices(select, current) {
  select.replaceChildren(...Object.keys(status.devices).map(topic => new Option(topic, topic)));
  if (current) select.value = current;
}

function menu(remote) {
  menuRemote = remote;
  $("#menu-name").textContent = remote.name;
  $("#menu").showModal();
}

async function refreshLibrary() {
  const [next, macros, list] = await Promise.all([api("remotes?summary=true"), api("macros"), api("activities")]);
  remotes = next;
  Object.assign(activities, { remotes, macros, list });
  $("#dock").hidden = !remotes.length;
  $("#empty").hidden = !!remotes.length;
  $("#gallery").hidden = !remotes.length;
  gallery(remotes, openRemote, menu, () => status);
  shortcuts(remotes, macros, refreshLibrary, refreshStatus);
}

interfaceSettings(() => run(null, refreshLibrary));
$("#monitor").onclick = e => run(e.currentTarget, async () => monitor(await api("remotes"), Object.keys(status.devices)));
$("#archive").onclick = () => {
  fillDevices($("#import-device"));
  archive(() => Promise.all([refreshLibrary(), refreshStatus()]));
};
$("#export").onclick = e => run(e.currentTarget, () => download(menuRemote));
$("#menu-edit").onclick = () => {
  $("#menu").close();
  openRemote(menuRemote, true);
};
$("#duplicate").onclick = event => run(event.currentTarget, async () => {
  const { id } = await api(`remotes/${menuRemote.id}/duplicate`, "POST");
  $("#menu").close();
  await refreshLibrary();
  openRemote(remotes.find(r => r.id === id), true);
});
$("#remove").onclick = event => run(event.currentTarget, async () => {
  const { id, name, revision } = menuRemote;
  if (!await confirmAction("Elimina telecomando?", `La foto e tutti i tasti di “${name}” verranno eliminati.`)) return;
  await api(`remotes/${id}?revision=${revision}`, "DELETE");
  await discard(id);
  $("#menu").close();
  await refreshLibrary();
});

// Keep photos local to the browser until the user actually creates the remote.
let file;
function chooseFile(selected = null) {
  const preview = $("#preview img");
  if (preview.src) URL.revokeObjectURL(preview.src);
  preview.removeAttribute("src");
  $("#url").hidden = true;
  $("#url").required = false;
  $("#url").value = "";
  $("#preview").hidden = !selected;
  file = selected;
  if (!file) return;
  preview.onerror = () => { preview.hidden = true; };
  preview.hidden = false;
  preview.src = URL.createObjectURL(file);
  $("#preview span").textContent = file.name;
}

for (const button of document.querySelectorAll(".new-remote")) {
  button.onclick = () => {
    $("#new-form").reset();
    $("#template").onchange();
    fillDevices($("#new-device"));
    $("#new-dialog").showModal();
  };
}
$("#template").onchange = () => {
  const type = $("#template").value;
  $("#photo-source").hidden = !!type;
  $("#photo-source").disabled = !!type;
  $("#url").required = !type && !$("#url").hidden;
  $("#template-hint").hidden = !type;
  if (type) $("#template-hint").textContent = type === "custom" ? "Parti da zero. Aggiungi i pulsanti con + Tasto."
    : `${template(type).buttons.length} tasti da personalizzare. Apprendi i codici IR dal tuo telecomando originale.`;
};
$("#new-dialog").onclose = () => chooseFile();
$("#preview button").onclick = () => chooseFile();
$("#gallery-button").onclick = () => $("#file").click();
$("#camera-button").onclick = () => $("#camera").click();
for (const input of [$("#file"), $("#camera")]) {
  input.onchange = () => {
    if (input.files.length) chooseFile(input.files[0]);
    input.value = "";
  };
}
$("#url-button").onclick = () => {
  chooseFile();
  $("#url").hidden = false;
  $("#url").required = true;
  $("#url").focus();
};
$("#new-form").onsubmit = event => {
  event.preventDefault();
  const form = event.currentTarget;
  run(event.submitter, async () => {
    const name = $("#new-name").value.trim();
    const device = $("#new-device").value;
    if (!name) throw new Error("Scegli un nome per il telecomando.");
    const type = $("#template").value;
    if (!type && !file && $("#url").hidden) throw new Error("Scegli una foto o inserisci un link.");
    if (!type && file?.size > 16 * 1024 * 1024) throw new Error("La foto supera il limite di 16 MB.");
    const query = new URLSearchParams({ name, device });
    form.setAttribute("aria-busy", "true");
    const { id } = await (type ? api("virtual", "POST", { name, device, ...template(type) })
      : api(`remotes?${query}`, "POST", file || $("#url").value.trim()))
      .finally(() => form.removeAttribute("aria-busy"));
    $("#new-dialog").close();
    await refreshLibrary();
    openRemote(remotes.find(r => r.id === id), true);
  });
};
$("#new-dialog").oncancel = event => {
  if ($("#new-form").hasAttribute("aria-busy")) event.preventDefault();
};

async function openRemote(remote, editing) {
  if (opening || !remote) return;
  opening = true;
  try {
    const full = await api(`remotes/${remote.id}`);
    const layout = editing ? await edits.begin(full) : full;
    if (!layout) return;
    if (!$("#library").hidden) scroll = window.scrollY;
    $("#library").hidden = true;
    $("#activities").hidden = true;
    $("#workspace").hidden = false;
    $("#sent").hidden = true;
    pad.show(layout, editing);
    updateTitle();
    if (!editing) {
      prefs.recent = [remote.id, ...prefs.recent.filter(id => id !== remote.id)].slice(0, 100);
      savePrefs();
      switcher(remotes, remote, openRemote);
    }
  } catch (error) {
    notify(error.message, true);
  } finally {
    opening = false;
  }
}

function dirty() {
  return !$("#workspace").hidden && (pad.editing || previewIndex !== null) && edits.dirty;
}

$("#preview-layout").onclick = () => {
  previewIndex = pad.selected;
  $("#live-preview").checked = false;
  $("#live-preview").onchange();
  $("#preview-banner").hidden = false;
  $("#end-preview").hidden = false;
  $("#edit").hidden = true;
  $("#workspace").classList.add("previewing");
  pad.show(pad.remote, false);
  updateTitle();
};
$("#live-preview").onchange = () => {
  stopHold();
  $("#sent").hidden = true;
  $("#preview-banner strong").textContent = $("#live-preview").checked ? "Invio IR reale attivo" : "Simulazione · nessun invio";
};
$("#end-preview").onclick = () => {
  $("#preview-banner").hidden = $("#sent").hidden = true;
  $("#live-preview").checked = false;
  $("#end-preview").hidden = true;
  $("#edit").hidden = false;
  $("#workspace").classList.remove("previewing");
  pad.show(pad.remote, true, previewIndex);
  updateTitle();
  previewIndex = null;
};

window.addEventListener("beforeunload", event => {
  if (dirty()) {
    event.preventDefault();
    event.returnValue = "";
  }
});
$("#back").onclick = async () => {
  if (opening) return;
  if (previewIndex !== null) return $("#end-preview").click();
  if (dirty()) {
    const action = await chooseAction("Esci dalla modifica?",
      "Conserva la bozza in questo browser per riprenderla più tardi, oppure scarta le modifiche.", "Conserva bozza", "exit");
    if (action === "discard") await discard(pad.remote.id);
    else if (action !== "yes") return;
    else if (!await edits.persist()) return notify("Bozza non salvata. Premi Salva prima di uscire.", true);
  }
  home();
};

function home() {
  stopHold();
  pad.expand(false);
  pad.remote = null;
  $("#activities").hidden = true;
  $("#workspace").hidden = true;
  $("#library").hidden = false;
  window.scrollTo(0, scroll);
  run(null, refreshLibrary);
}
$("#activity-back").onclick = home;
$("#go-library").onclick = () => {
  if (!$("#workspace").hidden) $("#back").click();
  else window.scrollTo(0, 0);
};
$("#go-activities").onclick = e => run(e.currentTarget, async () => {
  if (opening || dirty()) return;
  opening = true;
  stopHold();
  try {
    if (!$("#library").hidden) scroll = window.scrollY;
    await refreshLibrary();
    await activities.show();
    $("#library").hidden = $("#workspace").hidden = true;
    pad.remote = null;
    window.scrollTo(0, 0);
  } finally { opening = false; }
});

document.addEventListener("stale-playback", () => run(null, async () => {
  if (previewIndex !== null) {
    $("#live-preview").checked = false;
    $("#live-preview").onchange();
  }
  if (!$("#workspace").hidden && (pad.editing || previewIndex !== null)) return;
  for (const id of ["#quick-dialog", "#universal-dialog", "#monitor-dialog"]) $(id).close();
  await refreshLibrary();
  if (!$("#activities").hidden) await activities.show();
  else if (!$("#workspace").hidden && pad.remote && !pad.editing && previewIndex === null) {
    const remote = remotes.find(r => r.id === pad.remote.id);
    if (remote) await openRemote(remote, false);
    else home();
  }
}));

function switchRemote() {
  const current = pad.remote;
  const panel = document.createElement("div"), list = document.createElement("div");
  panel.className = "stack";
  list.className = "stack scroll-list";
  const filter = document.createElement("input");
  filter.type = "search";
  filter.placeholder = "Cerca telecomando o stanza";
  filter.setAttribute("aria-label", filter.placeholder);
  const same = document.createElement("button");
  const room = current.display.room;
  same.hidden = !room;
  same.textContent = `Solo ${room}`;
  let local = !!room && remotes.some(r => r.id !== current.id && r.display.room === room);
  function draw() {
    same.setAttribute("aria-pressed", local);
    const rows = ordered(remotes, filter.value).filter(r => !local || r.display.room === room);
    list.replaceChildren(...rows.map(r => {
      const b = document.createElement("button");
      b.append(icon(r.display.icon || "ir"), remoteTitle(r));
      b.setAttribute("aria-pressed", r.id === current.id);
      b.onclick = () => { $("#quick-dialog").close(); openRemote(r, false); };
      return b;
    }));
    if (!rows.length) list.textContent = "Nessun telecomando trovato.";
  }
  same.onclick = () => { local = !local; draw(); };
  filter.oninput = draw;
  panel.append(document.createTextNode(current.name), same, filter, list);
  draw();
  quick("Cambia telecomando", panel);
}
$("#edit").onclick = () => openRemote(pad.remote, true);
$("#save").onclick = event => run(event.currentTarget, async () => {
  const { id, ...body } = pad.remote;
  $("#workspace").inert = true;
  try {
    await api(`remotes/${id}`, "PUT", body);
    await discard(id);
    await refreshLibrary();
    await openRemote(remotes.find(r => r.id === id), false);
  } finally {
    $("#workspace").inert = false;
  }
  notify("Telecomando salvato");
});
$("#remote-title").onclick = () => {
  if (!pad.editing) return switchRemote();
  $("#rename").value = pad.remote.name;
  fillDevices($("#assign"), pad.remote.device);
  const d = pad.remote.display;
  $("#remote-alias").value = d.alias || "";
  $("#room").value = d.room || "";
  $("#kind").value = d.category || "";
  $("#remote-icon").value = d.icon || "";
  $("#remote-dialog").showModal();
};
$("#remote-form").onsubmit = event => {
  event.preventDefault();
  if (!$("#rename").value.trim() || !$("#assign").value) return notify("Scegli nome e dispositivo.", true);
  pad.remote.name = $("#rename").value.trim();
  pad.remote.device = $("#assign").value;
  Object.assign(pad.remote.display, { alias: $("#remote-alias").value.trim(), room: $("#room").value.trim(),
    category: $("#kind").value.trim(), icon: $("#remote-icon").value });
  edits.record();
  updateTitle();
  $("#remote-dialog").close();
};

function renderSelection(key) {
  edits.record();
  const keys = pad.remote.buttons;
  $("#no-selection").hidden = !!key;
  $("#selected").hidden = !key;
  $("#count").textContent = `${keys.filter(k => k.code).length} / ${keys.length} associati`;
  $("#key-list").replaceChildren(...keys.map((k, i) => {
    const row = document.createElement("button");
    row.className = "plain";
    row.setAttribute("aria-pressed", i === pad.selected);
    row.append(icon(k.code ? "check" : "circle"), k.name);
    if (k.locked) row.append(icon("lock"));
    row.onclick = event => {
      pad.select(i);
      pad.center();
      if (!event.detail) $("#key-list").children[i].focus();
    };
    return row;
  }));
  if (!key) return;
  const select = $("#key-select");
  select.replaceChildren(...keys.map((k, i) => new Option(`${k.code ? "✓" : "○"} ${k.name}`, i)));
  select.value = pad.selected;
  $("#key-code").textContent = key.code ? describe(key.code) +
    (key.repeats ? ` · +${key.repeats}` : "") + (key.expose ? " · HA" : "") : "Nessun comando associato";
  if (key.locked && !pad.commands) $("#key-code").textContent += " · Bloccato";
  if ($(".key.active.overlap")) $("#key-code").textContent += " · Aree sovrapposte";
  $("#test").disabled = !key.code;
}

$("#key-select").onchange = event => {
  pad.select(Number(event.target.value));
  pad.center();
};
function startLearning(sequence = false, catalog) {
  if (!catalog) {
    const current = pad.remote, key = pad.key;
    return run($("#learn"), async () => {
      const full = await api("remotes");
      if (current === pad.remote && pad.editing && key === pad.key) {
        startLearning(sequence, full.map(r => r.id === current.id ? current : r));
      }
    });
  }
  learn(pad.remote, pad.key, catalog, sequence, next => {
    pad.select(pad.selected);
    if (next && pad.remote.buttons.some(k => !k.code)) {
      const after = pad.remote.buttons.findIndex((k, i) => i > pad.selected && !k.code);
      pad.select(after >= 0 ? after : pad.remote.buttons.findIndex(k => !k.code));
      pad.center();
      startLearning(true, catalog);
    } else {
      notify("Tasto associato. Premi Salva per confermare.");
    }
  });
}
editorTools(pad, () => {
  pad.select(pad.remote.buttons.findIndex(k => !k.code));
  pad.center();
  startLearning(true);
});
$("#learn").onclick = () => startLearning();
$("#test").onclick = event => run(event.currentTarget, async () => {
  if (!pad.key.confirm || await confirmAction("Provare il comando?", `${remoteTitle(pad.remote)} · ${pad.key.name}`, "Invia")) {
    await testSignal(pad.remote, pad.key);
  }
});

keyOptions(pad);

$("#reload").onclick = () => location.reload();
async function init() {
  try {
    await Promise.all([refreshLibrary(), refreshStatus()]);
    $("#hardware").hidden = false;
    $(".quick-tools").hidden = false;
    if (prefs.reopen) await openRemote(remotes.find(r => r.id === prefs.recent[0]), false);
  } catch {
    $("#initial-error").hidden = false;
  } finally {
    $("#loading").hidden = true;
  }
}
init();
async function poll() {
  try {
    if (!document.hidden) await refreshStatus();
  } catch {
    status.mqtt = false;
    status.reason = "Nessuna risposta dall’app.";
    renderDevices();
    updateTitle();
  }
  scheduleStatus(status.macro?.state === "running" ? 600 : 6000);
}
function scheduleStatus(delay) {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(poll, delay);
}
scheduleStatus(6000);
