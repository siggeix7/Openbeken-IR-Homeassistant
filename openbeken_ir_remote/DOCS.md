# Guida a OpenBeken IR Remote

**Aggiornamento alla 0.5.0:** apri **Impostazioni → App → OpenBeken IR Remote → Aggiorna**, quindi riapri la pagina dell’app su ogni dispositivo. I telecomandi esistenti conservano foto, tasti e codici. **Attività → Nuova attività** permette di combinare i comandi già programmati, senza ripetere l’apprendimento.

## Attività: TV e amplificatore insieme

1. Dopo aver salvato almeno un tasto programmato, scegli **Attività → Nuova attività** in modalità completa. Imposta nome e stanza. Seleziona **Cinema**, **Musica** o **Personalizzato**.
2. In **Compila dai telecomandi** scegli la TV come sorgente dei comandi principali e l’amplificatore per il volume. Premi **Proponi disposizione**. L’app riconosce i nomi e le icone più comuni. Il modello Musica include anche le sorgenti. Se i tasti hanno nomi diversi puoi impostarli singolarmente.
3. Apri **Navigazione e canali**, **Riproduzione** e **Volume**. Verifica gli abbinamenti proposti, scegli un tasto per cambiarlo o tocca la croce per rimuoverlo dal pannello. **Aggiungi comando** inserisce altri tasti di qualunque telecomando. Puoi avere fino a 60 comandi per attività.
4. Se vuoi, seleziona una macro esistente, ad esempio accensione TV, accensione amplificatore e ingresso HDMI. Premi **Salva attività**. La sequenza parte solo toccando il pulsante di avvio. Aprire un’attività, cambiare stanza o passare a un’altra scheda non invia comandi.
5. Se ci sono attività in più stanze, scegli la stanza sopra il titolo. Usa le schede per cambiare attività e la matita per modificarla. **Preferiti** apre i comandi preferiti senza perdere il pannello corrente.

L’attività è condivisa e fa riferimento ai tasti originali: riapprendendo un codice sullo stesso tasto lo aggiorni anche nell’attività. Per eliminare un tasto o una macro in uso, rimuovi prima il collegamento dall’attività. Eliminare l’attività lascia intatti telecomandi e macro.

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
2. Scegli il tipo. **Senza foto**: scegli **Televisore**, **Amplificatore**, **Climatizzatore**, **Impianto stereo** o **Personalizzato**. Premi **Crea e posiziona i tasti**, poi seleziona un tasto o aggiungilo con **+ Tasto**. I modelli propongono i pulsanti; i codici vanno appresi dal telecomando originale. Passa al punto 3 della guida, **Impara e prova il primo tasto**.
   **Con fotografia**: scegli **Galleria**, **Fotocamera** o **Link**. Per un link usa l'indirizzo HTTPS pubblico dell'immagine, non la pagina che la contiene. Sono supportati JPEG, PNG, WebP, HEIC e AVIF fino a 16 MB e 50 megapixel. Una foto frontale, ritagliata vicino ai bordi del telecomando, rende più facile toccare i tasti.
3. Premi **Crea e posiziona i tasti**. La foto viene copiata nell'app.
4. Premi **+ Tasto**, poi tocca la foto oppure trascina per disegnare un riquadro. Spostalo dal centro e ridimensionalo dagli angoli. Usa `+` e `−` per lo zoom, la percentuale per adattare di nuovo l'immagine.
5. Tocca il pulsante con i cursori accanto al tasto selezionato per impostare nome, forma, colore, opacità, etichetta visibile e ripetizione. Con **Duplica** crei un'area delle stesse dimensioni senza copiare il comando IR.

### Vista Comandi

I tasti di **Foto** e **Comandi** sono gli stessi. Su un telecomando fotografico aggiungi i tasti sulla foto e poi disponili nella vista Comandi. Un telecomando virtuale ha solo la vista Comandi. I tasti senza codice hanno il bordo tratteggiato.

