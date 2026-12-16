import { $, describe, notify, run, transmit } from "./ui.js";

const dialog = $("#learn-dialog");

// Each capture has its own socket. Closing the dialog also releases the receiver.
export function learn(device, button, onAccept) {
  let socket, timeout, tick, candidate;
  $("#learn-key").textContent = button.name;
  $("#learn-name").value = button.name;

  function stop() {
    clearInterval(tick);
    clearTimeout(timeout);
    if (socket) {
      socket.onclose = socket.onmessage = null;
      socket.close();
      socket = null;
    }
  }

  function display(detail, code = null, waiting = false) {
    candidate = code;
    $("#learn-detail").textContent = detail;
    $("#progress").hidden = !waiting;
    $("#signal").textContent = code ? describe(code) : "";
    $("#retry").hidden = waiting;
    $("#cancel-learn").hidden = !!code;
    for (const id of ["#accept", "#learn-label", "#preview-code"]) $(id).hidden = !code;
  }

  function fail(message) {
    stop();
    display(message);
  }

  function start() {
    stop();
    display("Collegamento al ricevitore…", null, true);
    $("#progress").removeAttribute("value");
    const url = new URL(`api/learn/${encodeURIComponent(device)}`, document.baseURI);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    socket = new WebSocket(url);
    timeout = setTimeout(() => fail("Nessuna risposta dal ricevitore."), 26000);
    socket.onclose = () => fail("Collegamento interrotto. Riprova.");
    socket.onmessage = event => {
      const { listening, error, code } = JSON.parse(event.data);
      if (listening) {
        display(`Punta il telecomando verso ${device} e premi brevemente il tasto una sola volta.`, null, true);
        const progress = $("#progress");
        progress.max = progress.value = listening;
        const end = Date.now() + listening * 1000;
        tick = setInterval(() => { progress.value = Math.max(0, (end - Date.now()) / 1000); }, 100);
      } else if (code) {
        stop();
        display("Segnale ricevuto. Provalo prima di associarlo.", code);
      } else {
        fail(error);
      }
    };
  }

  $("#retry").onclick = start;
  $("#preview-code").onclick = e => run(e.currentTarget, () => transmit(device, candidate, true));
  $("#accept").onclick = () => {
    if (!candidate) return;
    button.code = candidate;
    button.name = $("#learn-name").value.trim() || button.name;
    dialog.close();
    onAccept();
    notify("Tasto associato. Premi Salva per confermare.");
  };
  dialog.onclose = stop;
  dialog.showModal();
  start();
}
