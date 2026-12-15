// The DM's model panel (docs/specs/model-packs.md, Decision 2 and stage M2b): a part of DM tools' "Table file" screen, headed "Models", for a solo game. Choose a zip, see it
// checked with its progress, then the pack's name and what the check made of it in plain words (how many models will load, which were left out and why, which are heavy),
// and Remove, which asks once. A hosted table says that packs there come later. Nothing here is loaded until the screen is first opened (app.js imports this file then).
//
//   const MP = initModelPanel({ mount, models, solo, isDM });   MP.sync()   after every update (the panel follows who plays and whether the game is solo)
//     models: { load(file, { onProgress }) -> report, remove() -> bool, report() -> report | null }  (app.js: window.hextable.models)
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

export function initModelPanel({ mount, models, solo = () => true, isDM = () => true }) {
  mount.classList.add('mp');
  mount.innerHTML = '<h3>Models</h3>'
    + '<p class="note" id="mp-intro">Your own 3D models for this game, from a zip on this device. Each file is checked here before it is kept, and nothing is sent anywhere.</p>'
    + '<p class="note" id="mp-hosted" hidden>Model packs at a hosted table come later. For now they work in a solo game.</p>'
    + '<div id="mp-solo"><p id="mp-status" role="status"></p><ul id="mp-fail" class="mp-list"></ul>'
    + '<div class="row"><label class="filebtn" id="mp-choose-label"><input type="file" id="mp-file" accept=".zip,application/zip" hidden><span id="mp-choose" role="button" tabindex="0">Choose a model pack&hellip;</span></label>'
    + '<button type="button" id="mp-remove" hidden>Remove</button></div>'
    + '<ul id="mp-left" class="mp-list"></ul><ul id="mp-heavy" class="mp-list"></ul><ul id="mp-unnamed" class="mp-list"></ul></div>';
  const q = (id) => mount.querySelector(`#${id}`);
  let report = null, busy = false, confirming = false, said = null;
  const fill = (id, lines) => { const ul = q(id); ul.replaceChildren(...lines.map((t) => { const li = document.createElement('li'); li.textContent = t; return li; })); ul.hidden = !lines.length; };
  const paint = () => {
    const dm = isDM(), s = solo();
    mount.hidden = !dm;
    q('mp-hosted').hidden = s; q('mp-solo').hidden = !s;
    q('mp-intro').hidden = !s;
    if (!s) return;
    const d = detailsOf(report);
    q('mp-status').textContent = busy ? progressWords(said) : summaryOf(report);
    fill('mp-fail', said?.fail ?? []);
    fill('mp-left', d.leftOut); fill('mp-heavy', d.heavy); fill('mp-unnamed', d.unnamed);
    q('mp-remove').hidden = !report || busy;
    q('mp-remove').textContent = confirming ? 'Tap again to remove the pack' : 'Remove';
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
  q('mp-remove').onclick = async () => {
    if (!confirming) { confirming = true; paint(); return; }
    confirming = false;
    await models.remove(); report = null; said = null; paint();
  };
  // The question is not on a clock (a slow device could lapse it between two taps): it is dropped by a tap anywhere else, or by choosing a file.
  document.addEventListener('pointerdown', (ev) => { if (confirming && !ev.target.closest?.('#mp-remove')) { confirming = false; paint(); } });
  // The stored report, read when the panel is first opened and after a game starts (the pack is the device's, not the game's).
  const read = async () => { try { report = await models.report(); } catch { report = null; } paint(); };
  read();
  paint();
  return { sync: paint, reload: read, get report() { return report; } };
}