- Quando la foto ha tasti troppo piccoli, **Usa Comandi** ti propone la vista con i pulsanti grandi. Puoi anche restare sulla foto e ingrandirla con due dita o con **+**.
- In **Modifica → Comandi**, tocca un tasto e poi i cursori accanto al nome. In **Tasto** puoi scegliere un nome breve, in **Comandi** l’icona e il gruppo, ad esempio **Volume**, **Sorgenti** o **Riproduzione**. Se lasci il gruppo vuoto, l’app prova a riconoscerlo dal nome del tasto.
- Ogni gruppo ha tre colonne. Imposta la colonna iniziale, la larghezza e l’altezza o lascia che i pulsanti si dispongano automaticamente. I gruppi seguono l’ordine del loro primo tasto. Sposta un tasto trascinando i sei puntini su un altro, anche di un altro gruppo, oppure usa **Ordine del tasto**. L’ordine vale anche per l’apprendimento sequenziale.
- In uso puoi toccare il titolo del gruppo per chiuderlo o riaprirlo. Un gruppo con Su, Giù, Sinistra, Destra e OK in disposizione standard mostra un pad circolare. Tocca il nome del telecomando in alto per passare a un altro della stessa stanza o disattiva il filtro per vederli tutti.
- L’occhio nell’editor apre **Anteprima** in simulazione: i tocchi non inviano comandi. Attiva **Prova reale** per trasmettere dai tasti programmati. Con **Fine anteprima** torni alla modifica. Ogni nuova anteprima riparte in simulazione. Premi **Salva** per confermare.

### Strumenti dell’editor

L’icona con quattro quadrati accanto a **+ Tasto** apre gli strumenti.

- **Ritaglia, ruota o sostituisci foto:** trascina il rettangolo di ritaglio sull’anteprima. Le linee verdi indicano le aree da mantenere. La rotazione e il ritaglio trasformano anche le coordinate dei tasti. Sostituendo la foto le aree mantengono le stesse proporzioni: ricontrollale prima di salvare.
- **Rileva tasti · sperimentale:** l’analisi nel browser cerca contorni in contrasto con lo sfondo. Funziona meglio su una foto frontale, nitida e ben illuminata. Regola la sensibilità, poi tocca le proposte per escludere o reincludere riquadri. **Aggiungi** inserisce le aree selezionate accanto a quelle già disegnate. Correggile nell’editor e assegna nomi e codici. Puoi annullare l’intera aggiunta con una sola freccia.
- **Crea griglia di tasti:** scegli righe e colonne, premi **Disegna sulla foto** e trascina sull’intera zona da coprire. Per tasti piccoli aumenta prima lo zoom. Massimo 250 tasti per telecomando.
- **Posizionamento:** usa due dita per lo zoom, trascina una zona libera per spostare la foto ingrandita. Quando selezioni un tasto piccolo l’editor lo ingrandisce automaticamente; puoi disattivare la funzione in **Interfaccia**. Durante il posizionamento vedi una lente e guide per agganciare i centri dei tasti. Disabilita l’allineamento o tieni premuto Alt per spostare liberamente. I riquadri sovrapposti sono evidenziati in arancione. In **Opzioni tasto → Foto** puoi impostare le percentuali esatte e bloccare l’area. Le frecce nella scheda e sulla tastiera spostano l’area dello 0,1% della foto; con Maiusc e le frecce della tastiera lo spostamento è dell’1%.
- **Selezione multipla e allineamento:** seleziona i tasti da bloccare, sbloccare o distribuire in riga o colonna. Con **Copia stile** nelle opzioni di un tasto puoi applicare lo stesso aspetto agli altri, singolarmente o in gruppo. I codici restano indipendenti.
- Le frecce in alto annullano e ripristinano fino a 30 modifiche mantenendo lo zoom. Sono disponibili anche Ctrl/Cmd+Z e Ctrl/Cmd+Maiusc+Z.
- La bozza viene salvata in questo browser (IndexedDB). Uscendo con la freccia puoi scegliere **Conserva bozza**. Riapri **Modifica** nello stesso browser per riprenderla. **Più tardi** rimanda la scelta, **Scarta** elimina la bozza. **Salva** condivide le modifiche con gli altri utenti.
- Se nel frattempo è cambiato il telecomando, anche solo un preferito, **Crea copia** recupera i tasti e le modifiche della bozza in un telecomando indipendente, con preferiti e pubblicazioni disattivati. Usa la foto della bozza se modificata, altrimenti quella salvata attualmente. Controlla il posizionamento. L’originale e i riferimenti di attività e macro restano intatti.

## 3. Impara e prova il primo tasto

Per la prima prova scegli un tasto con un effetto facile da osservare, ad esempio **Volume +**.

1. Seleziona il riquadro e premi **Apprendi**. Attendi che l'app chieda di premere il tasto.
2. Entro 20 secondi punta il telecomando originale verso il ricevitore OpenBeken e premi brevemente **Volume +** una sola volta. L'app ignora i messaggi già conservati dal broker. Con `IR` ignora le ripetizioni; con `IR_Proxy` raggruppa le trame ravvicinate della pressione e mostra, per esempio, **RAW · 3 trame · 38 kHz**.
3. Verifica il nome, punta il trasmettitore OpenBeken verso il televisore e premi **Prova**. L'invio MQTT non conferma che il televisore abbia ricevuto il segnale: controlla l'effetto sul televisore.
4. Scegli **Usa codice** oppure **Riprova**. Ripeti per gli altri tasti e premi **Salva** in alto. Le modifiche ai tasti restano provvisorie fino a **Salva**.
5. Tocca il tasto sulla foto. Per impostazione predefinita i riquadri sono invisibili. Il pulsante con l'occhio li rende visibili: verde per i tasti programmati, tratteggio per quelli da programmare.

