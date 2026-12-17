import { $, icon, newId, notify, repeatInterval, transmit } from "./ui.js";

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
    label.textContent = key.name;
    el.append(label);
  }
  position(el, key);
  if (active) {
    el.classList.add("active");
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
    $("#add-key").onclick = () => this.arm(!this.armed);
    stage.onpointerdown = event => this.down(event);
    stage.onpointermove = event => this.move(event);
    stage.onpointerup = event => this.up(event);
    stage.onpointercancel = event => this.up(event, true);
    stage.oncontextmenu = event => event.preventDefault();
    layer.onclick = event => {
      const el = event.target.closest(".key");
      if (!el) return;
      const index = Number(el.dataset.index);
      if (this.editing) {
        if (event.detail === 0) this.select(index);
      } else if (event.detail === 0 || !this.held) {
        this.press(index, el);
      }
    };
    document.addEventListener("visibilitychange", () => this.stopHold());
    window.addEventListener("blur", () => this.stopHold());
    document.addEventListener("keydown", event => {
      if (event.key !== "Escape" || $("dialog[open]")) return;
      if (this.armed) this.arm(false);
      else if (view.classList.contains("expanded")) this.expand(false);
    });
  }

  show(remote, editing, selected = 0) {
    this.stopHold();
    this.remote = remote;
    this.editing = editing;
    this.level = 0;
    this.gesture = null;
    this.held = false;
    view.classList.toggle("editing", editing);
    view.classList.remove("revealed");
    $("#reveal").setAttribute("aria-pressed", "false");
    this.showPhoto();
    this.select(editing && remote.buttons.length ? Math.min(selected, remote.buttons.length - 1) : -1);
    this.layout();
  }

  showPhoto() {
    photo.src = this.remote.photo ? `data:image/jpeg;base64,${this.remote.photo}`
      : `api/remotes/${this.remote.id}/image?v=${this.remote.revision}`;
  }

  get key() {
    return this.remote.buttons[this.selected];
  }

  select(index) {
    this.selected = index;
    this.arm(false);
    layer.replaceChildren(...this.remote.buttons.map((key, i) => keyElement(key, i, i === index)));
    if (this.editing) this.onSelection(this.key);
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
    if (view.hidden || !photo.complete || !photo.naturalWidth) return;
    const ratio = Math.min((viewport.clientWidth - 28) / photo.naturalWidth,
                           (viewport.clientHeight - 28) / photo.naturalHeight);
    const scale = levels[this.level];
    stage.style.width = `${photo.naturalWidth * ratio * scale}px`;
    stage.style.height = `${photo.naturalHeight * ratio * scale}px`;
    $("#fit").textContent = `${scale * 100}%`;
    $("#minus").disabled = this.level === 0;
    $("#plus").disabled = this.level === levels.length - 1;
  }

  zoom(level) {
    const center = this.point(viewport.getBoundingClientRect().left + viewport.clientWidth / 2,
                              viewport.getBoundingClientRect().top + viewport.clientHeight / 2);
    this.level = clamp(level, 0, levels.length - 1);
    this.layout();
    const x = this.key ? this.key.x + this.key.w / 2 : center.x;
    const y = this.key ? this.key.y + this.key.h / 2 : center.y;
    viewport.scrollLeft = 14 + x * stage.offsetWidth - viewport.clientWidth / 2;
    viewport.scrollTop = 14 + y * stage.offsetHeight - viewport.clientHeight / 2;
  }

  expand(enabled) {
    view.classList.toggle("expanded", enabled);
    $("#expand").replaceChildren(icon(enabled ? "shrink" : "expand"));
    $("#expand").setAttribute("aria-label", enabled ? "Esci da schermo intero" : "Schermo intero");
    if (enabled && document.fullscreenEnabled) view.requestFullscreen().catch(() => {});
    if (!enabled && document.fullscreenElement === view) document.exitFullscreen().catch(() => {});
  }

  point(x, y) {
    const box = stage.getBoundingClientRect();
    return {
      x: clamp((x - box.left) / box.width, 0, 1),
      y: clamp((y - box.top) / box.height, 0, 1),
    };
  }

  down(event) {
    if (!event.isPrimary || event.button !== 0) return;
    const el = event.target.closest(".key");
    const index = this.armed ? this.remote.buttons.length : Number(el?.dataset.index);
    if (!this.editing) {
      this.held = false;
      if (el && this.remote.buttons[index].repeat && this.remote.buttons[index].code) {
        const interval = repeatInterval(this.remote.buttons[index]);
        el.setPointerCapture(event.pointerId);
        this.hold = setTimeout(() => {
          this.held = true;
          this.press(index, el);
          this.hold = setInterval(() => this.press(index, el), interval);
        }, 400);
      }
      return;
    }
    if (!this.armed && !el) return;
    event.preventDefault();
    stage.setPointerCapture(event.pointerId);
    const start = this.point(event.clientX, event.clientY);
    const keys = this.remote.buttons;
    if (this.armed) {
      const w = Math.min(.25, 42 / stage.offsetWidth);
      const h = Math.min(.2, 36 / stage.offsetHeight);
      const key = {
        id: newId(), x: clamp(start.x - w / 2, 0, 1 - w), y: clamp(start.y - h / 2, 0, 1 - h),
        w, h, name: `Tasto ${index + 1}`, shape: "rect", opacity: 0, repeat: false, code: null,
      };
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
    const key = this.remote.buttons[g.index];
    const point = this.point(event.clientX, event.clientY);
    const dx = point.x - start.x, dy = point.y - start.y;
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
            }
          }
        }
      }
    }
    position(layer.children[g.index], key);
  }

  up(event, cancelled = false) {
    if (!event.isPrimary) return;
    this.stopHold();
    const g = this.gesture;
    if (!g || g.id !== event.pointerId) return;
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
  }

  stopHold() {
    clearTimeout(this.hold);
    clearInterval(this.hold);
  }

  async press(index, el) {
    const key = this.remote.buttons[index];
    if (!key.code) return notify("Tasto da programmare. Apri Modifica e scegli Apprendi.");
    if (this.sending) return;
    this.sending = true;
    el.classList.add("flash");
    setTimeout(() => el.classList.remove("flash"), 150);
    navigator.vibrate?.(16);
    try {
      await transmit(this.remote.device, key);
    } catch (error) {
      this.stopHold();
      notify(error.message, true);
    } finally {
      this.sending = false;
    }
  }
}
