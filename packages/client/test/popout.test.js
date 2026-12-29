// The pop-out page and its turn order (#2278, docs/specs/popout-windows.md rows 3 and 4, and Decision 9), with a fake window, DOM and channel: nothing opens.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'popout-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (p) => import(pathToFileURL(join(tmp, p)).href);
const { createTracker } = await imp('tracker.js');
const { createPopOwner } = await imp('popowner.js');
const { shell } = await imp('popout.js');
const panels = await imp('popout-panels.js');
const { apply } = await imp('shared/engine.js');
const { view } = await imp('shared/view.js');
const { newGame } = await imp('shared/scenario.js');
const { CONTENT } = await imp('shared/content/index.js');

function fakeBC() {
  const all = [];
  return class BC {
    constructor(name) { this.name = name; all.push(this); }
    postMessage(data) { for (const c of all) if (c !== this && c.name === this.name) c.onmessage?.({ data: structuredClone(data) }); }
    close() { all.splice(all.indexOf(this), 1); }
  };
}
// Just enough DOM: elements by id, made when asked for, that keep their listeners and classes.
function fakeEl(id) {
  const classes = new Set();
  return { id, textContent: '', innerHTML: '', hidden: false, scrollTop: 0, value: '', inert: false, ls: {},
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c), toggle: (c, on = !classes.has(c)) => (on ? classes.add(c) : classes.delete(c)) },
    setAttribute() {}, querySelector: () => null, addEventListener(t, f) { (this.ls[t] ??= []).push(f); }, fire(t, ev = {}) { for (const f of this.ls[t] ?? []) f(ev); } };
}
function fakeRoot() {
  const els = {}, el = (id) => (els[id] ??= fakeEl(id));
  return { ...fakeEl('root'), querySelector: (sel) => el(sel.slice(1)), el };
}
const SECRET_KEYS = ['hextable.session', 'hextable.lastSession', 'hextable.solo'];
function fakeWin(BC, hash) {
  const els = {}, el = (id) => (els[id] ??= id === 'tracker' ? fakeRoot() : fakeEl(id)), touched = [], timers = [];
  const storage = { getItem: (k) => (touched.push(k), null), setItem: (k) => { touched.push(k); }, removeItem: (k) => { touched.push(k); } };
  const style = {};
  const document = { title: '', hidden: false, body: fakeEl('body'), documentElement: { style: { setProperty: (k, v) => { style[k] = v; } } }, getElementById: el, addEventListener() {} };
  return { document, BroadcastChannel: BC, localStorage: storage, sessionStorage: storage, crypto: globalThis.crypto, location: { pathname: '/', hash },
    matchMedia: () => ({ matches: true }), opened: [], open(url) { this.opened.push(url); return null; }, closed: false, close() { this.closed = true; }, focus() {},
    setTimeout: () => 0, setInterval: (fn) => timers.push(fn), clearInterval() {}, addEventListener() {}, innerWidth: 400, innerHeight: 500, el, style, touched, timers };
}
const owner = (BC, box, over = {}) => {
  const win = fakeWin(BC, '');
  const o = createPopOwner({ win, ui: () => box.ui, packs: () => [], known: () => true, act: (a, reply) => { box.acts.push(a); reply(box.answer); }, focus: (...a) => box.focus.push(a), ...over });
  o.open('turns');
  return { o, hash: win.opened[0].slice(win.opened[0].indexOf('#')) };
};
const box = (ui = {}) => ({ ui, acts: [], focus: [], answer: { ok: true } });
const later = () => new Promise((r) => setTimeout(r, 5));
const DM = { role: 'dm', userId: 'u1' };

function fight() {
  const s = newGame(7), ok = (r) => assert.ok(r.ok, r.error);
  ok(apply(s, { type: 'claim', entity: 'rogue', user: 'pat', userName: 'pat' }, { role: 'player', userId: 'pat' }));
  ok(apply(s, { type: 'startEncounter', center: s.entities.fighter.pos, radius: 30 }, DM));
  ok(apply(s, { type: 'harm', actor: 'fighter', amount: 3 }, DM));
  return s;
}

