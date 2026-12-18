export const $ = (selector) => document.querySelector(selector);

export function words(query) {
  const normalize = s => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replaceAll("−", "-");
  const terms = normalize(query.trim()).split(/\s+/);
  return (...fields) => {
    const text = normalize(fields.join(" "));
    return terms.every(word => text.includes(word));
  };
}

export function remoteTitle(remote) {
  return [remote.display.alias || remote.name, remote.display.room, remote.device].filter(Boolean).join(" · ");
}

export function newId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, "0")).join("");
}

export function socketFor(path) {
  const url = new URL(`api/${path}`, document.baseURI);
  url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
  return new WebSocket(url);
}

export function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.classList.add("glyph");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(svg.namespaceURI, "use");
  use.setAttribute("href", `static/icons.svg#${name}`);
  svg.append(use);
  return svg;
}

for (const el of document.querySelectorAll("[data-icon]")) el.prepend(icon(el.dataset.icon));
for (const el of document.querySelectorAll("[data-close]")) {
  el.onclick = () => el.closest("dialog").close();
}

const toast = $("#toast");
let timer;
export function notify(message, error = false) {
  const open = [...document.querySelectorAll("dialog[open]")];
  (document.activeElement?.closest("dialog[open]") || open.at(-1) || document.fullscreenElement || document.body).append(toast);
  toast.textContent = message;
  toast.classList.toggle("error", error);
  toast.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => { toast.hidden = true; }, error ? 4800 : 2400);
}

export function chooseAction(question, consequence, action, drafts = false) {
  const dialog = $("#confirmation");
  $("#question").textContent = question;
  $("#consequence").textContent = consequence;
  $("#yes").textContent = action;
  $("#yes").className = drafts || action === "Invia" ? "primary" : "danger";
  $("#confirmation [value=cancel]").textContent = drafts === true ? "Più tardi" : "Annulla";
  $("#confirmation [value=discard]").hidden = !drafts;
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise(resolve => {
    dialog.onclose = () => resolve(dialog.returnValue);
  });
}

export async function confirmAction(question, consequence, action = "Elimina") {
  return await chooseAction(question, consequence, action) === "yes";
}

export async function api(path, method = "GET", data = null) {
  const options = { method, cache: "no-store" };
  if (data instanceof Blob || typeof data === "string") {
    options.body = data;
  } else if (data !== null) {
    options.headers = { "Content-Type": "application/json" };
    options.body = JSON.stringify(data);
  }
  const response = await fetch(`api/${path}`, options);
  if (response.status === 204) return;
  if (response.ok && /^(image\/jpeg|application\/zip)/.test(response.headers.get("content-type"))) return response.blob();
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    if (response.status === 412) {
      stopHold();
      document.dispatchEvent(new Event("stale-playback"));
    }
    if (typeof result?.detail === "string") throw new Error(result.detail);
    if (response.status === 422 && path.startsWith("macros")) throw new Error("Controlla i passi, i tempi di attesa e il nome della macro.");
    if (response.status === 422 && path === "test") throw new Error("Sequenza non valida o troppo lunga. Riduci le pause o le ripetizioni.");
    if (response.status === 422) throw new Error("Controlla i nomi, i campi e la posizione dei tasti.");
    throw new Error(`Richiesta non riuscita (${response.status}). Riapri l’app e riprova.`);
  }
  return result;
}

export async function run(control, action) {
  if (control?.disabled) return;
  if (control) control.disabled = true;
  try {
    await action();
  } catch (error) {
    notify(error instanceof TypeError ? "Connessione all’app interrotta. Riprova." : error.message, true);
  } finally {
    if (control) control.disabled = false;
  }
}

export function describe(code) {
  if (code.protocol === "RAW") {
    const frames = 1 + code.timings.filter(t => t <= -8000).length;
    return `RAW · ${frames === 1 ? "1 trama" : `${frames} trame`} · ${code.modulation / 1000} kHz`;
  }
  const hex = n => `0x${n.toString(16).toUpperCase()}`;
  return `${code.protocol} · ${hex(code.address)} / ${hex(code.command)} · ${code.bits} bit`;
}

export function rawTimings(code, { repeats = 0, gap_ms = null }) {
  const gap = -Math.round((gap_ms || 40) * 20) * 50;
  const frame = code.timings.map(t => t <= -8000 && gap_ms ? gap : t);
  const full = [...frame];
  for (let i = 0; i < repeats; i++) full.push(gap, ...frame);
  return full;
}

export function repeatInterval(key) {
  if (key.code.protocol !== "RAW") return Math.max(240, 130 * (1 + (key.repeats || 0)) + 60);
  const duration = rawTimings(key.code, key).reduce((sum, t) => sum + Math.abs(t), 0);
  return Math.max(240, Math.ceil(duration / 1000) + 60);
}

export async function testSignal(remote, { code, gap_ms = null, repeats = 0 }, feedback = true) {
  await api("test", "POST", { remote_id: remote.id, revision: remote.revision, device: remote.device, code, gap_ms, repeats });
  if (feedback) notify("Comando inviato a MQTT");
}

