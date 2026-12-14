# Preventivi Padova e Trento
Un Worker dedicato, distinto da `contact-tracker`. I moduli funzionano sulle origini canoniche HTTPS di Padova e Trento. Il mittente è del dominio verificato, le caselle sono quelle già esposte sui siti; quando presente, l'email dell'utente va solo in Reply-To.
 
## Configurazione e attivazione
1. Creare un widget Turnstile per `imbianchinipadova.it` e `imbianchinitrento.it`. Impostare `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` nel Worker dedicato. Nessuna chiave nei repository.
2. In Resend verificare un sottodominio per l'invio, con i record DNS indicati in dashboard; non modificare i record MX della posta esistente. Creare una chiave con solo permesso di invio per quel dominio. Impostare `RESEND_API_KEY` e `FROM_EMAIL` nel Worker. Nessuna chiave nel JavaScript pubblico.
3. Eseguire `node --test worker.test.mjs`, poi distribuire il Worker con `ENABLED=false`. Verificare che il nome pubblico corrisponda ai riferimenti nei due frontend (oppure aggiornare prima gli URL di configurazione). Il Worker rifiuta l'invio finché non è configurato e abilitato.
4. Prima di pubblicare i moduli testare con dati sintetici, destinatario controllato ed ambiente separato; nessun invio di test verso i clienti, nessun accesso al tracker dei siti. Verificare ricezione e Reply-To, non solo il codice HTTP. Verificare anche la comunicazione sull'uso del fornitore email nell'informativa prima dell'attivazione.
5. Abilitare il Worker e pubblicare i due frontend solo dopo il collaudo; non lasciare moduli pubblicati che puntano a un endpoint inattivo.
 
## Statistiche
Nessun cambio a `/stats`, al Worker di statistiche, al database, agli ID dei siti, né agli eventi di telefono, WhatsApp o email esistenti. Dopo l'attivazione, il contatore `form` registra una volta per conferma del modulo, dopo risposta positiva di Resend, solo dai domini pubblici canonici. Le righe precedenti restano tentativi, non preventivi: conservare data e ora dell'attivazione per distinguere i due periodi. I test avvengono fuori dai moduli pubblicati e non devono eseguire il beacon. Resend marca anche le richieste accettate con channel `preventivo_v2` e tag distinti per sito e pagina. Accettazione del provider e consegna effettiva non sono la stessa cosa.
