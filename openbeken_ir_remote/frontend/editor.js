import { $, api, confirmAction, newId, notify, run } from "./ui.js";
import { playback } from "./signals.js";
import { groupFor, newButton } from "./commands.js";
import { detectDialog } from "./detect.js";

let clipboard;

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
    label.append(input, `${key.name}${key.locked ? " · bloccato" : ""}`);
    return label;
  }));
  const selected = () => pad.remote.buttons.filter((_, i) => list.children[i].firstChild.checked);
  $("#select-all").checked = false;
  $("#select-all").onchange = e => {
    for (const label of list.children) label.firstChild.checked = e.target.checked;
  };
  $("#bulk-style").disabled = !clipboard;
  for (const id of ["#lock-keys", "#unlock-keys", "#bulk-style"]) {
    $(id).onclick = () => {
      const keys = selected();
      if (!keys.length) return notify("Seleziona almeno un tasto.");
      for (const key of keys) {
        if (id === "#bulk-style") Object.assign(key, clipboard);
        else key.locked = id === "#lock-keys";
      }
      pad.select(pad.selected);
      dialog.close();
    };
  }
  function arrange(pos, size, fixed, fixedSize) {
    const keys = selected();
    if (keys.length < 2) return notify("Seleziona almeno due tasti.", true);
    if (keys.some(key => key.locked)) return notify("Deseleziona i tasti bloccati o sbloccali prima.", true);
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
    $("#align").disabled = !pad.remote.buttons.length;
    for (const el of document.querySelectorAll(".on-photo, #edit-photo, #detect")) el.hidden = pad.commands;
    $("#start-sequence").disabled = !pad.remote.buttons.some(k => !k.code);
    $("#detect").disabled = $("#edit-photo").disabled = !$("#photo").complete || !$("#photo").naturalWidth;
    dialog.showModal();
  };
  $("#grid-form").onsubmit = event => {
    event.preventDefault();
    dialog.close();
    pad.arm(true, { rows: Number($("#grid-rows").value), cols: Number($("#grid-cols").value) });
  };
  $("#edit-photo").onclick = () => { dialog.close(); photoEditor(pad); };
  $("#detect").onclick = () => { dialog.close(); detectDialog(pad); };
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