test('a page loaded with the fragment mounts its panel, shows the owner\'s state, greys when the owner goes and wakes when it returns', async () => {
  const BC = fakeBC(), b = box({ theme: 'classic', mine: [] }), { o, hash } = owner(BC, b), shown = [];
  const win = fakeWin(BC, hash);
  const stub = { PANELS: { turns: { title: 'Stub', mount: () => ({ update: (v) => shown.push(v.state.clock), destroy() {} }) } }, THEMES: { classic: { ui: { '--bg': '#000' } } }, installPacks() {} };
  o.update(DM, { clock: 5, entities: {} }, []);
  const page = await shell({ win, hash, load: async () => stub });
  assert.equal(win.document.title, 'Hextable: Stub');
  assert.equal(win.document.body.className, 'popout');
  assert.deepEqual(shown, [5]);
  assert.equal(win.style['--bg'], '#000', 'the owner\'s look');
  o.update(DM, { clock: 6, entities: {} }, []);
  assert.deepEqual(shown, [5, 6]);
  o.leave();
  assert.ok(win.closed, 'left for good: it closes');
  o.update(DM, { clock: 7, entities: {} }, []);       // a new table in the same window: heard again at the next hello
  win.timers[0]();
  assert.equal(shown.at(-1), 7);
  assert.equal(win.el('pop-gone').hidden, true);
  page.stop();
});

test('an owner that closes greys it, with the link to open the game, and it sends nothing', async () => {
  const BC = fakeBC(), b = box(), win0 = fakeWin(BC, '');
  let ch;
  win0.BroadcastChannel = class extends BC { constructor(n) { super(n); ch = this; } };
  let hide; win0.addEventListener = (k, fn) => { if (k === 'pagehide') hide = fn; };
  const o = createPopOwner({ win: win0, ui: () => ({}), packs: () => [], known: () => true, act: (a) => b.acts.push(a), focus() {} });
  o.open('turns');
  const hash = win0.opened[0].slice(win0.opened[0].indexOf('#')), win = fakeWin(BC, hash);
  o.update(DM, fight(), []);
  const page = await shell({ win, hash, load: async () => panels });
  hide(); ch.close();
  assert.equal(win.el('pop-gone').hidden, false);
  assert.equal(win.el('pop-gone-words').textContent, 'The main window closed.');
  assert.equal(win.el('tracker').inert, true);
  assert.ok(win.document.body.classList.contains('pop-grey'));
  assert.ok(!win.closed);
  assert.equal((await page.end.send({ type: 'harm' })).code, 'closed');
  assert.match(readFileSync(join(tmp, 'popout.js'), 'utf8'), /<a id="pop-open" href="\.\/">Open the game here<\/a>/);
  page.stop();
});

for (const [who, you] of [['the DM', DM], ['a player', { role: 'player', userId: 'pat' }]]) {
  test(`the turn order draws the main window's rows for ${who}`, async () => {
    const full = fight(), S = you.role === 'dm' ? full : view(full, you);
    const dm = you.role === 'dm', mine = (e) => dm || e.owner === you.userId;
    const link = (e) => (e.id === 'rogue' ? { state: 'good', who: 'Pat', text: 'Connected' } : null);
    const main = fakeRoot();
    createTracker({ root: main, state: () => S, isDM: () => dm, mine, act() {}, pick() {}, openSheet() {}, toast() {}, link, popOut: { can: () => true, open() {} } }).render();

    const BC = fakeBC(), ids = Object.values(S.entities).filter(mine).map((e) => e.id);
    const b = box({ mine: ids, others: [], link: dm ? { rogue: link(S.entities.rogue) } : {}, lost: [] }), { o, hash } = owner(BC, b);
    o.update(you, S, []);
    const win = fakeWin(BC, hash), page = await shell({ win, hash, load: async () => panels });
    const tr = win.el('tracker');
    assert.match(main.el('tr-list').innerHTML, /data-id="fighter"/);
    assert.equal(tr.el('tr-list').innerHTML, main.el('tr-list').innerHTML);
    for (const id of ['tr-title', 'tr-turn', 'tr-clock']) assert.equal(tr.el(id).textContent, main.el(id).textContent, id);
    assert.equal(tr.el('tr-me').innerHTML, main.el('tr-me').innerHTML);
    assert.equal(tr.el('tr-dm').hidden, !dm);
    assert.doesNotMatch(tr.innerHTML, /tr-popout/, 'no button for a window in a window');
    assert.deepEqual(win.touched.filter((k) => SECRET_KEYS.some((s) => k.startsWith(s))), [], 'neither the seat nor the solo save is read or written');
    page.stop();
  });
}

