# Guida a OpenBeken IR Remote

## 1. Collega OpenBeken

L'app comunica tramite lo stesso broker MQTT usato dal dispositivo. Non serve inserire l'IP di OpenBeken.

1. In OpenBeken verifica i pin `IRRecv` e `IRSend` previsti per il tuo modello. Controlla che MQTT sia connesso e annota il topic del dispositivo, per esempio `IR-01`.
2. Scegli **uno** dei due driver qui sotto. L'app riconosce il formato del segnale ricevuto e lo salva insieme al tasto.
3. In Home Assistant avvia l'app. Apri **Telecomandi IR → Gestisci** e verifica il nome. L'app include già `IR-01`. Per un altro dispositivo inserisci solo il topic base, ad esempio `IR-02`, rispettando le maiuscole. Non aggiungere `/infrared/recv`, `/ir/get` o `cmnd/`.

Il simbolo **MQTT** indica il collegamento al broker. **Online** e **Offline** indicano lo stato riportato da OpenBeken. **Stato non noto** significa che il dispositivo non ha ancora annunciato la propria presenza: puoi comunque provare l'apprendimento.

### Impulsi RAW con `IR_Proxy`

Usa questa modalità se il protocollo è sconosciuto o il driver `IR` non pubblica codici. Richiede un firmware con `IR_Proxy`, presente ad esempio nella build standard BK7231N `1.18.326`. Se nella pagina principale di OpenBeken è già attivo solo `IR_Proxy`, puoi passare all'apprendimento. I flag 14 e 15 non sono necessari in questa modalità.

1. Per una prova fino al riavvio, in **Config → Execute Custom Command** esegui:
   ```text
   backlog stopDriver IR; startDriver IR_Proxy
   ```
2. Attendi la riconnessione MQTT e verifica che sia attivo `IR_Proxy`. Se il firmware non lo include, ripristina `IR` con `startDriver IR`.
3. Se la prova funziona, per mantenere la modalità dopo il riavvio inserisci lo stesso comando in **Config → Change Startup Command Text**. Se il campo contiene già altri comandi, conservali e integra le due istruzioni nella sequenza. Per tornare al driver standard ripristina il testo originale e riavvia OpenBeken.

### Codici decodificati con `IR`

Se usi già `IR` con successo, mantieni questa modalità. In **Config → Configure General/Flags** attiva il **flag 14**, `[IR] Do MQTT publish (RAW STRING) for incoming IR data`. Nonostante il nome, il flag produce una stringa con protocollo, indirizzo, comando e bit. Il solo JSON del flag 22 non basta.

**Cambio di driver:** il formato salvato determina come viene inviato il comando. Un codice `IRSend` richiede `IR`, una registrazione RAW richiede `IR_Proxy`. Per cambiare formato, riapprendi il comando sullo stesso riquadro della foto.

### Broker MQTT

Se usi l'app **Mosquitto broker** di Home Assistant, lascia vuoto **Broker MQTT esterno**. Il Supervisor fornisce all'app i dati di connessione. Se usi un broker esterno, compila la scheda **Configurazione**, salva e riavvia l'app:

| Opzione | Valore |
| --- | --- |
| Broker MQTT esterno | Nome host o IP, senza `mqtt://` |
| Porta MQTT | Di solito `1883` oppure `8883` con TLS |
| Utente MQTT e password | Credenziali del broker esterno, se richieste |
| Connessione TLS | Attivala per un broker TLS con certificato attendibile |

Per ogni dispositivo l'app si iscrive a `<topic>/connected` e ai topic di ricezione di entrambi i driver. Consenti la pubblicazione per il formato usato:

| Driver | Ricezione | Invio |
| --- | --- | --- |
| `IR_Proxy` | `<topic>/infrared/recv` | `<topic>/infrared/send` |
| `IR` | `<topic>/ir/get` oppure `<topic>/ir` | `cmnd/<topic>/IRSend` |

## 2. Crea un telecomando

1. Premi **Crea telecomando** o **+ Nuovo**. Scrivi il nome e scegli il dispositivo IR che riprodurrà i comandi.
2. Scegli **Galleria**, **Fotocamera** o **Link**. Per un link usa l'indirizzo HTTPS pubblico dell'immagine, non la pagina che la contiene. Sono supportati JPEG, PNG, WebP, HEIC e AVIF fino a 16 MB e 50 megapixel. Una foto frontale, ritagliata vicino ai bordi del telecomando, rende più facile toccare i tasti.
3. Premi **Crea e posiziona i tasti**. La foto viene copiata nell'app.
4. Premi **+ Tasto**, poi tocca la foto oppure trascina per disegnare un riquadro. Spostalo dal centro e ridimensionalo dagli angoli. Usa `+` e `−` per lo zoom, la percentuale per adattare di nuovo l'immagine.
5. Tocca il pulsante con i cursori accanto al tasto selezionato per impostare nome, forma, opacità e ripetizione. Con **Duplica** crei un'area delle stesse dimensioni senza copiare il comando IR.

