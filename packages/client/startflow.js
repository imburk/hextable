// The start flow's two plain needs (issue #556): every page says where it is, and what was filled in is kept as a draft.
// Pure: no page, no global storage unless it is the default argument, so a test can run it. The pages that use it are the lobby (app.js),
// My characters (mycharacters.js) and the build screen when it opens for My characters (buildsheet.js).
//
// Where you are: a trail of names, from the task ("New solo game") to the page ("New character"), shown as "New solo game › Characters › New character".
// The draft: one record per browser under DRAFT_KEY, { v, front, build }. `front` is what the front page holds (name, code, map; the grid and the party keep themselves); `build` is
// one record per character being built ('new' for a new one, the character's id for an edit), each with the sheet's choices as the build screen
// holds them. Storage may be missing, full or throw: nothing here ever throws, and a draft that cannot be read is treated as none.

export const DRAFT_KEY = 'hextable.draft';
export const DRAFT_V = 1;
export const SEP = ' › ';
export const LIMITS = { builds: 6, nameLen: 24, codeLen: 6, bytes: 64 * 1024 };

export const titleOf = (trail) => trail.filter(Boolean).join(SEP);
// The trail one step up, for a Back button's label ("Back to Characters").
export const upOf = (trail) => trail.slice(0, -1);
export const backLabel = (trail) => (trail.length > 1 ? `Back to ${trail[trail.length - 2]}` : 'Back');

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const empty = () => ({ v: DRAFT_V, front: {}, build: {} });

export function loadDraft(storage = globalThis.localStorage) {
  let raw;
  try { raw = storage.getItem(DRAFT_KEY); } catch { return empty(); }
  if (raw == null) return empty();
  let o;
  try { o = JSON.parse(raw); } catch { return empty(); }
  if (!isObj(o) || o.v !== DRAFT_V) return empty();
  const front = {};
  if (isObj(o.front)) {
    if (typeof o.front.name === 'string') front.name = o.front.name.slice(0, LIMITS.nameLen);
    if (typeof o.front.code === 'string') front.code = o.front.code.slice(0, LIMITS.codeLen);
    if (typeof o.front.map === 'string') front.map = o.front.map.slice(0, 60);
  }
  const build = {};
  if (isObj(o.build)) for (const [k, v] of Object.entries(o.build).slice(0, LIMITS.builds)) if (isObj(v) && isObj(v.b) && Number.isFinite(v.at)) build[k] = { at: v.at, b: v.b };
  return { v: DRAFT_V, front, build };
}

// Writes the draft; { ok } says whether the browser kept it. An empty draft removes the key.
export function saveDraft(d, storage = globalThis.localStorage) {
  const none = !Object.keys(d.front).length && !Object.keys(d.build).length;
  try {
    if (none) { storage.removeItem(DRAFT_KEY); return { ok: true }; }
    const text = JSON.stringify(d);
    if (text.length > LIMITS.bytes) return { ok: false };
    storage.setItem(DRAFT_KEY, text); return { ok: true };
  } catch { return { ok: false }; }
}