const tap = (root, id, what) => root.el('tr-list').fire('click', { target: { closest: (sel) => (sel === 'button[data-do]' ? { dataset: { do: what }, closest: () => ({ dataset: { id } }) } : sel === 'li' ? { dataset: { id } } : null) } });

test('a row\'s action goes through the owner, a refusal shows in the owner\'s words, a name is shown on the map window, and another player\'s turn is skipped at the second tap', async () => {
  const S = fight(), BC = fakeBC(), b = box({ mine: Object.keys(S.entities), others: ['rogue'] }), { o, hash } = owner(BC, b);
  o.update(DM, S, []);
  const win = fakeWin(BC, hash), page = await shell({ win, hash, load: async () => panels }), tr = win.el('tracker');
  tap(tr, 'fighter', 'inspire');
  await later();
  assert.deepEqual(b.acts, [{ type: 'inspire', actor: 'fighter', on: true }]);
  b.answer = { ok: false, code: 'refused', error: 'No such creature.' };
  tap(tr, 'fighter', 'reveal');
  await later();
  assert.equal(win.el('pop-note').textContent, 'No such creature.');
  tap(tr, 'fighter', 'pick'); tap(tr, 'fighter', 'sheet');
  assert.deepEqual(b.focus, [['fighter', false], ['fighter', true]]);
  b.acts.length = 0;
  tap(tr, 'rogue', 'skip');
  assert.deepEqual(b.acts, [], 'the first tap only asks');
  tap(tr, 'rogue', 'skip'); tap(tr, 'fighter', 'skip');
  assert.deepEqual(b.acts, [{ type: 'endTurn', actor: 'rogue', skip: true }, { type: 'endTurn', actor: 'fighter', skip: true }]);
  assert.ok(tr.classList.contains('edit'), 'the DM\'s controls are not folded away in a narrow window');
  page.stop();
});

// ---------- rows 5 and 6 (#2279): the log and the dice ----------
const { createLog, add, view: logGroups, html, lineHTML } = await imp('logview.js');

test('the log in a pop-out is the owner\'s own log: the same rows and the same grouping by fight, and an unloaded fight is asked for through the owner', async () => {
  const BC = fakeBC(), asked = [], model = createLog();
  const say = (ev, text) => add(model, ev, text === null ? null : [text, ''], model.cursor, { clock: 100 });
  say({ type: 'chronicle', title: 'Set out' }, 'Set out.');
  say({ type: 'encounterStart', fight: 3, where: 'the ford' }, 'A fight begins.');
  say({ type: 'turn', round: 1 }, 'Brenna\'s turn.');
  say({ type: 'damage', dice: [{ sides: 8, value: 5 }] }, '5 <slashing>');
  say({ type: 'encounterEnd', fight: 3, result: 'victory', rounds: 1 }, 'The fight is over.');
  const b = box(), { o, hash } = owner(BC, b, { log: () => ({ blocks: model.blocks, fights: model.fights }), older: (f) => b.focus.push(['older', f]) });
  o.update({ role: 'player', userId: 'pat' }, { clock: 100, entities: {}, settings: {} }, []);
  const win = fakeWin(BC, hash.replace('panel=turns', 'panel=log'));
  const got = [];
  const stub = { ...panels, PANELS: { ...panels.PANELS, log: { ...panels.PANELS.log, mount: (root, ctx) => ({ update() {}, log: (m) => got.push({ m, ctx }), destroy() {} }) } } };
  const page = await shell({ win, hash: win.location.hash, load: async () => stub });
  assert.equal(got.length, 1, 'a new log window is sent the log with its first state');
  const rows = (m) => html(logGroups(m, { nameOf: (id) => id, clockText: String }), { line: lineHTML, isOpen: () => true }).replace(/data-ln="\d+"/g, '');
  assert.equal(rows({ ...createLog(), ...got[0].m }), rows(model));
  assert.match(rows(model), /data-fight="3"/);
  o.log(); o.log();
  await later();
  assert.equal(got.length, 2, 'two changes in one turn of the loop are one message');
  got[0].ctx.older(3);
  assert.deepEqual(b.focus, [['older', 3]]);
  page.stop();
});

