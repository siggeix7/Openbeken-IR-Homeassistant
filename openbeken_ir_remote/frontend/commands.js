import { $, bindKey, dragHandle, icon, newId } from "./ui.js";
import { prefs, savePrefs } from "./preferences.js";

const icons = {
  ir: "Telecomando", tv: "Televisore", amp: "Amplificatore", climate: "Climatizzatore",
  sound: "Audio", cd: "CD", power: "Accensione", minus: "Meno", plus: "Più", mute: "Muto",
  bt: "Bluetooth", aux: "AUX", optical: "Ottico", hdmi: "HDMI", prev: "Precedente",
  playback: "Play / pausa", forward: "Successivo", back: "Indietro", grid: "Menu",
  star: "Stella", check: "Conferma", tune: "Opzioni", circle: "Cerchio", square: "Quadrato",
  up: "Su", down: "Giù", left: "Sinistra", right: "Destra", home: "Home",
};
for (const id of ["#command-icon", "#remote-icon"]) {
  $(id).replaceChildren(new Option("Automatica", ""),
    ...Object.entries(icons).map(([value, name]) => new Option(name, value)));
}

const volume = [["Volume −", "minus", true], ["Muto", "mute"], ["Volume +", "plus", true]];
const sources = [["TV", "tv"], ["Bluetooth", "bt"], ["CD", "cd"], ["Ottico", "optical"], ["AUX", "aux"], ["HDMI", "hdmi"]];
const playback = [["Precedente", "prev"], ["Play / pausa", "playback"], ["Successivo", "forward"]];
const models = {
  amp: { Volume: volume, Sorgenti: sources, Riproduzione: playback },
  stereo: { Volume: volume, Riproduzione: playback, Sorgenti: [["Radio", "sound"], ["CD", "cd"], ["AUX", "aux"]] },
  tv: { Volume: volume, Canali: [["Canale −", "minus", true], ["Ingresso", "hdmi"], ["Canale +", "plus", true]],
    Navigazione: [["Menu", "grid"], ["Su"], ["Indietro", "back"], ["Sinistra"], ["OK", "check"], ["Destra"],
      ["Home"], ["Giù"], ["Guida"]], Numeri: [..."1234567890"].map(n => [n]) },
  climate: { Temperatura: [["Più freddo", "minus"], ["Modalità", "climate"], ["Più caldo", "plus"]],
    Comfort: [["Ventola"], ["Oscillazione"], ["Timer"], ["Eco"], ["Notte"], ["Turbo"]] },
  custom: {},
};

export function newButton(index, geometry = { x: .35, y: .45, w: .3, h: .1 }) {
  return { id: newId(), name: `Tasto ${index + 1}`, shape: "rect", opacity: 0, repeat: false, code: null, ...geometry };
}

export function template(type) {
  const display = { virtual: true, category: $("#template").selectedOptions[0].text,
    icon: type === "stereo" ? "sound" : type === "custom" ? "ir" : type };
  const buttons = [];
  if (type !== "custom") {
    buttons.push({ ...newButton(0), name: "Accensione", icon: "power", group: "Alimentazione" });
    for (const [group, items] of Object.entries(models[type])) {
      for (const [name, glyph = "", repeat = false] of items) {
        buttons.push({ ...newButton(buttons.length), name, icon: glyph, repeat, group });
      }
    }
  }
  return { buttons, display, revision: 1 };
}

function automatic(name) {
  const value = name.trim().toLowerCase().replaceAll("−", "-").replaceAll(" ", "")
    .replace(/^(vol(?:ume)?)up$/, "$1+").replace(/^(vol(?:ume)?)down$/, "$1-");
  if (/^(power|accendi|accensione|on\/off|i\/o|standby)$/.test(value)) return ["Alimentazione", "power"];
  if (/^(vol(ume)?[+-]|mute|muto|silenzioso)$/.test(value)) {
    return ["Volume", value.endsWith("+") ? "plus" : value.endsWith("-") ? "minus" : "mute"];
  }
  const source = sources.find(item => item[0].toLowerCase() === value);
  if (source) return ["Sorgenti", source[1]];
  const play = playback.find(item => item[0].toLowerCase().replaceAll(" ", "") === value);
  if (play) return ["Riproduzione", play[1]];
  return [/^\d$/.test(value) ? "Numeri" : "Comandi", ""];
}

export function groupFor(key) {
  return key.group || automatic(key.name)[0];
}

const directions = ["up", "left", "ok", "right", "down"];
const roles = new Map(Object.entries({
  su: "up", up: "up", giu: "down", down: "down", sinistra: "left", left: "left", destra: "right", right: "right",
  ok: "ok", enter: "ok", conferma: "ok", home: "home", indietro: "back", back: "back", return: "back",
  "canale+": "channel-up", "canale-": "channel-down", "ch+": "channel-up", "ch-": "channel-down",
  play: "play", "play/pausa": "play", "play/pause": "play", next: "next", prev: "prev",
}));

export function keyRole(key) {
  const name = key.name.toLowerCase().replaceAll(" ", "").replaceAll("−", "-").replace("ù", "u");
  if (roles.has(name)) return roles.get(name);
  const glyph = key.icon || automatic(key.name)[1];
  if (["plus", "minus"].includes(glyph) && groupFor(key) !== "Volume") return null;
  if (glyph === "playback") return "play";
  if (glyph === "forward") return "next";
  if (glyph === "check") return "ok";
  return ["power", "plus", "minus", "mute", "prev", "back", "home", ...directions].includes(glyph) ? glyph : null;
}

