export const $ = (selector) => document.querySelector(selector);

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
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    if (typeof result?.detail === "string") throw new Error(result.detail);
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

export function repeatInterval(code) {
  if (code.protocol !== "RAW") return 240;
  const duration = code.timings.reduce((sum, t) => sum + Math.abs(t), 0);
  return Math.max(240, Math.ceil(duration / 1000) + 60);
}

export async function transmit(device, code, test = false) {
  await api("send", "POST", { device, code });
  if (test) notify("Comando inviato a MQTT");
}
