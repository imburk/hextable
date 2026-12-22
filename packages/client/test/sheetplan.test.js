// The sheet's plan as data (docs/specs/turn-from-sheet.md, Decisions 4 and 5; #2020 T2): the one order of the sections, the filters and what each shows, the budget on them, a filter with nothing and
// its reason, and a set of filters that does not change through a fight. Pure: no page. The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder, as
// groups.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'sheetplan-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const AP = await import(pathToFileURL(join(tmp, 'actionpanel.js')));
const { sheetPlan, groupsFor, panelContext, healsRow, SECTION_ORDER, FILTERS } = AP;
const { apply, current } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));
const { derive } = await import(pathToFileURL(join(tmp, 'shared/derive.js')));

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const ids = (rows) => rows.map((r) => r.id);
const A = { str: 14, dex: 12, con: 14, int: 10, wis: 16, cha: 16 };

// A game with the creature `who` in it: one of the starter four, a goblin, or a built druid (level 5).
function game(who, { fight = false, turn = true } = {}) {
  const s = newGame(7);
  let id = who;
  if (who === 'druid') {
    const r = derive({ name: 'Xan', class: 'druid', level: 5, subclass: 'land', abilities: A, skills: ['nature', 'perception'], choices: {}, spells: [] });
    assert.ok(r.record, 'druid is valid');
    ok(apply(s, { type: 'addCharacter', record: r.record, at: { q: 0, r: 3, z: 0 } }, DM));
    id = Object.keys(s.entities).find((k) => s.entities[k].name === 'Xan');
  } else if (who === 'goblin') id = Object.keys(s.entities).find((k) => /^goblin-warrior/.test(s.entities[k].monster ?? s.entities[k].kind ?? '') || /Goblin Warrior/.test(s.entities[k].name));
  assert.ok(id && s.entities[id], `${who} is in the game`);
  if (fight) {
    ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM));
    for (let i = 0; i < 60 && (turn ? current(s) !== id : current(s) === id); i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
    assert.equal(current(s) === id, turn, `${who}: ${turn ? 'its' : "another's"} turn`);
  }
  return { s, id };
}
const budgetOf = (s) => ({ ...s.encounter.budget, attacksLeft: 0 });
// The plan for `id`, as the page would ask for it: the creature's own turn passes the budget.
function planOf(x, filter = 'all') {
  const e = x.s.entities[x.id], ctx = panelContext(x.s, e, { dm: true }), G = groupsFor(x.s, e, ctx, { dm: true });
  const own = !!x.s.encounter && current(x.s) === x.id;
  return { e, G, p: sheetPlan(x.s, e, G, { filter, budget: own ? budgetOf(x.s) : null }) };
}
const filterIds = (p) => p.filters.map((f) => f.id);
const SEATS = [['fighter', true, true], ['fighter', true, false], ['fighter', false], ['cleric', true, true], ['cleric', true, false], ['cleric', false], ['druid', true, true], ['druid', true, false], ['druid', false], ['goblin', true, true], ['goblin', true, false]];
const each = (fn) => { for (const [who, fight, turn] of SEATS) fn(`${who}${fight ? (turn ? ' on its turn' : " on another's turn") : ' out of a fight'}`, game(who, { fight, turn }), who); };

test('the sections come in the one order, every one once, for each creature in a fight (own turn, another\'s) and out of one', () => {
  each((where, x) => {
    for (const f of FILTERS.map((d) => d.id)) {
      const { p } = planOf(x, f), got = p.sections.map((s) => s.id);
      assert.equal(new Set(got).size, got.length, `${where}, ${f}: a section once`);
      assert.deepEqual(got, SECTION_ORDER.filter((id) => got.includes(id)), `${where}, ${f}: in the order of the spec`);
    }
    const { p } = planOf(x);
    assert.equal(p.sections.at(-1).id, 'sheet', `${where}: the Sheet is last`);
    assert.ok(!p.sections.some((s) => s.id === 'heal'), `${where}: Heal is not a section`);
  });
  assert.deepEqual(SECTION_ORDER, ['explore', 'attacks', 'features', 'spells', 'move', 'defend', 'use', 'items', 'companions', 'reactions', 'rest', 'sheet']);
});

