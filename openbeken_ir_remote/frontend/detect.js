import { $, notify } from "./ui.js";
import { newButton } from "./commands.js";

function intersects(a, b) {
  const width = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return width > 0 && height > 0 && width * height > .1 * Math.min(a.w * a.h, b.w * b.h);
}

// Bound work independently of the original photo's resolution. Join neighboring
// contrast edges, then retain button-sized contours, not the lettering inside.
function contours(photo, sensitivity, existing) {
  const canvas = document.createElement("canvas");
  const factor = Math.min(1, 840 / Math.max(photo.naturalWidth, photo.naturalHeight));
  const w = canvas.width = Math.max(1, Math.round(photo.naturalWidth * factor));
  const h = canvas.height = Math.max(1, Math.round(photo.naturalHeight * factor));
  const ctx = canvas.getContext("2d");
  ctx.drawImage(photo, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  const edges = new Uint8Array(w * h);
  const threshold = 66 - sensitivity * 6;
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x;
      let gradient = 0;
      for (let c = 4 * i; c < 4 * i + 3; c++) {
        gradient = Math.max(gradient, Math.abs(data[c - 4] - data[c + 4]),
          Math.abs(data[c - w * 4] - data[c + w * 4]));
      }
      if (gradient < threshold) continue;
      edges[i - w] = edges[i + w] = edges[i] = edges[i - 1] = edges[i + 1] = 1;
    }
  }
  const boxes = [], queue = new Int32Array(edges.length);
  const neighbors = [-1, 1, -w, w];
  const min = Math.max(9, Math.min(w, h) * .052);
  for (let i = 0; i < edges.length; i++) {
    if (!edges[i]) continue;
    let left = w, right = 0, top = h, bottom = 0, count = 1;
    queue[0] = i;
    edges[i] = 0;
    for (let j = 0; j < count; j++) {
      const p = queue[j], x = p % w, y = Math.floor(p / w);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      for (const delta of neighbors) {
        if (edges[p + delta]) {
          edges[p + delta] = 0;
          queue[count++] = p + delta;
        }
      }
    }
    const width = right - left, height = bottom - top;
    if (width < min || height < min || width > .68 * w || height > .38 * h ||
        width > 4 * height || height > 3 * width || count > .82 * width * height ||
        count < 3 * (width + height)) continue;
    boxes.push({ x: (left + 1) / w, y: (top + 1) / h, w: (width - 1) / w, h: (height - 1) / h });
  }
  boxes.sort((a, b) => b.w * b.h - a.w * a.h);
  const selected = [];
  for (const box of boxes) {
    if (!existing.some(k => intersects(box, k)) && !selected.some(k => intersects(box, k))) selected.push(box);
    if (selected.length >= 250) break;
  }
  return selected.sort((a, b) => a.y - b.y || a.x - b.x);
}

export function detectDialog(pad) {
  const dialog = $("#detect-dialog"), list = $("#candidates"), photo = $("#photo");
  const keys = pad.remote.buttons;
  const img = list.querySelector("img");
  img.src = photo.src;
  let boxes;
  function update() {
    const count = boxes.filter(box => box.selected).length;
    $("#detected").textContent = boxes.length
      ? `${count} di ${boxes.length} selezionati · ${250 - keys.length} posti disponibili.`
      : "Nessuna nuova area. Prova a cambiare sensibilità o a ritagliare la foto.";
    $("#accept-areas").disabled = !count || count + keys.length > 250;
  }
  function detect() {
    boxes = contours(photo, Number($("#sensitivity").value), keys);
    list.replaceChildren(img, ...boxes.map((box, i) => {
      const el = document.createElement("button");
      el.setAttribute("aria-label", `Area ${i + 1}`);
      box.selected = i < 250 - keys.length;
      el.setAttribute("aria-pressed", box.selected);
      Object.assign(el.style, { left: `${box.x * 100}%`, top: `${box.y * 100}%`,
        width: `${box.w * 100}%`, height: `${box.h * 100}%` });
      el.onclick = () => {
        box.selected = !box.selected;
        el.setAttribute("aria-pressed", box.selected);
        update();
      };
      return el;
    }));
    update();
  }
  $("#sensitivity").onchange = detect;
  $("#accept-areas").onclick = () => {
    const start = keys.length;
    for (const { selected, ...geometry } of boxes) {
      if (selected) keys.push(newButton(keys.length, geometry));
    }
    dialog.close();
    pad.select(start);
    pad.center();
    notify("Controlla i riquadri e correggili prima di salvare.");
  };
  detect();
  dialog.showModal();
}
