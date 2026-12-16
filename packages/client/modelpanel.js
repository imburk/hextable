// The DM's model panel (docs/specs/model-packs.md, Decision 2 and stage M2b): a part of DM tools' "Table file" screen, headed "Models", for a solo game. Choose a zip, see it
// checked with its progress, then the pack's name and what the check made of it in plain words (how many models will load, which were left out and why, which are heavy),
// and Remove, which asks once. At a hosted table the DM's panel is the same, and says in plain words what the table has been sent of it (`uploader` below: the list, then the
// files for the creatures in play, one or two at a time). Nothing here is loaded until the screen is first opened (app.js imports this file then).
//
//   const MP = initModelPanel({ mount, models, solo, isDM });   MP.sync()   after every update (the panel follows who plays and whether the game is solo)
//     models: { load(file, { onProgress }) -> report, remove() -> bool, report() -> report | null, watch?(fn), retry?() }  (app.js: window.hextable.models)
//     `saved?()` is the record a saved table named ({ id, name, version, hash }) while its note stands, else null (app.js keeps and drops it).
//     `watch(fn)` is told `{ words, failed, remote, busy }` whenever what the table has been sent changes (a hosted table only).
//
// Everything from a file (names, reasons) is put on the page as text, never as HTML. The helpers above `initModelPanel` are pure (modelpanel.test.js).

const SHOWN = 8;       // lines of a list shown before "and N more"
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// "Smoke pack: 3 models will load, 1 left out, 2 heavy."
export function summaryOf(r) {
  if (!r) return 'No model pack is loaded. The game draws the theme\'s models and pawns.';
  const out = r.leftOut?.length ?? 0, heavy = r.heavy?.length ?? 0, n = r.kept?.length ?? 0;
  return `${r.name}${r.version ? ` (version ${r.version})` : ''}: ${plural(n, 'model', 'models')} will load${out ? `, ${out} left out` : ''}${heavy ? `, ${heavy} heavy` : ''}.`;
}

// What a saved table says of the pack it was played with (docs/specs/model-packs.md, Decision 2): `saved` is the record of the table's file ({ id, name, version, hash }), `mine` the
// report of the pack on this device or null. Nothing when this device holds that very pack (the same hash); else one line, never a refusal. Names are the file's: text only.
const label = (r) => `${String(r.name ?? '').slice(0, 120) || 'a model pack'}${Number.isInteger(r.version) ? ` (version ${r.version})` : ''}`;
export function savedWords(saved, mine) {
  if (!saved || typeof saved !== 'object' || typeof saved.hash !== 'string') return '';
  if (mine?.hash && mine.hash === saved.hash) return '';
  if (!mine) return `Saved with ${label(saved)}. Load it to see its models.`;
  if (mine.id !== undefined && mine.id === saved.id) return `Saved with ${label(saved)}. This device has another edition of it, ${label(mine)}. Load the saved one to see its models.`;
  return `Saved with ${label(saved)}. This device has another pack, ${label(mine)}. Load the saved one to see its models.`;
}

// The lines of a list as `{ text }`, the first SHOWN of them and then how many more there are.
const capped = (lines) => (lines.length > SHOWN ? [...lines.slice(0, SHOWN), `and ${lines.length - SHOWN} more.`] : lines);
const sentence = (s) => (/[.!?]$/.test(s) ? s : `${s}.`);

// The report in plain words: { leftOut: [line], heavy: [line], unnamed: [line] }, each capped.
export function detailsOf(r) {
  if (!r) return { leftOut: [], heavy: [], unnamed: [] };
  return {
    leftOut: capped((r.leftOut ?? []).map((x) => `${x.id} (${x.file}) was left out: ${sentence(x.why?.[0] ?? 'it was refused')}${(x.why?.length ?? 0) > 1 ? ` (${x.why.length - 1} more ${x.why.length === 2 ? 'reason' : 'reasons'})` : ''}`)),
    heavy: capped((r.heavy ?? []).map((x) => `${x.id} (${x.file}) is heavy but loads: ${sentence(x.why?.[0] ?? 'it is large')}`)),
    unnamed: capped((r.unnamed ?? []).map((f) => `${f} is in the zip but no model uses it.`)),
  };
}

// What a failed load says: the store's own words, the first few.
export const failWords = (r) => (r?.problems?.length ? capped(r.problems.map(sentence)) : ['The pack could not be loaded.']);
export const progressWords = (p) => (p ? `Checked ${plural(p.done, 'file', 'files')}${p.name ? `, now ${p.name}` : ''}` : 'Reading the zip');
export const sizeWords = (n) => (n >= 1048576 ? `${Math.round(n / 104857.6) / 10} MB` : `${Math.round((n || 0) / 102.4) / 10} KB`);


