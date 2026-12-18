import {
  $, activityRef, api, bindKey, confirmAction, describe, dragHandle, icon,
  macroDevices, notify, remoteTitle, run, socketFor, transmit,
} from "./ui.js";
import { catalog, describeKey, lookup, matching, pickKey, quick, ref } from "./catalog.js";
import { matches } from "./signals.js";
import { prefs } from "./preferences.js";

function tile(name, detail, action, option, glyph, edit) {
  const item = document.createElement("div");
  item.className = "tile";
  const button = document.createElement("button");
  const title = document.createElement("strong"), subtitle = document.createElement("small");
  title.textContent = name;
  subtitle.textContent = detail;
  button.append(title, subtitle);
  if (typeof action === "function") button.onclick = () => run(button, action);
  else bindKey(button, action.remote, action.key, prefs.haptic);
  item.append(button);
  if (edit) {
    const control = document.createElement("button");
    control.className = "icon plain";
    control.setAttribute("aria-label", `${option} ${name} · ${detail}`);
    control.append(icon(glyph));
    control.onclick = () => run(control, edit);
    item.append(control);
  }
  return item;
}

function macroEditor(keys, existing, reload) {
  const dialog = $("#macro-dialog"), list = $("#steps");
  if (!keys.length) return notify("Apprendi e salva almeno un tasto per creare una macro.");
  $("#macro-name").value = existing?.name || "";
  $("#macro-expose").checked = !!existing?.expose;
  list.replaceChildren();
  const simulation = $("#simulation"), simulate = $("#simulate-macro");
  let timer;
  function stopSimulation() {
    clearTimeout(timer);
    timer = null;
    list.inert = false;
    $("#add-step").disabled = list.children.length >= 30;
    simulate.lastChild.textContent = "Simula senza inviare";
    simulation.hidden = true;
  }
  dialog.onclose = stopSimulation;
  stopSimulation();

  function numberSteps() {
    [...list.children].forEach((row, i) => {
      row.querySelector("strong").textContent = i + 1;
      row.querySelector(".up").disabled = !i;
      row.querySelector("label").hidden = !row.nextElementSibling;
      row.querySelector("input").disabled = !row.nextElementSibling;
    });
    $("#add-step").disabled = list.children.length >= 30;
  }

  function add(step) {
    const row = document.createElement("div");
    row.className = "step";
    row.innerHTML = `<div class="row"><i title="Trascina per riordinare"></i><strong></strong><button type="button" class="pick-key">Scegli tasto</button>
      <button class="icon plain up" type="button" aria-label="Sposta su">↑</button>
      <button class="icon plain remove" type="button" aria-label="Rimuovi passo"></button></div>
      <label class="row">Attesa (s)<input type="number" step="0.05" min="0" max="10" required></label>`;
    const pick = row.querySelector(".pick-key");
    function assign(item) {
      row.dataset.index = keys.indexOf(item);
      describeKey(pick, item);
    }
    const item = step && lookup(keys, step);
    if (item) assign(item);
    pick.onclick = () => pickKey(keys, assign);
    row.querySelector("input").value = step ? step.delay_ms / 1000 : .5;
    const handle = row.querySelector("i");
    handle.append(icon("drag"));
    dragHandle(handle, row, ".step", other => {
      if (row.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) other.after(row);
      else other.before(row);
      numberSteps();
    });
    row.querySelector(".up").onclick = () => { list.insertBefore(row, row.previousElementSibling); numberSteps(); };
    row.querySelector(".remove").append(icon("trash"));
    row.querySelector(".remove").onclick = () => { row.remove(); numberSteps(); };
    list.append(row);
    numberSteps();
  }

  (existing?.steps || [null]).forEach(add);
  function steps() {
    if (!list.children.length) throw new Error("Aggiungi almeno un passo.");
    const result = [...list.children].map((row, i) => {
      const item = keys[row.dataset.index];
      if (!item) throw new Error(`Scegli un tasto per il passo ${i + 1}.`);
      const input = row.querySelector("input");
      if (!input.reportValidity()) throw new Error("Controlla l’attesa.");
      return { ...ref(item), delay_ms: row.nextElementSibling ? Math.round(Number(input.value) * 1000) : 0 };
    });
    if (result.reduce((total, step) => total + step.delay_ms, 0) > 30000) throw new Error("Massimo 30 secondi di attese.");
    return result;
  }
  simulate.onclick = () => run(null, () => {
    if (timer) return stopSimulation();
    const sequence = steps();
    let index = 0;
    simulate.lastChild.textContent = "Ferma simulazione";
    list.inert = $("#add-step").disabled = true;
    simulation.hidden = false;
    function advance() {
      if (!dialog.open || index === sequence.length) {
        stopSimulation();
        if (dialog.open) notify("Simulazione conclusa. Nessun comando inviato.");
        return;
      }
      const step = sequence[index++], { remote, key } = lookup(keys, step);
      simulation.textContent = `Simulazione · ${index}/${sequence.length} · ${remoteTitle(remote)} · ${key.name}` +
        (step.delay_ms ? ` · attesa ${step.delay_ms / 1000} s` : "");
      simulation.scrollIntoView({ block: "nearest" });
      timer = setTimeout(advance, Math.max(850, step.delay_ms));
    }
    advance();
  });
  $("#add-step").onclick = () => { add(); list.lastElementChild.scrollIntoView({ block: "nearest" }); };
  $("#delete-macro").hidden = !existing;
  $("#delete-macro").onclick = e => run(e.currentTarget, async () => {
    if (!await confirmAction("Elimina macro?", `Rimuovi “${existing.name}” e il relativo pulsante Home Assistant.`)) return;
    await api(`macros/${existing.id}?revision=${existing.revision}`, "DELETE");
    dialog.close();
    await reload();
  });
  $("#macro-form").onsubmit = event => {
    event.preventDefault();
    run(event.submitter, async () => {
      const body = { name: $("#macro-name").value.trim(), steps: steps(), expose: $("#macro-expose").checked,
        revision: existing?.revision || 1 };
      await api(existing ? `macros/${existing.id}` : "macros", existing ? "PUT" : "POST", body);
      dialog.close();
      await reload();
      notify("Macro salvata");
    });
  };
  dialog.showModal();
}

