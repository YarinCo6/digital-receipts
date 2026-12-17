/**
 * Saves receipts from the digital-receipts site into one Google Drive folder.
 *
 * It runs as your own Google account, so the files are yours.
 * Every call must carry the private key that setup() makes, and that key is
 * never written in the repo. Setup steps are in README.md next to this file.
 */

// Paste the id of your receipts folder here (the part of the folder's link after /folders/).
const RECEIPTS_FOLDER_ID = 'PASTE_FOLDER_ID_HERE';

const NAME_RE = /^קבלה_(\d+)\.pdf$/;
const MAX_BYTES = 25 * 1024 * 1024;

/** Run once from the editor: stores the folder id and makes a new private key. */
function setup() {
  if (!RECEIPTS_FOLDER_ID || RECEIPTS_FOLDER_ID === 'PASTE_FOLDER_ID_HERE') {
    throw new Error('Paste the receipts folder id into RECEIPTS_FOLDER_ID first.');
  }
  DriveApp.getFolderById(RECEIPTS_FOLDER_ID); // fails here if the id is wrong
  const key = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperties({
    FOLDER_ID: RECEIPTS_FOLDER_ID,
    SECRET_KEY: key
  });
  Logger.log('Your key (add it to the web app link as ?key=...): ' + key);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function keyOk_(e) {
  const key = PropertiesService.getScriptProperties().getProperty('SECRET_KEY');
  const given = e && e.parameter ? String(e.parameter.key || '') : '';
  if (!key || given.length !== key.length) return false;
  let diff = 0;
  for (let i = 0; i < key.length; i++) diff |= key.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

function folder_() {
  return DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('FOLDER_ID'));
}

function lastNumber_(folder) {
  let max = 0;
  const files = folder.getFiles();
  while (files.hasNext()) {
    const m = NAME_RE.exec(files.next().getName());
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return max;
}

/** GET: the highest receipt number in the folder, so the site continues from it. */
function doGet(e) {
  if (!keyOk_(e)) return json_({ ok: false, error: 'unauthorized' });
  return json_({ ok: true, last: lastNumber_(folder_()) });
}

/** POST {name: "קבלה_N.pdf", pdfBase64}: saves the PDF, never over an existing receipt. */
function doPost(e) {
  if (!keyOk_(e)) return json_({ ok: false, error: 'unauthorized' });

  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'bad_request' });
  }

  const name = String(body.name || '');
  if (!NAME_RE.test(name)) return json_({ ok: false, error: 'bad_name' });

  let bytes;
  try {
    bytes = Utilities.base64Decode(String(body.pdfBase64 || ''));
  } catch (err) {
    return json_({ ok: false, error: 'bad_pdf' });
  }
  if (bytes.length < 5 || bytes.length > MAX_BYTES) return json_({ ok: false, error: 'bad_size' });
  // Every PDF starts with %PDF-
  if (bytes[0] !== 0x25 || bytes[1] !== 0x50 || bytes[2] !== 0x44 || bytes[3] !== 0x46 || bytes[4] !== 0x2d) {
    return json_({ ok: false, error: 'bad_pdf' });
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const folder = folder_();
    if (folder.getFilesByName(name).hasNext()) return json_({ ok: false, error: 'exists' });
    const file = folder.createFile(Utilities.newBlob(bytes, 'application/pdf', name));
    return json_({ ok: true, name: name, id: file.getId() });
  } finally {
    lock.releaseLock();
  }
}