test('a dice window throws what the owner was given to throw, each once, and writes it after it lands', async () => {
  const BC = fakeBC(), b = box(), { o, hash } = owner(BC, b);
  const win = fakeWin(BC, hash.replace('panel=turns', 'panel=dice')), played = [];
  const stub = { ...panels, PANELS: { ...panels.PANELS, dice: { ...panels.PANELS.dice, mount: () => ({ update() {}, throws: (g) => played.push(g.map((x) => x.label)), destroy() {} }) } } };
  const s = { clock: 1, entities: {}, settings: {} };
  o.update(DM, s, []);
  const page = await shell({ win, hash: win.location.hash, load: async () => stub });
  o.update(DM, s, []); o.throws([{ label: 'Attack', dice: [] }]);
  win.timers[0](); win.timers[0]();       // the heartbeat brings no throw again
  o.update(DM, s, []);
  assert.deepEqual(played, [['Attack']]);
  o.update(DM, s, []); o.throws([{ label: 'Damage', dice: [] }]);
  assert.deepEqual(played, [['Attack'], ['Damage']]);
  page.stop();

  // The panel itself, with dice.js stood in for: the list fills when the throw has landed, and a hidden window only writes it.
  const root = fakeRoot(), doc = { hidden: false }; let land;
  const dice = { show: '', skip() {}, play: () => new Promise((r) => { land = r; }) };
  const p = panels.mountDice(root, { document: doc, dice: () => dice });
  const done = p.throws([{ label: 'Save <b>', sub: '14 vs DC 12', dice: [{ sides: 20, value: 12 }] }]);
  assert.equal(root.el('dice-list').innerHTML, '', 'not before the dice are down');
  land(); await done;
  assert.match(root.el('dice-list').innerHTML, /Save &lt;b&gt;.*14 vs DC 12.*data-s="20">12</);
  doc.hidden = true;
  await p.throws([{ label: 'Initiative', dice: [] }]);
  assert.match(root.el('dice-list').innerHTML, /Initiative[^]*Save/, 'newest first');
});

// #2299: a dice window opened mid-game has the rolls made before it, written and not thrown; a new game or table has none of them.
test('a dice window opens with the latest rolls the owner was sent, at most 30, and a new game or table clears them', async () => {
  const BC = fakeBC(), b = box(), { o, hash } = owner(BC, b), s = { clock: 1, entities: {}, settings: {} };
  o.update(DM, s, [], true);
  for (let i = 1; i <= 32; i++) { o.update(DM, s, []); o.throws([{ label: `Roll ${i}.`, dice: [] }]); }      // no dice window yet
  const win = fakeWin(BC, hash.replace('panel=turns', 'panel=dice')), played = [], lists = [];
  const stub = { ...panels, PANELS: { ...panels.PANELS, dice: { ...panels.PANELS.dice, mount: () => ({ update() {}, throws: (g) => played.push(g.map((x) => x.label)), past: (g) => lists.push(g.map((x) => x.label)), destroy() {} }) } } };
  const page = await shell({ win, hash: win.location.hash, load: async () => stub });
  assert.deepEqual([lists.length, lists[0].length, lists[0][0], lists[0].at(-1), played], [1, 30, 'Roll 3.', 'Roll 32.', []]);
  win.timers[0]();       // the heartbeat brings no list again
  o.update(DM, s, []); o.throws([{ label: 'Attack', dice: [] }]);
  assert.deepEqual([lists.length, played], [1, [['Attack']]]);
  o.reset(); o.update(DM, s, [], true);
  assert.deepEqual(lists.at(-1), [], 'a new game');
  o.update(DM, s, []); o.throws([{ label: 'Damage', dice: [] }]);
  assert.deepEqual(played.at(-1), ['Damage']);
  o.leave(); o.update(DM, s, [], true);
  assert.deepEqual(lists.at(-1), [], 'a new table');
  page.stop();

  // The panel: the list is written whole and nothing is thrown; a throw that was in the air is not written twice.
  const root = fakeRoot(); let land; const thrown = [];
  const p = panels.mountDice(root, { document: { hidden: false }, dice: () => ({ show: '', skip() {}, play: (g) => (thrown.push(g), new Promise((r) => { land = r; })) }) });
  const flying = p.throws([{ label: 'Attack', dice: [] }]);
  p.past([{ label: 'Save <b>', dice: [] }, { label: 'Attack', dice: [] }, null]);
  land(); await flying;
  assert.deepEqual([thrown.length, root.el('dice-list').innerHTML.match(/<li>/g).length, root.el('dice-none').hidden], [1, 2, true]);
  assert.match(root.el('dice-list').innerHTML, /Attack[^]*Save &lt;b&gt;/, 'newest first');
  p.past([]);
  assert.deepEqual([root.el('dice-list').innerHTML, root.el('dice-none').hidden], ['', false]);
});