// ---------- the DM's files, sent to a hosted table ----------
// The server holds only the files for the creatures the table has (Decision 2): after each update the DM's browser works out its own sheet, which names every creature in the
// state, hidden ones too (a creature the DM adds is on the server before it is shown), and sends the files the server lacks, one or two at a time, from its own store. A failure that
// may pass (the network, a busy server) is tried again twice more, a little later each time, and then given up with its reason until the DM taps Try again; a refusal that will not
// change (a full table, a file the server will not take) is given up at once. Nothing loops. The pieces it is given are plain, so it runs in Node under test.
//   client: { list, putList, putFile } (transport.js modelpackClient)   store: { manifest() -> { manifest, hash } | null, file(sha) -> bytes | null }
//   refs(manifest, state) -> the hashes of the files the creatures in play use   hashOf(manifest) -> the list's hash   sleep(ms)   onChange(status)
export const SEND_AT_ONCE = 2, SEND_TRIES = 3;
export function uploadWords(st) {
  if (!st) return '';
  if (st.problem) return st.problem;
  const parts = [];
  if (st.busy) parts.push(`Sending models to the table: ${st.sent} sent, ${st.left} to go.`);
  else if (st.published) parts.push(st.failed.length ? 'The table has some of the models for the creatures in play.' : 'The table has the models for the creatures in play.');
  if (st.failed.length) parts.push(`${plural(st.failed.length, 'model', 'models')} could not be sent: ${sentence(st.failed[0].why)}`);
  return parts.join(' ');
}
const refusalWords = (r) => String(r?.body?.error ?? (r?.status === 0 ? 'The table could not be reached.' : `The table answered ${r?.status}.`));
export function uploader({ client, store, refs, hashOf, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), onChange = () => {} }) {
  let manifest = null, held = new Set(), state = null, published = false, remote = null, problem = null, gen = 0;
  const tries = new Map(), gaveUp = new Map(), inflight = new Set();
  let workers = 0, sent = 0;
  const need = () => {
    if (!manifest || !state) return [];
    let want; try { want = [...refs(manifest, state)]; } catch { want = []; }
    return want.filter((h) => !held.has(h) && !gaveUp.has(h) && !inflight.has(h));
  };
  const status = () => ({ busy: workers > 0, sent, left: need().length + inflight.size, failed: [...gaveUp].map(([sha, why]) => ({ sha, why })), published, remote, problem });
  const tell = () => { try { onChange(status()); } catch { /* the page's own */ } };
  async function worker(my) {
    workers++; tell();
    try {
      for (;;) {
        if (my !== gen) return;
        const sha = need()[0];
        if (!sha) return;
        inflight.add(sha);
        try {
          for (;;) {
            if (my !== gen) return;
            const bytes = await store.file(sha);
            if (!bytes) { gaveUp.set(sha, 'This device no longer holds one of the files. Load the pack again.'); break; }
            const r = await client.putFile(sha, bytes);
            if (my !== gen) return;
            if (r.status === 200 || r.status === 201) { held.add(sha); sent++; break; }
            const n = (tries.get(sha) ?? 0) + 1;
            tries.set(sha, n);
            const passes = r.status === 0 || r.status === 408 || r.status === 429 || r.status >= 500 && r.status !== 507;
            if (!passes || n >= SEND_TRIES) { gaveUp.set(sha, refusalWords(r)); break; }
            tell();
            await sleep(2000 * n);
          }
        } finally { inflight.delete(sha); }
        tell();
      }
    } finally { workers--; tell(); }
  }
  const start = () => { for (let i = workers; i < SEND_AT_ONCE && need().length > 0; i++) worker(gen); };
  return {
    // The list goes to the table (unless it holds this very one), and the held files are learned. Resolves true when the table has the list.
    async publish() {
      const my = ++gen;                       // a Remove, a leaving or a new publish while this waits is a reason to stop: nothing is sent after it
      held = new Set(); tries.clear(); gaveUp.clear(); published = false; problem = null; remote = null;
      const m = await store.manifest();
      if (my !== gen) return false;
      manifest = m?.manifest ?? null;
      const there = await client.list();
      if (my !== gen) return false;
      if (!manifest) {
        const theirs = there.status === 200 ? there.body?.manifest : null;
        remote = theirs ? { name: String(theirs.name ?? ''), version: theirs.version } : null;
        tell(); return false;
      }
      if (there.status === 200 && there.body?.manifest && hashOf(there.body.manifest) === m.hash) { held = new Set(there.body.held ?? []); published = true; }
      else {
        const r = await client.putList(manifest);
        if (my !== gen) return false;
        if (r.status !== 200) { problem = `The table did not take the pack's list. ${sentence(refusalWords(r))}`; tell(); return false; }
        held = new Set(r.body?.held ?? []); published = true;
      }
      tell(); start(); return true;
    },
    // After each update: the creatures in play are looked at again, and what the table lacks is sent.
    sync(next) { state = next; if (published) start(); },
    retry() { tries.clear(); gaveUp.clear(); if (published) start(); tell(); },
    // The DM took the pack off the table, or left it: nothing more is sent.
    stop() { gen++; manifest = null; held = new Set(); published = false; remote = null; problem = null; tries.clear(); gaveUp.clear(); inflight.clear(); state = null; tell(); },
    status,
  };
}

