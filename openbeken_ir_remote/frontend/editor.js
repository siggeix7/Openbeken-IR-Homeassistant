import { $, api, notify, run } from "./ui.js";

function canvas(width, height) {
  const image = document.createElement("canvas");
  image.width = width;
  image.height = height;
  return image;
}

function photoEditor(pad) {
  const dialog = $("#photo-dialog");
  const preview = $("#crop");
  const ctx = preview.getContext("2d");
  const buttons = structuredClone(pad.remote.buttons);
  let base, start, crop;

  function draw() {
    ctx.drawImage(base, 0, 0);
    if (crop) {
      ctx.fillStyle = "#09092399";
      ctx.fillRect(0, 0, base.width, base.height);
      ctx.drawImage(base, crop.x, crop.y, crop.w, crop.h, crop.x, crop.y, crop.w, crop.h);
    }
    ctx.lineWidth = Math.max(1, base.width / 140);
    ctx.strokeStyle = "#5affcb";
    for (const key of buttons) {
      ctx.strokeRect(key.x * base.width, key.y * base.height, key.w * base.width, key.h * base.height);
    }
  }

  function reset(image) {
    crop = start = null;
    base = image;
    preview.width = base.width;
    preview.height = base.height;
    draw();
  }

  function load(photo) {
    const image = canvas(photo.naturalWidth, photo.naturalHeight);
    image.getContext("2d").drawImage(photo, 0, 0);
    reset(image);
  }

  function point(event) {
    const box = preview.getBoundingClientRect();
    const at = (delta, full, pixels) => Math.round(Math.max(0, Math.min(1, delta / full)) * pixels);
    return { x: at(event.clientX - box.left, box.width, base.width),
      y: at(event.clientY - box.top, box.height, base.height) };
  }

  preview.onpointerdown = event => {
    if (!event.isPrimary) return;
    preview.setPointerCapture(event.pointerId);
    start = point(event);
  };
  preview.onpointermove = event => {
    if (!event.isPrimary || !start) return;
    const end = point(event);
    const w = Math.abs(start.x - end.x), h = Math.abs(start.y - end.y);
    if (w > 10 && h > 10) {
      crop = { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), w, h };
      draw();
    }
  };
  preview.onpointerup = preview.onpointercancel = () => { start = null; };
  $("#reset-crop").onclick = () => reset(base);
  $("#rotate").onclick = () => {
    const next = canvas(base.height, base.width);
    const out = next.getContext("2d");
    out.translate(next.width, 0);
    out.rotate(Math.PI / 2);
    out.drawImage(base, 0, 0);
    for (const key of buttons) {
      const { x, y, w, h } = key;
      Object.assign(key, { x: Math.max(0, 1 - y - h), y: x, w: h, h: w });
    }
    const area = crop;
    const oldHeight = base.height;
    reset(next);
    if (area) {
      crop = { x: oldHeight - area.y - area.h, y: area.x, w: area.h, h: area.w };
      draw();
    }
  };
  $("#replace-photo").onclick = () => $("#photo-file").click();
  $("#photo-file").onchange = event => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    run($("#replace-photo"), async () => {
      if (file.size > 16 * 1024 * 1024) throw new Error("La foto supera il limite di 16 MB.");
      const request = $("#photo-file").onchange;
      const url = URL.createObjectURL(await api("photo", "POST", file));
      try {
        const img = new Image();
        img.src = url;
        await img.decode();
        if (dialog.open && request === $("#photo-file").onchange) load(img);
      } finally {
        URL.revokeObjectURL(url);
      }
    });
  };
  $("#apply-photo").onclick = () => {
    if ($("#replace-photo").disabled) return notify("Attendi il caricamento della foto.");
    const { x, y, w, h } = crop || { x: 0, y: 0, w: base.width, h: base.height };
    const moved = buttons.map(key => ({ ...key,
      x: (key.x * base.width - x) / w, y: (key.y * base.height - y) / h,
      w: key.w * base.width / w, h: key.h * base.height / h,
    }));
    if (moved.some(k => k.x < 0 || k.y < 0 || k.x + k.w > 1.000001 || k.y + k.h > 1.000001)) {
      return notify("Il ritaglio esclude dei tasti. Allargalo oppure sposta prima i tasti.", true);
    }
    const output = canvas(w, h);
    output.getContext("2d").drawImage(base, x, y, w, h, 0, 0, w, h);
    pad.remote.photo = output.toDataURL("image/jpeg", .95).split(",")[1];
    pad.remote.buttons = moved;
    pad.showPhoto();
    pad.select(pad.selected);
    dialog.close();
  };
  load($("#photo"));
  dialog.showModal();
}

function alignDialog(pad) {
  const dialog = $("#align-dialog");
  const list = $("#align-keys");
  list.replaceChildren(...pad.remote.buttons.map((key, index) => {
    const label = document.createElement("label");
    label.className = "row check";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = index === pad.selected;
    label.append(input, key.name);
    return label;
  }));
  function arrange(pos, size, fixed, fixedSize) {
    const keys = pad.remote.buttons.filter((_, i) => list.children[i].firstChild.checked);
    if (keys.length < 2) return notify("Seleziona almeno due tasti.", true);
    const center = (key, p, s) => key[p] + key[s] / 2;
    keys.sort((a, b) => center(a, pos, size) - center(b, pos, size));
    const first = center(keys[0], pos, size), last = center(keys.at(-1), pos, size);
    const interval = (last - first) / (keys.length - 1);
    if (keys.some((key, i) => i && (key[size] + keys[i - 1][size]) / 2 > interval + 1e-6)) {
      return notify("Distanzia i tasti estremi per evitare sovrapposizioni.", true);
    }
    const average = keys.reduce((sum, k) => sum + center(k, fixed, fixedSize), 0) / keys.length;
    const margin = Math.max(...keys.map(k => k[fixedSize])) / 2;
    const line = Math.max(margin, Math.min(1 - margin, average));
    keys.forEach((key, i) => {
      key[fixed] = line - key[fixedSize] / 2;
      key[pos] = Math.max(0, first + i * interval - key[size] / 2);
    });
    pad.select(pad.selected);
    dialog.close();
  }
  $("#align-row").onclick = () => arrange("x", "w", "y", "h");
  $("#align-col").onclick = () => arrange("y", "h", "x", "w");
  dialog.showModal();
}

export function editorTools(pad, sequence) {
  const dialog = $("#tools-dialog");
  $("#editor-tools").onclick = () => {
    pad.arm(false);
    $("#align").disabled = pad.remote.buttons.length < 2;
    $("#start-sequence").disabled = !pad.remote.buttons.some(k => !k.code);
    $("#edit-photo").disabled = !$("#photo").complete || !$("#photo").naturalWidth;
    dialog.showModal();
  };
  $("#grid-form").onsubmit = event => {
    event.preventDefault();
    dialog.close();
    pad.arm(true, { rows: Number($("#grid-rows").value), cols: Number($("#grid-cols").value) });
  };
  $("#edit-photo").onclick = () => { dialog.close(); photoEditor(pad); };
  $("#align").onclick = () => { dialog.close(); alignDialog(pad); };
  $("#start-sequence").onclick = () => { dialog.close(); sequence(); };
  for (const id of ["#expose-all", "#hide-all"]) {
    $(id).onclick = () => {
      for (const key of pad.remote.buttons) key.expose = id === "#expose-all";
      pad.select(pad.selected);
      dialog.close();
      notify("Premi Salva per aggiornare Home Assistant.");
    };
  }
}
