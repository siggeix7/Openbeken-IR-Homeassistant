import { $, api, bindKey, confirmAction, icon, notify, remoteTitle, run, stopHold } from "./ui.js";
import { catalog, describeKey, lookup, pickKey, ref } from "./catalog.js";
import { launchMacro } from "./library.js";
import { prefs, savePrefs } from "./preferences.js";
import { directionPad, keyRole } from "./commands.js";

const slots = {
  power: ["Accensione", "power"], back: ["Indietro", "back"], home: ["Home", "home"],
  up: ["Su", "up"], left: ["Sinistra", "left"], ok: ["OK"], right: ["Destra", "right"], down: ["Giù", "down"],
  "channel-up": ["Canale +", "plus"], "channel-down": ["Canale −", "minus"],
  prev: ["Precedente", "prev"], play: ["Play / pausa", "playback"], next: ["Successivo", "forward"],
  "audio-power": ["Accensione audio", "power"], minus: ["Volume −", "minus"], mute: ["Muto", "mute"], plus: ["Volume +", "plus"],
};
const groups = [
  ["Navigazione e canali", ["power", "back", "home", "up", "left", "ok", "right", "down", "channel-up", "channel-down"]],
  ["Riproduzione", ["prev", "play", "next"]],
  ["Volume", ["audio-power", "minus", "mute", "plus"]],
];
const models = { cinema: "Cinema", music: "Musica", custom: "Personalizzato" };
const glyphs = { cinema: "film", music: "music", custom: "grid" };

function node(tag, className = "", text = "") {
  const el = document.createElement(tag);
  el.className = className;
  if (text) el.textContent = text;
  return el;
}

function button(name, glyph, action, className = "") {
  const b = node("button", className);
  b.type = "button";
  if (glyph) b.append(icon(glyph));
  if (name) b.append(name);
  b.onclick = action;
  return b;
}

function preset(keys, source, audio, kind) {
  const controls = [];
  for (const item of keys) {
    const main = item.remote.id === source, sound = item.remote.id === audio;
    if (!main && !sound) continue;
    let slot = keyRole(item.key);
    if (slot === "power" && sound && (!main || kind === "music")) slot = "audio-power";
    if (["minus", "mute", "plus", "audio-power"].includes(slot)) {
      if (!sound) continue;
    } else if (!main) continue;
    if (!slot && (kind === "music" || kind === "custom" || item.key.favorite)) slot = "extra";
    if (!slot || (slot !== "extra" && controls.some(c => c.slot === slot))) continue;
    controls.push({ ...ref(item), slot });
  }
  return controls.sort((a, b) => Number(a.slot === "extra") - Number(b.slot === "extra")).slice(0, 60);
}

