import { $, bindKey, icon, newId, notify, stopHold } from "./ui.js";
import { prefs, savePrefs } from "./preferences.js";
import { newButton, renderBoard } from "./commands.js";

const view = $("#workspace");
const viewport = $("#viewport");
const stage = $("#stage");
const photo = $("#photo");
const layer = $("#buttons");
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
const levels = [1, 1.25, 1.5, 2, 3, 4, 6];

function position(element, key) {
  Object.assign(element.style, {
    left: `${key.x * 100}%`, top: `${key.y * 100}%`,
    width: `${key.w * 100}%`, height: `${key.h * 100}%`,
  });
  element.style.setProperty("--opacity", key.opacity);
  element.style.setProperty("--key-color", key.color || "#5a46f0");
}

function keyElement(key, index, active) {
  const el = document.createElement("button");
  el.className = `key ${key.shape}`;
  el.classList.toggle("programmed", !!key.code);
  el.dataset.index = index;
  el.title = key.name;
  el.setAttribute("aria-label", key.name);
  if (key.show_label) {
    const label = document.createElement("span");
    label.className = "key-label";
    label.textContent = key.alias || key.name;
    el.append(label);
  }
  position(el, key);
  if (key.locked) el.classList.add("locked");
  if (active) {
    el.classList.add("active");
    if (key.locked) return el;
    for (const corner of ["nw", "ne", "sw", "se"]) {
      const handle = document.createElement("span");
      handle.dataset.corner = corner;
      handle.className = `grip ${corner}`;
      el.append(handle);
    }
  }
  return el;
}

export class Pad {
  constructor(onSelection) {
    this.onSelection = onSelection;
    this.selected = -1;
    this.level = 0;
    this.observer = new ResizeObserver(() => this.layout());
    this.observer.observe(viewport);
    photo.onload = () => this.layout();
    photo.onerror = () => notify("Impossibile caricare la foto.", true);
    $("#minus").onclick = () => this.zoom(this.level - 1);
    $("#plus").onclick = () => this.zoom(this.level + 1);
    $("#fit").onclick = () => this.zoom(0);
    $("#expand").onclick = () => this.expand(!view.classList.contains("expanded"));
    document.addEventListener("fullscreenchange", () => {
      if (!document.fullscreenElement) this.expand(false);
    });
    $("#reveal").onclick = () => {
      const visible = view.classList.toggle("revealed");
      $("#reveal").setAttribute("aria-pressed", visible);
    };
    $("#commands-mode").onclick = () => this.mode(true);
    $("#photo-mode").onclick = () => this.mode(false);
    this.navigation();
    stage.onpointerdown = event => this.down(event);
    stage.onpointermove = event => this.move(event);
    stage.onpointerup = event => this.up(event);
    stage.onpointercancel = event => this.up(event, true);
    stage.oncontextmenu = event => event.preventDefault();
    layer.onclick = event => {
      const el = event.target.closest(".key");
      if (!el) return;
      const index = Number(el.dataset.index);
      if (this.editing && event.detail === 0) {
        this.select(index);
        this.center();
        layer.children[index].focus({ preventScroll: true });
      }
    };
    document.addEventListener("keydown", event => {
      if (event.key !== "Escape" || $("dialog[open]")) return;
      if (this.armed) this.arm(false);
      else if (view.classList.contains("expanded")) this.expand(false);
    });
  }

  show(remote, editing, selected = 0) {
    stopHold();
    const same = remote.id === this.remote?.id;
    this.remote = remote;
    this.editing = editing;
    if (!same) {
      this.level = 0;
      this.scale = 1;
      $("#board").scrollTop = viewport.scrollLeft = viewport.scrollTop = 0;
    }
    this.gesture = null;
    remote.display ||= {};
    view.classList.toggle("editing", editing);
    view.classList.toggle("virtual", !!remote.display.virtual);
    $("#remote-title").disabled = view.classList.contains("previewing");
    view.classList.remove("revealed");
    $("#reveal").setAttribute("aria-pressed", "false");
    this.selected = editing && remote.buttons.length ? Math.min(selected, remote.buttons.length - 1) : -1;
    this.mode(remote.display.virtual || prefs.modes[remote.id] === "commands", false);
  }