// ---------- row 7 (#2279): the sheet ----------
test('the sheet window follows the selection or stays pinned, sends through the owner, shows a refusal and sends what needs the map there', async () => {
  const S = fight(), BC = fakeBC(), b = box({ selId: 'fighter', mine: Object.keys(S.entities) }), { o, hash } = owner(BC, b);
  o.update(DM, S, []);
  const drawn = [], ask = {}, sheet = fakeRoot(), stub = { ...panels, PANELS: { ...panels.PANELS, character: { title: 'Sheet', mount: (root, ctx) => panels.mountSheet(sheet, { ...ctx, draw: (el, e, env) => { el.querySelectorAll = (s) => (s === '[data-asklevel]' ? [ask] : []); drawn.push({ id: e.id, env }); } }) } } };
  const win = fakeWin(BC, hash.replace('panel=turns', 'panel=character')), page = await shell({ win, hash: win.location.hash, load: async () => stub });
  assert.equal(drawn.at(-1).id, 'fighter');
  assert.equal(win.document.title, `Hextable: Sheet, ${S.entities.fighter.name}`);
  b.ui = { ...b.ui, selId: 'rogue' }; o.ui();
  assert.equal(drawn.at(-1).id, 'rogue', 'it follows');
  sheet.el('sheet-pin').onclick();
  b.ui = { ...b.ui, selId: 'fighter' }; o.ui();
  assert.equal(drawn.at(-1).id, 'rogue', 'pinned');
  sheet.el('sheet-pin').onclick();
  assert.equal(drawn.at(-1).id, 'fighter');
  b.answer = { ok: false, code: 'refused', error: 'Not now.' };
  drawn.at(-1).env.act({ type: 'check', actor: 'fighter', skill: 'perception' });
  await later();
  assert.deepEqual(b.acts, [{ type: 'check', actor: 'fighter', skill: 'perception' }]);
  assert.equal(win.el('pop-note').textContent, 'Not now.');
  sheet.el('sheet-aim').onclick();
  assert.deepEqual(b.focus, [['fighter', true]]);
  b.acts.length = 0; b.answer = { ok: true };
  ask.onclick({ stopPropagation() {} });
  await later();
  assert.deepEqual([b.acts[0]?.type, b.acts[0]?.to], ['note', 'dm'], 'asking to level up is sent to the DM through the owner');
  // the feature buttons the page draws need the map: each brings the main window's sheet up
  const use = {}, meta = {};
  drawn.at(-1).env.bindBanner({ querySelectorAll: (s) => [...(s.includes('[data-feat-use]') ? [use] : []), ...(s.includes('[data-meta-open]') ? [meta] : [])] });
  b.focus.length = 0; win.el('pop-note').textContent = '';
  for (const button of [use, meta]) button.onclick?.();
  assert.deepEqual(b.focus, [['fighter', true], ['fighter', true]]);
  assert.match(win.el('pop-note').textContent, /sheet is open in the main window/);
  // a refused tick or select is drawn again from what the state says
  b.answer = { ok: false, code: 'refused', error: 'Not now.' };
  const before = drawn.length;
  drawn.at(-1).env.act({ type: 'diceFrom', actor: 'fighter', kinds: ['attack'] });
  await later();
  assert.equal(drawn.length, before + 1);
  assert.equal(win.el('pop-note').textContent, 'Not now.');
  page.stop();
});

