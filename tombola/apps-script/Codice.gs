/**
 * TOMBOLA MORO – archivio delle cartelle
 * IISS "Aldo Moro – S. Cosmai" Trani
 *
 * Questo script va incollato in un Foglio Google (Estensioni › Apps Script)
 * e pubblicato come "App web". Salva chi ha quali cartelle e le passa al tabellone.
 */

// ⬇⬇⬇ Due codici diversi (sensibili a maiuscole e spazi):
// Codice OPERATORE: per i ragazzi che generano le cartelle (solo crea cartelle + elenco alunni)
const PIN = 'CAMBIAMI';
// Codice AMMINISTRATORE: solo per il prof (tabellone, elenco cartelle, elimina, archivia)
const PIN_ADMIN = 'CAMBIAMI-ADMIN';
// ⬆⬆⬆

// Numero massimo di cartelle per persona (alunno o docente), anche se generate in più volte
const MAX_CARTELLE = 10;

// Azioni permesse con il codice operatore; tutte le altre richiedono il codice amministratore
const AZIONI_OPERATORE = ['alunni', 'crea'];
function autorizzato_(pin, azione) {
  if (PIN_ADMIN && pin === PIN_ADMIN) return true;
  return pin === PIN && AZIONI_OPERATORE.indexOf(azione) >= 0;
}
function erroreCodice_(azione) {
  return { ok: false, errore: AZIONI_OPERATORE.indexOf(azione) >= 0 ? 'Codice operatore errato' : 'Codice amministratore errato' };
}

const FOGLIO = 'Cartelle';
const INTESTAZIONE = ['Data', 'Codice cartella', 'Nome', 'Cognome', 'Classe', 'Indirizzo'];

function foglio_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(FOGLIO);
  if (!sh) {
    sh = ss.insertSheet(FOGLIO, 0);
    sh.appendRow(INTESTAZIONE);
    sh.getRange(1, 1, 1, INTESTAZIONE.length).setFontWeight('bold').setBackground('#002A64').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }
  return sh;
}

function risposta_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function righe_() {
  const sh = foglio_();
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, 6).getValues().map(r => ({
    data: r[0] instanceof Date ? r[0].toISOString() : String(r[0]),
    codice: String(r[1]), nome: String(r[2]), cognome: String(r[3]), classe: String(r[4]), indirizzo: String(r[5])
  }));
}

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.azione === 'prova') return risposta_({ ok: true, messaggio: 'Tombola Moro: script attivo' });
  if (!autorizzato_(p.pin, p.azione)) return risposta_(erroreCodice_(p.azione));
  if (p.azione === 'elenco') return risposta_({ ok: true, cartelle: righe_() });
  if (p.azione === 'alunni') return risposta_({ ok: true, alunni: alunni_() });
  return risposta_({ ok: false, errore: 'Azione sconosciuta' });
}

function doPost(e) {
  let d;
  try { d = JSON.parse(e.postData.contents); } catch (err) { return risposta_({ ok: false, errore: 'Richiesta non valida' }); }
  if (!autorizzato_(d.pin, d.azione)) return risposta_(erroreCodice_(d.azione));

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (d.azione === 'crea') return risposta_(crea_(d));
    if (d.azione === 'archivia') return risposta_(archivia_());
    if (d.azione === 'caricaAlunni') return risposta_(caricaAlunni_(d));
    if (d.azione === 'elimina') return risposta_(elimina_(d));
    if (d.azione === 'pulisciTutto' && d.conferma === 'CANCELLA TUTTO') return risposta_(pulisciTutto_());
    if (d.azione === 'vincite') return risposta_(vincite_(d));
    return risposta_({ ok: false, errore: 'Azione sconosciuta' });
  } finally {
    lock.releaseLock();
  }
}

function pulisci_(s, max) { return String(s || '').replace(/\s+/g, ' ').trim().slice(0, max); }