export async function launchMacro(macro, remotes, refreshStatus, activity = null) {
  const versions = {};
  const targets = new Set();
  for (const step of macro.steps) {
    const remote = remotes.find(r => r.id === step.remote_id);
    if (!remote) throw new Error("Telecomando non disponibile. Riapri la libreria.");
    versions[remote.id] = remote.revision;
    if (remote.confirm_ids.includes(step.button_id)) targets.add(remoteTitle(remote));
  }
  if (targets.size && !await confirmAction("Eseguire la macro?",
    `“${macro.name}” contiene tasti con conferma: ${[...targets].join("; ")}.`, "Invia")) return;
  await api(`macros/${macro.id}/run`, "POST", { revision: macro.revision, remotes: versions,
    confirmed: !!targets.size, ...activityRef(activity) });
  await refreshStatus();
}

export function shortcuts(remotes, macros, reload, refreshStatus) {
  const favorites = remotes.flatMap(remote => remote.favorites.map(key => ({ key, remote })));
  $("#favorites").hidden = !favorites.length;
  const favoriteTiles = () => favorites.map(item =>
    tile(item.key.alias || item.key.name, remoteTitle(item.remote), item));
  $("#favorite-list").replaceChildren(...favoriteTiles());
  $("#go-favorites").onclick = $("#full-favorites").onclick = () => {
    const grid = document.createElement("div");
    grid.className = "tile-grid";
    if (favorites.length) grid.append(...favoriteTiles());
    else grid.textContent = prefs.usage === "normal" ? "Tocca la stella in Universale per aggiungere un preferito." : "Nessun preferito.";
    quick("Preferiti", grid);
  };

  let keys = [];
  function filter() {
    const visible = matching(keys, $("#filter").value);
    $("#no-keys").hidden = !!visible.length;
    $("#all-keys").replaceChildren(...visible.map(item => {
      const { remote, key } = item;
      const el = tile(key.alias || key.name, remoteTitle(remote), item, "Preferito", "star", async () => {
        const { id, ...body } = structuredClone(remote);
        body.buttons.find(k => k.id === key.id).favorite = !key.favorite;
        await api(`remotes/${id}`, "PUT", body);
        await reload();
      });
      el.lastElementChild.setAttribute("aria-pressed", !!key.favorite);
      return el;
    }));
  }
  $("#universal").onclick = e => run(e.currentTarget, async () => {
    $("#filter").value = "";
    keys = await catalog();
    filter();
    $("#universal-dialog").showModal();
  });
  $("#filter").oninput = filter;
  if ($("#universal-dialog").open) run(null, async () => { keys = await catalog(); filter(); });
  $("#macros").hidden = !remotes.length;
  $("#macro-empty").hidden = !!macros.length;
  $("#new-macro").onclick = e => run(e.currentTarget, async () => macroEditor(await catalog(), null, reload));
  const macroTiles = () => macros.map(macro =>
    tile(macro.name, `${macro.steps.length} ${macro.steps.length === 1 ? "passo" : "passi"}${macro.expose ? " · HA" : ""}`,
      () => launchMacro(macro, remotes, refreshStatus), "Modifica macro", "edit", async () => {
        $("#quick-dialog").close();
        macroEditor(await catalog(), macro, reload);
      }));
  $("#macro-list").replaceChildren(...macroTiles());
  $("#go-macros").onclick = () => {
    const grid = document.createElement("div");
    grid.className = "tile-grid";
    grid.append(...macroTiles());
    if (prefs.usage === "normal") {
      const add = document.createElement("button");
      add.append(icon("plus"), "Nuova macro");
      add.onclick = () => { $("#quick-dialog").close(); $("#new-macro").click(); };
      grid.append(add);
    } else if (!macros.length) grid.textContent = "Nessuna macro.";
    quick("Macro", grid);
  };
  $("#stop-macro").onclick = e => run(e.currentTarget, async () => {
    await api("macros/stop", "POST");
    await refreshStatus();
  });
}