  mode(commands, save = true) {
    stopHold();
    this.commands = !!commands;
    $("#commands-mode span").textContent = "Comandi";
    view.classList.toggle("command-mode", this.commands);
    $("#commands-mode").setAttribute("aria-pressed", this.commands);
    $("#photo-mode").setAttribute("aria-pressed", !this.commands);
    $("#board").hidden = !commands;
    viewport.hidden = !!commands;
    if (!commands) this.showPhoto();
    $("#add-key").hidden = commands && !this.remote.display.virtual;
    if (this.commands && !this.editing) $(".modes").after($("#expand"));
    else $(".tools").append($("#expand"));
    $("#no-selection").classList.toggle("commands-hint", this.commands);
    if (save && !this.remote.display.virtual) {
      prefs.modes[this.remote.id] = commands ? "commands" : "photo";
      savePrefs();
    }
    this.select(this.selected);
    this.layout();
    if (save && this.key) this.center();
  }

  showPhoto() {
    const src = this.remote.photo ? `data:image/jpeg;base64,${this.remote.photo}`
      : `api/remotes/${this.remote.id}/image?v=${this.remote.revision}`;
    if (photo.getAttribute("src") !== src) photo.src = src;
  }

  get key() {
    return this.remote?.buttons[this.selected];
  }

  select(index) {
    this.selected = index;
    this.arm(false);
    if (this.commands) {
      layer.replaceChildren();
      renderBoard(this);
    } else {
      $("#board").replaceChildren();
      layer.replaceChildren(...this.remote.buttons.map((key, i) => {
        const el = keyElement(key, i, i === index);
        if (!this.editing) {
          el.hidden = prefs.readyOnly && !key.code;
          bindKey(el, this.remote, key, prefs.haptic);
        }
        return el;
      }));
      if (this.editing) this.overlaps();
    }
    if (this.editing) this.onSelection(this.key);
  }

  overlaps() {
    const keys = this.remote.buttons;
    const conflicts = new Set();
    keys.forEach((a, i) => {
      for (let j = 0; j < i; j++) {
        const b = keys[j];
        if (Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > .00001 &&
            Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > .00001) {
          conflicts.add(i);
          conflicts.add(j);
        }
      }
      layer.children[i].classList.remove("overlap");
    });
    for (const i of conflicts) layer.children[i].classList.add("overlap");
  }

  arm(enabled, grid = null) {
    if (enabled && this.remote.buttons.length + (grid ? grid.rows * grid.cols : 1) > 250) {
      return notify("Limite di 250 tasti per telecomando.", true);
    }
    this.armed = enabled;
    this.grid = grid;
    $("#draw-hint").textContent = grid ? `Trascina per disegnare la griglia ${grid.rows} × ${grid.cols}`
      : "Tocca un tasto o disegna un riquadro";
    view.classList.toggle("drawing", enabled);
    $("#add-key").setAttribute("aria-pressed", enabled);
    $("#draw-hint").hidden = !enabled;
  }

  layout() {
    if (view.hidden || this.commands || !photo.complete || !photo.naturalWidth || !viewport.clientHeight) return;
    const ratio = Math.min((viewport.clientWidth - 28) / photo.naturalWidth,
                           (viewport.clientHeight - 28) / photo.naturalHeight);
    const scale = this.scale;
    stage.style.width = `${photo.naturalWidth * ratio * scale}px`;
    stage.style.height = `${photo.naturalHeight * ratio * scale}px`;
    const small = !this.editing && this.remote.buttons.some(k => (!prefs.readyOnly || k.code) &&
      Math.min(k.w * photo.naturalWidth, k.h * photo.naturalHeight) * ratio * scale < 24);
    $("#commands-mode span").textContent = small ? "Usa Comandi" : "Comandi";
    $("#fit").textContent = `${Math.round(scale * 100)}%`;
    $("#minus").disabled = scale <= 1;
    $("#plus").disabled = scale >= levels.at(-1);
  }

  center() {
    if (!this.key) return;
    if (this.commands) {
      $(`.command[data-index="${this.selected}"]`)?.scrollIntoView({ block: "nearest" });
    } else if (!this.enlargeSmall()) this.zoom(this.level);
  }

  enlargeSmall() {
    if (!prefs.autoZoom || !this.editing || this.commands || !this.key || !stage.offsetWidth) return false;
    const size = Math.min(stage.offsetWidth * this.key.w, stage.offsetHeight * this.key.h);
    if (size >= 32 || this.scale >= 6) return false;
    const level = levels.findIndex(n => n * size / this.scale >= 42);
    this.zoom(level < 0 ? levels.length - 1 : level);
    return true;
  }