## 3. Impara e prova il primo tasto

Per la prima prova scegli un tasto con un effetto facile da osservare, ad esempio **Volume +**.

1. Seleziona il riquadro e premi **Apprendi**. Attendi che l'app chieda di premere il tasto.
2. Entro 20 secondi punta il telecomando originale verso il ricevitore OpenBeken e premi brevemente **Volume +** una sola volta. L'app ignora i messaggi già conservati dal broker. Con `IR` ignora le ripetizioni; con `IR_Proxy` raggruppa le trame ravvicinate della pressione e mostra, per esempio, **RAW · 3 trame · 38 kHz**.
3. Verifica il nome, punta il trasmettitore OpenBeken verso il televisore e premi **Prova**. L'invio MQTT non conferma che il televisore abbia ricevuto il segnale: controlla l'effetto sul televisore.
4. Scegli **Usa codice** oppure **Riprova**. Ripeti per gli altri tasti e premi **Salva** in alto. Le modifiche ai tasti restano provvisorie fino a **Salva**.
5. Tocca il tasto sulla foto. Per impostazione predefinita i riquadri sono invisibili. Il pulsante con l'occhio li rende visibili: verde per i tasti programmati, tratteggio per quelli da programmare.

L'opzione **Ripeti tenendo premuto** invia più volte lo stesso comando finché tieni premuto. È utile per volume o canali. Non tutti i protocolli gestiscono la ripetizione allo stesso modo.

## 4. Gestione e backup

- Usa **Modifica** per tornare all'editor e tocca il nome in alto per rinominare il telecomando o cambiare il dispositivo IR.
- Dal menu `…` di ogni foto puoi modificare, duplicare o eliminare il telecomando. Un duplicato include anche i codici.
- Prima di rimuovere un dispositivo da **Gestisci**, assegna i relativi telecomandi a un altro dispositivo.
- I telecomandi sono condivisi fra gli utenti che accedono all'app tramite Home Assistant. Solo una sessione alla volta può apprendere sullo stesso ricevitore.
- Foto, layout e codici sono in `/data/remotes.sqlite`, nei dati persistenti dell'app. Includi l'app nei backup di Home Assistant.

## Diagnosi

**Nessun segnale ricevuto:** in **Impostazioni → Dispositivi e servizi → MQTT → Configura** ascolta `IR-01/#` (sostituisci `IR-01` con il tuo topic) e premi il tasto fisico da 15–30 cm. Il messaggio `connected: online` conferma solo la connessione.

- Con `IR_Proxy` cerca `IR-01/infrared/recv` con i campi `timings` e `modulation`. Se dopo il riavvio non arriva nulla, verifica quale driver è attivo. Per riavviare solo il proxy già attivo, esegui `backlog stopDriver IR_Proxy; startDriver IR_Proxy` da **Config → Execute Custom Command** e attendi la riconnessione MQTT.
- Con `IR` cerca `IR-01/ir/get` oppure `IR-01/ir`. Se vedi solo `IR-01/RESULT`, verifica il flag 14. Esempio di codice decodificato:

```text
IR_NEC 0x7 0x2 0 (32 bits)
```

Se non compare nessuno di questi messaggi, controlla il pin del ricevitore e prova un altro telecomando a infrarossi. Alcuni telecomandi Bluetooth usano gli infrarossi solo per l'accensione.

**Il segnale è acquisito ma l'apparecchio non risponde:** verifica la linea di vista, il pin `IRSend` e che il driver corrisponda al formato del tasto. Usa **Prova** prima di salvare. I comandi sono sempre inviati senza `retain`.

- **RAW:** l'app invia un unico JSON con gli impulsi e le pause in microsecondi a 38 kHz. Il firmware non comunica la pausa fra trame separate: l'app la stima dall'arrivo dei messaggi MQTT. Se il risultato è incostante, ripeti l'apprendimento con una pressione breve. Il limite è 500 ms e 2047 byte per comando: alcune sequenze lunghe, ad esempio di climatizzatori, possono superarlo.
- **IR:** per l'esempio sopra l'app invia `NEC-7-2-0-20` su `cmnd/IR-01/IRSend`. OpenBeken interpreta i numeri in esadecimale: `20` corrisponde a 32 bit. Se ottieni `UNKNOWN` o un protocollo non riproducibile, prova `IR_Proxy`.

**La connessione è interrotta:** l'app ritenta la connessione MQTT automaticamente. Le pressioni avvenute mentre il broker è disconnesso non vengono accodate. Se necessario, controlla il registro dell'app e le opzioni del broker.