// Modal dialogs make the background inert. Move the actual Stop control into
// the top dialog while it is open, including when a confirmation is stacked.
const modalStack = [];
function placeStatus() {
  const bar = $("#macro-status");
  if (!bar.classList.contains("running")) return;
  const host = modalStack.at(-1) || document.body;
  if (bar.parentElement !== host) host.prepend(bar);
}
const dialogs = new MutationObserver(records => {
  for (const { target } of records) {
    const i = modalStack.indexOf(target);
    if (i !== -1) modalStack.splice(i, 1);
    if (target.open) modalStack.push(target);
  }
  placeStatus();
});
for (const dialog of document.querySelectorAll("dialog")) dialogs.observe(dialog, { attributeFilter: ["open"] });

export function macroStatus(macro) {
  const status = $("#macro-status");
  const running = macro?.state === "running";
  macroDevices(running ? macro.devices : []);
  status.hidden = !macro;
  status.classList.toggle("running", running);
  if (running) placeStatus();
  else $("#macro-result").append(status);
  if (!macro) return;
  const states = { running: `passo ${macro.step}/${macro.total}`, error: macro.error,
    done: "comandi inviati a MQTT", stopped: "interrotta" };
  $("#macro-status span").textContent = running
    ? `${states.running} · ${macro.name}` : `${macro.name} · ${states[macro.state]}`;
  const bar = $("#macro-status progress");
  bar.max = macro.total;
  bar.value = macro.step;
  $("#stop-macro").hidden = !running;
  if (!running && $("#library").hidden) notify($("#macro-status span").textContent, macro.state === "error");
}

function waveform(timings) {
  const graph = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  graph.setAttribute("viewBox", "0 0 760 60");
  graph.setAttribute("role", "img");
  const duration = timings.reduce((n, t) => n + Math.abs(t), 0);
  graph.setAttribute("aria-label", `Impulsi e pause · durata ${duration / 1000} ms`);
  const path = document.createElementNS(graph.namespaceURI, "path");
  let x = 0, d = "M0 52";
  for (const t of timings) {
    x += Math.abs(t) * 760 / duration;
    d += `V${t > 0 ? 8 : 52}H${x.toFixed(2)}`;
  }
  path.setAttribute("d", d + "V52");
  graph.append(path);
  return graph;
}

