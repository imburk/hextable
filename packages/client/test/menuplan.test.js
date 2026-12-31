// docs/specs/menu.md (stages M1 and M2): the menu as a list of names, the turn chip's words, and where the die and the menu button go. All pure (menuplan.js).
// The page code is laid beside the rules as ./shared, as tracker.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'menuplan-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { menuPlan, pickPlan, heroState, turnChip, dieHome, menuHome, panelShape, chipsUp } = await import(pathToFileURL(join(tmp, 'menuplan.js')));
const { screenTurnLine, turnHome } = await import(pathToFileURL(join(tmp, 'tracker.js')));
const { lineHTML, markHTML } = await import(pathToFileURL(join(tmp, 'linkdot.js')));
const { apply, current } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { view } = await import(pathToFileURL(join(tmp, 'shared/view.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));

const DM = { role: 'dm', userId: 'dm' }, PAT = { role: 'player', userId: 'pat' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function table() {
  const s = newGame(7);
  ok(apply(s, { type: 'claim', entity: 'fighter', user: 'pat', userName: 'Pat' }, PAT));
  return s;
}
function fight() {
  const s = table(), foe = Object.values(s.entities).find((e) => e.side === 'foe');
  ok(apply(s, { type: 'startEncounter', center: foe.pos, radius: 14 }, DM));
  return s;
}
const turnOf = (s, id) => { const i = s.encounter.order.findIndex((o) => o.id === id); assert.ok(i >= 0, id); s.encounter.turn = i; return s; };
const foeId = (s) => s.encounter.order.map((o) => o.id).find((id) => s.entities[id].side === 'foe');
const pat = (e) => e.owner === 'pat';
const ids = (p) => p.rows.map((r) => r.id);

test('the rows the list takes from the table: Party with its health out of a fight, and DM tools with what waits for the DM; no chip', () => {
  const s = table(), p = menuPlan(s, { plays: pat });
  assert.deepEqual(ids(p), ['turns']);
  assert.equal(p.rows[0].name, 'Party');
  assert.match(p.rows[0].sum, / \d+\/\d+/);
  assert.equal(p.chip, null, 'no chip out of a fight');
  const dm = menuPlan(s, { dm: true, dmWaiting: 2 });
  assert.deepEqual(ids(dm), ['turns', 'dm']); assert.equal(dm.rows[1].sum, 'Waiting (2)');
  assert.deepEqual(menuPlan(null), { rows: [], chip: null }, 'before a table');
});

test('in a fight the first row is Turns with the round and who is up, and the chip says the same', () => {
  const s = fight(); turnOf(s, foeId(s));
  const p = menuPlan(s, { plays: pat });
  assert.equal(p.rows[0].name, 'Turns');
  assert.match(p.rows[0].sum, /^Round 1 \u00b7 /);
  assert.ok(p.chip && p.chip.text.startsWith(p.rows[0].sum), 'the row and the chip agree');
});

test('the chip: another creature\'s turn says the round, the name and how long until me; my turn is filled and says "Your turn: <name>"', () => {
  const s = fight(), foe = foeId(s);
  turnOf(s, foe);
  const c = turnChip(s, pat, { turn: { youIn: true } });
  assert.equal(c.round, 'Round 1'); assert.equal(c.who, s.entities[foe].name); assert.match(c.rest, /^you (next|in \d+)$/); assert.equal(c.mine, false);
  assert.equal(c.text, `Round 1 \u00b7 ${s.entities[foe].name} \u00b7 ${c.rest}`);
  assert.ok(screenTurnLine(s, pat, { youIn: true }).text.endsWith(c.rest), 'the wait is the turn line\'s own');
  turnOf(s, 'fighter');
  const m = turnChip(s, pat, { turn: { youIn: true }, home: 'sheet' });
  assert.equal(m.text, `Round 1 \u00b7 Your turn: ${s.entities.fighter.name}`); assert.equal(m.mine, true); assert.equal(m.rest, '');
});

test('the DM\'s chip: a hero another player plays carries the player\'s name; a creature run by hand says "you run it" and is filled', () => {
  const s = turnOf(fight(), 'fighter');
  const dmPlays = (e) => e.side === 'party' && !e.owner;
  const c = turnChip(s, dmPlays, { turn: { dm: true, youIn: false, player: (e) => (e.owner ? 'Pat' : null) }, home: turnHome(s, { plays: dmPlays, dm: true }) });
  assert.equal(c.text, `Round 1 \u00b7 ${s.entities.fighter.name} (Pat)`); assert.equal(c.mine, false);
  const foe = foeId(s); turnOf(s, foe);
  const by = { plays: dmPlays, dm: true, auto: false, byAI: () => false };
  assert.equal(turnHome(s, by), 'sheet');
  const r = turnChip(s, dmPlays, { turn: { dm: true, youIn: false }, home: turnHome(s, by) });
  assert.equal(r.text, `Round 1 \u00b7 ${s.entities[foe].name} \u00b7 you run it`); assert.equal(r.mine, true);
  assert.equal(turnHome(s, { ...by, auto: true, byAI: () => true }), 'arc', 'not while the auto-play runs it');
});

// The valley as tracker.test.js makes it: the party sees by light, and a goblin that is invisible to them is in the fight.
test('the chip tells a player nothing the turn line did not: an unseen creature\'s turn is "Something moves unseen", with no name', () => {
  const s = newGame(7);
  ok(apply(s, { type: 'claim', entity: 'fighter', user: 'pat', userName: 'pat' }, PAT));
  ok(apply(s, { type: 'setting', key: 'sight', value: 'light' }, DM));
  const foe = Object.values(s.entities).find((e) => e.side === 'foe');
  const ghost = s.entities[ok(apply(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: foe.pos.q + 1, r: foe.pos.r }, name: 'Secretgoblin' }, DM)).events[0].id];
  ok(apply(s, { type: 'condition', actor: ghost.id, condition: 'invisible' }, DM));
  ok(apply(s, { type: 'place', actor: 'fighter', to: { q: foe.pos.q - 1, r: foe.pos.r } }, DM));
  ok(apply(s, { type: 'startEncounter', center: foe.pos }, DM));
  for (let i = 0; i < 20 && current(s) !== ghost.id; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  assert.equal(current(s), ghost.id, 'the hidden case happened: the turn is the unseen goblin\'s');
  const v = view(s, PAT), line = screenTurnLine(v, pat, { youIn: true }), c = turnChip(v, pat, { turn: { youIn: true } });
  assert.match(line.text, /Something moves unseen$/);
  assert.equal(c.text, line.text, 'the chip is the turn line\'s own words');
  assert.equal(c.mine, false);
  const all = JSON.stringify(menuPlan(v, { plays: pat }));
  assert.ok(!all.includes('Secretgoblin') && !all.includes(ghost.id), 'the hidden creature is not named in the chip or anywhere in the list');
  assert.ok(JSON.stringify(menuPlan(s, { dm: true })).includes('Secretgoblin'), 'the DM\'s chip names it (the guard is the view, not the plan)');
});

test('the connection is a line at the foot: the word and the sentence, and the DM\'s for a player; the mark on the menu button only when it is not good', () => {
  assert.match(lineHTML({ state: 'good', text: '48 ms' }, 'good'), /<b>Connection: Good<\/b><span>48 ms<\/span><span class="ld-dm">The DM's connection: good<\/span>/);
  assert.equal(markHTML({ state: 'good', text: '' }), '', 'a good link puts nothing on the menu button');
  assert.match(markHTML({ state: 'shaky', text: '' }), /ld-shaky[\s\S]*<span class="ld-word">Shaky<\/span>/, 'a shape and its word, not colour alone');
  assert.match(markHTML({ state: 'lost', text: '' }), /ld-lost[\s\S]*<span class="ld-word">Lost<\/span>/);
  const src = readFileSync(join(here, '../linkdot.js'), 'utf8');
  assert.doesNotMatch(src, /link-dot|link-note|aria-haspopup/, 'no button beside the die, and nothing pops up');
});

test('the die: confirm first, then the sheet away, back or out; the menu only when there is nobody to show', () => {
  assert.equal(dieHome({ wait: true, sheetOut: true, folded: ['sheet'] }), 'confirm');
  assert.equal(dieHome({ sheetOut: true }), 'close', 'a tap on the die while the sheet is out puts it away');
  assert.equal(dieHome({ folded: ['sheet'] }), 'back', 'the sheet that folded for an aim comes back by the die');
  assert.equal(dieHome({ folded: ['dm', 'map'] }), 'sheet', 'a folded page of the menu is the menu button\'s to bring back, not the die\'s');
  assert.equal(dieHome({}), 'sheet', 'in a fight and out of one, on my turn and off it');
  assert.equal(dieHome({ has: false }), 'menu', 'a player with no character yet: the menu holds "Pick who you play"');
});

test('the die with the fan turned on: confirm, away, back and my turn as before; at any other time it fans, or answers as the menu was', () => {
  const on = (o) => dieHome({ fan: true, ...o });
  assert.equal(on({ wait: true }), 'confirm');
  assert.equal(on({ sheetOut: true }), 'close');
  assert.equal(on({ fanOut: true, turn: true }), 'close', 'a second tap puts the fan away');
  assert.equal(on({ folded: ['sheet'] }), 'back');
  assert.equal(on({ turn: true }), 'sheet', 'a turn I run is the sheet');
  assert.equal(on({}), 'arc', 'out of a fight and off my turn: the fan');
  assert.equal(on({ has: false }), 'arc', 'a DM with nothing selected too');
  assert.equal(on({ folded: [] }), 'arc', 'a fan that folded under a question fans again');
  assert.equal(on({ pick: true, has: false }), 'menu', 'a player still to pick a character: the list holds the pick');
  assert.equal(on({ menuOut: true }), 'close', 'a page of the menu that is out is closed by the die, as it was with the fan');
  assert.equal(on({ folded: ['dm', 'map'] }), 'menu', 'and a page that folded comes back');
  assert.equal(dieHome({ turn: false }), 'sheet', 'off by default');
});

test('the menu button: the same corner opens and closes; it brings back a page that folded, never the sheet', () => {
  assert.equal(menuHome({}), 'open');
  assert.equal(menuHome({ menuOut: true, folded: ['dm'] }), 'close');
  assert.equal(menuHome({ folded: ['dm', 'map'] }), 'back');
  assert.equal(menuHome({ folded: ['sheet'] }), 'open', 'the sheet is the die\'s');
  assert.equal(menuHome({ folded: [] }), 'open');
});

test('the page: the menu button and the chip are in the top left, the badge is on the menu button, and the first level is a list in the panel', () => {
  const html = readFileSync(join(here, '../index.html'), 'utf8'), drawer = readFileSync(join(here, '../drawer.js'), 'utf8'), app = readFileSync(join(here, '../app.js'), 'utf8');
  assert.match(html, /<div id="topbar" hidden>\s*<button type="button" id="menu-open"[^>]*aria-controls="drawer"[^>]*>[\s\S]*?<b id="menu-badge" hidden><\/b><\/button>\s*<button type="button" id="turn-chip" hidden>/);
  assert.match(html, /<div id="menu-levels">\s*<!--[^>]*-->\s*<nav id="menu-root" class="menu-level"/, 'the list is a level of the panel');
  assert.match(html, /<p id="link-line" role="status" hidden><\/p>\s*<\/nav>/, 'the connection line is the foot of the list');
  assert.doesNotMatch(html, /id="(menu-arc|arc|menu-strip|strip-prev|strip-next|order|c-end|link-dot|link-note)"/);
  assert.doesNotMatch(drawer, /paintStrip/);       // the strip is gone; the fan round the die is a setting (settings.test.js), and the page has no element of it until it is fanned
  assert.match(drawer, /menuBtn\.addEventListener\('click', \(\) => menuTap\(menuBtn\)\)/);
  assert.match(app, /\$\('turn-chip'\)\.onclick = \(ev\) => D\.open\('turns', ev\.currentTarget\);/, 'a tap on the chip opens the menu at Turns');
  assert.match(app, /mountDot\(\{ transport: \(\) => T, line: \$\('link-line'\), mark: \$\('menu-link'\) \}\)/);
});

// M3: two shapes, the menu from the left and the sheet from the die.
test('the panel takes its shape from its page: the sheet rises from the bottom on a phone and is a column on the right on a computer; any other page comes from the left', () => {
  assert.deepEqual(panelShape({ leaf: 'sheet', cols: false }), { kind: 'sheet', shape: 'sheet', at: 'right', narrow: false });
  assert.deepEqual(panelShape({ leaf: 'sheet', cols: true }), { kind: 'sheet', shape: 'columns', at: 'right', narrow: false });
  for (const leaf of [null, 'turns', 'dice', 'log', 'settings', 'dm', 'about']) {
    assert.deepEqual(panelShape({ leaf, cols: true }), { kind: 'menu', shape: 'columns', at: 'left', narrow: false }, `${leaf} on a computer`);
    assert.deepEqual(panelShape({ leaf, cols: false }), { kind: 'menu', shape: 'columns', at: 'left', narrow: true }, `${leaf} on a phone: from the left, the width less 44 px`);
  }
  assert.equal(panelShape({ leaf: 'turns', cols: true, side: 'right' }).at, 'right', 'Setup may put the menu on the right');
  assert.equal(panelShape({ leaf: 'sheet', cols: true, side: 'right' }).at, 'left', 'and the sheet is then on the other side: the two pull-outs have two edges');
});
test('the page: the drawer reads panelShape, the phone\'s menu leaves 44 px of map, and the sheet\'s column moves the right-edge buttons in', () => {
  const drawer = readFileSync(join(here, '../drawer.js'), 'utf8'), css = readFileSync(join(here, '../drawer.css'), 'utf8');
  assert.match(drawer, /const \{ kind, shape, at \} = panelShape\(\{ leaf, cols, side \}\);/);
  assert.match(drawer, /document\.body\.dataset\.drawer = at;\s*document\.body\.dataset\.menuShape = shape;/);
  assert.match(css, /body\[data-menu-shape="columns"\]\[data-menu-wide="no"\] #drawer \{ width: calc\(\(100vw - 44px\) \/ var\(--ui\)\);/);
  assert.match(drawer, /const colW = open && kind === 'sheet' && shape === 'columns' \? `\$\{el\.offsetWidth\}px` : '0px'/, 'only the sheet\'s column takes room from the map\'s edge');
  assert.match(css, /#cam \{ right: calc\(12px \+ var\(--inset-r\)\); \}/, 'the camera buttons read it (Party and Fly do in style.css)');
});

test('Say, Undo and Redo go above the die only when a column on the right leaves them no room beside it: never with the die in that corner', () => {
  const need = 160;
  assert.equal(chipsUp({ column: 'right', token: 'center', room: 98, need }), true);
  assert.equal(chipsUp({ column: 'right', token: 'center', room: 188, need }), false);
  assert.equal(chipsUp({ column: 'right', token: 'left', room: 98, need }), true);
  assert.equal(chipsUp({ column: 'right', token: 'right', room: -404, need }), false);      // 1280 wide, a 420 px column, the die's right edge at 1264: the column ends above the die
  assert.equal(chipsUp({ column: null, token: 'center', room: -404, need }), false);
  assert.match(readFileSync(join(here, '../drawer.js'), 'utf8'), /toggle\('chips-up', chipsUp\(\{[^}]*token: tokenAt/);
});

test('pickPlan (#2340): "Play another hero" only at a table whose rule is on, for a player who has a hero, while one nobody plays was sent to them', () => {
  const s = table(), of = (who = {}) => pickPlan(view(s, PAT), { me: 'pat', ...who });
  assert.deepEqual([of().held, of().has, of().another], [1, true, false], 'off: no button');
  ok(apply(s, { type: 'setting', key: 'moreHeroes', value: 'on' }, DM));
  const open = of().open.map((e) => e.id);
  assert.ok(of().another && open.length > 0 && !open.includes('fighter'));
  assert.equal(of({ solo: true }).another, false);
  assert.equal(of({ dm: true }).another, false);
  assert.equal(pickPlan(view(s, { role: 'player', userId: 'sam' }), { me: 'sam' }).another, false, 'no hero yet: the first pick, not this');
  assert.equal(pickPlan(null, { me: 'pat' }).another, false);
  for (const id of open) ok(apply(s, { type: 'claim', entity: id, user: 'pat', userName: 'Pat' }, PAT));
  assert.deepEqual([of().held, of().another], [open.length + 1, false], 'all taken: no button');
});

test('pickPlan (#2342): where the table takes characters people bring, "Play another hero" is there with nobody left to pick', () => {
  const S = { entities: { a: { id: 'a', kind: 'pc', owner: 'pat' } }, settings: { moreHeroes: 'on' } };
  assert.equal(pickPlan(S, { me: 'pat' }).another, false);
  assert.equal(pickPlan(S, { me: 'pat', takes: true }).another, true);
  assert.equal(pickPlan({ ...S, settings: {} }, { me: 'pat', takes: true }).another, false);
});

test('a hero\'s row says "Your turn" only to who runs it: the DM reads whose turn it is (#2358)', () => {
  const x = { hp: 12, maxHp: 12, abil: {} };
  assert.equal(heroState(x, true), 'Your turn');
  assert.equal(heroState(x, true, 'Bo'), 'Bo\'s turn');
  assert.equal(heroState(x, true, ''), 'Their turn');
  assert.equal(heroState(x, false, 'Bo'), '12 / 12 HP');
  assert.equal(heroState({ ...x, hp: 0 }, true), 'Down');
});

test('pickPlan (#2367): a dead hero is not one they play, here or left behind in a place they watch from; one at 0 Hit Points is', () => {
  const s = table();
  s.entities.fighter.hp = 0;
  assert.equal(pickPlan(view(s, PAT), { me: 'pat' }).has, true);
  s.entities.fighter.dead = true;
  const p = pickPlan(view(s, PAT), { me: 'pat' });
  assert.deepEqual([p.held, p.has, p.another], [0, false, false]);
  assert.ok(p.open.length > 0);
  const away = (dead) => ({ entities: {}, watching: { mode: 'live', at: [] }, away: { a: { node: 'n', record: { owner: 'pat', kind: 'pc', ...(dead ? { dead } : {}) } } } });
  assert.equal(pickPlan(away(false), { me: 'pat' }).has, true);
  assert.equal(pickPlan(away(true), { me: 'pat' }).has, false);
});

test('whose hero (#2367): a corpse here does not offer another while a living one is elsewhere, and is nobody to speak as', async () => {
  const { livingOwn, livingHeroOf } = await import(pathToFileURL(join(tmp, 'menuplan.js')));
  const hero = (id, more = {}) => ({ id, owner: 'pat', side: 'party', kind: 'pc', ...more });
  const split = { entities: { a: hero('a', { dead: true }) }, away: { b: { node: 'n', record: hero('b') } } };
  assert.equal(pickPlan(split, { me: 'pat' }).has, true);
  assert.equal(livingHeroOf(split, 'pat'), true);
  // The DM's state keeps them in `parked`, so the Table panel counts them the same way; the record of the place in play is not read twice.
  const dm = { place: 'here', entities: { a: hero('a', { dead: true }) }, parked: { here: { entities: { old: hero('old') } } } };
  assert.equal(livingHeroOf(dm, 'pat'), false, 'a dead hero only: "has no character", with "Give a character"');
  dm.parked.mill = { entities: { b: hero('b') } };
  assert.equal(livingHeroOf(dm, 'pat'), true);
  assert.deepEqual(livingOwn({ a: hero('a', { dead: true }), c: hero('c') }, 'pat').map((e) => e.id), ['c']);
  const src = (f) => readFileSync(join(here, '..', f), 'utf8');
  assert.match(src('app.js'), /m\.role === 'player' && !livingHeroOf\(S, m\.id\)/);
  assert.match(src('app.js'), /e\.kind === 'pc' && !e\.dead && e\.owner === T\.you\.userId && levelReady\(e\)/);
  assert.equal(src('scenes.js').match(/livingOwn\(S\(\)\.entities, me\(\)\)/g).length, 2, 'the "speak as" list and who asks for a check');
});