test('a fight opens with Attack first and no Explore or Rest; out of one Explore is first and there is no Attack, Move or Defend; a section with nothing is left out', () => {
  const f = planOf(game('fighter', { fight: true })).p.sections.map((s) => s.id), o = planOf(game('fighter')).p.sections.map((s) => s.id);
  assert.equal(f[0], 'attacks'); assert.ok(!f.includes('explore') && !f.includes('rest'));
  assert.equal(o[0], 'explore'); assert.ok(!o.some((id) => ['attacks', 'move', 'defend'].includes(id)));
  assert.ok(!planOf(game('fighter', { fight: true })).p.sections.some((s) => s.id === 'spells'), 'a fighter has no Cast');
  assert.ok(f.indexOf('features') < f.indexOf('spells') || !f.includes('spells'), 'Features comes before Cast');
  const w = planOf(game('druid', { fight: true })).p.sections.map((s) => s.id);
  assert.ok(w.indexOf('features') >= 0 && w.indexOf('features') < w.indexOf('spells'), `a druid: Features (Wild Shape) before Cast: ${w}`);
});

test('under All no row is there twice, and every row of every group is there once (in a fight: every offered one)', () => {
  each((where, x) => {
    const { G, p } = planOf(x), rows = p.sections.flatMap((s) => s.rows), seen = ids(rows);
    assert.equal(new Set(seen).size, seen.length, `${where}: a row once: ${seen.filter((id, i) => seen.indexOf(id) !== i)}`);
    for (const g of G.groups.filter((y) => !['heal', 'reactions'].includes(y.id))) for (const r of G.fight ? g.rows.filter(AP.offered) : g.rows) assert.ok(seen.includes(r.id), `${where}: ${g.id} row ${r.id} is under All`);
    for (const r of G.groups.find((y) => y.id === 'heal')?.rows.filter((y) => !G.fight || AP.offered(y)) ?? []) assert.ok(seen.includes(r.id), `${where}: healing row ${r.id} is under All`);
    if (G.fight) for (const r of rows) assert.ok(AP.offered(r), `${where}: ${r.id} is greyed and not offered`);
  });
});

test('a healing feature, spell or item is in the section of the thing that heals, and the Heal filter shows exactly the healing rows, each under that section', () => {
  const hurt = game('fighter', { fight: true }); hurt.s.entities.fighter.hp = 3;       // at full Hit Points Second Wind is greyed, and a fight does not offer a greyed row
  const fi = planOf(hurt);
  assert.ok(ids(fi.p.sections.find((s) => s.id === 'features').rows).includes('feat:second-wind'), 'Second Wind is a feature');
  const sw = planOf(hurt, 'heal').p;
  assert.deepEqual(sw.sections.map((s) => s.id), ['features']);
  const whole = planOf(game('fighter', { fight: true }), 'heal').p;
  assert.equal(whole.count, 0, 'unhurt, nothing to heal now'); assert.ok(whole.why.length > 0, `and it says why: ${whole.why}`);
  assert.ok(whole.filters.find((y) => y.id === 'heal').dim);
  const cl = planOf(game('cleric', { fight: true }), 'heal').p;
  assert.deepEqual(ids(cl.sections.flatMap((s) => s.rows)).filter((id) => id.startsWith('spell:')).sort(), ['spell:cure-wounds', 'spell:healing-word']);
  assert.ok(cl.sections.every((s) => s.rows.every((r) => healsRow(r) || /^(stabilize|shake):/.test(r.id))), 'only healing rows');
  const free = planOf(game('cleric'), 'heal').p;
  assert.ok(free.sections.length > 0 && free.line === `Showing: Heal (${free.count})`);
});

