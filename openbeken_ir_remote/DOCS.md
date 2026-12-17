# Guida a OpenBeken IR Remote

**Aggiornamento alla 0.3.0:** aggiorna l’app dalla sua scheda in Home Assistant. Al primo avvio i tasti ricevono identificativi stabili per macro ed entità. Non occorre ricreare i telecomandi. La pubblicazione in Home Assistant è facoltativa.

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
5. Tocca il pulsante con i cursori accanto al tasto selezionato per impostare nome, forma, colore, opacità, etichetta visibile e ripetizione. Con **Duplica** crei un'area delle stesse dimensioni senza copiare il comando IR.

### Strumenti dell’editor

L’icona con quattro quadrati accanto a **+ Tasto** apre gli strumenti.

- **Ritaglia, ruota o sostituisci foto:** trascina il rettangolo di ritaglio sull’anteprima. Le linee verdi indicano le aree da mantenere. La rotazione e il ritaglio trasformano anche le coordinate dei tasti. Sostituendo la foto le aree mantengono le stesse proporzioni: ricontrollale prima di salvare.
- **Crea griglia di tasti:** scegli righe e colonne, premi **Disegna sulla foto** e trascina sull’intera zona da coprire. Per tasti piccoli aumenta prima lo zoom. Massimo 250 tasti per telecomando.
- **Allineamento:** mentre sposti un tasto il centro si aggancia a quelli vicini. Disabilita l’opzione o tieni premuto Alt per posizionarlo liberamente. **Allinea e distribuisci i tasti** permette di scegliere una riga o colonna e regolarizzare le distanze.
- Le frecce in alto annullano e ripristinano fino a 30 modifiche. Sono disponibili anche Ctrl/Cmd+Z e Ctrl/Cmd+Maiusc+Z.
- La bozza viene salvata in questo browser (IndexedDB). Dopo un’interruzione, riapri **Modifica** nello stesso browser per riprenderla, se la versione salvata è ancora la stessa. **Scarta** la elimina. **Salva** rende definitive le modifiche, comprese quelle alla foto, e le condivide con gli altri utenti.

## 3. Impara e prova il primo tasto

Per la prima prova scegli un tasto con un effetto facile da osservare, ad esempio **Volume +**.

1. Seleziona il riquadro e premi **Apprendi**. Attendi che l'app chieda di premere il tasto.
2. Entro 20 secondi punta il telecomando originale verso il ricevitore OpenBeken e premi brevemente **Volume +** una sola volta. L'app ignora i messaggi già conservati dal broker. Con `IR` ignora le ripetizioni; con `IR_Proxy` raggruppa le trame ravvicinate della pressione e mostra, per esempio, **RAW · 3 trame · 38 kHz**.
3. Verifica il nome, punta il trasmettitore OpenBeken verso il televisore e premi **Prova**. L'invio MQTT non conferma che il televisore abbia ricevuto il segnale: controlla l'effetto sul televisore.
4. Scegli **Usa codice** oppure **Riprova**. Ripeti per gli altri tasti e premi **Salva** in alto. Le modifiche ai tasti restano provvisorie fino a **Salva**.
5. Tocca il tasto sulla foto. Per impostazione predefinita i riquadri sono invisibili. Il pulsante con l'occhio li rende visibili: verde per i tasti programmati, tratteggio per quelli da programmare.

L'opzione **Ripeti tenendo premuto** invia più volte lo stesso comando finché tieni premuto. È utile per volume o canali. Non tutti i protocolli gestiscono la ripetizione allo stesso modo.

### Verifica e regolazione

- In **Apprendi**, seleziona **Confronta 3 pressioni**. Premi brevemente, rilascia e aspetta la richiesta successiva. Sono tre pressioni fisiche, ciascuna delle quali può produrre più trame. Con tre registrazioni RAW coerenti l’app usa la mediana delle durate corrispondenti. Con due compatibili propone una delle due e segnala lo scarto. Se tutte differiscono, richiede una nuova acquisizione.
- La qualità misura la coerenza tra registrazioni. Le pause tra trame sono stimate e non determinano da sole se due codici coincidono. Un avviso segnala fino a tre tasti simili già presenti in libreria. La verifica effettiva si fa con **Prova**.
- **Pause e ripetizioni** è disponibile prima di provare il segnale e nelle opzioni del tasto. Le ripetizioni aggiuntive vanno da 0 a 4. Per il RAW l’app aggiunge copie dell’intera pressione registrata nel medesimo messaggio. Con pausa vuota conserva gli intervalli stimati e usa 40 ms tra copie aggiuntive. Una pausa esplicita da 8 a 200 ms sostituisce le pause tra trame e tra copie. Svuota il campo e imposta zero ripetizioni per tornare alla registrazione originale. Con `IRSend` le ripetizioni sono delegate al protocollo.
- **Apprendi i tasti in sequenza** dagli strumenti parte dal primo tasto vuoto. Dopo **Usa codice** passa al successivo. Puoi deselezionare l’avanzamento o chiudere la finestra in qualsiasi momento. Alla fine premi **Salva**.

