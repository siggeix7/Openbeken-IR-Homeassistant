import { $, api, chooseAction, notify } from "./ui.js";

// Keep pending layouts local to this browser. An interrupted session must
// never silently overwrite another user's saved revision.
let database;
function drafts() {
  if (!database) database = new Promise((resolve, reject) => {
    const request = indexedDB.open("openbeken-ir-drafts", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("drafts");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  return database;
}

async function access(action) {
  const db = await drafts();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("drafts", "readwrite");
    const request = action(transaction.objectStore("drafts"));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}

export async function discard(id) {
  try { await access(store => store.delete(id)); } catch { /* Optional browser storage. */ }
}

function snapshot({ photo, ...layout }, selected) {
  return { photo, json: JSON.stringify(layout), selected };
}

function unpack({ photo, json }) {
  const layout = JSON.parse(json);
  if (photo) layout.photo = photo;
  return layout;
}

const same = (a, b) => a.json === b.json && a.photo === b.photo;

export class History {
  constructor(pad, title) {
    this.pad = pad;
    this.title = title;
    $("#undo").onclick = () => this.go(this.past, this.future);
    $("#redo").onclick = () => this.go(this.future, this.past);
    document.addEventListener("keydown", event => {
      if (!(event.metaKey || event.ctrlKey) || $("dialog[open]") || $("#workspace").hidden || !pad.editing) return;
      if (event.key.toLowerCase() !== "z") return;
      event.preventDefault();
      $(event.shiftKey ? "#redo" : "#undo").click();
    });
  }

  async begin(remote) {
    this.past = [];
    this.future = [];
    this.saved = this.current = snapshot(remote, 0);
    $("#draft-info").textContent = "Le bozze si salvano automaticamente in questo browser.";
    let draft;
    try {
      draft = await access(store => store.get(remote.id));
    } catch {
      $("#draft-info").textContent = "Bozze non disponibili in questo browser. Premi Salva prima di uscire.";
    }
    if (draft) {
      const copy = unpack(draft);
      const conflict = copy.revision !== remote.revision;
      const action = conflict
        ? await chooseAction("Il telecomando è cambiato",
          `Recupera “${copy.name}” (${copy.buttons.length} tasti) in un nuovo telecomando senza modificare “${remote.name}”. ` +
          "La copia usa la foto della bozza se modificata, altrimenti quella attuale. Preferiti e pubblicazioni disattivati.",
          "Crea copia", true)
        : await chooseAction("Riprendere la bozza?",
          "Ci sono modifiche non salvate su questo dispositivo.", "Riprendi", true);
      if (action === "yes") {
        if (!conflict) return copy;
        const { id, ...body } = copy;
        const recovered = await api(`remotes/${id}/recover`, "POST", body);
        const restored = await api(`remotes/${recovered.id}`);
        await discard(id);
        this.saved = this.current = snapshot(restored, 0);
        notify("Bozza recuperata come copia indipendente.");
        return restored;
      }
      if (action !== "discard") return null;
      await discard(remote.id);
    }
    return structuredClone(remote);
  }

  get dirty() {
    return !same(this.saved, this.current);
  }

  record() {
    const next = snapshot(this.pad.remote, this.pad.selected);
    if (!same(this.current, next)) {
      this.past.push(this.current);
      if (this.past.length > 30) this.past.shift();
      this.future = [];
      this.current = next;
      this.persist();
    }
    this.current.selected = this.pad.selected;
    $("#undo").disabled = !this.past.length;
    $("#redo").disabled = !this.future.length;
  }

  go(from, to) {
    if (!from.length || this.pad.gesture) return;
    to.push(this.current);
    this.current = from.pop();
    this.pad.show(unpack(this.current), true, this.current.selected);
    this.title();
    this.persist();
  }

  async persist() {
    const id = this.pad.remote.id;
    const value = this.current;
    try {
      if (this.dirty) await access(store => store.put(value, id));
      else await discard(id);
      $("#draft-info").textContent = this.dirty ? "Bozza salvata in questo browser." : "Nessuna modifica in sospeso.";
      return true;
    } catch {
      $("#draft-info").textContent = "Bozza non salvata. Premi Salva prima di uscire.";
      return false;
    }
  }
}