test('each kind shows its own section alone; Item is In reach and Items; a time shows what costs it, under the section it lives in, each row once', () => {
  const x = game('cleric', { fight: true }), all = planOf(x);
  for (const [f, sec] of [['attack', ['attacks']], ['cast', ['spells']], ['move', ['move']], ['defend', ['defend']], ['item', ['items']]]) {
    const p = planOf(x, f).p;
    assert.deepEqual(p.sections.map((s) => s.id), sec, `${f}`);
    assert.equal(p.line, `Showing: ${FILTERS.find((d) => d.id === f).label} (${p.count})`);
  }
  assert.deepEqual(ids(planOf(x, 'cast').p.sections[0].rows), ids(all.G.groups.find((g) => g.id === 'spells').offered), 'Cast is the Cast group as the fight offers it');
  for (const f of ['action', 'bonus', 'reaction']) {
    const p = planOf(x, f).p, rows = p.sections.flatMap((s) => s.rows);
    assert.equal(new Set(ids(rows)).size, rows.length, `${f}: each row once`);
    for (const r of rows) assert.equal(r.time, f, `${f}: ${r.id} costs it`);
  }
  assert.deepEqual(ids(planOf(x, 'bonus').p.sections.flatMap((s) => s.rows)), ids(AP.bonusRows(x.s, x.s.entities.cleric).rows.filter(AP.offered)), 'Bonus Action is what bonusRows says');
  assert.deepEqual(planOf(x, 'bonus').p.sections.map((s) => s.id), ['spells'], 'under its section: the cleric\'s Bonus Actions are spells');
  assert.ok(ids(planOf(x, 'action').p.sections.find((s) => s.id === 'move').rows).includes('dash'), 'Dash is under Move');
  // Free: only rows whose time is free.
  const fr = planOf(x, 'free').p;
  for (const r of fr.sections.flatMap((s) => s.rows)) assert.equal(r.time, 'free');
});

test('every row a time filter shows is a row of a group (no orphan), for every seat', () => {
  each((where, x) => {
    const { G } = planOf(x), held = new Set(G.groups.flatMap((g) => g.rows).map((r) => r.id));
    for (const f of ['action', 'bonus', 'reaction', 'free']) for (const r of planOf(x, f).p.sections.flatMap((s) => s.rows)) assert.ok(held.has(r.id), `${where}, ${f}: ${r.id} is in a group`);
  });
});

test('the filters: All first, the four times, then the kinds the creature has; exactly one is on; a filter that is not the creature\'s falls back to All', () => {
  const f = planOf(game('fighter', { fight: true })).p;
  assert.deepEqual(filterIds(f).slice(0, 5), ['all', 'action', 'bonus', 'reaction', 'free']);
  assert.ok(!filterIds(f).includes('cast') && filterIds(f).includes('attack'), 'a fighter has no Cast');
  assert.ok(planOf(game('cleric', { fight: true })).p.filters.some((y) => y.id === 'cast'));
  assert.ok(!filterIds(planOf(game('fighter')).p).includes('attack'), 'out of a fight there is no Attack filter');
  const parts = f.filters.map((y) => y.part);
  assert.deepEqual(parts, [...parts].sort((a, b) => ['', 'time', 'kind'].indexOf(a) - ['', 'time', 'kind'].indexOf(b)), 'the times before the kinds');
  each((where, x) => {
    for (const d of FILTERS) { const { p } = planOf(x, d.id); assert.equal(p.filters.filter((y) => y.on).length, 1, `${where}, ${d.id}: one is chosen`); assert.equal(p.filter, p.filters.find((y) => y.on).id); }
  });
  const none = planOf(game('fighter', { fight: true }), 'cast').p;
  assert.equal(none.filter, 'all'); assert.equal(none.line, '');
  assert.equal(planOf(game('fighter', { fight: true })).p.line, '', 'All says nothing');
  for (const y of f.filters) { assert.ok(y.label && y.short, y.id); assert.ok(['ready', 'spent', 'none'].includes(y.state), y.id); }
});