L'opzione **Ripeti tenendo premuto** funziona in Foto, Comandi, Attività, Preferiti e Universale. La ripetizione si ferma al rilascio o se sposti il dito fuori dal tasto. È utile per volume o canali. Non tutti i protocolli gestiscono la ripetizione allo stesso modo.

**Conferma prima dell’invio dall’interfaccia** disattiva la pressione prolungata e chiede conferma per il tasto o per la macro che lo contiene. Vale per i comandi avviati dall’interfaccia dell’app. I pulsanti MQTT e le automazioni di Home Assistant funzionano in autonomia.

### Verifica e regolazione

- In **Apprendi**, seleziona **Confronta 3 pressioni**. Premi brevemente, rilascia e aspetta la richiesta successiva. Sono tre pressioni fisiche, ciascuna delle quali può produrre più trame. Con tre registrazioni RAW coerenti l’app usa la mediana delle durate corrispondenti. Con due compatibili propone una delle due e segnala lo scarto. Se tutte differiscono, richiede una nuova acquisizione.
- La qualità misura la coerenza tra registrazioni. Le pause tra trame sono stimate e non determinano da sole se due codici coincidono. Un avviso segnala fino a tre tasti simili già presenti in libreria. La verifica effettiva si fa con **Prova**.
- **Pause e ripetizioni** è disponibile prima di provare il segnale e in **Opzioni tasto → Segnale** dopo l’apprendimento. Le ripetizioni aggiuntive vanno da 0 a 4. Per il RAW l’app aggiunge copie dell’intera pressione registrata nel medesimo messaggio. Con pausa vuota conserva gli intervalli stimati e usa 40 ms tra copie aggiuntive. Una pausa esplicita da 8 a 200 ms sostituisce le pause tra trame e tra copie. Svuota il campo e imposta zero ripetizioni per tornare alla registrazione originale. Con `IRSend` le ripetizioni sono delegate al protocollo.
- **Apprendi i tasti in sequenza** dagli strumenti parte dal primo tasto vuoto. Dopo **Usa codice** passa al successivo. Puoi deselezionare l’avanzamento o chiudere la finestra in qualsiasi momento. Alla fine premi **Salva**.

## 4. Universale, preferiti e macro

**Universale** raccoglie i tasti programmati. Cerca per parole in qualsiasi ordine, ad esempio «Volume + Soggiorno», poi tocca il nome per inviare il comando. La stella aggiunge o rimuove subito un preferito. Trovi i preferiti nella libreria, nella barra inferiore, nelle attività e a schermo intero.

Con **Nuova macro** assegna un nome, scegli il primo comando e aggiungi i successivi anche da altri telecomandi. Per esempio: accensione TV → attesa 2 s → selezione HDMI → luce soffusa. Trascina i sei puntini o usa la freccia per riordinare i passi. Ogni attesa precede il passo successivo. Sono consentiti fino a 30 passi, 10 secondi per attesa e 30 secondi complessivi di attese.

Per ogni passo, **Scegli tasto** apre una ricerca con filtri per stanza e telecomando. **Simula senza inviare** mostra la sequenza locale con le attese, lasciando almeno 0,85 s per leggere ogni passo. Non trasmette a MQTT.

Tocca la macro salvata per eseguirla e segui la barra di avanzamento. L’app controlla prima tutti i dispositivi e rispetta il tempo minimo fra invii sullo stesso dispositivo. L’esecuzione prosegue anche chiudendo la pagina. **Interrompi** rimane disponibile cambiando schermata e annulla i passi ancora da inviare. È possibile eseguire una macro alla volta. Se un tasto serve a una macro, modifica la macro prima di eliminarlo.

Se un altro dispositivo ha aggiornato il telecomando, l’attività o la macro, l’app annulla l’invio dalla pagina non aggiornata. Controlla la nuova disposizione prima di premere di nuovo. Nell’editor conserva la bozza e riapri il telecomando per gestire un conflitto.

## 5. Pulsanti di Home Assistant

1. Verifica che l’integrazione **MQTT** di Home Assistant usi lo stesso broker dell’app, con Discovery attivo sul prefisso predefinito `homeassistant`.
2. Nelle opzioni di un tasto programmato seleziona **Crea pulsante in Home Assistant → Applica → Salva**. Per l’intero telecomando usa **Strumenti → Pulsanti Home Assistant → Abilita tutti → Salva**. L’opzione è disponibile anche per le macro.
3. In **Impostazioni → Dispositivi e servizi → MQTT** cerca il nome del telecomando o **OpenBeken IR · Macro**. Usa le entità `button` in una plancia, in uno script o in un’automazione con l’azione **Pulsante: premi** (`button.press`). L’app deve essere avviata.