export function keyOptions(pad) {
  const dialog = $("#key-dialog");
  const tabs = [...document.querySelectorAll("#key-tabs button")];
  function panel(id) {
    for (const tab of tabs) {
      const selected = tab.dataset.panel === id;
      tab.setAttribute("aria-pressed", selected);
      $(`#${tab.dataset.panel}`).hidden = !selected;
    }
    dialog.scrollTop = 0;
  }
  for (const tab of tabs) tab.onclick = () => panel(tab.dataset.panel);
  dialog.addEventListener("invalid", e => {
    const tab = tabs.find(b => $(`#${b.dataset.panel}`).contains(e.target));
    if (tab) panel(tab.dataset.panel);
  }, true);
  for (const b of document.querySelectorAll("#nudge button")) b.onclick = () => {
    const [axis, sign] = b.dataset.move.split(":");
    const field = name => $(`#geometry [data-field="${name}"]`);
    const input = field(axis), limit = 100 - Number(field(axis === "x" ? "w" : "h").value);
    input.value = Math.max(0, Math.min(limit, Number(input.value) + Number(sign) / 10)).toFixed(4);
  };
  document.addEventListener("keydown", e => {
    if (!pad.editing || pad.commands || !pad.key || pad.key.locked || pad.gesture || $("#workspace").hidden ||
        $("dialog[open]") || e.target.closest("select,input,textarea") || e.altKey || e.ctrlKey || e.metaKey) return;
    const move = { ArrowLeft: ["x", -1], ArrowRight: ["x", 1], ArrowUp: ["y", -1], ArrowDown: ["y", 1] }[e.key];
    if (!move) return;
    e.preventDefault();
    const [axis, delta] = move, key = pad.key;
    key[axis] = Math.max(0, Math.min(1 - key[axis === "x" ? "w" : "h"], key[axis] + delta * (e.shiftKey ? .01 : .001)));
    pad.select(pad.selected);
    pad.center();
    $(".key.active")?.focus({ preventScroll: true });
  });
  let readOptions, pending;
  const geometry = { x: "Sinistra", y: "Alto", w: "Larghezza", h: "Altezza" };
  const style = () => ({
    color: $("#color").value, show_label: $("#show-label").checked,
    shape: $("#rect").getAttribute("aria-pressed") === "true" ? "rect" : "ellipse",
    opacity: Number($("#opacity").value) / 100, icon: $("#command-icon").value,
    span: Number($("#span").value), tall: $("#tall").checked,
  });
  function shape(selected) {
    for (const id of ["rect", "ellipse"]) $(`#${id}`).setAttribute("aria-pressed", selected === id);
  }
  function showStyle(key) {
    $("#color").value = key.color || "#5a46f0";
    $("#opacity").value = Math.round((key.opacity || 0) * 100);
    $("#opacity").oninput();
    $("#show-label").checked = !!key.show_label;
    $("#command-icon").value = key.icon || "";
    $("#span").value = key.span || 1;
    $("#tall").checked = !!key.tall;
    shape(key.shape || "rect");
  }
  $("#copy-style").onclick = () => {
    // Width and column must stay compatible when pasting on multiple targets.
    clipboard = style();
    delete clipboard.span;
    $("#paste-style").disabled = false;
    notify("Stile copiato · forma, etichetta, colore, icona e altezza");
  };
  $("#paste-style").onclick = () => showStyle({ ...style(), ...clipboard });
  $("#rect").onclick = () => shape("rect");
  $("#ellipse").onclick = () => shape("ellipse");
  $("#opacity").oninput = () => { $("#percentage").value = `${$("#opacity").value}%`; };
  $("#locked").onchange = () => {
    for (const input of document.querySelectorAll("#geometry input, #nudge button")) input.disabled = $("#locked").checked;
  };
  $("#confirm-send").onchange = () => {
    $("#repeat").disabled = $("#confirm-send").checked;
    if ($("#repeat").disabled) $("#repeat").checked = false;
  };
  $("#add-key").onclick = () => {
    if (!pad.commands) return pad.arm(!pad.armed);
    if (pad.remote.buttons.length >= 250) return notify("Limite di 250 tasti per telecomando.", true);
    editKey(newButton(pad.remote.buttons.length));
  };
  $("#key-options").onclick = () => editKey();
  function editKey(created = null) {
    pending = created;
    const key = pending || pad.key, keys = pad.remote.buttons;
    $("#key-title").textContent = pending ? "Nuovo tasto" : "Opzioni tasto";
    $("#copy-key").parentElement.hidden = !!pending;
    $("#key-name").value = key.name;
    $("#key-alias").value = key.alias || "";
    $("#repeat").checked = !!key.repeat;
    $("#confirm-send").checked = !!key.confirm;
    $("#confirm-send").onchange();
    $("#favorite").checked = !!key.favorite;
    $("#expose").checked = !!key.expose;
    $("#locked").checked = !!key.locked;
    $("#key-tabs [data-panel=photo-options]").hidden = !!pad.remote.display.virtual;
    $("#group").value = key.group || "";
    $("#group").placeholder = `Automatico · ${groupFor(key)}`;
    $("#groups").replaceChildren(...[...new Set(keys.map(groupFor))].map(s => new Option(s, s)));
    $("#column").value = key.column || 0;
    $("#key-index").max = keys.length + Number(!!pending);
    $("#key-index").value = pending ? keys.length + 1 : pad.selected + 1;
    $("#geometry").replaceChildren(...Object.entries(geometry).map(([field, text]) => {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "number";
      input.required = true;
      input.step = "any";
      input.min = 0;
      input.max = 100;
      input.dataset.field = field;
      input.defaultValue = String(Number((key[field] * 100).toFixed(4)));
      label.append(text + " (%)", input);
      return label;
    }));
    $("#locked").onchange();
    readOptions = playback("#key-playback", key);
    $("#key-playback details").open = true;
    $("#key-tabs [data-panel=key-playback]").hidden = !key.code;
    panel("general-options");
    showStyle(key);
    dialog.showModal();
    dialog.scrollTop = 0;
  }
  $("#key-form").onsubmit = event => {
    event.preventDefault();
    const name = $("#key-name").value.trim();
    if (!name) return notify("Inserisci un nome.", true);
    const key = { ...(pending || pad.key), ...style(), name, alias: $("#key-alias").value.trim(),
      group: $("#group").value.trim(), column: Number($("#column").value),
      favorite: $("#favorite").checked, expose: $("#expose").checked, repeat: $("#repeat").checked,
      confirm: $("#confirm-send").checked, locked: $("#locked").checked };
    if (key.column + key.span > 4) {
      panel("command-options");
      return notify("Riduci la larghezza o scegli una colonna precedente.", true);
    }
    for (const input of document.querySelectorAll("#geometry input")) {
      if (!input.disabled && input.defaultValue !== input.value) key[input.dataset.field] = Number(input.value) / 100;
    }
    if (!key.w || !key.h || key.x + key.w > 1.000001 || key.y + key.h > 1.000001) {
      panel("photo-options");
      return notify("Controlla dimensioni e posizione: il tasto deve rientrare nella foto.", true);
    }
    try { Object.assign(key, readOptions()); } catch (error) {
      panel("key-playback");
      return notify(error.message, true);
    }
    const target = Number($("#key-index").value) - 1;
    if (!pending) pad.remote.buttons.splice(pad.selected, 1);
    pad.remote.buttons.splice(target, 0, key);
    dialog.close();
    pad.select(target);
    if (pad.commands) pad.center();
  };
  $("#copy-key").onclick = () => {
    const keys = pad.remote.buttons;
    if (keys.length >= 250) return notify("Limite di 250 tasti per telecomando.", true);
    const key = { ...pad.key, name: `Tasto ${keys.length + 1}`, id: newId(), alias: "", locked: false,
      code: null, repeats: 0, gap_ms: null, favorite: false, expose: false };
    const next = key.x + key.w + 0.01;
    if (next + key.w <= 1) key.x = next;
    else key.y = key.y + 2 * key.h < .99 ? key.y + key.h + .01 : Math.max(0, key.y - key.h - .01);
    keys.push(key);
    dialog.close();
    pad.select(keys.length - 1);
    pad.center();
  };
  $("#remove-key").onclick = async () => {
    if (!await confirmAction("Elimina il tasto?", `Rimuovi “${pad.key.name}” e il relativo comando.`)) return;
    const keys = pad.remote.buttons;
    keys.splice(pad.selected, 1);
    pad.select(Math.min(pad.selected, keys.length - 1));
    dialog.close();
  };
}