export function directionPad(get) {
  const pad = document.createElement("div");
  pad.className = "direction-pad";
  for (const role of directions) {
    const b = get(role);
    if (!b) continue;
    b.dataset.direction = role;
    b.style.removeProperty("grid-column");
    b.replaceChildren(role === "ok" ? "OK" : icon(role));
    pad.append(b);
  }
  return pad.childElementCount ? pad : null;
}

function command(pad, key, index) {
  const el = document.createElement("button");
  el.className = "command";
  el.dataset.index = index;
  el.title = key.name;
  el.setAttribute("aria-label", key.name);
  const glyph = key.icon || automatic(key.name)[1];
  if (glyph) el.append(icon(glyph));
  el.dataset.glyph = glyph;
  if (!key.column && !key.alias && !(key.span > 1 || key.tall)) {
    el.classList.add("standard");
    if (!key.group) el.classList.add("automatic");
  }
  const label = document.createElement("span");
  label.textContent = key.alias || key.name;
  el.append(label);
  if (key.color && key.color !== "#5a46f0") el.style.setProperty("--tint", key.color);
  el.style.gridColumn = `${key.column || "auto"} / span ${key.span || 1}`;
  if (key.tall) el.style.gridRow = "span 2";
  if (!key.code) {
    el.classList.add("unlearned");
    el.title += " · Da programmare";
  }
  if (pad.editing) {
    el.setAttribute("aria-pressed", index === pad.selected);
    el.onclick = e => {
      pad.select(index);
      if (!e.detail) $(`.command[data-index="${index}"]`)?.focus();
    };
    const handle = document.createElement("i");
    handle.append(icon("drag"));
    dragHandle(handle, el, ".command", over => {
      const buttons = pad.remote.buttons;
      const target = Number(over.dataset.index);
      key.group = groupFor(buttons[target]);
      key.column = 0;
      buttons.splice(index, 1);
      buttons.splice(target, 0, key);
      pad.select(target);
    });
    el.append(handle);
  } else {
    bindKey(el, pad.remote, key, prefs.haptic);
  }
  return el;
}

export function renderBoard(pad) {
  const board = $("#board");
  const scroll = board.scrollTop;
  const groups = new Map();
  pad.remote.buttons.forEach((key, index) => {
    if (!pad.editing && prefs.readyOnly && !key.code) return;
    const name = groupFor(key);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(command(pad, key, index));
  });
  const panel = document.createElement("div");
  panel.className = "panel";
  if (!groups.size) {
    const empty = document.createElement("p");
    empty.textContent = !pad.editing ? "Nessun tasto disponibile." : pad.remote.display.virtual
      ? "Premi + Tasto per aggiungere il primo comando." : "Crea i tasti sulla foto per vederli qui.";
    panel.append(empty);
  }
  for (const [name, items] of groups) {
    const section = document.createElement("section");
    const title = document.createElement("h3");
    title.textContent = name;
    const controls = document.createElement("div");
    controls.className = "controls";
    if (!pad.editing) {
      const id = pad.remote.id;
      const toggle = document.createElement("button");
      toggle.className = "group-toggle plain";
      toggle.append(name, icon("down"));
      title.replaceChildren(toggle);
      const sync = () => {
        controls.hidden = !!prefs.folded[id]?.includes(name);
        toggle.setAttribute("aria-expanded", !controls.hidden);
      };
      toggle.onclick = () => {
        const closed = prefs.folded[id] || [];
        prefs.folded[id] = controls.hidden ? closed.filter(g => g !== name) : [...closed, name];
        sync();
        savePrefs();
      };
      sync();
    }
    if (name === "Volume") {
      section.className = "volume";
      title.prepend(icon("sound"));
      // Old photo layouts are in learning order. Arrange the standard volume trio
      // visually, without changing its stored order or the photo's stacking order.
      const standard = ["minus", "mute", "plus"];
      if (items.length === 3 && items.every(el => el.classList.contains("automatic")) &&
          standard.every(id => items.some(el => el.dataset.glyph === id))) {
        items.sort((a, b) => standard.indexOf(a.dataset.glyph) - standard.indexOf(b.dataset.glyph));
      }
      if (items.every(b => b.classList.contains("standard")) &&
          items.map(b => b.dataset.glyph).join() === "minus,mute,plus") section.classList.add("dial");
    }
    if (name === "Alimentazione" && items.every(b => b.classList.contains("standard"))) section.className = "power";
    if (name === "Riproduzione") section.className = "transport";
    const arrows = new Map();
    for (const b of items) {
      if (!b.classList.contains("standard")) continue;
      const role = keyRole(pad.remote.buttons[b.dataset.index]);
      if (directions.includes(role)) arrows.set(role, b);
    }
    if (!pad.editing && arrows.size === 5 && items.every(el => el.classList.contains("standard"))) {
      controls.append(directionPad(role => arrows.get(role)));
      const used = new Set(arrows.values());
      controls.append(...items.filter(b => !used.has(b)));
    } else controls.append(...items);
    section.append(title, controls);
    panel.append(section);
  }
  board.replaceChildren(panel);
  board.scrollTop = scroll;
}