Disattivando l’opzione e salvando, l’app rimuove l’annuncio. Dopo una disconnessione sincronizza le modifiche alla riconnessione. Le entità hanno identificativi stabili e rappresentano pressioni, non lo stato della luce o del televisore. I duplicati e le copie importate iniziano con la pubblicazione disabilitata.

Per un broker con permessi personalizzati: l’app legge `homeassistant/status` e `obkir_<installazione>/press/+`, scrive `homeassistant/button/obkir_<installazione>/+/config` e `obkir_<installazione>/status`. Configurazioni e disponibilità usano `retain`, i comandi IR no.

## 6. Gestione, condivisione e backup

- Usa **Modifica** (matita) per tornare all'editor e tocca il nome in alto per rinominare il telecomando, assegnare un nome breve, stanza, categoria, icona o cambiare il dispositivo IR. Premi **Applica → Salva**.
- La libreria permette di cercare, filtrare, passare dalla griglia all’elenco e ordinare per nome, stanza o utilizzo recente. Trascina i sei puntini per l’ordine manuale. Dal menu `…` puoi fissare in alto, spostare, modificare, duplicare o eliminare il telecomando. Un duplicato include anche i codici.
- La tavolozza in alto apre **Interfaccia**. Scegli tema, colore, vibrazione, ordine delle sezioni e apertura dell’ultimo telecomando all’avvio. **Mostra solo i tasti programmati in uso** nasconde i comandi vuoti e le loro aree sulla foto; l’immagine originale rimane intatta e l’editor continua a mostrare tutti i tasti. Le frecce dei titoli chiudono e riaprono le sezioni. Su desktop la barra laterale permette di cambiare telecomando e usare i preferiti.
- **Semplificata** nasconde gli strumenti di modifica. **Tablet a parete** ingrandisce i comandi e richiede al browser di tenere attivo lo schermo. Per tornare alla modalità completa apri la tavolozza dalla libreria. Schermo attivo, schermo intero e vibrazione dipendono dal dispositivo e dai permessi del browser. Tema, modalità, ordinamento, puntine e ultime viste sono locali al browser, esclusi dagli ZIP.
- Prima di rimuovere un dispositivo da **Gestisci**, assegna i relativi telecomandi a un altro dispositivo.
- I telecomandi sono condivisi fra gli utenti che accedono all'app tramite Home Assistant. Solo una sessione alla volta può apprendere sullo stesso ricevitore.
- Foto, layout e codici sono in `/data/remotes.sqlite`, nei dati persistenti dell'app. Includi l'app nei backup di Home Assistant.
- **⋯ → Esporta e condividi** crea un file ZIP con la foto, i tasti, le impostazioni di invio e i codici del telecomando. Puoi inviare il file a un altro utente. In **Archivio** scegli il dispositivo di destinazione e **Aggiungi da file ZIP**: viene creata una nuova copia senza macro, preferiti o pubblicazioni attive.
- **Archivio → Scarica backup** comprende tutti i telecomandi salvati, dispositivi, preferiti, macro, attività e scelte di pubblicazione. Le credenziali MQTT e le bozze del browser sono escluse. Su un’altra installazione configura il broker separatamente. I backup precedenti alla 0.5.0 vengono ripristinati con l’elenco delle attività vuoto.
- **Ripristina backup completo** sostituisce la libreria dopo conferma. Scarica prima una copia della libreria corrente se vuoi conservarla. L’app verifica l’archivio e le relazioni fra macro e tasti prima di sostituire i dati in un’unica transazione. Usa il file originale senza ricomprimerlo (massimo 128 MB).

## Diagnosi

**MQTT → Diagnostica e attività recenti** mostra versione, connessione e fino a 20 attività dall’avvio dell’app. Il riepilogo è conservato in memoria senza codici IR. Premi **Aggiorna** per rileggerlo.

**Monitor IR:** nella libreria apri **Monitor IR** e scegli il dispositivo. Premi un tasto sul telecomando per vedere gli eventi RX o scegli un comando salvato e premi **Prova** per vedere il TX. Ogni messaggio RAW in ingresso è una singola trama; espandi le durate per vedere il grafico di impulsi e pause e i valori in microsecondi. Un TX conferma la pubblicazione MQTT, non la ricezione fisica. Il monitor conserva gli ultimi 60 eventi solo mentre è aperto.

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
