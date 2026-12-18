import { $, api, remoteTitle, words } from "./ui.js";

export async function catalog() {
  const remotes = await api("remotes");
  return remotes.flatMap(remote => remote.buttons.filter(key => key.code).map(key => ({ key, remote })));
}

export function ref({ remote, key }) {
  return { remote_id: remote.id, button_id: key.id };
}

export function lookup(keys, link) {
  return keys.find(({ remote, key }) => remote.id === link.remote_id && key.id === link.button_id);
}

export function matching(keys, query) {
  const matches = words(query);
  return keys.filter(({ remote, key }) => matches(remote.name, remoteTitle(remote), remote.display.category,
    key.name, key.alias, key.group));
}

export function describeKey(button, item) {
  const name = document.createElement("strong"), subtitle = document.createElement("small");
  name.textContent = item.key.alias || item.key.name;
  subtitle.textContent = remoteTitle(item.remote);
  button.replaceChildren(name, subtitle);
}

// Only mount the choices of the step being edited, even in a 30-step macro.
export function pickKey(keys, selected, title = "Scegli un tasto") {
  const dialog = $("#picker"), list = $("#pick-keys"), query = $("#pick-search");
  const room = $("#pick-room"), source = $("#pick-remote");
  const remotes = [...new Map(keys.map(({ remote }) => [remote.id, remote])).values()];
  const rooms = [...new Set(remotes.map(r => r.display.room).filter(Boolean))].sort();
  $("#picker-title").textContent = title;
  room.replaceChildren(new Option("Tutte le stanze", ""), ...rooms.map(s => new Option(s, s)));
  query.value = "";
  function draw() {
    const options = matching(keys, query.value).filter(({ remote }) =>
      (!room.value || remote.display.room === room.value) && (!source.value || remote.id === source.value));
    list.replaceChildren();
    list.scrollTop = 0;
    if (!options.length) list.textContent = "Nessun tasto programmato corrispondente.";
    function more() {
      for (const item of options.splice(0, 60)) {
        const b = document.createElement("button");
        describeKey(b, item);
        b.onclick = () => { dialog.close(); selected(item); };
        list.append(b);
      }
      if (options.length) {
        const b = document.createElement("button");
        b.textContent = `Mostra altri (${options.length})`;
        b.onclick = () => { b.remove(); more(); };
        list.append(b);
      }
    }
    more();
  }
  room.onchange = () => {
    source.replaceChildren(new Option("Tutti i telecomandi", ""),
      ...remotes.filter(r => !room.value || room.value === r.display.room).map(r => new Option(remoteTitle(r), r.id)));
    draw();
  };
  source.onchange = query.oninput = draw;
  room.onchange();
  dialog.showModal();
}

export function quick(title, content) {
  $("#quick-title").textContent = title;
  $("#quick-body").replaceChildren(content);
  $("#quick-dialog").showModal();
}
