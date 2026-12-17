import { $, rawTimings } from "./ui.js";

// IR_Proxy samples at 50 µs. Long silences come from MQTT arrival times:
// compare their positions, not the network latency.
function equivalent(a, b) {
  if (a.protocol !== b.protocol) return false;
  if (a.protocol !== "RAW") return a.address === b.address && a.command === b.command && a.bits === b.bits;
  return a.modulation === b.modulation && a.timings.length === b.timings.length &&
    a.timings.every((t, i) => {
      const other = b.timings[i];
      if (t <= -8000 || other <= -8000) return t <= -8000 && other <= -8000;
      return Math.abs(t - other) <= Math.max(100, Math.min(Math.abs(t), Math.abs(other)) * .16);
    });
}

function firstFrame(code) {
  const end = code.timings.findIndex(t => t <= -8000);
  return end < 0 ? code : { ...code, timings: code.timings.slice(0, end) };
}

export function matches(code, remotes, skip, singleFrame = false) {
  const found = [];
  for (const remote of remotes) {
    for (const key of remote.buttons) {
      if (!key.code || key === skip) continue;
      const partial = singleFrame && code.protocol === "RAW" && key.code.protocol === "RAW";
      if (equivalent(code, partial ? firstFrame(key.code) : key.code)) found.push(`${remote.name} · ${key.name}`);
      if (found.length === 3) return found.join(", ");
    }
  }
  return found.join(", ");
}

export function consensus(samples) {
  let code = samples[0];
  let quality = "1 pressione · coerenza non verificata";
  if (samples.length === 3) {
    const [a, b, c] = samples;
    const ab = equivalent(a, b), ac = equivalent(a, c), bc = equivalent(b, c);
    if (!(ab || ac || bc)) throw new Error("Tre segnali diversi. Premi brevemente lo stesso tasto a ogni richiesta.");
    if (ab && ac && bc) {
      quality = "Qualità alta · 3/3 segnali coerenti";
      if (a.protocol === "RAW") {
        const timings = a.timings.map((t, i) => [t, b.timings[i], c.timings[i]].sort((x, y) => x - y)[1]);
        code = { ...a, timings };
        if (timings.some((t, i) => t <= -8000 &&
          samples.some(s => Math.abs(s.timings[i] - t) > 10000))) {
          quality = "3/3 segnali coerenti · pause variabili, verifica con Prova";
        }
      }
    } else {
      code = ab ? a : bc ? b : c;
      quality = "Qualità media · 2/3 compatibili, verifica con Prova";
    }
  }
  if (code.protocol === "RAW" && code.timings.includes(-8000)) quality += " · pausa minima stimata";
  return { code, quality };
}

export function playback(selector, { code, repeats = 0, gap_ms = null }) {
  const panel = $(selector);
  panel.replaceChildren($("#playback").content.cloneNode(true));
  const raw = code?.protocol === "RAW";
  panel.hidden = !code;
  const copies = panel.querySelector(".copies"), gap = panel.querySelector(".gap");
  panel.querySelector(".raw-gap").hidden = !raw;
  gap.value = raw ? gap_ms ?? "" : "";
  copies.value = repeats;
  const timing = panel.querySelector(".timing");
  function read() {
    if (!copies.checkValidity() || !gap.checkValidity()) throw new Error("Usa 0–4 ripetizioni e pause da 8 a 200 ms.");
    const options = { repeats: Number(copies.value), gap_ms: gap.value ? Number(gap.value) : null };
    if (raw) {
      const timings = rawTimings(code, options);
      const duration = timings.reduce((n, t) => n + Math.abs(t), 0);
      if (duration > 500000 || timings.length > 700 || JSON.stringify({ timings, modulation: code.modulation }).length > 2047) {
        throw new Error("Superato il limite di IR_Proxy (500 ms / 2047 byte). Riduci pause o ripetizioni.");
      }
      const gaps = timings.filter(t => t <= -8000).map(t => -t / 1000);
      timing.textContent = `${duration / 1000} ms totali. Pause: ${gaps.join(" / ") || "nessuna"} ms. ` +
        "Lascia vuoto per mantenere le pause stimate (40 ms fra copie aggiuntive).";
    } else {
      timing.textContent = "Le ripetizioni sono gestite dal protocollo del tasto.";
    }
    return options;
  }
  function update() {
    try { read(); } catch (error) { timing.textContent = error.message; }
  }
  panel.oninput = update;
  update();
  return read;
}