function crea_(d) {
  const nome = pulisci_(d.nome, 40), cognome = pulisci_(d.cognome, 40);
  const classe = pulisci_(d.classe, 10), indirizzo = pulisci_(d.indirizzo, 10);
  const codici = (d.codici || []).map(String);
  if (!nome || !cognome || !classe || !indirizzo) return { ok: false, errore: 'Dati mancanti' };
  if (codici.length < 1 || codici.length > 10 || !codici.every(c => /^[2-9A-HJKMNP-Z]{6}$/.test(c))) return { ok: false, errore: 'Codici non validi' };

  const esistenti = righe_();
  const chiave = x => [x.nome, x.cognome, x.classe, x.indirizzo].join('|').toLowerCase();
  const io = chiave({ nome, cognome, classe, indirizzo });
  const suoi = esistenti.filter(x => chiave(x) === io);
  // tetto di cartelle per persona (stesso nome, cognome e classe), contando tutte le sessioni
  const persona = x => [x.nome, x.cognome, x.classe].map(t => String(t).trim().toLowerCase().replace(/\s+/g, ' ')).join('|');
  const totale = esistenti.filter(x => persona(x) === persona({ nome, cognome, classe })).length;
  if (suoi.length && !d.forza) return { ok: true, esistente: true, codici: suoi.map(x => x.codice), totale: totale, massimo: MAX_CARTELLE };
  if (totale + codici.length > MAX_CARTELLE) {
    const resto = Math.max(MAX_CARTELLE - totale, 0);
    return { ok: false, limite: true, totale: totale, massimo: MAX_CARTELLE,
      errore: resto ? 'Ha già ' + totale + ' cartelle: ne può avere ancora al massimo ' + resto + ' (limite ' + MAX_CARTELLE + ' a persona).'
                    : 'Ha già ' + totale + ' cartelle: ha raggiunto il limite di ' + MAX_CARTELLE + ' a persona.' };
  }

  const usati = new Set(esistenti.map(x => x.codice));
  if (codici.some(c => usati.has(c)) || new Set(codici).size !== codici.length) return { ok: false, conflitto: true };

  const ora = new Date();
  const sh = foglio_();
  sh.getRange(sh.getLastRow() + 1, 1, codici.length, 6)
    .setValues(codici.map(c => [ora, c, nome, cognome, classe, indirizzo]));
  return { ok: true, codici: codici };
}

// Sposta tutte le cartelle in un foglio d'archivio con la data (per una nuova tombola)
function archivia_() {
  const sh = foglio_();
  const n = sh.getLastRow() - 1;
  if (n < 1) return { ok: true, archiviate: 0 };
  const nome = 'Archivio ' + Utilities.formatDate(new Date(), 'Europe/Rome', 'yyyy-MM-dd HH.mm');
  sh.copyTo(SpreadsheetApp.getActiveSpreadsheet()).setName(nome);
  sh.getRange(2, 1, n, 6).clearContent();
  return { ok: true, archiviate: n };
}

// ===== Elenco alunni (dal registro) per il menu a tendina del generatore =====
const FOGLIO_ALUNNI = 'Alunni';
function foglioAlunni_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(FOGLIO_ALUNNI);
  if (!sh) {
    sh = ss.insertSheet(FOGLIO_ALUNNI);
    sh.appendRow(['Classe', 'Sezione', 'Indirizzo', 'Cognome', 'Nome']);
    sh.getRange(1, 1, 1, 5).setFontWeight('bold').setBackground('#002A64').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }
  return sh;
}
function alunni_() {
  const sh = foglioAlunni_();
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, 5).getValues().map(r => r.map(String));
}
function caricaAlunni_(d) {
  const righe = (d.righe || []).filter(r => Array.isArray(r) && r.length === 5).map(r => r.map(x => pulisci_(x, 60)));
  const sh = foglioAlunni_();
  if (d.svuota) { const n = sh.getLastRow() - 1; if (n > 0) sh.getRange(2, 1, n, 5).clearContent(); }
  if (righe.length) sh.getRange(sh.getLastRow() + 1, 1, righe.length, 5).setValues(righe);
  return { ok: true, caricati: righe.length };
}

