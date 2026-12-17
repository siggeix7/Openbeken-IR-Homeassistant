import { $, api, confirmAction, describe, icon, newId, notify, run, transmit } from "./ui.js";
import { Pad } from "./pad.js";
import { learn } from "./learn.js";
import { playback } from "./signals.js";
import { editorTools } from "./editor.js";
import { History, discard } from "./history.js";
import { archive, download, macroStatus, monitor, shortcuts } from "./library.js";

const pad = new Pad(renderSelection);
const edits = new History(pad, updateTitle);
let status = { devices: {} };
let remotes = [];
let menuRemote;
let readOptions;
let pollTimer;
const states = { online: "Online", offline: "Offline", unknown: "Stato non noto" };

function renderDevices() {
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
  const { name, device } = pad.remote;
  $("#remote-name").textContent = name;
  const connection = status.mqtt ? states[status.devices[device]] || "Non presente" : "MQTT disconnesso";
  $("#remote-status").textContent = `${device} · ${connection}`;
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

function card(remote) {
  const el = document.createElement("article");
  el.className = "card";
  el.innerHTML = `<button class="open-card"><img alt="" loading="lazy"><strong></strong><small></small></button>
                  <button class="icon"></button>`;
  el.querySelector("img").src = `api/remotes/${remote.id}/image?thumb=true&v=${remote.revision}`;
  el.querySelector("strong").textContent = remote.name;
  const count = remote.buttons.length;
  const ready = remote.buttons.filter(key => key.code).length;
  el.querySelector("small").textContent = `${remote.device} · ${count ? `${ready}/${count} programmati` : "Da configurare"}`;
  el.firstElementChild.onclick = () => openRemote(remote, !count);
  const menu = el.lastElementChild;
  menu.setAttribute("aria-label", `Opzioni ${remote.name}`);
  menu.append(icon("more"));
  menu.onclick = () => {
    menuRemote = remote;
    $("#menu-name").textContent = remote.name;
    $("#menu").showModal();
  };
  return el;
}

async function refreshLibrary() {
  const [next, macros] = await Promise.all([api("remotes"), api("macros")]);
  remotes = next;
  $("#empty").hidden = !!remotes.length;
  $("#gallery").hidden = !remotes.length;
  $("#cards").replaceChildren(...remotes.map(card));
  shortcuts(remotes, macros, refreshLibrary, refreshStatus);
}

$("#monitor").onclick = () => monitor(remotes, Object.keys(status.devices));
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
    fillDevices($("#new-device"));
    $("#new-dialog").showModal();
  };
}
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
    if (!file && $("#url").hidden) throw new Error("Scegli una foto o inserisci un link.");
    if (file?.size > 16 * 1024 * 1024) throw new Error("La foto supera il limite di 16 MB.");
    const query = new URLSearchParams({ name, device });
    form.setAttribute("aria-busy", "true");
    const { id } = await api(`remotes?${query}`, "POST", file || $("#url").value.trim())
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
  const layout = editing ? await edits.begin(remote) : structuredClone(remote);
  $("#library").hidden = true;
  $("#workspace").hidden = false;
  $("#remote-title").disabled = !editing;
  pad.show(layout, editing);
  updateTitle();
}

function dirty() {
  return !$("#workspace").hidden && pad.editing && edits.dirty;
}

window.addEventListener("beforeunload", event => {
  if (dirty()) {
    event.preventDefault();
    event.returnValue = "";
  }
});
$("#back").onclick = async () => {
  if (dirty() && !await confirmAction("Esci senza salvare?", "Le modifiche e la bozza verranno eliminate.", "Scarta")) return;
  if (dirty()) await discard(pad.remote.id);
  pad.stopHold();
  $("#workspace").hidden = true;
  $("#library").hidden = false;
  run(null, refreshLibrary);
};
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
  $("#rename").value = pad.remote.name;
  fillDevices($("#assign"), pad.remote.device);
  $("#remote-dialog").showModal();
};
$("#remote-form").onsubmit = event => {
  event.preventDefault();
  if (!$("#rename").value.trim() || !$("#assign").value) return notify("Scegli nome e dispositivo.", true);
  pad.remote.name = $("#rename").value.trim();
  pad.remote.device = $("#assign").value;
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
  if (!key) return;
  const select = $("#key-select");
  select.replaceChildren(...keys.map((k, i) => new Option(k.name, i)));
  select.value = pad.selected;
  $("#key-code").textContent = key.code ? describe(key.code) +
    (key.repeats ? ` · +${key.repeats}` : "") + (key.expose ? " · HA" : "") : "Nessun comando associato";
  $("#test").disabled = !key.code;
}