function editor(keys, macros, existing, done) {
  if (!keys.length) return notify("Apprendi e salva almeno un tasto per creare un’attività.");
  const dialog = $("#activity-dialog"), form = $("#activity-form"), assignments = $("#assignments");
  const name = $("#activity-name"), kind = $("#activity-kind"), room = $("#activity-room");
  const source = $("#activity-source"), audio = $("#activity-audio"), macro = $("#activity-macro");
  const remotes = [...new Map(keys.map(({ remote }) => [remote.id, remote])).values()];
  let controls = structuredClone(existing?.controls || []);
  let edited = false;
  let roomEdited = !!existing;
  room.oninput = () => { roomEdited = true; };
  $("#activity-editor-title").textContent = existing ? "Modifica attività" : "Nuova attività";
  kind.value = existing?.kind || "cinema";
  name.value = existing?.name || models[kind.value];
  room.value = existing?.room || "";
  $("#activity-preset").open = !existing;
  macro.replaceChildren(new Option("Nessuna macro", ""), ...macros.map(m => new Option(m.name, m.id)));
  macro.value = existing?.macro_id || "";
  for (const select of [source, audio]) {
    select.replaceChildren(new Option("Nessuno", ""), ...remotes.map(r => new Option(remoteTitle(r), r.id)));
  }

  function draw() {
    function row(slot, current) {
      const el = node("div", "row assignment");
      const pick = button("", "", () => pickKey(keys, selected => {
        const value = { slot, ...ref(selected) };
        if (current) controls.splice(controls.indexOf(current), 1, value);
        else controls.push(value);
        draw();
      }, slots[slot]?.[0] || "Comando aggiuntivo"), "pick-key");
      const item = current && lookup(keys, current);
      if (item) describeKey(pick, item);
      else pick.textContent = current ? "Tasto non disponibile" : "Scegli";
      if (slot !== "extra") el.append(node("span", "", slots[slot][0]));
      el.append(pick);
      if (current) {
        const remove = button("", "close", () => { controls.splice(controls.indexOf(current), 1); draw(); }, "icon plain");
        remove.setAttribute("aria-label", `Rimuovi ${slots[slot]?.[0] || item?.key.name || "comando"}`);
        el.append(remove);
      }
      return el;
    }
    assignments.replaceChildren(...groups.map(([label, names]) => {
      const section = node("details"), body = node("div", "stack");
      const count = controls.filter(c => names.includes(c.slot)).length;
      section.open = expanded.has(label);
      section.ontoggle = () => {
        if (section.isConnected) section.open ? expanded.add(label) : expanded.delete(label);
      };
      section.append(node("summary", "", `${label} · ${count}/${names.length}`), body);
      body.append(...names.map(slot => row(slot, controls.find(c => c.slot === slot))));
      return section;
    }));
    const extras = controls.filter(c => c.slot === "extra");
    if (extras.length) assignments.append(node("h3", "", "Altri comandi"), ...extras.map(c => row("extra", c)));
    $("#more-control").disabled = controls.length >= 60;
  }
  const expanded = new Set();
  function propose() {
    controls = preset(keys, source.value, audio.value, kind.value);
    draw();
    $("#fill-activity").lastChild.textContent = `Proponi disposizione · ${controls.length} tasti`;
  }
  function suggestSources() {
    const amp = r => r.display.icon === "amp" || /ampli|hi-fi/i.test(r.name);
    const tv = r => r.display.icon === "tv" || /televisor|\btv\b/i.test(r.name);
    const main = remotes.find(kind.value === "cinema" ? tv : amp) || remotes[0];
    const sound = remotes.find(r => amp(r) && r.display.room === main.display.room);
    source.value = main.id;
    audio.value = (sound || main).id;
    if (!roomEdited) room.value = main.display.room || "";
  }
  if (!existing) { suggestSources(); propose(); }
  else {
    source.value = controls.find(c => !groups[2][1].includes(c.slot))?.remote_id || "";
    audio.value = controls.find(c => groups[2][1].includes(c.slot))?.remote_id || "";
    $("#fill-activity").lastChild.textContent = "Proponi disposizione";
    draw();
  }
  kind.onchange = () => {
    if (!name.value || Object.values(models).includes(name.value)) name.value = models[kind.value];
    if (!existing && !edited) { suggestSources(); propose(); }
  };
  assignments.onclick = () => { edited = true; };
  source.onchange = audio.onchange = () => {
    if (!existing && !edited) {
      if (!roomEdited) room.value = remotes.find(r => r.id === source.value)?.display.room || "";
      propose();
    }
    else notify("Premi Proponi disposizione per usare i telecomandi scelti.");
  };
  $("#fill-activity").onclick = async () => {
    if ((existing || edited) && controls.length && !await confirmAction("Sostituire gli abbinamenti?",
      "I tasti dell’attività verranno riassegnati dai telecomandi scelti.", "Sostituisci")) return;
    propose();
    notify(`${controls.length} tasti proposti. Controlla gli abbinamenti.`);
  };
  $("#more-control").onclick = () => pickKey(keys, item => {
    edited = true;
    controls.push({ ...ref(item), slot: "extra" });
    draw();
    $("#more-control").scrollIntoView({ block: "nearest" });
  });
  $("#delete-activity").hidden = !existing;
  $("#delete-activity").onclick = e => run(e.currentTarget, async () => {
    if (!await confirmAction("Elimina attività?", `Rimuovi “${existing.name}”. I telecomandi e la macro restano disponibili.`)) return;
    await api(`activities/${existing.id}?revision=${existing.revision}`, "DELETE");
    dialog.close();
    await done();
  });
  form.onsubmit = e => {
    e.preventDefault();
    run(e.submitter, async () => {
      if (!controls.length || controls.length > 60) throw new Error("Scegli da 1 a 60 comandi.");
      const payload = { name: name.value.trim(), room: room.value.trim(), kind: kind.value, controls,
        macro_id: macro.value || null, revision: existing?.revision || 1 };
      const saved = await api(existing ? `activities/${existing.id}` : "activities", existing ? "PUT" : "POST", payload);
      dialog.close();
      await done(existing?.id || saved.id);
    });
  };
  dialog.showModal();
  dialog.scrollTop = 0;
}