export function monitor(remotes, devices) {
  const dialog = $("#monitor-dialog"), select = $("#monitor-device"), list = $("#events");
  const socket = socketFor("monitor");
  const keys = remotes.flatMap(remote => remote.buttons.filter(k => k.code).map(key => ({ key, remote })));
  select.replaceChildren(new Option("Tutti i dispositivi", ""), ...devices.map(device => new Option(device)));
  function tests() {
    const available = keys.filter(({ remote }) => !select.value || select.value === remote.device);
    $("#monitor-test").hidden = !available.length;
    $("#monitor-test select").replaceChildren(...available.map(({ remote, key }, i) =>
      new Option(`${remoteTitle(remote)} · ${key.name}`, i)));
    $("#monitor-test button").onclick = event => run(event.currentTarget, async () => {
      const { remote, key } = available[$("#monitor-test select").value];
      if (!key.confirm || await confirmAction("Provare il comando?", `${remoteTitle(remote)} · ${key.name}`, "Invia")) {
        await transmit(remote, key);
      }
    });
  }
  function render() {
    for (const entry of list.children) entry.hidden = !!select.value && select.value !== entry.dataset.device;
  }
  function append(e) {
    const entry = document.createElement("div");
    entry.className = "event";
    entry.dataset.device = e.device;
    const title = document.createElement("strong"), text = document.createElement("small");
    title.textContent = `${e.time} · ${e.direction} · ${e.device}`;
    text.textContent = e.detail;
    entry.append(title, text);
    if (e.code) {
      const signal = document.createElement("small");
      signal.textContent = describe(e.code) + (e.match ? ` · ${e.match}` : "");
      entry.append(signal);
      if (e.code.timings) {
        const timings = document.createElement("details");
        const summary = document.createElement("summary");
        summary.textContent = `${e.code.timings.length} durate (µs)`;
        timings.append(summary, waveform(e.code.timings), e.code.timings.join(", "));
        entry.append(timings);
      }
    }
    list.prepend(entry);
    if (list.childElementCount > 60) list.lastElementChild.remove();
    render();
  }
  select.onchange = () => { tests(); render(); };
  $("#clear-monitor").onclick = () => list.replaceChildren();
  $("#monitor-state").textContent = "Collegamento…";
  socket.onopen = () => { $("#monitor-state").textContent = "In ascolto · premi un tasto fisico"; };
  socket.onmessage = event => {
    const data = JSON.parse(event.data);
    if (data.code) data.match = matches(data.code, remotes, null, data.direction === "RX");
    append({ ...data, time: new Date().toLocaleTimeString("it-IT") });
  };
  socket.onclose = () => { $("#monitor-state").textContent = "Collegamento interrotto. Riapri il monitor."; };
  dialog.onclose = () => {
    socket.onclose = socket.onmessage = null;
    socket.close();
    list.replaceChildren();
  };
  tests();
  render();
  dialog.showModal();
}

export async function download(remote) {
  const blob = await api(remote ? `archive?uid=${remote.id}` : "archive");
  const name = remote ? `${remote.name.replace(/[/\\]/g, "-")}.zip` : "openbeken-backup.zip";
  if (remote && navigator.canShare) {
    const share = { files: [new File([blob], name, { type: blob.type })] };
    try {
      if (navigator.canShare(share)) return await navigator.share(share);
    } catch (error) {
      if (error.name === "AbortError") return;
      // Some Ingress browsers expose the API but only permit downloads.
    }
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

export function archive(reload) {
  const dialog = $("#archive-dialog"), file = $("#archive-file");
  $("#backup").onclick = e => run(e.currentTarget, () => download());
  for (const selector of ["#restore", "#import-remote"]) {
    const control = $(selector);
    control.onclick = () => {
      const restore = selector === "#restore";
      file.value = "";
      file.onchange = () => run(control, async () => {
        const input = file.files[0];
        if (!input) return;
        if (input.size > 128 * 1024 * 1024) throw new Error("Archivio troppo grande (massimo 128 MB).");
        if (restore && !await confirmAction("Ripristinare la libreria?",
          `“${input.name}” sostituirà dispositivi, telecomandi, foto, preferiti, macro, attività e pubblicazioni Home Assistant. Puoi prima scaricare un backup.`, "Sostituisci")) return;
        const mode = restore ? "restore" : `import&device=${encodeURIComponent($("#import-device").value)}`;
        await api(`archive?mode=${mode}`, "POST", input);
        dialog.close();
        await reload();
        notify(restore ? "Libreria ripristinata" : "Telecomando aggiunto");
      });
      file.click();
    };
  }
  dialog.showModal();
}
