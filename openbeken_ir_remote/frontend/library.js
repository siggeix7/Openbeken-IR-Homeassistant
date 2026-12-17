import { $, api, bindKey, confirmAction, describe, dragHandle, icon, notify, run, socketFor, transmit } from "./ui.js";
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
    control.setAttribute("aria-label", `${option} ${name}`);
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
    row.innerHTML = `<div class="row"><i title="Trascina per riordinare"></i><strong></strong><select required aria-label="Comando"></select>
      <button class="icon plain up" type="button" aria-label="Sposta su">↑</button>
      <button class="icon plain remove" type="button" aria-label="Rimuovi passo"></button></div>
      <label class="row">Attesa (s)<input type="number" step="0.05" min="0" max="10" required></label>`;
    row.querySelector("select").replaceChildren(...keys.map(({ remote, key }, index) =>
      new Option(`${remote.name} · ${key.name}`, index, false,
        step?.remote_id === remote.id && step?.button_id === key.id)));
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
      const steps = [...list.children].map(row => {
        const { remote, key } = keys[row.querySelector("select").value];
        const delay = row.nextElementSibling ? Number(row.querySelector("input").value) : 0;
        return { remote_id: remote.id, button_id: key.id, delay_ms: Math.round(delay * 1000) };
      });
      if (!steps.length) throw new Error("Aggiungi almeno un passo.");
      const body = { name: $("#macro-name").value.trim(), steps, expose: $("#macro-expose").checked,
        revision: existing?.revision || 1 };
      await api(existing ? `macros/${existing.id}` : "macros", existing ? "PUT" : "POST", body);
      dialog.close();
      await reload();
      notify("Macro salvata");
    });
  };
  dialog.showModal();
}

async function catalog() {
  const remotes = await api("remotes");
  return remotes.flatMap(remote => remote.buttons.filter(k => k.code).map(key => ({ key, remote })));
}

export function shortcuts(remotes, macros, reload, refreshStatus) {
  const favorites = remotes.flatMap(remote => remote.favorites.map(key => ({ key, remote })));
  $("#favorites").hidden = !favorites.length;
  const title = remote => remote.display.alias || remote.name;
  $("#favorite-list").replaceChildren(...favorites.map(item =>
    tile(item.key.alias || item.key.name, title(item.remote), item)));

  let keys = [];
  function filter() {
    const query = $("#filter").value.trim().toLowerCase();
    const visible = keys.filter(({ key, remote }) => [remote.name, title(remote), remote.display.room, key.name, key.alias]
      .join(" ").toLowerCase().includes(query));
    $("#no-keys").hidden = !!visible.length;
    $("#all-keys").replaceChildren(...visible.map(item => {
      const { remote, key } = item;
      const el = tile(key.alias || key.name, title(remote), item, "Preferito", "star", async () => {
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
  const confirmations = new Map(remotes.map(r => [r.id, new Set(r.confirm_ids)]));
  $("#macro-list").replaceChildren(...macros.map(macro =>
    tile(macro.name, `${macro.steps.length} ${macro.steps.length === 1 ? "passo" : "passi"}${macro.expose ? " · HA" : ""}`,
      async () => {
        if (macro.steps.some(s => confirmations.get(s.remote_id)?.has(s.button_id)) &&
            !await confirmAction("Eseguire la macro?", `“${macro.name}” contiene tasti con conferma.`, "Invia")) return;
        await api(`macros/${macro.id}/run`, "POST");
        await refreshStatus();
      }, "Modifica macro", "edit", async () => macroEditor(await catalog(), macro, reload))));
  $("#stop-macro").onclick = e => run(e.currentTarget, async () => {
    await api("macros/stop", "POST");
    await refreshStatus();
  });
}

export function macroStatus(macro) {
  $("#macro-status").hidden = !macro;
  if (!macro) return;
  const states = { running: `passo ${macro.step}/${macro.total}`, error: macro.error,
    done: "comandi inviati a MQTT", stopped: "interrotta" };
  $("#macro-status span").textContent = `${macro.name} · ${states[macro.state]}`;
  const bar = $("#macro-status progress");
  bar.max = macro.total;
  bar.value = macro.step;
  $("#stop-macro").hidden = macro.state !== "running";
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
      new Option(`${remote.name} · ${key.name}`, i)));
    $("#monitor-test button").onclick = event => run(event.currentTarget, async () => {
      const { remote, key } = available[$("#monitor-test select").value];
      if (!key.confirm || await confirmAction("Provare il comando?", key.name, "Invia")) await transmit(remote.device, key);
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
          `“${input.name}” sostituirà dispositivi, telecomandi, foto, preferiti, macro e pubblicazioni Home Assistant. Puoi prima scaricare un backup.`, "Sostituisci")) return;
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