  zoom(level) {
    if (this.commands) return;
    const center = this.point(viewport.getBoundingClientRect().left + viewport.clientWidth / 2,
                              viewport.getBoundingClientRect().top + viewport.clientHeight / 2);
    if (level !== this.level || level === 0) {
      this.level = clamp(level, 0, levels.length - 1);
      this.scale = levels[this.level];
    }
    this.layout();
    const x = this.key ? this.key.x + this.key.w / 2 : center.x;
    const y = this.key ? this.key.y + this.key.h / 2 : center.y;
    viewport.scrollLeft = 14 + x * stage.offsetWidth - viewport.clientWidth / 2;
    viewport.scrollTop = 14 + y * stage.offsetHeight - viewport.clientHeight / 2;
  }

  expand(enabled) {
    view.classList.toggle("expanded", enabled);
    $("#expand").replaceChildren(icon(enabled ? "shrink" : "expand"));
    $("#expand").title = enabled ? "Esci da schermo intero" : "Schermo intero";
    $("#expand").setAttribute("aria-label", $("#expand").title);
    if (enabled && document.fullscreenEnabled) document.documentElement.requestFullscreen().catch(() => {});
    if (!enabled && document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }

  navigation() {
    const pointers = new Map();
    let pinch, pan;
    function fingers() {
      const [a, b] = pointers.values();
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) };
    }
    viewport.addEventListener("pointerdown", event => {
      if (event.button !== 0) return;
      const x = event.clientX, y = event.clientY;
      pointers.set(event.pointerId, { x, y });
      if (pointers.size === 2) {
        stopHold();
        if (this.gesture) this.up({ pointerId: this.gesture.id, isPrimary: true }, true);
        pan = null;
        const f = fingers();
        pinch = { ...this.point(f.x, f.y), scale: this.scale, distance: Math.max(f.distance, 1) };
        viewport.setPointerCapture(event.pointerId);
      } else if (pointers.size === 1 && (!this.editing || (!this.armed && !event.target.closest(".key")))) {
        pan = { x, y, left: viewport.scrollLeft, top: viewport.scrollTop };
        if (!event.target.closest(".key")) viewport.setPointerCapture(event.pointerId);
      }
    }, true);
    viewport.addEventListener("pointermove", e => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size === 2) {
        const f = fingers(), box = viewport.getBoundingClientRect();
        this.scale = clamp(pinch.scale * f.distance / pinch.distance, 1, levels.at(-1));
        this.level = levels.findIndex(n => n >= this.scale);
        this.layout();
        viewport.scrollLeft = 14 + pinch.x * stage.offsetWidth - (f.x - box.left);
        viewport.scrollTop = 14 + pinch.y * stage.offsetHeight - (f.y - box.top);
      } else if (pan && Math.hypot(e.clientX - pan.x, e.clientY - pan.y) > 6) {
        stopHold();
        viewport.scrollLeft = pan.left + pan.x - e.clientX;
        viewport.scrollTop = pan.top + pan.y - e.clientY;
      }
    });
    const release = e => {
      pointers.delete(e.pointerId);
      pinch = pan = null;
    };
    viewport.addEventListener("pointerup", release, true);
    viewport.addEventListener("pointercancel", release, true);
    window.addEventListener("blur", () => {
      pointers.clear();
      pan = pinch = null;
      if (this.gesture) this.up({ isPrimary: true, pointerId: this.gesture.id }, true);
    });
  }

  point(x, y) {
    const box = stage.getBoundingClientRect();
    return {
      x: clamp((x - box.left) / box.width, 0, 1),
      y: clamp((y - box.top) / box.height, 0, 1),
    };
  }

  down(event) {
    if (!this.editing || !event.isPrimary || event.button !== 0) return;
    const el = event.target.closest(".key");
    const index = this.armed ? this.remote.buttons.length : Number(el?.dataset.index);
    if (!this.armed && !el) return;
    event.preventDefault();
    stage.setPointerCapture(event.pointerId);
    const start = this.point(event.clientX, event.clientY);
    const keys = this.remote.buttons;
    if (this.armed) {
      const w = Math.min(.25, 42 / stage.offsetWidth);
      const h = Math.min(.2, 36 / stage.offsetHeight);
      const key = newButton(index, {
        x: clamp(start.x - w / 2, 0, 1 - w), y: clamp(start.y - h / 2, 0, 1 - h), w, h,
      });
      keys.push(key);
      layer.append(keyElement(key, index, false));
    }
    this.gesture = {
      start, index, id: event.pointerId, initial: { ...keys[index] },
      corner: event.target.dataset.corner, creating: this.armed,
    };
  }

  move(event) {
    const g = this.gesture;
    if (!g || event.pointerId !== g.id) return;
    const { initial, start, corner } = g;
    if (initial.locked) return;
    const key = this.remote.buttons[g.index];
    const point = this.point(event.clientX, event.clientY);
    const dx = point.x - start.x, dy = point.y - start.y;
    $("#guide-x").hidden = $("#guide-y").hidden = true;
    const minW = Math.min(12 / stage.offsetWidth, initial.w);
    const minH = Math.min(12 / stage.offsetHeight, initial.h);
    if (g.creating) {
      if (Math.abs(dx) < minW && Math.abs(dy) < minH) return;
      key.w = Math.max(minW, Math.abs(dx));
      key.h = Math.max(minH, Math.abs(dy));
      key.x = Math.min(point.x, start.x, 1 - key.w);
      key.y = Math.min(point.y, start.y, 1 - key.h);
    } else if (corner) {
      const right = initial.x + initial.w, bottom = initial.y + initial.h;
      if (corner.endsWith("w")) {
        key.x = clamp(initial.x + dx, 0, right - minW);
        key.w = right - key.x;
      } else {
        key.w = clamp(initial.w + dx, minW, 1 - initial.x);
      }
      if (corner.startsWith("n")) {
        key.y = clamp(initial.y + dy, 0, bottom - minH);
        key.h = bottom - key.y;
      } else {
        key.h = clamp(initial.h + dy, minH, 1 - initial.y);
      }
    } else {
      key.x = clamp(initial.x + dx, 0, 1 - key.w);
      key.y = clamp(initial.y + dy, 0, 1 - key.h);
      if ($("#snap").checked && !event.altKey && (dx || dy)) {
        for (const [pos, size, pixels] of [["x", "w", stage.offsetWidth], ["y", "h", stage.offsetHeight]]) {
          let closest = 5 / pixels;
          const center = key[pos] + key[size] / 2;
          for (const other of this.remote.buttons) {
            if (other === key) continue;
            const target = other[pos] + other[size] / 2;
            if (Math.abs(target - center) < closest) {
              closest = Math.abs(target - center);
              key[pos] = clamp(target - key[size] / 2, 0, 1 - key[size]);
              const guide = $(`#guide-${pos}`);
              guide.hidden = false;
              guide.style[pos === "x" ? "left" : "top"] = `${target * 100}%`;
            }
          }
        }
      }
    }
    position(layer.children[g.index], key);
    if ($("#magnify").checked) this.magnify(point, key, event.clientX);
  }

  magnify(point, key, x) {
    const canvas = $("#loupe"), ctx = canvas.getContext("2d");
    const w = stage.offsetWidth * 3, h = stage.offsetHeight * 3;
    const left = canvas.width / 2 - point.x * w, top = canvas.height / 2 - point.y * h;
    canvas.hidden = false;
    canvas.style.left = x < viewport.getBoundingClientRect().left + viewport.clientWidth / 2 ? "auto" : "9px";
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(photo, left, top, w, h);
    ctx.strokeStyle = "#67ffce";
    ctx.lineWidth = 3;
    ctx.strokeRect(left + key.x * w, top + key.y * h, key.w * w, key.h * h);
  }

  up(event, cancelled = false) {
    if (!event.isPrimary) return;
    const g = this.gesture;
    if (!g || g.id !== event.pointerId) return;
    $("#guide-x").hidden = $("#guide-y").hidden = $("#loupe").hidden = true;
    if (cancelled) {
      if (g.creating) this.remote.buttons.pop();
      else this.remote.buttons[g.index] = g.initial;
    } else if (g.creating && this.grid) {
      const { rows, cols } = this.grid;
      const keys = this.remote.buttons;
      const rect = keys.pop();
      const w = rect.w / cols, h = rect.h / rows;
      if (w * stage.offsetWidth < 10 || h * stage.offsetHeight < 10) {
        cancelled = true;
        notify("Trascina su un’area più ampia o aumenta lo zoom per creare la griglia.", true);
      } else {
        for (let i = 0; i < rows * cols; i++) {
          keys.push({ ...rect, id: newId(), name: `Tasto ${keys.length + 1}`,
            x: rect.x + (i % cols + .06) * w, y: rect.y + (Math.floor(i / cols) + .06) * h,
            w: w * .88, h: h * .88 });
        }
      }
    }
    this.gesture = null;
    this.select(cancelled ? this.selected : g.index);
    if (!cancelled && !g.creating && !g.corner) this.enlargeSmall();
  }

}