$("#key-select").onchange = event => {
  pad.select(Number(event.target.value));
  pad.zoom(pad.level);
};
function startLearning(sequence = false) {
  const catalog = remotes.map(r => r.id === pad.remote.id ? pad.remote : r);
  learn(pad.remote.device, pad.key, catalog, sequence, next => {
    pad.select(pad.selected);
    if (next && pad.remote.buttons.some(k => !k.code)) {
      const after = pad.remote.buttons.findIndex((k, i) => i > pad.selected && !k.code);
      pad.select(after >= 0 ? after : pad.remote.buttons.findIndex(k => !k.code));
      pad.zoom(pad.level);
      startLearning(true);
    } else {
      notify("Tasto associato. Premi Salva per confermare.");
    }
  });
}
editorTools(pad, () => {
  pad.select(pad.remote.buttons.findIndex(k => !k.code));
  pad.zoom(pad.level);
  startLearning(true);
});
$("#learn").onclick = () => startLearning();
$("#test").onclick = event => run(event.currentTarget, () => transmit(pad.remote.device, pad.key, true));

function setShape(shape) {
  for (const name of ["rect", "ellipse"]) $(`#${name}`).setAttribute("aria-pressed", shape === name);
}
$("#rect").onclick = () => setShape("rect");
$("#ellipse").onclick = () => setShape("ellipse");
$("#opacity").oninput = () => { $("#percentage").value = `${$("#opacity").value}%`; };
$("#key-options").onclick = () => {
  const key = pad.key;
  $("#key-name").value = key.name;
  $("#opacity").value = Math.round(key.opacity * 100);
  $("#opacity").oninput();
  $("#repeat").checked = key.repeat;
  $("#color").value = key.color || "#5a46f0";
  $("#show-label").checked = !!key.show_label;
  $("#favorite").checked = !!key.favorite;
  $("#expose").checked = !!key.expose;
  readOptions = playback("#key-playback", key);
  setShape(key.shape);
  $("#key-dialog").showModal();
};
$("#key-form").onsubmit = event => {
  event.preventDefault();
  const name = $("#key-name").value.trim();
  if (!name) return notify("Inserisci un nome.", true);
  let settings;
  try { settings = readOptions(); } catch (error) { return notify(error.message, true); }
  Object.assign(pad.key, {
    name, ...settings,
    favorite: $("#favorite").checked,
    expose: $("#expose").checked,
    color: $("#color").value,
    show_label: $("#show-label").checked,
    shape: $("#rect").getAttribute("aria-pressed") === "true" ? "rect" : "ellipse",
    repeat: $("#repeat").checked,
    opacity: Number($("#opacity").value) / 100,
  });
  $("#key-dialog").close();
  pad.select(pad.selected);
};
$("#copy-key").onclick = () => {
  if (pad.remote.buttons.length >= 250) return notify("Limite di 250 tasti per telecomando.", true);
  const key = { ...pad.key, name: `Tasto ${pad.remote.buttons.length + 1}`, id: newId(),
    code: null, repeats: 0, gap_ms: null, favorite: false, expose: false };
  const next = key.x + key.w + 0.01;
  if (next + key.w <= 1) key.x = next;
  else key.y = key.y + 2 * key.h < .99 ? key.y + key.h + .01 : Math.max(0, key.y - key.h - .01);
  pad.remote.buttons.push(key);
  pad.select(pad.remote.buttons.length - 1);
  pad.zoom(pad.level);
  $("#key-dialog").close();
};
$("#remove-key").onclick = async () => {
  if (!await confirmAction("Elimina il tasto?", `Rimuovi “${pad.key.name}” e il relativo comando.`)) return;
  const keys = pad.remote.buttons;
  keys.splice(pad.selected, 1);
  pad.select(Math.min(pad.selected, keys.length - 1));
  $("#key-dialog").close();
};

$("#reload").onclick = () => location.reload();
async function init() {
  try {
    await Promise.all([refreshLibrary(), refreshStatus()]);
    $("#hardware").hidden = false;
    $(".quick-tools").hidden = false;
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
