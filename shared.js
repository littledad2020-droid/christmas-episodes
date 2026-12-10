/* ======================================================================
   shared.js - the shared list
   ----------------------------------------------------------------------
   There is ONE list: episodes.csv in the GitHub project named below.
   - Reading: every device fetches it from GitHub when the page opens, when
     you come back to the tab, and every few minutes. No key needed.
   - Changing: needs a GitHub key, typed in once per device and kept in that
     browser only. It is never written into these files.
   - Each change is stored as a small instruction ("remove X", "move Y").
     When saving, the newest list is fetched, the instructions are applied
     to it, and it is written back. So two devices can edit at the same time
     without wiping out each other's changes.
   - After each save, the Stremio row (catalog.js) is rewritten to match.

   episodes.csv columns (found by name, any order):
     Position, Const, Title, Show, Year, Title Type,
     ShowConst                      IMDb id of the SHOW (needed for links)
     Season, Episode                IMDb's numbering
     StremioSeason, StremioEpisode  Stremio's numbering (used for links;
                                    falls back to Season/Episode if blank;
                                    season 0 means "Specials")
     Image                          optional picture URL to use instead
     Seen                           "yes" once it has been ticked
   ====================================================================== */
const REPO = 'littledad2020-droid/christmas-episodes';
const BRANCH = 'main';
const CSV_FILE = 'episodes.csv';
const API = `https://api.github.com/repos/${REPO}`;

/* ---------- Small helpers ---------- */
const $ = id => document.getElementById(id);
const wait = ms => new Promise(done => setTimeout(done, ms));
// Everything from outside is escaped before it goes into HTML
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
// Per-browser storage (safe if the browser blocks it)
const load = (k, d) => { try { return JSON.parse(localStorage.getItem('xmas-' + k)) ?? d } catch { return d } };
const save = (k, v) => { try { localStorage.setItem('xmas-' + k, JSON.stringify(v)) } catch {} };

/* ---------- State ---------- */
let key = load('key', '');               // the GitHub key for this device, if any
let ops = load('ops', []);               // changes made here that aren't saved to GitHub yet
let table = { head: [], rows: [] };      // the list as currently shown
let lastText = null;                     // the last list text received, to skip needless redraws
let saving = false, saveTimer = 0, lastSave = 0;
let catalogStale = false;               // the Stremio row (catalog.js) still needs rewriting
// Ticks and removals from before the list was shared. They only exist in this browser.
let oldSeen = new Set(load('seen', [])), oldRemoved = new Set(load('removed', []));