// ===== Eliminazione cartelle (es. alunno che non ha pagato) =====
const FOGLIO_ELIMINATE = 'Eliminate';
function elimina_(d) {
  const codici = new Set((d.codici || []).map(String));
  if (!codici.size) return { ok: false, errore: 'Nessuna cartella indicata' };
  const sh = foglio_();
  const n = sh.getLastRow() - 1;
  if (n < 1) return { ok: true, eliminate: 0 };
  const val = sh.getRange(2, 1, n, 6).getValues();
  const tolte = [];
  for (let i = val.length - 1; i >= 0; i--) {
    if (codici.has(String(val[i][1]))) { tolte.push(val[i]); sh.deleteRow(i + 2); }
  }
  if (tolte.length) {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let el = ss.getSheetByName(FOGLIO_ELIMINATE);
    if (!el) {
      el = ss.insertSheet(FOGLIO_ELIMINATE);
      el.appendRow(['Eliminata il'].concat(INTESTAZIONE));
      el.getRange(1, 1, 1, 7).setFontWeight('bold').setBackground('#FE114A').setFontColor('#ffffff');
      el.setFrozenRows(1);
    }
    const ora = new Date();
    el.getRange(el.getLastRow() + 1, 1, tolte.length, 7).setValues(tolte.reverse().map(r => [ora].concat(r)));
  }
  return { ok: true, eliminate: tolte.length };
}
// ===== Elenco delle vincite (inviato dal tabellone a ogni cambiamento) =====
// Il foglio "Vincite" contiene sempre le vincite della partita in corso.
// Quando inizia una nuova partita, quelle della partita precedente vengono copiate
// in un foglio "Vincite <data e ora>" prima di essere sostituite.
const FOGLIO_VINCITE = 'Vincite';
const INT_VINCITE = ['N.', 'Estrazione n.', 'Numero estratto', 'Premio', 'Cosa si vince', 'Nome', 'Cognome', 'Classe', 'Indirizzo', 'Cartella', 'Stato'];
function vincite_(d) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const props = PropertiesService.getScriptProperties();
  const partita = pulisci_(d.partita, 30) || 'senza-codice';
  const righe = (d.righe || []).filter(r => Array.isArray(r) && r.length === 10).slice(0, 3000)
    .map(r => r.map(x => typeof x === 'number' ? x : pulisci_(x, 80)));
  const col = INT_VINCITE.length;
  let sh = ss.getSheetByName(FOGLIO_VINCITE);
  // nuova partita: conservo le vincite della precedente in un foglio a parte
  if (sh && sh.getLastRow() > 1 && props.getProperty('vincite_partita') !== partita) {
    sh.copyTo(ss).setName('Vincite ' + Utilities.formatDate(new Date(), 'Europe/Rome', 'yyyy-MM-dd HH.mm.ss'));
  }
  if (!sh) {
    sh = ss.insertSheet(FOGLIO_VINCITE, 1);
    sh.getRange(1, 1, 1, col).setValues([INT_VINCITE]).setFontWeight('bold').setBackground('#FDB300').setFontColor('#002A64');
    sh.setFrozenRows(1);
  }
  const n = sh.getLastRow() - 1;
  if (n > 0) sh.getRange(2, 1, n, col).clearContent().setFontColor(null).setFontLine(null);
  if (righe.length) {
    sh.getRange(2, 1, righe.length, col).setValues(righe.map((r, i) => [i + 1].concat(r)));
    righe.forEach((r, i) => { if (String(r[9]).indexOf('Annullata') === 0) sh.getRange(i + 2, 1, 1, col).setFontColor('#C0392B').setFontLine('line-through'); });
  }
  sh.getRange(1, col + 2).setValue('Aggiornato il ' + Utilities.formatDate(new Date(), 'Europe/Rome', 'dd/MM/yyyy HH:mm:ss')).setFontStyle('italic');
  props.setProperty('vincite_partita', partita);
  return { ok: true, salvate: righe.length };
}

// Cancella tutte le cartelle (anche dal foglio Eliminate): solo per ripulire le prove
function pulisciTutto_() {
  const sh = foglio_();
  const n = sh.getLastRow() - 1;
  if (n > 0) sh.getRange(2, 1, n, 6).clearContent();
  const el = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(FOGLIO_ELIMINATE);
  if (el && el.getLastRow() > 1) el.getRange(2, 1, el.getLastRow() - 1, 7).clearContent();
  return { ok: true, cancellate: Math.max(n, 0) };
}
