# OpenBeken IR Remote

Trasforma una foto in un telecomando utilizzabile dall'app di Home Assistant. Disegna le aree cliccabili, apprendi ogni tasto con il ricevitore OpenBeken e tocca la foto per inviare i comandi via MQTT. Puoi creare più telecomandi e assegnarli a dispositivi IR diversi.

[![Aggiungi il repository a Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fsiggeix7%2FOpenbeken-IR-Homeassistant)

| Posiziona i tasti | Apprendi il codice | Usa il telecomando |
|:---:|:---:|:---:|
| ![Editor](docs/editor.png) | ![Apprendimento](docs/apprendimento.png) | ![Telecomando](docs/telecomando.png) |

Schermate dell'app con telecomando e segnali di esempio.

## Installazione

Per **Home Assistant OS** su `amd64` o `aarch64`, con broker MQTT e un dispositivo OpenBeken configurato per `IRRecv` e `IRSend`.

1. Usa il pulsante sopra oppure apri **Impostazioni → App → Installa app → ⋮ → Repository** e aggiungi:
   ```
   https://github.com/siggeix7/Openbeken-IR-Homeassistant
   ```
2. Scegli **OpenBeken IR Remote** e premi **Installa**. Home Assistant costruirà l'immagine Docker localmente: la prima installazione può richiedere alcuni minuti.
3. Premi **Avvia**, abilita **Mostra nella barra laterale** e apri **Telecomandi IR**.
4. Verifica il broker e il topic (`IR-01` predefinito). In OpenBeken usa **`IR_Proxy`** per registrare gli impulsi anche se il protocollo è sconosciuto, oppure **`IR` con flag 14** per i codici decodificati. [Come scegliere e attivare il driver](openbeken_ir_remote/DOCS.md#1-collega-openbeken).
5. Seleziona **Crea telecomando**, carica una foto e prova ad associare un tasto come **Volume +**.

Il broker fornito da Home Assistant è rilevato automaticamente. Per un broker esterno usa la scheda **Configurazione** dell'app. L'editor non richiede YAML, HACS o automazioni per i singoli tasti.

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
