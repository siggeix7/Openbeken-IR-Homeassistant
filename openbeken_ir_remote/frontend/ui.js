export const $ = (selector) => document.querySelector(selector);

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
  (open.at(-1) || document.body).append(toast);
  toast.textContent = message;
  toast.classList.toggle("error", error);
  toast.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => { toast.hidden = true; }, error ? 4800 : 2400);
}

export function confirmAction(question, consequence, action = "Elimina") {
  const dialog = $("#confirmation");
  $("#question").textContent = question;
  $("#consequence").textContent = consequence;
  $("#yes").textContent = action;
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise(resolve => {
    dialog.onclose = () => resolve(dialog.returnValue === "yes");
  });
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
    if (typeof result?.detail === "string") throw new Error(result.detail);
    if (response.status === 422 && path.startsWith("macros")) throw new Error("Controlla i passi, i tempi di attesa e il nome della macro.");
    if (response.status === 422 && path === "send") throw new Error("Sequenza non valida o troppo lunga. Riduci le pause o le ripetizioni.");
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

export async function transmit(device, { code, gap_ms = null, repeats = 0 }, test = false) {
  await api("send", "POST", { device, code, gap_ms, repeats });
  if (test) notify("Comando inviato a MQTT");
}
