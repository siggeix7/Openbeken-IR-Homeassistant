import { $, describe, notify, run, socketFor, testSignal } from "./ui.js";
import { consensus, matches, playback } from "./signals.js";

const dialog = $("#learn-dialog");

// Each capture has its own socket. Closing the dialog also releases the receiver.
export function learn(remote, button, remotes, sequence, onAccept) {
  const { device } = remote;
  let socket, timeout, tick, candidate, readOptions;
  const samples = [];
  $("#sequence").checked = sequence;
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
    $("#quality").textContent = "";
    $("#matches").textContent = "";
    $("#learn-playback").hidden = !code;
    if (code) {
      readOptions = playback("#learn-playback", { code });
      const found = matches(code, remotes, button);
      if (found) $("#matches").textContent = `Già associato o simile: ${found}`;
    }
    $("#retry").hidden = waiting;
    $("#cancel-learn").hidden = !!code;
    for (const id of ["#accept", "#learn-label", "#preview-code"]) $(id).hidden = !code;
  }

  function fail(message) {
    stop();
    display(message);
  }

  function prompt() {
    const step = $("#smart").checked ? `Pressione ${samples.length + 1} di 3. ` : "";
    display(`${step}Punta il telecomando verso ${device} e premi brevemente una volta.`, null, true);
  }

  function start() {
    stop();
    display("Collegamento al ricevitore…", null, true);
    $("#progress").removeAttribute("value");
    socket = socketFor(`learn/${encodeURIComponent(device)}`);
    timeout = setTimeout(() => fail("Nessuna risposta dal ricevitore."), 26000);
    socket.onclose = () => fail("Collegamento interrotto. Riprova.");
    socket.onmessage = event => {
      const { listening, error, code } = JSON.parse(event.data);
      if (listening) {
        prompt();
        const progress = $("#progress");
        progress.max = progress.value = listening;
        const end = Date.now() + listening * 1000;
        tick = setInterval(() => { progress.value = Math.max(0, (end - Date.now()) / 1000); }, 100);
      } else if (code) {
        stop();
        samples.push(code);
        if ($("#smart").checked && samples.length < 3) {
          display("Segnale ricevuto. Rilascia il tasto e attendi…", null, true);
          timeout = setTimeout(start, 700);
          return;
        }
        try {
          const result = consensus(samples);
          display("Segnale ricevuto. Provalo prima di associarlo.", result.code);
          $("#quality").textContent = result.quality;
        } catch (error) {
          fail(error.message);
        }
      } else {
        fail(error);
      }
    };
  }

  $("#smart").onchange = () => {
    samples.length = 0;
    if (socket) prompt();
    else start();
  };
  $("#retry").onclick = () => {
    samples.length = 0;
    start();
  };
  $("#preview-code").onclick = e => run(e.currentTarget, () => testSignal(remote, { code: candidate, ...readOptions() }));
  $("#accept").onclick = () => {
    if (!candidate) return;
    try {
      Object.assign(button, readOptions(), { code: candidate });
    } catch (error) {
      return notify(error.message, true);
    }
    button.name = $("#learn-name").value.trim() || button.name;
    dialog.onclose = () => {
      stop();
      onAccept($("#sequence").checked);
    };
    dialog.close();
  };
  dialog.onclose = stop;
  dialog.showModal();
  start();
}