test('the sheet drawn from a player\'s view in a pop-out is the player\'s own page, and only that', async () => {
  const { drawSheet } = await imp('sheetpage.js');
  const you = { role: 'player', userId: 'pat' }, full = fight(), S = view(full, you);
  const draw = (e) => {
    const root = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] };
    drawSheet(root, e, { S, dm: false, mine: (x) => x.owner === 'pat', act() {}, dry: () => '', spells: { shown: () => null, mount() {} }, chron: () => [], levelUp: '', banner: () => '', bindBanner() {}, isHomebrew: () => false, packOf: () => null });
    return root.innerHTML;
  };
  for (const e of Object.values(S.entities).filter((x) => x.abil)) {
    const html = draw(e);
    assert.match(html, /data-sh="abilities"/);
    assert.doesNotMatch(html, /sheet-popout|sheet-inspire|sheet-refresh/, 'no DM control, and no window from a window');
  }
});

// The pop-out's code, followed import by import from the page's script (the rules under ./shared are pure and left out).
test('a pop-out imports no transport, app or renderer, and none of its files names the seat or the solo save', () => {
  const src = (f) => readFileSync(join(here, '..', f), 'utf8'), seen = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const m of src(file).matchAll(/(?:^\s*(?:import|export)\s[^;'"]*?from\s+|^\s*import\s+)['"](\.[^'"]+)['"]/gm)) if (!m[1].startsWith('./shared/')) walk(relative('/', join('/', dirname(file), m[1])));
  };
  walk('popout.js'); walk('popout-panels.js');
  assert.ok(seen.has('tracker.js') && seen.has('popchannel.js'), [...seen].join());
  for (const f of ['transport.js', 'app.js', 'renderer.js', 'render-three.js', 'windowseat.js', 'solowriter.js', 'popowner.js']) assert.ok(!seen.has(f), `${f} is imported`);
  for (const f of seen) { assert.ok(!f.startsWith('vendor'), f); assert.ok(existsSync(join(here, '..', f)), f); assert.doesNotMatch(src(f), /hextable\.(session|lastSession|solo)\b/, f); }
  const shellSrc = src('popout.js');
  assert.deepEqual([...shellSrc.matchAll(/import\('([^']+)'\)/g)].map((m) => m[1]), ['./popout-panels.js']);
});

// The game page loads the game itself, so that its `load` comes after the game has run; a pop-out has a page of its own.
test('index.html loads app.js; popout.html loads popout.js alone, with the game page\'s style sheets and its own, by relative addresses', () => {
  const src = (f) => readFileSync(join(here, '..', f), 'utf8'), game = src('index.html'), pop = src('popout.html');
  const scripts = (html) => [...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
  const sheets = (html) => [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1]);
  assert.deepEqual(scripts(game), ['<script type="module" src="./app.js">']);
  assert.deepEqual(scripts(pop), ['<script type="module" src="./popout.js">']);
  assert.deepEqual(sheets(pop), [...sheets(game), './popout.css']);
  assert.doesNotMatch(pop, /<canvas|modulepreload|app\.js"/);
  for (const m of pop.matchAll(/(?:src|href)="([^"]+)"/g)) assert.match(m[1], /^\.\//, `${m[1]} would miss in a sub-path`);
});

test('a guest pack is lent with its mark, so it sits beside the table\'s own pack of that id', () => {
  const own = JSON.parse(readFileSync(join(here, '../../rules/test/fixtures/sample-pack.json'), 'utf8'));
  const guest = { ...structuredClone(own), spells: [{ ...structuredClone(own.spells[0]), id: 'hb-sample-guest-dart', name: 'Guest Dart' }] };
  for (const k of Object.keys(guest)) if (Array.isArray(guest[k]) && k !== 'spells') delete guest[k];
  panels.installPacks([own, { guest: true, doc: guest }]);
  assert.equal(CONTENT.spells['hb-sample-guest-dart']?.name, 'Guest Dart');
  panels.installPacks([]);
});