export function activityRef(activity) {
  return activity ? { activity_id: activity.id, activity_revision: activity.revision } : {};
}

export function transmit(remote, key, activity) {
  return api("send", "POST", { remote_id: remote.id, revision: remote.revision,
    button_id: key.id, confirmed: !!key.confirm, ...activityRef(activity) });
}

// One gesture at a time, including when a second finger starts a pinch on the photo.
let active, sending = false, feedbackTimer;
let busyDevices = new Set();
export function macroDevices(devices) {
  busyDevices = new Set(devices);
  for (const el of document.querySelectorAll(".pressable[data-device]")) {
    el.disabled = busyDevices.has(el.dataset.device);
    if (el.disabled && active?.el === el) stopHold();
  }
}
export function stopHold() {
  clearTimeout(active?.timer);
  active = null;
}
window.addEventListener("blur", stopHold);
document.addEventListener("visibilitychange", stopHold);
document.addEventListener("pointerdown", stopHold, true);

export function bindKey(el, remote, key, vibration, activity = null) {
  el.classList.add("pressable");
  el.dataset.device = remote.device;
  el.disabled = busyDevices.has(remote.device);
  el.oncontextmenu = event => event.preventDefault();
  async function press() {
    if (el.disabled) return;
    const preview = el.closest("#workspace.previewing");
    const simulate = preview && !$("#live-preview").checked;
    if (!key.code && !simulate) return notify(document.documentElement.dataset.usage === "normal"
      ? "Tasto da programmare. Apri Modifica e scegli Apprendi." : "Tasto non disponibile in modalità solo uso.");
    if (sending) return;
    sending = true;
    try {
      if (!simulate && key.confirm &&
          !await confirmAction("Inviare il comando?", `${remoteTitle(remote)} · ${key.name}`, "Invia")) return;
      el.classList.add("flash");
      setTimeout(() => el.classList.remove("flash"), 160);
      if (vibration) navigator.vibrate?.(vibration);
      if (!simulate) {
        if (preview) await testSignal(remote, key, false);
        else await transmit(remote, key, activity);
      }
      if (toast.classList.contains("error")) toast.hidden = true;
      if (el.closest("#workspace, #activities")) {
        const info = $(activity ? "#activity-sent" : "#sent");
        info.hidden = false;
        info.textContent = `${key.alias || key.name} · ${simulate ? "simulazione" : "inviato a MQTT"}`;
        clearTimeout(feedbackTimer);
        feedbackTimer = setTimeout(() => { $("#sent").hidden = $("#activity-sent").hidden = true; }, 1200);
      }
    } catch (error) {
      stopHold();
      $("#sent").hidden = $("#activity-sent").hidden = true;
      notify(error.message, true);
    } finally {
      sending = false;
    }
  }
  function inside(e) {
    const b = el.getBoundingClientRect();
    return e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom;
  }
  el.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    el.setPointerCapture(e.pointerId);
    const gesture = active = { id: e.pointerId, el, x: e.clientX, y: e.clientY };
    if (!key.repeat || key.confirm || !key.code) return;
    const interval = repeatInterval(key);
    function tick() {
      if (active !== gesture || !el.getClientRects().length) return stopHold();
      gesture.repeated = true;
      gesture.timer = setTimeout(tick, interval);
      press();
    }
    gesture.timer = setTimeout(tick, 400);
  };
  el.onpointermove = e => {
    if (active?.id !== e.pointerId || active.el !== el) return;
    if (!inside(e) || Math.hypot(active.x - e.clientX, active.y - e.clientY) > 12) stopHold();
  };
  el.onpointercancel = el.onlostpointercapture = e => {
    if (active?.id === e.pointerId && active.el === el) stopHold();
  };
  el.onpointerup = e => {
    if (active?.id !== e.pointerId || active.el !== el) return;
    const once = !active.repeated && inside(e);
    stopHold();
    if (once) press();
  };
  el.onclick = e => { if (!e.detail) press(); }; // Keyboard and assistive technology
}

// Pointer events also work in the Home Assistant mobile WebView (no HTML5 drag API needed).
export function dragHandle(handle, target, selector, move) {
  handle.classList.add("handle");
  handle.onpointerdown = event => {
    if (!event.isPrimary || event.button) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    let over;
    target.classList.add("dragging");
    handle.onpointermove = e => {
      const next = document.elementFromPoint(e.clientX, e.clientY)?.closest(selector);
      over?.classList.remove("drop-target");
      over = next !== target ? next : null;
      over?.classList.add("drop-target");
    };
    handle.onpointerup = handle.onpointercancel = handle.onlostpointercapture = e => {
      handle.onpointermove = handle.onpointerup = handle.onpointercancel = handle.onlostpointercapture = null;
      target.classList.remove("dragging");
      over?.classList.remove("drop-target");
      if (over && e.type === "pointerup") move(over);
    };
  };
}