// The front page's fields: keeps those with something in them, drops the rest.
export function keepFront(d, f) {
  const front = {};
  if (f.name?.trim()) front.name = f.name.slice(0, LIMITS.nameLen);
  if (f.code?.trim()) front.code = f.code.slice(0, LIMITS.codeLen);
  if (f.map) front.map = f.map;
  return { ...d, front };
}
// One character's build draft. `key` is 'new' or a character id; `b` is the build screen's choices (JSON-able); `at` is a time in ms.
export function keepBuild(d, key, b, at = Date.now()) {
  const build = { ...d.build, [key]: { at, b } };
  const keys = Object.keys(build).sort((x, z) => build[z].at - build[x].at).slice(0, LIMITS.builds);
  return { ...d, build: Object.fromEntries(keys.map((k) => [k, build[k]])) };
}
export function dropBuild(d, key) { const build = { ...d.build }; delete build[key]; return { ...d, build }; }
export const hasDraft = (d) => !!Object.keys(d.front).length || !!Object.keys(d.build).length;
// "Saved a minute ago" / "Saved at 14:32", in plain words, for the note on a restored draft.
export function whenLine(at, now = Date.now()) {
  const m = Math.round((now - at) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} hour${h === 1 ? '' : 's'} ago` : `${Math.round(h / 24)} day${Math.round(h / 24) === 1 ? '' : 's'} ago`;
}

// ---------- the page: a bar with a Back button and a title, built by the page that has one ----------
// `make(tag, props, ...kids)` is the page's own element maker (each module has one). Returns { bar, title, back }; `back` is a 44 px button
// whose words are "← Back" or "← Back to <the page above>". Call `show(trail)` to change what it says.
export function startBar(make, { backId, titleId, onBack }) {
  const back = make('button', { type: 'button', class: 'sf-back', id: backId, onclick: onBack });
  const title = make('h2', { class: 'sf-title', id: titleId });
  const bar = make('div', { class: 'sf-bar' }, back, title);
  const show = (trail) => {
    back.textContent = `← ${backLabel(trail)}`;
    back.setAttribute('aria-label', backLabel(trail));
    title.textContent = titleOf(trail);
  };
  return { bar, back, title, show };
}

// ---------- My tables (docs/specs/dm-desks.md, step 3): the start screen's list of the tables a DM's desk holds ----------
// What the table server says in refusals, kept in one place so the page shows plain words and a test can pin them.
export const DESK_WORDS = {
  badKey: 'That desk key is not recognised.',
  notOnDesk: 'That table is not on this desk.',
  notClaimed: 'That table could not be claimed.',
  off: 'DM desks are not available on this server.',
  busy: 'Too many requests. Wait a moment and try again.',
  pairBad: 'That pairing code did not work.',
  pairAsk: 'A pairing code could not be made.',
  notSaved: 'The desk could not be saved. Try again.',
  deviceBad: 'That device could not be removed.',
  notHere: 'That is not available here.',
};
// One line for the list: { code, label, when, live, text }. `lastPlayed` is a time in ms or null (an archived table); `name` may be null too.
export function deskRow(t, now = Date.now()) {
  const code = String(t?.code ?? ''), name = typeof t?.name === 'string' && t.name.trim() ? t.name.trim() : `Table ${code}`;
  const live = t?.online === true;
  const when = live ? 'Live now' : Number.isFinite(t?.lastPlayed) ? `Played ${whenLine(t.lastPlayed, now)}` : 'Saved, not played lately';
  return { code, label: name, when, live, text: `${name}, ${when.toLowerCase()}` };
}
export const deskRows = (tables, now = Date.now()) => (Array.isArray(tables) ? tables : []).filter((t) => t && typeof t.code === 'string').map((t) => deskRow(t, now));
// What the list says when it has no rows. The key is never mentioned.
export const deskNote = (rows) => (rows.length ? '' : 'No tables yet. Host a table and it will be listed here.');
// A refusal in plain words. The server's own sentences are kept; anything else is said generally (a frame's text is never shown raw if it is odd).
export function deskSays(error) {
  const e = String(error ?? '');
  for (const v of Object.values(DESK_WORDS)) if (e === v) return v;
  if (/^Too many requests/i.test(e)) return DESK_WORDS.busy;
  return 'My tables could not be reached. Try again in a moment.';
}
// How the page should treat a refusal: forget the key (the server does not know it), say nothing (no desks here), or just say it.
export const deskRefusal = (error) => (error === DESK_WORDS.badKey ? 'forget' : error === DESK_WORDS.off ? 'silent' : 'say');

// ---------- Devices (dm-desks.md, step 4): a pairing code, the device list, the new device's name ----------
export const PAIR_MINUTES = 5;
// "123456789" -> "123 456 789", for reading aloud across a table.
export const pairCodeText = (code) => { const c = String(code ?? '').replace(/\D/g, '').slice(0, 9); return c.length === 9 ? `${c.slice(0, 3)} ${c.slice(3, 6)} ${c.slice(6)}` : c; };
// What a person typed, as the digits the server wants: spaces and dashes are dropped, nine at most (three that name the code, six that are its secret).
export const cleanPairCode = (s) => String(s ?? '').replace(/\D/g, '').slice(0, 9);
// Minutes and seconds left of a code's life, counted from `since` (the client's clock when the code arrived), or '' once it has ended.
export function pairLeft(since, now = Date.now(), minutes = PAIR_MINUTES) {
  const ms = since + minutes * 60_000 - now;
  if (!(ms > 0)) return '';
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
// A name for this device in the list, from the browser's own words: "Firefox on a phone". Only what the browser says about itself; never an address.
export function deviceLabel(ua = globalThis.navigator?.userAgent ?? '') {
  const u = String(ua);
  const kind = /iPad|Tablet|Android(?!.*Mobile)/i.test(u) ? 'tablet' : /Mobi|iPhone|Android/i.test(u) ? 'phone' : 'computer';
  const browser = /Edg\//.test(u) ? 'Edge' : /OPR\/|Opera/.test(u) ? 'Opera' : /Firefox\//.test(u) ? 'Firefox' : /Chrome\/|CriOS/.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : 'A browser';
  return `${browser} on a ${kind}`;
}
// One line for the device list: { id, label, when, current, text }. `seen` 0 means not seen since it was added.
export function deviceRow(d, now = Date.now()) {
  const label = typeof d?.label === 'string' && d.label.trim() ? d.label.trim() : 'A device';
  const added = Number.isFinite(d?.added) && d.added > 0 ? `Added ${whenLine(d.added, now)}` : 'Added earlier';
  const seen = Number.isFinite(d?.seen) && d.seen > 0 ? `last seen ${whenLine(d.seen, now)}` : 'not seen since';
  const how = d?.via === 'desk rescue' ? ' with the rescue code' : '';
  const when = `${added}${how}, ${seen}`;
  const id = String(d?.id ?? ''), current = d?.current === true;
  return { id, label, when, current, removable: !current && id !== '' && id !== 'desk', text: `${label}${d?.current === true ? ', this device' : ''}. ${when}` };
}
export const deviceRows = (list, now = Date.now()) => (Array.isArray(list) ? list : []).filter((d) => d && typeof d.id === 'string').map((d) => deviceRow(d, now));

// ---------- Seat codes (dm-desks.md, step 5): a lost player seat, given back with a code the DM makes ----------
export const SEAT_BAD = 'That seat code did not work.';
// What was typed, as the 10 characters of the table-code alphabet the server wants (two that name the player, then eight): upper case, spaces and dashes dropped.
export const SEAT_LENGTH = 10;
export const cleanSeatCode = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, SEAT_LENGTH);
// "ABCDEFGHJK" -> "AB CDEF GHJK" (2, 4, 4), for reading aloud across a table and typing on a phone.
export const seatCodeText = (code) => { const c = cleanSeatCode(code); return c.length > 6 ? `${c.slice(0, 2)} ${c.slice(2, 6)} ${c.slice(6)}` : c.length > 2 ? `${c.slice(0, 2)} ${c.slice(2)}` : c; };
// How long a code made at `expires` (ms) has left, in plain words, or '' once it has ended.
export function seatLeft(expires, now = Date.now()) {
  const ms = expires - now;
  if (!(ms > 0)) return '';
  const h = Math.ceil(ms / 3_600_000);
  return h > 1 ? `about ${h} hours` : 'under an hour';
}
// The server's refusals of a seat code, in plain words; anything odd is said generally.
export function seatSays(error) {
  const e = String(error ?? '');
  if (e === SEAT_BAD) return SEAT_BAD;
  if (/^Too many requests/i.test(e)) return DESK_WORDS.busy;
  return 'A seat code could not be used. Check it with your DM and try again.';
}


// What the page says after one device is removed. It ends that device's key only: a table it already has open stays open until the seats are ended.
export const REMOVED_NOTE = 'Removed. It needs a new code to come back. If a device is lost, use Sign out other devices.';

// ---------- The localhost rescue panel (dm-desks.md, #1293): shown only where the server said this connection may ----------
// One row for each desk the server listed: the names of its tables (a desk has no name of its own), or a plain line when it has none.
export function rescueRows(desks) {
  return (Array.isArray(desks) ? desks : []).filter((d) => d && typeof d.desk === 'string' && d.desk).map((d, i) => {
    const names = (Array.isArray(d.tables) ? d.tables : []).map((t) => (typeof t?.name === 'string' && t.name.trim() ? t.name.trim() : `Table ${String(t?.code ?? '')}`));
    const label = names.length ? names.slice(0, 3).join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '') : `A desk with no tables (${Number(d.devices) || 0} devices)`;
    return { desk: d.desk, label, text: `Desk ${i + 1}: ${label}` };
  });
}

// The line under the device list. A message the page has just given (the answer to "Sign out other devices") is kept when the list is read again;
// the list's own line only fills a blank. (Reading the list used to overwrite "Signed out 1 other device" at once.)
export const devicesNote = (count, keep = '') => keep || (count > 1 ? '' : 'This is the only device.');

// ---------- opening a saved table (docs/specs/dm-desks.md; transport.js `openSavedTable`) ----------
export const SAVED_LIMIT = 64 * 1024 * 1024;           // the server's own limit for the file (limits.js importBytes)
const mbOf = (n) => `${Math.round(n / 104857.6) / 10} MB`;
/** What to say before anything is sent: null when the file may go, else the sentence. */
export function savedFileProblem(file) {
  if (!file) return 'Choose the file you saved with Export table.';
  if (!(file.size > 0)) return 'That file is empty.';
  if (file.size > SAVED_LIMIT) return `That file is ${mbOf(file.size)}, more than a saved table can be (${mbOf(SAVED_LIMIT)}).`;
  return null;
}
/** The line shown while the file goes up and then while the server opens it. */
export function savedProgress(p) {
  if (!p || p.done || !(p.total > 0)) return 'Opening the table\u2026';
  return `Sending the file\u2026 ${Math.min(100, Math.floor((p.sent / p.total) * 100))}% of ${mbOf(p.total)}`;
}
/** The sentence for a refusal or a failure, from what the server answered ({ status, body }): the server's own words, else one for the status. */
export function savedRefusal(res) {
  const own = typeof res?.body?.error === 'string' ? res.body.error : '';
  if (own) return own;
  if (res?.status === 429) return 'Too many requests. Wait a moment and try again.';
  return 'The saved table could not be opened. Nothing was made.';
}
/** The lines to show once the table is open: the sentence, then what was left out. */
export const savedNotes = (body) => [body?.notice, ...(Array.isArray(body?.notes) ? body.notes : [])].filter((x) => typeof x === 'string' && x);

// ---------- asking to join a table and waiting to be let in (#1889) ----------
// The server withdraws a request when the socket that made it closes, so a phone that slept or a connection that dropped comes back to a table that no longer
// has the request. The lobby then says so, with the code and the name still filled in and one button that asks again; and a card that has waited a while
// tells the player where the DM looks.
export const STILL_MS = 30000;                         // how long "Waiting for the DM" stands alone before it adds a line
/** `?stillms=1500` in the address shortens the wait for a smoke pass (as `?link=fast` does for the link dot). */
export function stillAfter(search = '') {
  let n = 0; try { n = Number(new URLSearchParams(search).get('stillms')); } catch { /* no address */ }
  return Number.isFinite(n) && n >= 100 && n <= STILL_MS ? n : STILL_MS;
}
/** The line a waiting card adds once `waited` ms have passed (a number, else nothing is said). */
export const stillLine = (waited, after = STILL_MS) => (Number.isFinite(waited) && waited >= after
  ? 'Still waiting. Ask your DM to look for your name under Let in.' : '');
/** The words of the card shown when the request was withdrawn: the sentence, who it was for, the line under it and the button's label. */
export function withdrawnWords(ask) {
  const code = String(ask?.code ?? '').trim().toUpperCase(), name = String(ask?.name ?? '').trim();
  return {
    title: 'Your request was withdrawn when the connection dropped.',
    who: code ? `Table ${code}${name ? ` as ${name}` : ''}` : '',
    note: 'The table may still be there. Tap Ask again to ask the DM to let you in.',
    button: 'Ask again',
  };
}
/** Is this the server's answer to a seat it no longer has (tables.js `resume`)? A declined request ("The DM declined your request to join.") is also `expired`, and is not this: it stays as it was. */
export const seatGone = (msg) => /no longer available/i.test(String(msg ?? ''));
/** The message that asks again, from what was asked (the same one the Join button sends), or null where there is no code. */
export function askAgain(ask) {
  const code = String(ask?.code ?? '').trim();
  return code ? { t: 'join', code, name: String(ask?.name ?? '').trim() || 'Adventurer' } : null;
}

// A phone that slept is often thrown away and the page comes back by a reload, which keeps this window's seat (windowseat.js) but not what the page knew. So that
// the reload can still say "withdrawn", the window notes, while a request waits to be let in, which seat it is (by its token): per window, in sessionStorage, like
// the seat itself. A seat that was let in is never noted, and a note that does not match the seat being resumed is ignored.
export const ASK_KEY = 'hextable.asking';
const askStore = (storage) => { try { return storage ?? globalThis.sessionStorage ?? null; } catch { return null; } };
export function keepAsk(ask, storage) {
  const st = askStore(storage); if (!st || !ask?.code || !ask?.token) return false;
  try { st.setItem(ASK_KEY, JSON.stringify({ code: String(ask.code), token: String(ask.token), name: String(ask.name ?? '') })); return true; } catch { return false; }
}
export function dropAsk(storage) { try { askStore(storage)?.removeItem(ASK_KEY); } catch { /* storage unavailable */ } }
/** The request that was waiting under this seat ({ code, token } as the window remembers it): { code, name }, or null where none was noted for exactly this seat. */
export function loadAsk(sess, storage) {
  let o; try { o = JSON.parse(askStore(storage)?.getItem(ASK_KEY)); } catch { return null; }
  if (!o || typeof o !== 'object' || !sess || typeof o.code !== 'string' || typeof o.token !== 'string' || o.code !== sess.code || o.token !== sess.token) return null;
  return { code: o.code, name: typeof o.name === 'string' ? o.name : '' };
}

// ---------- Host: what are you running? (#2019) ----------
// Hosting asks first what the table is for: a module (its file is checked and reported by the same dialog Add a module uses, then held), a saved table, or the starter valley.
// A module that was chosen is sent to the new table as the first thing it does: the table is hosted, the zip goes up by `POST /adventure/<code>` (what Add a module sends), the module's settings and
// `stage { begin }` follow (what its Begin sends), and the lobby's cover stays over the table until the party is on the module's map, so the DM never sees the starter valley. The server decides all of
// it; this is only the order, and the words when it did not go.
export const HOST_LAST_KEY = 'hextable.hostlast';
export const HOST_MS = { begin: 8000, cover: 30000 };       // how long to wait for the party to be on the module's map; the longest the cover may stay over a table
/** The module this device last hosted, as { title } or null (storage may be missing or full: then there is none). */
export function loadHostLast(storage = globalThis.localStorage) {
  try { const o = JSON.parse(storage.getItem(HOST_LAST_KEY)); return o && typeof o.title === 'string' && o.title.trim() ? { title: o.title.trim().slice(0, 80) } : null; } catch { return null; }
}
export function keepHostLast(title, storage = globalThis.localStorage) {
  try { storage.setItem(HOST_LAST_KEY, JSON.stringify({ title: String(title ?? '').slice(0, 80) })); return true; } catch { return false; }
}
/** What the Host choices lead with: always the module (#2039: on a first visit it was the quiet button at the foot of the screen). The saved table and the starter valley stay offered, one tap each. */
export const hostPrefers = (_last) => 'module';
export const hostLastLine = (last) => (last ? `You last hosted ${last.title} here.` : '');
/** The cover's line while the table opens on the module. */
export const hostCoverLine = (title) => `Opening ${String(title ?? 'the module').slice(0, 80)}\u2026`;
/** Begin, as the DM's module panel sends it (adventurepanel.js `beginStep`); `heroes` plays the module's own heroes in place of the usual four. */
export const hostBegin = (alias, heroes) => ({ type: 'stage', begin: alias, ...(heroes ? { party: 'pregens' } : {}) });

/**
 * Sends the chosen module to the table that has just opened. `pick`: { body, title, heroes, settings(served) -> actions }. `io`: { addModule(body), answer(status, body) (adventureimport's `answerOf`),
 * send(action), begun(alias) -> Promise<{ ok, why? }> that resolves once the party is on the module's map (or says why not) }.
 * -> { ok: true, alias, title, notes } when the table is on the module, else { ok: false, added, text }: what happened, in words for the DM, with the table left as it is (on the starter valley).
 */
export async function deliverHostModule(pick, io) {
  let got;
  try { got = await io.addModule(pick.body); } catch (err) { got = { status: 0, body: { error: String(err?.message ?? err) } }; }
  const a = io.answer(got.status, got.body);
  if (!a.done) {
    const why = (a.refused ?? [a.text]).filter(Boolean).slice(0, 2).join(' ') || 'The table did not take it.';
    return { ok: false, added: false, text: `${pick.title} was not added: ${why} The table is open on the starter valley; Add a module in the DM tools tries again.` };
  }
  for (const act of pick.settings?.(a.settings) ?? []) io.send(act);
  const wait = io.begun(a.alias);
  io.send(hostBegin(a.alias, pick.heroes));
  const r = await wait;
  if (!r.ok) return { ok: false, added: true, alias: a.alias, text: `${a.title ?? pick.title} was added but the party was not taken to it${r.why ? `: ${r.why}` : ''}. Begin it from Scenes and handouts.` };
  return { ok: true, alias: a.alias, title: a.title ?? pick.title, notes: a.notes ?? [] };
}

// ---------- a seat the server refused, kept (#2104; windowseat.js `keepRefused`) ----------
export const TRY_AGAIN = 'Try my table again';
/** The Host panel's offer for the seat Rejoin would take: { button, note } for a DM's seat the server answered "no longer available" to, else null. */
export const tryAgainFor = (seat) => (seat?.dm && seat.refused && seat.code
  ? { button: TRY_AGAIN, note: `The server did not have table ${seat.code} when this device asked. It is still kept here.` } : null);
