# OpenBeken IR Remote

Crea telecomandi a infrarossi da usare nell'app di Home Assistant. Parti da una foto o da un modello, apprendi i tasti con OpenBeken e invia i comandi via MQTT.

Con la **0.5.0** puoi riunire più telecomandi in **Attività**. Per esempio, usa i canali della TV e il volume dell’amplificatore nella stessa schermata. Scegli i tasti già appresi e, se vuoi, associa una macro al pulsante **Avvia**.

[![Aggiungi il repository a Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fsiggeix7%2FOpenbeken-IR-Homeassistant)

![Attività Cinema con telecomando TV, amplificatore e macro su desktop](docs/attivita.png)

| Cinema | Musica | Comandi |
|:---:|:---:|:---:|
| ![TV e amplificatore](docs/cinema.png) | ![Sorgenti e volume](docs/musica.png) | ![Telecomando](docs/telecomando.png) |

| Posiziona i tasti | Apprendi il codice | Regola la posizione |
|:---:|:---:|:---:|
| ![Editor](docs/editor.png) | ![Apprendimento](docs/apprendimento.png) | ![Opzioni foto](docs/posizione.png) |

Schermate dell'app con telecomando e segnali di esempio.

## Funzioni

- **Attività:** modelli Cinema, Musica e Personalizzato. Combina pulsanti di apparecchi diversi, pad direzionale, sorgenti e volume senza duplicare i codici.
- **Foto e Comandi:** passa dalla fotografia ai tasti grandi, chiudi i gruppi che usi meno e tocca il titolo per cambiare telecomando. [Vista desktop](docs/comandi.png).
- **Telecomandi virtuali:** televisore, amplificatore, climatizzatore, impianto stereo e modello personalizzato. Scegli gruppi, ordine, dimensioni, icone e colori.
- **Libreria:** ricerca, stanze e categorie, preferiti, telecomandi fissati e recenti. Tema chiaro, scuro o automatico e modalità semplificata o tablet a parete.
- **Editor:** riconoscimento locale sperimentale dei tasti, zoom a due dita, lente e guide, ritaglio e rotazione, griglie, selezione multipla, annulla/ripristina e bozze.
- **Apprendimento:** registrazione singola o verifica su tre pressioni, confronto con comandi già salvati e programmazione in sequenza. Monitor IR e regolazione di pause e ripetizioni.
- **Universale e macro:** cerca per parole, filtra per stanza e telecomando, aggiungi preferiti o componi una sequenza con attese. Simula le macro senza inviare comandi.
- **Home Assistant:** abilita **Crea pulsante in Home Assistant** su un tasto o su una macro. Con MQTT Discovery puoi usarlo direttamente in una plancia o con l’azione `button.press`.
- **Archivio:** condividi un singolo telecomando o scarica il backup della libreria in formato ZIP.

## Installazione

Per **Home Assistant OS** su `amd64` o `aarch64`, con broker MQTT e un dispositivo OpenBeken configurato per `IRRecv` e `IRSend`.

1. Usa il pulsante sopra oppure apri **Impostazioni → App → Installa app → ⋮ → Repository** e aggiungi:
   ```
   https://github.com/siggeix7/Openbeken-IR-Homeassistant
   ```
2. Scegli **OpenBeken IR Remote** e premi **Installa**. Home Assistant costruirà l'immagine Docker localmente: la prima installazione può richiedere alcuni minuti.
3. Premi **Avvia**, abilita **Mostra nella barra laterale** e apri **Telecomandi IR**.
4. Verifica il broker e il topic (`IR-01` predefinito). In OpenBeken usa **`IR_Proxy`** per registrare gli impulsi anche se il protocollo è sconosciuto, oppure **`IR` con flag 14** per i codici decodificati. [Come scegliere e attivare il driver](openbeken_ir_remote/DOCS.md#1-collega-openbeken).
5. Seleziona **Crea telecomando**, carica una foto o scegli un modello e prova ad associare un tasto come **Volume +**.

Il broker fornito da Home Assistant è rilevato automaticamente. Per un broker esterno usa la scheda **Configurazione** dell'app. L'editor non richiede YAML, HACS o automazioni per i singoli tasti.

**Aggiornamento:** usa **Impostazioni → App → OpenBeken IR Remote → Aggiorna**, quindi riapri la pagina su ciascun dispositivo. L’app conserva telecomandi, foto, codici, dispositivi, macro e pubblicazioni. Per provare la nuova vista, scegli **Attività → Nuova attività**.

**[Guida completa: configurazione, apprendimento, compatibilità e diagnosi](openbeken_ir_remote/DOCS.md)**

## Sviluppo

Il backend FastAPI usa SQLite, MQTT e un WebSocket per ogni sessione di apprendimento. Il frontend è scritto in HTML, CSS e JavaScript senza dipendenze esterne. In produzione l'app è accessibile tramite Ingress, senza porte pubblicate.

Per eseguire i test da una virtualenv Python 3.12 o 3.13, dalla radice del repository:

```sh
python -m pip install -r openbeken_ir_remote/requirements.txt pytest httpx
python -m pytest -q
docker build -t openbeken-ir-remote:local openbeken_ir_remote
```

Per una prova locale su Linux, crea la cartella `.data` nella radice e, se necessario, un file `.data/options.json` con le stesse chiavi `mqtt_*` di `config.yaml`. Esegui:

```sh
DATA_DIR="$PWD/.data" INGRESS_IP=127.0.0.1 python -m uvicorn backend.app:app \
  --app-dir openbeken_ir_remote --host 127.0.0.1 --port 8099 --no-proxy-headers --ws wsproto
```

Apri `http://127.0.0.1:8099/`. Per gli aggiornamenti distribuiti tramite Home Assistant, incrementa `version` in `openbeken_ir_remote/config.yaml` e aggiorna il [changelog](openbeken_ir_remote/CHANGELOG.md).

Licenza [MIT](LICENSE).
