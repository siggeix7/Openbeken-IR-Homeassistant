# Changelog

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
