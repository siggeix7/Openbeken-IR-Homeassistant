# Changelog

## 0.5.0

- **Attività:** combina i tasti programmati di più telecomandi con i modelli Cinema, Musica e Personalizzato. Scegli stanza, comandi e macro di avvio facoltativa. Le attività sono condivise e incluse nel backup completo.
- **Navigazione:** barra con accesso rapido a libreria, attività, preferiti e macro. Tocca il titolo per cambiare telecomando nella stessa stanza. Pad direzionale, volume accessibile durante lo scorrimento, gruppi richiudibili e filtro per i soli tasti programmati.
- **Editor:** schede per le proprietà, zoom automatico facoltativo sui tasti piccoli, frecce di precisione, uscita con bozza e recupero dei conflitti come copia separata. L’anteprima ora simula i tocchi finché non attivi **Prova reale**.
- **Ricerca e macro:** ricerca per parole in qualsiasi ordine, comandi identificati anche per stanza e dispositivo, selettore filtrabile, simulazione senza invii, avanzamento e **Interrompi** disponibili anche nei telecomandi e nelle finestre di dialogo.
- **Correzioni:** blocco degli invii da schermate non aggiornate, gestione dei nomi lunghi in orizzontale, navigazione da tastiera e messaggi in modalità semplificata.
- **Aggiornamento:** riapri la pagina sui dispositivi dopo l’aggiornamento. Foto, telecomandi, tasti, codici, macro, dispositivi e pubblicazioni vengono conservati. Compatibile con i backup ZIP precedenti.

## 0.4.0

- **Foto e Comandi:** passa dalla fotografia ai pulsanti grandi con gruppi, icone, nomi brevi, colori, ordine e dimensioni personalizzabili. Su desktop puoi cambiare telecomando e usare i preferiti dalla barra laterale.
- **Telecomandi senza foto:** nuovi modelli per televisore, amplificatore, climatizzatore e impianto stereo, più un modello vuoto.
- **Libreria:** ricerca, filtri per stanza e categoria, elenco o griglia, stato del dispositivo, puntine, ordinamento manuale o per utilizzo recente, sezioni richiudibili e riordinabili. All’apertura si scaricano solo i codici dei preferiti.
- **Personalizzazione:** tema automatico, chiaro o scuro, colore, vibrazione, riapertura dell’ultimo telecomando, modalità semplificata e tablet a parete.
- **Editor:** zoom a due dita, trascinamento, lente, guide magnetiche, coordinate precise, selezione multipla, blocco delle aree, copia stile, avvisi sulle sovrapposizioni e anteprima. Rilevamento sperimentale dei tasti nel browser con conferma delle aree proposte.
- **Uso e diagnosi:** pressione prolungata anche in Universale e Preferiti, conferma facoltativa degli invii dall’interfaccia, riordino per trascinamento e avanzamento delle macro, grafico RAW e attività recenti.
- **Correzioni:** «Più tardi» conserva la bozza, annulla/ripristina mantiene lo zoom, gli strumenti restano accessibili a schermo intero, la libreria conserva lo scorrimento e i dettagli del monitor rimangono aperti.
- **Aggiornamento:** conserva telecomandi, foto, codici, dispositivi, macro e pubblicazioni esistenti. Puoi ripristinare i backup ZIP della 0.3.0.

## 0.3.0

- **Apprendimento:** confronto facoltativo di tre pressioni con indicatore di coerenza, riconoscimento di codici simili, apprendimento sequenziale, regolazione delle pause RAW e delle ripetizioni. Il monitor IR mostra ricezione e invio MQTT in tempo reale.
- **Home Assistant:** pubblicazione facoltativa dei tasti e delle macro come entità `button` tramite MQTT Discovery. Puoi usarle nelle plance, negli script e nelle automazioni.
- **Editor:** ritaglio, rotazione e sostituzione foto, griglie, allineamento e distribuzione dei tasti, colori, etichette, annulla/ripristina e bozze automatiche nel browser.
- **Uso quotidiano:** telecomando universale con ricerca, preferiti e macro interrompibili con attese e comandi di più telecomandi.
- **Archivio:** esportazione e importazione di singoli telecomandi, backup e ripristino della libreria da ZIP.
- **Aggiornamento da 0.1.0/0.2.0:** assegnazione automatica di identificativi stabili ai tasti. Foto, associazioni, codici e opzioni MQTT esistenti sono conservati. La pubblicazione delle entità si attiva dall’editor.

## 0.2.0

- Apprendimento e invio degli impulsi RAW a 38 kHz tramite `IR_Proxy`, anche quando il driver `IR` non riconosce il telecomando.
- L'app raggruppa le trame di una pressione, mostra quante ne ha ricevute e le invia con un solo messaggio MQTT. Le pause fra trame sono stimate dai tempi di arrivo.
- Il messaggio di mancata ricezione indica i topic da verificare. Le sequenze troppo lunghe per il dispositivo vengono segnalate prima del salvataggio.
- Foto, tasti e codici `IRSend` esistenti restano disponibili. Se passi da `IR` a `IR_Proxy`, riapprendi i tasti che vuoi usare in RAW.

## 0.1.0

- Prima versione installabile come App tramite il repository di Home Assistant.
- Editor fotografico per smartphone e desktop con aree cliccabili, zoom e modalità a schermo intero.
- Apprendimento, prova e invio dei comandi IR di OpenBeken via MQTT.
- Supporto per più dispositivi, rilevamento del broker del Supervisor e configurazione di un broker esterno.
- Salvataggio locale dei telecomandi, duplicazione e protezione dai salvataggi concorrenti.