export function initModelPanel({ mount, models, solo = () => true, isDM = () => true }) {
  mount.classList.add('mp');
  mount.innerHTML = '<h3>Models</h3>'
    + '<p class="note" id="mp-intro">Your own 3D models for this game, from a zip on this device. Each file is checked here before it is kept, and nothing is sent anywhere.</p>'
    + '<p class="note" id="mp-hosted" hidden>Your own 3D models for this table, from a zip on this device. Each file is checked here before it is kept. The table is sent only the models of the creatures in play, and each player is told only of the ones in their own view.</p>'
    + '<div id="mp-solo"><p id="mp-status" role="status"></p><p id="mp-send" class="note" role="status" hidden></p><p id="mp-saved" class="note" role="status" hidden></p><ul id="mp-fail" class="mp-list"></ul>'
    + '<div class="row"><label class="filebtn" id="mp-choose-label"><input type="file" id="mp-file" accept=".zip,application/zip" hidden><span id="mp-choose" role="button" tabindex="0">Choose a model pack&hellip;</span></label>'
    + '<button type="button" id="mp-retry" hidden>Try again</button><button type="button" id="mp-remove" hidden>Remove</button></div>'
    + '<ul id="mp-left" class="mp-list"></ul><ul id="mp-heavy" class="mp-list"></ul><ul id="mp-unnamed" class="mp-list"></ul></div>';
  const q = (id) => mount.querySelector(`#${id}`);
  let report = null, busy = false, confirming = false, said = null, upload = null;
  const fill = (id, lines) => { const ul = q(id); ul.replaceChildren(...lines.map((t) => { const li = document.createElement('li'); li.textContent = t; return li; })); ul.hidden = !lines.length; };
  const paint = () => {
    const dm = isDM(), s = solo();
    mount.hidden = !dm;
    q('mp-hosted').hidden = s; q('mp-solo').hidden = false;
    q('mp-intro').hidden = !s;
    const d = detailsOf(report), remote = !s && !report ? upload?.remote : null;
    q('mp-status').textContent = busy ? progressWords(said) : remote ? `The table holds the pack ${remote.name || 'of another device'}${remote.version ? ` (version ${remote.version})` : ''}. Load it on this device to change it.` : summaryOf(report);
    const words = s ? '' : uploadWords(upload);
    q('mp-send').textContent = words; q('mp-send').hidden = !words;
    let sw = ''; try { sw = s ? '' : savedWords(models.saved?.(), report); } catch { /* the page's own */ }
    q('mp-saved').textContent = sw; q('mp-saved').hidden = !sw;
    q('mp-retry').hidden = s || !upload?.failed?.length;
    fill('mp-fail', said?.fail ?? []);
    fill('mp-left', d.leftOut); fill('mp-heavy', d.heavy); fill('mp-unnamed', d.unnamed);
    q('mp-remove').hidden = (!report && !remote) || busy;
    q('mp-remove').textContent = confirming ? 'Tap again to remove the pack' : s ? 'Remove' : 'Remove from this table';
    q('mp-choose').setAttribute('aria-disabled', String(busy));
    q('mp-choose').classList.toggle('off', busy);
  };
  const choose = () => { if (!busy) q('mp-file').click(); };
  q('mp-choose').onclick = choose;
  q('mp-choose').onkeydown = (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); choose(); } };
  q('mp-file').onchange = async (ev) => {
    const file = ev.target.files?.[0]; ev.target.value = '';
    if (!file || busy) return;
    busy = true; confirming = false; said = { done: 0, name: '' }; paint();
    let r;
    try { r = await models.load(file, { onProgress: (p) => { said = { done: p.done, name: p.name }; paint(); } }); } catch { r = { ok: false, problems: [] }; }
    busy = false;
    if (r.ok) { report = r; said = null; } else said = { fail: failWords(r) };
    paint();
  };
  q('mp-retry').onclick = () => { models.retry?.(); };
  q('mp-remove').onclick = async () => {
    if (!confirming) { confirming = true; paint(); return; }
    confirming = false;
    await models.remove(); report = null; said = null; paint();
  };
  // The question is not on a clock (a slow device could lapse it between two taps): it is dropped by a tap anywhere else, or by choosing a file.
  document.addEventListener('pointerdown', (ev) => { if (confirming && !ev.target.closest?.('#mp-remove')) { confirming = false; paint(); } });
  // The stored report, read when the panel is first opened and after a game starts (the pack is the device's, not the game's).
  const read = async () => { try { report = await models.report(); } catch { report = null; } paint(); };
  models.watch?.((st) => { upload = st; paint(); });
  read();
  paint();
  return { sync: paint, reload: read, get report() { return report; } };
}