/* ---------- CSV in and out: handles quotes, commas in titles, CRLF and BOM ---------- */
function parseCSV(text) {
  const rows = []; let row = [], cell = '', quoted = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ }  // "" is an escaped quote
      else if (c === '"') quoted = false;
      else cell += c;
    }
    else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = '' }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  const head = (rows.shift() || []).map(h => h.trim());
  if (!head.includes('Const')) throw Error('The list file is missing its "Const" column.');
  return { head, rows: rows.filter(r => r.some(c => c.trim()))
    .map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()]))).filter(r => r.Const) };
}
const toCSV = t => [t.head, ...t.rows.map(r => t.head.map(h => r[h] ?? ''))]
  .map(r => r.map(c => /[",\r\n]/.test(c) ? `"${String(c).replace(/"/g, '""')}"` : c).join(',')).join('\n') + '\n';
// GitHub sends and receives file contents as base64
const to64 = s => btoa(Array.from(new TextEncoder().encode(s), b => String.fromCharCode(b)).join(''));
const from64 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0)));

/* ---------- Changes ---------- */
const spot = r => r.ShowConst ? [r.ShowConst, r.StremioSeason || r.Season, r.StremioEpisode || r.Episode].join(':') : r.Const;
const same = (a, b) => a.Const === b.Const || spot(a) === spot(b);   // same episode, even if its id was written differently
const byPosition = (a, b) => (+a.Position || 1e9) - (+b.Position || 1e9);
function applyOp(t, op) {
  if (op.do === 'remove') t.rows = t.rows.filter(r => r.Const !== op.id);
  if (op.do === 'seen') {
    if (!t.head.includes('Seen')) t.head.push('Seen');
    const r = t.rows.find(r => r.Const === op.id); if (r) r.Seen = op.on ? 'yes' : '';
  }
  if (op.do === 'add' && !t.rows.some(r => same(r, op.row))) {
    for (const h of Object.keys(op.row)) if (!t.head.includes(h)) t.head.push(h);
    // new episodes go to the end; an undone removal goes back to its old position
    t.rows.push({ ...op.row, Position: op.row.Position || String(Math.max(0, ...t.rows.map(r => +r.Position || 0)) + 1) });
    t.rows.sort(byPosition);
  }
  if (op.do === 'move') {              // put one entry right before or after another, then number everything 1, 2, 3...
    t.rows.sort(byPosition);
    const row = t.rows.find(r => r.Const === op.id), to = t.rows.find(r => r.Const === op.to);
    if (!row || !to || row === to) return;   // one of them was removed on another device in the meantime
    t.rows.splice(t.rows.indexOf(row), 1);
    t.rows.splice(t.rows.indexOf(to) + (op.after ? 1 : 0), 0, row);
    if (!t.head.includes('Position')) t.head.unshift('Position');
    t.rows.forEach((r, i) => { r.Position = String(i + 1) });
  }
}
// Every edit goes through here: show it at once, then save it a moment later
function change(...list) {
  needKey(() => {
    for (const op of list) { ops.push(op); applyOp(table, op) }
    save('ops', ops); render(); status('Saving…');
    clearTimeout(saveTimer); saveTimer = setTimeout(flush, 1200);   // groups quick edits into one save
  });
}

/* ---------- Talking to GitHub ---------- */
const gh = (path, opts = {}, withKey = key) => fetch(API + path, { cache: 'no-store', ...opts, headers: {
  Accept: 'application/vnd.github+json', ...(withKey ? { Authorization: 'Bearer ' + withKey } : {}), ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } });

async function readShared() {
  let r = null;
  const ask = () => gh(`/contents/${CSV_FILE}?ref=${BRANCH}`).catch(() => null);
  r = await ask();
  if (r?.status === 401 && key) { forgetKey(); r = await ask() }       // key expired or deleted: carry on read-only
  if (r?.ok) { const j = await r.json(); return { text: from64(j.content), sha: j.sha } }
  // GitHub busy or out of reach: use the website's own copy, which can be a few minutes behind
  const w = await fetch(CSV_FILE, { cache: 'no-store' });
  if (!w.ok) throw Error(`The list couldn't be read (${w.status}).`);
  return { text: await w.text(), sha: '' };
}

async function flush() {
  clearTimeout(saveTimer);
  if (saving || (!ops.length && !catalogStale) || !key) return;
  saving = true; status('Saving…');
  try {
    let tries = 0;
    while (ops.length) {
      const batch = ops.slice(), now = await readShared();
      if (!key) throw Error('The key for this device has stopped working. Turn on "Edit list" to enter a new one.');
      if (!now.sha) throw Error("GitHub can't be reached right now.");
      const t = parseCSV(now.text); batch.forEach(op => applyOp(t, op));
      const text = toCSV(t);
      if (text !== now.text) {
        const r = await gh(`/contents/${CSV_FILE}`, { method: 'PUT', body: JSON.stringify({ message: 'Update the list from the page', content: to64(text), sha: now.sha, branch: BRANCH }) });
        // 409: another device saved in between. Fetch the newest list and apply our changes to that.
        if (r.status === 409 && ++tries < 6) { await wait(600 * tries); continue }
        if (!r.ok) throw Error(r.status === 403 || r.status === 404 ? "This device's key isn't allowed to change the list." : `GitHub answered with error ${r.status}.`);
      }
      tries = 0; ops.splice(0, batch.length); save('ops', ops); lastText = text;
      if (!ops.length) table = t;
    }
    lastSave = Date.now(); render();
    // Then the Stremio row. The list itself is already safe at this point.
    catalogStale = true; status('Saved. Updating the Stremio row…');
    try { await syncCatalog(table); catalogStale = false }
    catch (e) { return status(`The list is saved, but the Stremio row didn't update. ${e instanceof TypeError ? 'You seem to be offline.' : e.message}`, true) }
    status('Saved. Every device and the Stremio row now have this list.');
  } catch (e) {
    status(`Not saved yet. ${e instanceof TypeError ? 'You seem to be offline.' : e.message}`, true);
  } finally { saving = false }
}

// Rewrite the Stremio row file if it doesn't match the list (see catalog.js)
async function syncCatalog(t) {
  for (let tries = 0; tries < 4; tries++) {
    const want = catalogText(t), r = await gh(`/contents/${CATALOG_FILE}?ref=${BRANCH}`);
    let sha;
    if (r.ok) { const j = await r.json(); if (from64(j.content) === want) return; sha = j.sha }
    else if (r.status !== 404) throw Error(`GitHub answered with error ${r.status}.`);
    const w = await gh(`/contents/${CATALOG_FILE}`, { method: 'PUT', body: JSON.stringify({ message: 'Update the Stremio row from the page', content: to64(want), sha, branch: BRANCH }) });
    if (w.ok) return;
    if (w.status !== 409) throw Error(`GitHub answered with error ${w.status}.`);
    await wait(700 * (tries + 1));      // someone else wrote it in between: read it again
  }
  throw Error('GitHub kept refusing the change.');
}

// Fetch the newest list. Unsaved changes made here are kept on top of it.
async function refresh() {
  if (saving || Date.now() - lastSave < 15000) return;   // GitHub can lag a few seconds behind a save
  if (ops.length && key) return flush();
  try {
    const now = await readShared();
    if (saving || now.text === lastText) return;
    const t = parseCSV(now.text); ops.forEach(op => applyOp(t, op));
    const first = lastText === null;
    table = t; lastText = now.text; render(); $('fail').hidden = true;
    if (!first) status('The list was updated from another device.');
    // On opening, quietly bring the Stremio row up to date (for titles Claude added in the meantime)
    else if (key) syncCatalog(table).catch(() => { catalogStale = true });
  } catch (e) {
    if (lastText === null) { $('count').textContent = "The list didn't load."; $('why').textContent = e.message; $('fail').hidden = false }
  }
}

let statusTimer = 0;
function status(text, retry) {
  clearTimeout(statusTimer);
  if (text && !retry && text !== 'Saving…') statusTimer = setTimeout(() => status(''), 7000);   // good news fades away by itself
  $('sync').hidden = !text; $('synctext').textContent = text; $('retry').hidden = !retry;
}

/* ---------- The key ---------- */
let afterKey = null, onKeyCancel = null;
function needKey(then, cancelled) {     // run "then" now if this device can edit, or after the key is entered
  if (key) return then();
  afterKey = then; onKeyCancel = cancelled; $('keyerror').textContent = ''; $('keybox').showModal();
}
function forgetKey() { key = ''; save('key', ''); showLock() }
function showLock() { $('lockbox').hidden = !key }
$('keyform').addEventListener('submit', async e => {
  e.preventDefault();
  const k = $('keyinput').value.trim(); if (!k) return;
  $('unlock').disabled = true; $('keyerror').textContent = 'Checking…';
  let r = null;
  // Harmless write test: stores a loose scrap of text that isn't part of any file
  try { r = await gh('/git/blobs', { method: 'POST', body: JSON.stringify({ content: 'key check', encoding: 'utf-8' }) }, k) } catch {}
  $('unlock').disabled = false;
  if (r?.ok) {
    key = k; save('key', k); $('keyinput').value = ''; const go = afterKey; afterKey = onKeyCancel = null;
    $('keybox').close(); showLock(); go?.(); if (ops.length) flush();
  } else $('keyerror').textContent = !r ? "GitHub can't be reached. Check your connection and try again."
    : r.status === 401 ? "GitHub doesn't recognise that key. Copy the whole thing and try again."
    : 'That key can read but not save. When making it, choose the christmas-episodes project and keep "Contents: Read and write".';
});
$('keycancel').addEventListener('click', () => $('keybox').close());
$('keybox').addEventListener('close', () => { onKeyCancel?.(); afterKey = onKeyCancel = null });
$('lock').addEventListener('click', () => { forgetKey(); $('edit').checked = false; document.body.classList.remove('editing'); status('Editing is locked on this device.') });
$('retry').addEventListener('click', () => key ? flush() : needKey(flush));