function renderControls(activity, keys) {
  const target = $("#activity-controls");
  target.replaceChildren();
  const items = activity.controls.map(c => ({ slot: c.slot, item: lookup(keys, c) }));
  if (items.some(c => !c.item)) {
    target.textContent = "Alcuni tasti non sono più disponibili. Riapri l’attività per aggiornare i dati.";
    return;
  }
  const find = slot => items.find(c => c.slot === slot)?.item;
  function control(slot, item = find(slot)) {
    if (!item) return null;
    const { remote, key } = item;
    const extra = slot === "extra";
    const glyph = extra ? key.icon : slots[slot][1];
    const b = button("", glyph, null, "activity-key");
    b.dataset.slot = slot;
    b.title = `${key.name} · ${remoteTitle(remote)}`;
    b.setAttribute("aria-label", b.title);
    if (extra) {
      b.append(node("span", "", key.alias || key.name));
      if (multiple) b.append(node("small", "", remote.display.alias || remote.name));
    } else if (["ok", "mute", "home", "back"].includes(slot)) b.append(slots[slot][0]);
    else if (slot.startsWith("channel-")) b.append("Canale");
    bindKey(b, remote, key, prefs.haptic, activity);
    return b;
  }
  function line(className, names) {
    const row = node("div", className);
    row.append(...names.map(s => control(s)).filter(Boolean));
    return row;
  }
  const audio = items.filter(c => groups[2][1].includes(c.slot));
  const main = items.filter(c => !audio.includes(c));
  const multiple = new Set(main.map(c => c.item.remote.id)).size > 1;
  function heading(items, title, glyph, power) {
    const head = node("div", "row device-head"), mark = node("i"), desc = node("div");
    const names = [...new Set(items.map(({ item: { remote } }) =>
      [remote.display.alias || remote.name, remote.display.room || remote.device].join(" · ")))];
    if (title === "Televisore" && names.length === 1 && names[0].startsWith(`${title} · `)) {
      names[0] = names[0].replace(title, "Canali e navigazione");
    }
    mark.append(icon(glyph));
    desc.append(node("h2", "", title), node("small", "", names.join(" / ")));
    head.append(mark, desc);
    if (find(power)) head.append(control(power));
    return head;
  }
  if (main.length) {
    const body = node("section", "activity-main");
    body.append(heading(main, activity.kind === "cinema" ? "Televisore" : activity.kind === "music" ? "Sorgenti" : "Comandi",
      activity.kind === "cinema" ? "tv" : activity.kind === "music" ? "amp" : "grid", "power"));
    const pad = directionPad(slot => control(slot));
    const left = line("flank", ["back", "home"]), right = line("flank", ["channel-up", "channel-down"]);
    if (pad || left.childElementCount || right.childElementCount) {
      const nav = node("div", pad ? "navigation" : "navigation simple");
      nav.append(left);
      if (pad) nav.append(pad);
      nav.append(right);
      body.append(nav);
    }
    const more = node("div", "extra-keys");
    for (const c of main.filter(c => c.slot === "extra")) more.append(control("extra", c.item));
    const player = line("player", ["prev", "play", "next"]);
    body.append(more, player);
    target.append(body);
  }
  if (audio.length) {
    const section = node("section", "activity-volume");
    section.append(heading(audio, "Volume", "sound", "audio-power"), line("rocker", ["minus", "mute", "plus"]));
    target.append(section);
  }
}

