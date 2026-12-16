# Guida a OpenBeken IR Remote

## 1. Collega OpenBeken

L'app comunica tramite lo stesso broker MQTT usato dal dispositivo. Non serve inserire l'IP di OpenBeken.

1. In OpenBeken controlla che il driver `IR` sia attivo e che i pin del tuo modello siano configurati come `IRRecv` e `IRSend`.
2. Apri **Config → Configure General/Flags**. Attiva il **flag 14**, `[IR] Do MQTT publish (RAW STRING) for incoming IR data`. Il flag 22 può restare attivo: il suo JSON da solo non contiene i campi usati dall'editor.
3. Controlla che MQTT sia connesso e annota il topic del dispositivo, per esempio `IR-01`.
4. In Home Assistant avvia l'app. Apri **Telecomandi IR → Gestisci** e verifica il nome. L'app include già `IR-01`. Per un altro dispositivo inserisci solo il topic base, ad esempio `IR-02`, rispettando le maiuscole. Non aggiungere `/ir/get` o `cmnd/`.

Il simbolo **MQTT** indica il collegamento al broker. **Online** e **Offline** indicano lo stato riportato da OpenBeken. **Stato non noto** significa che il dispositivo non ha ancora annunciato la propria presenza: puoi comunque provare l'apprendimento.

### Broker MQTT

Se usi l'app **Mosquitto broker** di Home Assistant, lascia vuoto **Broker MQTT esterno**. Il Supervisor fornisce all'app i dati di connessione. Se usi un broker esterno, compila la scheda **Configurazione**, salva e riavvia l'app:

| Opzione | Valore |
| --- | --- |
| Broker MQTT esterno | Nome host o IP, senza `mqtt://` |
| Porta MQTT | Di solito `1883` oppure `8883` con TLS |
| Utente MQTT e password | Credenziali del broker esterno, se richieste |
| Connessione TLS | Attivala per un broker TLS con certificato attendibile |

Per ciascun dispositivo l'utente MQTT deve poter leggere `<topic>/connected`, `<topic>/ir/get` e `<topic>/ir`, e pubblicare su `cmnd/<topic>/IRSend`.

## 2. Crea un telecomando

1. Premi **Crea telecomando** o **+ Nuovo**. Scrivi il nome e scegli il dispositivo IR che riprodurrà i comandi.
2. Scegli **Galleria**, **Fotocamera** o **Link**. Per un link usa l'indirizzo HTTPS pubblico dell'immagine, non la pagina che la contiene. Sono supportati JPEG, PNG, WebP, HEIC e AVIF fino a 16 MB e 50 megapixel. Una foto frontale, ritagliata vicino ai bordi del telecomando, rende più facile toccare i tasti.
3. Premi **Crea e posiziona i tasti**. La foto viene copiata nell'app.
4. Premi **+ Tasto**, poi tocca la foto oppure trascina per disegnare un riquadro. Spostalo dal centro e ridimensionalo dagli angoli. Usa `+` e `−` per lo zoom, la percentuale per adattare di nuovo l'immagine.
5. Tocca il pulsante con i cursori accanto al tasto selezionato per impostare nome, forma, opacità e ripetizione. Con **Duplica** crei un'area delle stesse dimensioni senza copiare il comando IR.

## 3. Impara e prova il primo tasto

Per la prima prova scegli un tasto con un effetto facile da osservare, ad esempio **Volume +**.

1. Seleziona il riquadro e premi **Apprendi**. Attendi che l'app chieda di premere il tasto.
2. Entro 20 secondi punta il telecomando originale verso il ricevitore OpenBeken e premi brevemente **Volume +**. Viene acquisito un solo segnale nuovo; i messaggi precedenti conservati dal broker e le ripetizioni vengono ignorati.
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

**Nessun segnale ricevuto:** in **Impostazioni → Dispositivi e servizi → MQTT → Configura** ascolta il topic `IR-01/ir/get` e premi il tasto fisico. Un messaggio tipico è:

```text
IR_NEC 0x7 0x2 0 (32 bits)
```

Se OpenBeken omette il suffisso `/get`, l'app ascolta anche `IR-01/ir`. Se vedi solo `IR-01/RESULT`, verifica il flag 14. Controlla il topic, le autorizzazioni MQTT e il pin del ricevitore.

**Il segnale è acquisito ma il dispositivo non risponde:** verifica che l'emettitore abbia linea di vista verso l'apparecchio e che il pin `IRSend` sia adatto al modello. Per il segnale di esempio l'app pubblica `NEC-7-2-0-20` su `cmnd/IR-01/IRSend`, senza `retain`. OpenBeken interpreta i parametri numerici in esadecimale: `20` corrisponde a 32 bit.

**Protocollo non riconosciuto:** la prima versione usa i protocolli che OpenBeken decodifica e sa riprodurre da protocollo, indirizzo, comando e numero di bit, tra cui NEC, Samsung, Sony, RC5 e RC6. Il flag 14 produce una stringa decodificata, non la registrazione temporale degli impulsi. Un hash `UNKNOWN` o sequenze complesse come lo stato completo di alcuni climatizzatori non sono riproducibili con questo metodo.

**La connessione è interrotta:** l'app ritenta la connessione MQTT automaticamente. Le pressioni avvenute mentre il broker è disconnesso non vengono accodate. Se necessario, controlla il registro dell'app e le opzioni del broker.