test('the budget is on the filters on the creature\'s own turn: ready and spent after an action, the feet left, a Reaction through the fight', () => {
  const x = game('fighter', { fight: true }), by = (id) => planOf(x).p.filters.find((y) => y.id === id);
  assert.deepEqual([by('action').state, by('action').sub, by('bonus').state, by('bonus').sub, by('reaction').sub], ['ready', 'ready', 'ready', 'ready', 'ready']);
  assert.equal(by('move').sub, `${x.s.encounter.budget.move} ft left`);
  assert.equal(by('free').state, 'none'); assert.equal(by('free').sub, '');
  ok(apply(x.s, { type: 'dodge', actor: x.id }, DM));
  assert.deepEqual([by('action').state, by('action').sub], ['spent', 'spent'], 'the Action is spent by Dodge');
  assert.equal(by('bonus').state, 'ready', 'the Bonus Action is not');
  x.s.encounter.budget.bonus = 0; assert.deepEqual([by('bonus').state, by('bonus').sub], ['spent', 'spent']);
  x.s.encounter.budget.move = 10; assert.equal(by('move').sub, '10 ft left');
  x.s.entities[x.id].reactionUsed = true; assert.deepEqual([by('reaction').state, by('reaction').sub], ['spent', 'spent']);
  // During an Attack action: the attacks left; with a second action (Haste) the number ready.
  const e = x.s.entities[x.id], G = groupsFor(x.s, e, panelContext(x.s, e, { dm: true }), { dm: true });
  const at = (b) => sheetPlan(x.s, e, G, { budget: b }).filters.find((y) => y.id === 'action');
  assert.deepEqual([at({ ...x.s.encounter.budget, action: 0, attacks: [[{ left: 1 }]], attacksLeft: 1 }).state, at({ ...x.s.encounter.budget, action: 0, attacks: [[{ left: 1 }]], attacksLeft: 1 }).sub], ['ready', '1 attack left']);
  assert.equal(at({ ...x.s.encounter.budget, action: 0, attacks: [[{ left: 2 }]], attacksLeft: 2 }).sub, '2 attacks left');
  // Out of a fight, and on another's turn, there is no second line (a Reaction apart).
  for (const y of planOf(game('fighter')).p.filters) assert.deepEqual([y.state, y.sub], ['none', ''], `out of a fight: ${y.id}`);
  const other = planOf(game('fighter', { fight: true, turn: false })).p.filters;
  assert.deepEqual(other.filter((y) => y.sub && y.id !== 'reaction').map((y) => y.id), [], 'only the Reaction on another\'s turn');
  assert.equal(other.find((y) => y.id === 'reaction').sub, 'ready');
  // Passing a budget on someone else's turn changes nothing.
  const oe = game('fighter', { fight: true, turn: false }), e2 = oe.s.entities[oe.id], G2 = groupsFor(oe.s, e2, panelContext(oe.s, e2, { dm: true }), { dm: true });
  assert.deepEqual(sheetPlan(oe.s, e2, G2, { budget: { action: 1, bonus: 1, move: 30, dashes: 0 } }).filters.map((y) => y.sub), other.map((y) => y.sub));
});

test('a filter with nothing now stays in its place, dimmed; chosen, it says why in the engine\'s words', () => {
  const x = game('fighter', { fight: true });
  x.s.encounter.budget.bonus = 0;
  const e = x.s.entities[x.id], bonus = planOf(x).p.filters.find((y) => y.id === 'bonus');
  assert.ok(bonus.dim && bonus.n === 0, 'Bonus Action is dim with nothing');
  const p = planOf(x, 'bonus').p;
  assert.deepEqual(p.sections.filter((s) => s.rows.length), []);
  assert.equal(p.filter, 'bonus'); assert.equal(p.line, 'Showing: Bonus Action (0)');
  assert.equal(p.why, AP.bonusRows(x.s, e).why); assert.match(p.why, /Bonus Action/);
  x.s.encounter.budget.action = 0;
  const a = planOf(x, 'action').p;
  assert.equal(a.count, 0); assert.match(a.why, /already used an action this turn/);
  assert.ok(a.filters.find((y) => y.id === 'action').dim);
  // Free has nothing for this fighter: dim, and the words say so.
  const fr = planOf(x, 'free').p; if (fr.count === 0) assert.match(fr.why, /free/);
  // A kind with nothing now: its own group's words.
  const w = game('cleric', { fight: true });
  w.s.entities[w.id].slots = Object.fromEntries(Object.keys(w.s.entities[w.id].slots).map((l) => [l, 0]));
  const c = planOf(w, 'cast').p, ce = planOf(w).p.filters.find((y) => y.id === 'cast');
  assert.equal(ce.dim, c.count === 0);
  if (c.count === 0) assert.ok(c.why.length > 0, `Cast says why: ${c.why}`);
  // Heal with no healer: the engine's line.
  const hp = planOf(game('goblin', { fight: true }), 'heal').p;
  assert.equal(hp.filter, 'all', 'a goblin has no Heal filter');
});