## 4. Universale, preferiti e macro

**Universale** raccoglie i tasti programmati. Cerca per nome del tasto o telecomando, poi tocca il nome per inviare il comando. La stella aggiunge o rimuove subito un preferito dalla schermata principale. Puoi scegliere i preferiti anche nelle opzioni dell’editor.

Con **Nuova macro** assegna un nome, scegli il primo comando e aggiungi i successivi anche da altri telecomandi. Per esempio: accensione TV → attesa 2 s → selezione HDMI → luce soffusa. La freccia sposta un passo in alto. Ogni attesa precede il passo successivo. Sono consentiti fino a 30 passi, 10 secondi per attesa e 30 secondi complessivi di attese.

Tocca la macro per eseguirla. L’app controlla prima tutti i dispositivi e rispetta il tempo minimo fra invii sullo stesso dispositivo. L’esecuzione prosegue anche chiudendo la pagina. **Interrompi** annulla i passi ancora da inviare. È possibile eseguire una macro alla volta. Se un tasto serve a una macro, modifica la macro prima di eliminarlo.

## 5. Pulsanti di Home Assistant

1. Verifica che l’integrazione **MQTT** di Home Assistant usi lo stesso broker dell’app, con Discovery attivo sul prefisso predefinito `homeassistant`.
2. Nelle opzioni di un tasto programmato seleziona **Crea pulsante in Home Assistant → Applica → Salva**. Per l’intero telecomando usa **Strumenti → Pulsanti Home Assistant → Abilita tutti → Salva**. L’opzione è disponibile anche per le macro.
3. In **Impostazioni → Dispositivi e servizi → MQTT** cerca il nome del telecomando o **OpenBeken IR · Macro**. Usa le entità `button` in una plancia, in uno script o in un’automazione con l’azione **Pulsante: premi** (`button.press`). L’app deve essere avviata.

Disattivando l’opzione e salvando, l’app rimuove l’annuncio. Dopo una disconnessione sincronizza le modifiche alla riconnessione. Le entità hanno identificativi stabili e rappresentano pressioni, non lo stato della luce o del televisore. I duplicati e le copie importate iniziano con la pubblicazione disabilitata.

Per un broker con permessi personalizzati: l’app legge `homeassistant/status` e `obkir_<installazione>/press/+`, scrive `homeassistant/button/obkir_<installazione>/+/config` e `obkir_<installazione>/status`. Configurazioni e disponibilità usano `retain`, i comandi IR no.

## 6. Gestione, condivisione e backup

- Usa **Modifica** per tornare all'editor e tocca il nome in alto per rinominare il telecomando o cambiare il dispositivo IR.
- Dal menu `…` di ogni foto puoi modificare, duplicare o eliminare il telecomando. Un duplicato include anche i codici.
- Prima di rimuovere un dispositivo da **Gestisci**, assegna i relativi telecomandi a un altro dispositivo.
- I telecomandi sono condivisi fra gli utenti che accedono all'app tramite Home Assistant. Solo una sessione alla volta può apprendere sullo stesso ricevitore.
- Foto, layout e codici sono in `/data/remotes.sqlite`, nei dati persistenti dell'app. Includi l'app nei backup di Home Assistant.
- **⋯ → Esporta e condividi** crea un file ZIP con la foto, i tasti, le impostazioni di invio e i codici del telecomando. Puoi inviare il file a un altro utente. In **Archivio** scegli il dispositivo di destinazione e **Aggiungi da file ZIP**: viene creata una nuova copia senza macro, preferiti o pubblicazioni attive.
- **Archivio → Scarica backup** comprende tutti i telecomandi salvati, dispositivi, preferiti, macro e scelte di pubblicazione. Le credenziali MQTT e le bozze del browser sono escluse. Su un’altra installazione configura il broker separatamente.
- **Ripristina backup completo** sostituisce la libreria dopo conferma. Scarica prima una copia della libreria corrente se vuoi conservarla. L’app verifica l’archivio e le relazioni fra macro e tasti prima di sostituire i dati in un’unica transazione. Usa il file originale senza ricomprimerlo (massimo 128 MB).

## Diagnosi

**Monitor IR:** nella libreria apri **Monitor IR** e scegli il dispositivo. Premi un tasto sul telecomando per vedere gli eventi RX o scegli un comando salvato e premi **Prova** per vedere il TX. Ogni messaggio RAW in ingresso è una singola trama; espandi le durate per ispezionarla. Un TX conferma la pubblicazione MQTT, non la ricezione fisica. Il monitor conserva gli ultimi 60 eventi solo mentre è aperto.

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