export class Activities {
  constructor(reload, refreshStatus) {
    this.reload = reload;
    this.refreshStatus = refreshStatus;
    $("#new-activity").onclick = e => run(e.currentTarget, () => this.edit());
    $("#edit-activity").onclick = e => run(e.currentTarget, () => this.edit(this.current));
    $("#activity-filter").onchange = e => this.select(this.list.find(a => a.room === e.target.value));
  }

  async edit(existing) {
    editor(await catalog(), this.macros, existing, async id => {
      await this.reload();
      await this.show(id);
    });
  }

  async show(id = prefs.lastActivity) {
    this.keys = this.list.length ? await catalog() : [];
    $("#activities").hidden = false;
    this.select(this.list.find(a => a.id === id) || this.list[0]);
  }

  select(activity) {
    stopHold();
    this.current = activity;
    const filter = $("#activity-filter"), tabs = $("#activity-tabs"), start = $("#start-activity");
    const info = $("#sequence-info");
    info.hidden = start.hidden = $("#activity-sent").hidden = true;
    $("#edit-activity").hidden = !activity;
    $("#activity-title").textContent = activity?.name || "Attività";
    tabs.replaceChildren();
    filter.hidden = !activity;
    window.scrollTo(0, 0);
    if (!activity) {
      $("#activity-controls").replaceChildren(node("p", "activity-main", prefs.usage === "normal"
        ? "Crea la prima attività: riunisci i canali della TV, il volume dell’amplificatore e una macro facoltativa."
        : "Nessuna attività configurata."));
      return;
    }
    prefs.lastActivity = activity.id;
    savePrefs();
    const rooms = [...new Set(this.list.map(a => a.room))].sort();
    filter.replaceChildren(...rooms.map(room => new Option(room || "Senza stanza", room)));
    filter.value = activity.room;
    filter.disabled = rooms.length < 2;
    for (const a of this.list.filter(a => a.room === activity.room)) {
      const tab = button(a.name, glyphs[a.kind], () => this.select(a));
      tab.setAttribute("aria-pressed", a.id === activity.id);
      tabs.append(tab);
    }
    tabs.append(button("Preferiti", "star", () => $("#go-favorites").click()));
    tabs.querySelector("[aria-pressed=true]").scrollIntoView({ block: "nearest", inline: "nearest" });
    const macro = this.macros.find(m => m.id === activity.macro_id);
    if (macro) {
      info.hidden = start.hidden = false;
      start.title = /^avvia\b/i.test(macro.name) ? macro.name : `Avvia ${macro.name}`;
      start.replaceChildren(icon("play"), node("span", "", start.title));
      start.setAttribute("aria-label", start.title);
      start.onclick = e => run(e.currentTarget, () => launchMacro(macro, this.remotes, this.refreshStatus, activity));
      info.replaceChildren(node("h3", "", `Macro · ${macro.name}`));
      macro.steps.forEach((s, i) => {
        const item = lookup(this.keys, s);
        if (item) info.append(node("small", "", `${i + 1}. ${item.key.name} · ${item.remote.name}`));
      });
    }
    renderControls(activity, this.keys);
  }
}
