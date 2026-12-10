# Milestone 14 — Rapporti operativi

Implementazione locale del 29 novembre 2026. Dal dettaglio del progetto aprire **Rapporti operativi**. Gli Admin assegnano gli operatori dalla scheda utente o durante l’invito. Gli operatori accedono ai propri rapporti nei progetti assegnati. I progetti archiviati restano consultabili.

1. Il registro mostra una riga per ogni rapporto con periodo, attività, indicatore, valore, allegati e stato.
2. Scegliere **Nuovo rapporto** e scegliere, se utili, attività, risultato, indicatore e linea del piano finanziario. Tutti e quattro i collegamenti sono indipendenti e facoltativi. Inserire titolo, periodo e breve descrizione. La rilevazione è facoltativa. Per un rapporto numerico inserire numeratore e denominatore.
3. Selezionare uno o più file nel campo **Allegati** (25 MiB per file). Dopo il salvataggio i documenti sono scaricabili dal registro dagli utenti abilitati al progetto.
4. **Salva bozza** permette di riprendere il lavoro. Per Admin e Manager, **Registra e valida** consolida il rapporto e aggiorna il valore corrente nella pagina **Indicatori**. L’autore originale e il validatore sono conservati.
5. **Rettifica rapporto** riprende periodo e attività della registrazione. Il valore precedente continua a contribuire fino alla validazione della rettifica. Entrambe le versioni restano consultabili.

Le rilevazioni sono conservate in `indicator_measurements`. Stato di validazione e periodo provengono dal rapporto. La vista `report_indicator_totals` calcola somma, media, ultimo valore o rapporto delle somme secondo la definizione dell’indicatore. Se mancano osservazioni validate, la pagina mostra «Nessun dato». Baseline e target restano riferimenti distinti dal valore corrente.

La migration e il test SQL sono versionabili rispettivamente in `supabase/migrations/20261129120000_operational_reports.sql` e `supabase/tests/operational_reports.sql`. Eseguire il test dopo tutte le migration in un database isolato con la fixture Auth di `supabase/tests/bootstrap.sql`.

Collaudo locale: migration da zero su PostgreSQL isolato, test SQL di permessi, rettifica e rapporto delle somme, typecheck, lint, build, 36 test unitari e quattro regressioni browser della pagina Indicatori superati. Nel browser con autenticazione locale reale, il rapporto misto di esempio è passato da bozza a validato. La rettifica ha aggiornato il valore corrente da 12 a 11.

La revisione del registro aggiunge la migration `20261129140000_report_evidence.sql`. Gli allegati vengono caricati in blocchi, associati al rapporto nella transazione di salvataggio e scaricati con verifica di accesso al progetto. Il collaudo ha verificato due allegati, il confronto byte per byte del download, la rettifica senza valori, la conservazione degli allegati e il diniego di lettura per un utente esterno al progetto.


### Revisione dei rapporti degli operatori

L’operatore salva una bozza oppure sceglie **Invia al Manager**. Il rapporto inviato compare nella sezione **In attesa di approvazione** dei Manager assegnati al progetto. Serve almeno un Manager attivo distinto dall’autore. I dati inviati restano bloccati durante la revisione. Il Manager può **Approvare il rapporto** o **Restituirlo in bozza** per una correzione. Solo l’approvazione rende effettivi i valori e sostituisce la versione precedente in caso di rettifica. Assegnazione e approvazione sono operazioni distinte: per approvare un invio serve il ruolo Manager su quel progetto, anche per un Admin.

### Collegamenti facoltativi · 10 dicembre 2026

Modifica locale, con migration `20261210120000_optional_report_links.sql` da applicare prima del rilascio. Un evento può essere registrato con titolo, periodo e descrizione, anche in progetti privi di attività. Una rilevazione numerica richiede un indicatore e può essere registrata senza attività.

Il Manager sceglie **Verifica e approva** per completare o rimuovere i collegamenti prima della validazione. Testo, autore, periodo e allegati dell’operatore restano invariati. Per le rettifiche resta vincolata l’attività originaria. I vecchi rapporti multipli conservano la procedura di approvazione precedente.

Le linee disponibili appartengono alla revisione corrente del piano. Per le linee già associate si conserva la versione storica. Il collegamento non crea movimenti contabili. Agli operatori sono esposti solo codice e descrizione, senza importi.