test('a creature\'s set of filters is the same through a fight: every turn, after each action, on another\'s turn', () => {
  for (const who of ['fighter', 'cleric', 'druid', 'rogue', 'wizard']) {
    const x = game(who, { fight: true }), first = filterIds(planOf(x).p);
    ok(apply(x.s, { type: 'dodge', actor: x.id }, DM));
    assert.deepEqual(filterIds(planOf(x).p), first, `${who}: after the Action`);
    x.s.encounter.budget.bonus = 0; x.s.encounter.budget.move = 0;
    assert.deepEqual(filterIds(planOf(x).p), first, `${who}: with the Bonus Action and the Move spent`);
    x.s.entities[x.id].reactionUsed = true;
    assert.deepEqual(filterIds(planOf(x).p), first, `${who}: with the Reaction spent`);
    for (let i = 0; i < 40 && current(x.s) === x.id; i++) ok(apply(x.s, { type: 'endTurn', actor: current(x.s) }, DM));
    assert.deepEqual(filterIds(planOf(x).p), first, `${who}: on another's turn`);
    for (let i = 0; i < 40 && current(x.s) !== x.id; i++) ok(apply(x.s, { type: 'endTurn', actor: current(x.s) }, DM));
    assert.deepEqual(filterIds(planOf(x).p), first, `${who}: on its next turn`);
    // The buttons keep their places whichever is chosen.
    for (const d of first) assert.deepEqual(filterIds(planOf(x, d).p), first, `${who}: ${d} chosen`);
  }
});

test('a hero who is down, and a creature the table only watches, have the sheet alone and the one filter', () => {
  const x = game('fighter', { fight: true });
  x.s.entities[x.id].hp = 0;
  const { p } = planOf(x);
  assert.deepEqual(filterIds(p), ['all']);
  assert.deepEqual(p.sections.map((s) => s.id), ['sheet']);
  assert.equal(planOf(x, 'attack').p.filter, 'all');
  assert.equal(p.line, '');
  // Watching a foe: not ours to run.
  const f = game('goblin', { fight: true, turn: false }), e = f.s.entities[f.id], G = groupsFor(f.s, e, panelContext(f.s, e, { mine: false }), {});
  assert.deepEqual(sheetPlan(f.s, e, G).sections.map((s) => s.id), ['sheet']);
});

test('a goblin the DM runs has Attack, Move and Defend and its stat block under Sheet; the plan is the same shape as a hero\'s', () => {
  const x = game('goblin', { fight: true }), { p } = planOf(x);
  assert.deepEqual(p.sections.map((s) => s.id).filter((id) => ['attacks', 'move', 'defend', 'sheet'].includes(id)), ['attacks', 'move', 'defend', 'sheet']);
  assert.ok(!filterIds(p).includes('cast'));
  assert.ok(p.filters.find((y) => y.id === 'action').state === 'ready');
});

test('a creature merged into stone: the stone comes first, then its self spells; still one of each', () => {
  const x = game('wizard', { fight: true }), e = x.s.entities[x.id];
  e.melded = { fx: 'none' };
  const G = groupsFor(x.s, e, panelContext(x.s, e, { dm: true }), { dm: true }), p = sheetPlan(x.s, e, G, { budget: budgetOf(x.s) });
  assert.equal(p.sections[0].id, 'stone');
  assert.equal(p.sections.at(-1).id, 'sheet');
});

test('sheetPlan does not change the state or the groups it is given', () => {
  const x = game('cleric', { fight: true }), { e, G } = planOf(x), before = JSON.stringify([x.s, G.groups.map((g) => g.rows.map((r) => r.id))]);
  for (const d of FILTERS) sheetPlan(x.s, e, G, { filter: d.id, budget: budgetOf(x.s) });
  assert.equal(JSON.stringify([x.s, G.groups.map((g) => g.rows.map((r) => r.id))]), before);
});
