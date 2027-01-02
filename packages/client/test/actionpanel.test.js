// The action panel's pure part (docs/specs/table-ui.md, Decision 6): which tabs, when (`panelContext`), what Explore offers first
// (`rankExplore`), and how a pill says it ends. The client imports the rules as ./shared, so the test lays the two side by side in a
// temporary folder, as tracker.test.js does. Run with the rest by `npm test` (it matches packages/*/test/*.test.js).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'actionpanel-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { SPELLS } = await import(pathToFileURL(join(tmp, 'shared/content/index.js')));
const { panelContext, rankExplore, howItEnds, statusHtml, reactionState, attackRows, bonusRows, moveRows, moveBudget, tabRows, feetShown, spellRows, readyRows, pinsOf, togglePin, noteCast, RECENT_MAX, slotStrip, filterSpells, sortSpells, noFilters, filtersOn, castGroup, spellRow, findSpells, findShown, FIND_MIN, untrainedLine, itemRows, healsRow, handRows, gearRows, lightRow, potionTargets, featureRows: panelFeatureRows, sheetPlan } = await import(pathToFileURL(join(tmp, 'actionpanel.js')));
const { skillBonus } = await import(pathToFileURL(join(tmp, 'classes.js')));
const { findWords, findRow } = await import(pathToFileURL(join(tmp, 'actionpanel.js')));
const { titleOf } = await import(pathToFileURL(join(tmp, 'dice.js')));
const { digitIndex, tabAt } = await import(pathToFileURL(join(tmp, 'actionpanel.js')));       // #1840
const { hitDieRows, dieOf, restOpenFor, stabilizeRows, shakeRows, groupRows, groupsFor, stepOutRow, meldedLeft, usableFirst } = await import(pathToFileURL(join(tmp, 'actionpanel.js')));
const { reactionsHtml } = await import(pathToFileURL(join(tmp, 'reactionsheet.js')));
const { castNote, exploreRows } = await import(pathToFileURL(join(tmp, 'actionpanel.js')));
const { chooserButtons, kindOf, strikeChoices, payFor, optionWhy } = await import(pathToFileURL(join(tmp, 'classes.js')));
const { apply, current } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));
const { derive } = await import(pathToFileURL(join(tmp, 'shared/derive.js')));
const { makeEntity } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { featureRows } = await import(pathToFileURL(join(tmp, 'features.js')));
const { gridOf } = await import(pathToFileURL(join(tmp, 'shared/grid.js')));

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const ids = (rows) => rows.map((r) => r.id);
const door = (s, at) => s.map.objects.push({ id: 'door', def: 'door-wooden', level: 'ground', at: { q: at.q, r: at.r }, edge: 0, state: 'closed' });

function fight() {
  const s = newGame(7);
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM));
  return s;
}

test('exploring: Explore, Spells, Features and Items', () => {
  const s = newGame(7), c = panelContext(s, s.entities.cleric);
  assert.equal(c.situation, 'explore');
  assert.deepEqual(c.tabs.map((t) => t.id), ['explore', 'spells', 'features', 'items']);
});

test('in a fight: what your turn has, and what another\'s has', () => {
  const s = fight(), cur = s.entities[current(s)];
  const mine = panelContext(s, cur, { dm: true });
  assert.equal(mine.situation, 'turn'); assert.deepEqual(mine.tabs.map((t) => t.id), ['attacks', 'spells', 'bonus', 'move', 'features', 'items']);
  const waiting = Object.values(s.entities).find((e) => e.kind === 'pc' && e.id !== cur.id && s.encounter.order.some((o) => o.id === e.id));
  const c = panelContext(s, waiting, { dm: true });
  assert.equal(c.situation, 'wait'); assert.deepEqual(c.tabs.map((t) => t.id), ['reactions', 'spells', 'features', 'items']);
});

test('Reactions is greyed with a reason when there is none to take, active and pulsing with a question waiting', () => {
  const s = fight(), pc = Object.values(s.entities).find((e) => e.kind === 'pc' && e.id !== current(s) && s.encounter.order.some((o) => o.id === e.id));
  pc.reactionUsed = true;
  let r = panelContext(s, pc, { dm: true }).tabs[0];
  assert.equal(r.ok, false); assert.match(r.why, /Reaction used this round/);
  s.prompt = { n: 1, reactor: pc.id, trigger: 'hit', options: [] };
  r = panelContext(s, pc, { dm: false }).tabs[0];
  assert.equal(r.pending, true);
  s.prompt = { waiting: true };
  assert.equal(reactionState(s, pc).pending, false);        // another player's question is not ours
  s.prompt = null; pc.reactionUsed = false;
  assert.equal(reactionState(s, pc).ok, reactionState(s, pc).why === '');
});

test('a creature that is down has one tab; a creature that is not yours has none', () => {
  const s = newGame(7), e = s.entities.rogue;
  e.hp = 0;
  assert.deepEqual(panelContext(s, e).tabs.map((t) => t.id), ['down']);
  e.hp = 5;
  assert.equal(panelContext(s, e, { mine: false }).situation, 'watch');
  assert.deepEqual(panelContext(s, e, { mine: false }).tabs, []);
});

test('Explore: a door that can be opened comes first; Search is in the top four where only a Search finds things', () => {
  const s = newGame(7), e = s.entities.fighter;
  assert.equal(s.settings.passiveFind, 'off');
  let rows = rankExplore(s, e);
  assert.ok(ids(rows).indexOf('search') <= 3, ids(rows).join());
  door(s, e.pos);
  rows = rankExplore(s, e);
  assert.match(rows[0].id, /^use:door/); assert.equal(rows[0].why, '');
  assert.ok(rows[0].grid);
  assert.ok(ids(rows).indexOf('search') <= 3);
});

test('Explore: Follow, and Lead the party for whoever controls the creature (formations, #304)', () => {
  const s = newGame(7), e = s.entities.fighter;
  assert.ok(ids(rankExplore(s, e, { dm: false })).includes('follow'));
  assert.ok(ids(rankExplore(s, e, { dm: false })).includes('lead'), 'a player may lead with their own creature');
  assert.ok(ids(rankExplore(s, e, { dm: true })).includes('lead'));
  e.follow = 'rogue';
  assert.ok(ids(rankExplore(s, e)).includes('stopFollow')); assert.ok(!ids(rankExplore(s, e)).includes('follow'));
  e.follow = null;
  assert.equal(rankExplore(s, e, { mode: { kind: 'follow' } }).find((r) => r.id === 'follow').armed, true);
});

test('Explore: Lead the party stays a tile when objects in reach push it past the first four, not under More (#1715)', () => {
  const s = newGame(7), e = s.entities.fighter;
  for (let i = 0; i < 4; i++) s.map.objects.push({ id: `door${i}`, def: 'door-wooden', level: 'ground', at: { q: e.pos.q, r: e.pos.r }, edge: i, state: 'closed' });
  const rows = rankExplore(s, e, { dm: true }), at = (id) => rows.findIndex((r) => r.id === id);
  assert.ok(rows.filter((r) => r.id.startsWith('use:')).length >= 3, 'objects are in reach');
  assert.ok(at('lead') > 3, 'it falls past the first four');
  assert.equal(rows[at('lead')].grid, true, 'and is still a tile');
  assert.equal(rows[at('follow')].grid, true === (at('follow') < 4));
  assert.ok(rows.filter((r) => !r.grid).length > 0, 'the rest still go under More');
});

test('Explore: where passive Perception helps, Search drops below the rows above; a find moves it up', () => {
  const s = newGame(7), e = s.entities.fighter;
  door(s, e.pos); ok(apply(s, { type: 'setting', key: 'passiveFind', value: 'all' }, DM));
  const rows = ids(rankExplore(s, e, { dm: true }));
  assert.ok(rows.indexOf('search') > rows.findIndex((x) => x.startsWith('use:')));
  assert.ok(rows.indexOf('search') > rows.indexOf('follow'));
  const found = ids(rankExplore(s, e, { dm: true, found: true }));
  assert.ok(found.indexOf('search') <= 3 && found.indexOf('search') < rows.indexOf('search') + 1);
});

test('Explore: hurt shortcuts, the DM\'s rests, ritual spells, light', () => {
  const s = newGame(7), c = s.entities.cleric;
  assert.ok(!ids(rankExplore(s, c)).some((x) => x.startsWith('heal:')));
  c.hp = 3;
  const heal = ids(rankExplore(s, c)).filter((x) => x.startsWith('heal:'));
  assert.ok(heal.length > 0, 'a cleric under half is offered healing');
  assert.ok(!ids(rankExplore(s, c, { dm: false })).includes('longRest'));
  const dm = ids(rankExplore(s, c, { dm: true }));
  assert.ok(dm.includes('longRest') && dm.includes('shortRest'));
  assert.ok(dm.indexOf('longRest') < dm.indexOf('hide'), 'a party member under half brings the rests up');
  s.entities.wizard.spells.push('alarm');
  assert.ok(ids(rankExplore(s, s.entities.wizard)).includes('ritual:alarm'));
  // Light: only where the party sees by light, it is not Bright, and the creature carries none. A player's row is greyed, the DM's is not.
  ok(apply(s, { type: 'setting', key: 'sight', value: 'light' }, DM));
  const dark = (who, dm) => rankExplore(s, s.entities[who], { dm }).find((r) => r.id === 'light');
  const had = dark('fighter', true);
  if (had) { assert.equal(had.why, ''); assert.match(dark('fighter', false).why, /Only the DM/); }
});

test('how a pill ends: a lasting effect, concentration, a condition, dying', () => {
  const s = newGame(7), e = s.entities.cleric;
  s.effects = [{ id: 'fx1', name: 'Bless', source: e.id, conc: true, lasts: '1 minute', until: { clock: s.clock + 10 }, parts: [{ target: e.id, modifier: {} }] }];
  const k = howItEnds(s, e, 'fx:fx1', { mine: true });
  assert.equal(k.title, 'Bless'); assert.equal(k.end, 'fx1');
  assert.match(k.lines.join(' '), /Concentrating on Bless/); assert.match(k.lines.join(' '), /Constitution save/); assert.match(k.lines.join(' '), /until/i);
  assert.equal(howItEnds(s, e, 'fx:fx1', { mine: false }).end, null);
  assert.equal(howItEnds(s, e, 'fx:gone'), null);
  e.cond.prone = {};
  assert.match(howItEnds(s, e, 'cond:prone').lines.join(' '), /start of your turn/);
  assert.match(howItEnds(s, e, 'cond:prone').lines.join(' '), /Until the DM removes it/);
  e.hp = 0; e.death = { s: 1, f: 0 };
  assert.match(howItEnds(s, e, 'dying').lines[0], /1✓ 0✗/);
  assert.match(howItEnds(s, e, 'dying').lines[0], /rolled for you as time passes/, 'out of a fight there is no turn');
  assert.doesNotMatch(howItEnds(s, e, 'dying').lines[0], /start of your turn/);
  s.encounter = { id: 1 };
  assert.match(howItEnds(s, e, 'dying').lines[0], /at the start of your turn/);
  delete s.encounter;
  const html = statusHtml(s, e, { mine: true, full: true });
  assert.match(html, /data-how="fx:fx1"/); assert.match(html, /data-how="cond:prone"/); assert.match(html, /Dying 1✓ 0✗/);
});

// ---------- T4a: the Attacks, Bonus, Move and Features tabs ----------
const hero = (sheet, at = { q: 0, r: 0, z: 0 }) => { const s = newGame(7); s.entities.hero = makeEntity(derive(sheet).record, { id: 'hero', kind: 'pc', side: 'party', pos: at, owner: 'u1' }); return s; };
const A = { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 10 };
const fighter = (level = 5) => ({ name: 'Tor', class: 'fighter', level, abilities: ABIL, skills: ['athletics', 'perception'], weapons: ['longsword'] });
const turnOf = (s, id) => { for (let i = 0; i < 20 && current(s) !== id; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM)); assert.equal(current(s), id); };
const inFightAs = (s, id) => { ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM)); turnOf(s, id); return s.entities[id]; };
const whys = (rows) => rows.filter((r) => r.why);

test('Attacks: a character\'s attacks with bonus, damage and reach; greyed with the engine\'s words once the action is spent', () => {
  const s = newGame(7), e = inFightAs(s, 'fighter');
  let rows = attackRows(s, e);
  assert.deepEqual(ids(rows).filter((i) => i.startsWith('atk:')), e.attacks.map((a) => `atk:${a.id}`));       // (a built hero also has the Unarmed Strike's grapple, push and prone rows)
  assert.match(rows[0].sub, /^\+\d+ to hit · .+ · reach 5 ft$/); assert.equal(rows[0].why, ''); assert.equal(rows[0].chip, 'Action');
  assert.deepEqual(rows[0].mode, { kind: 'attack', id: e.attacks[0].id });
  assert.equal(attackRows(s, e, { mode: rows[0].mode })[0].armed, true);
  s.encounter.budget.action = 0;
  rows = attackRows(s, e);
  assert.match(rows[0].why, /already used an action/);
  const other = s.entities[Object.keys(s.entities).find((k) => k !== e.id && s.entities[k].kind === 'pc')];
  assert.match(attackRows(s, other)[0].why, /isn't .+ turn/, 'on another\'s turn every row says so');
});

test('Attacks: a monster lists its actions, Multiattack, recharge and uses a day; the arming rows carry the mode they set', () => {
  const s = newGame(7), foe = Object.values(s.entities).find((e) => e.side === 'foe' && e.actions?.length);
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM)); turnOf(s, foe.id);
  const rows = attackRows(s, foe);
  assert.deepEqual(ids(rows), foe.actions.map((a) => `act:${a.id}`));
  for (const r of rows) assert.ok(['send', 'arm'].includes(r.kind) && (r.kind === 'send' ? r.send.type === 'act' : r.mode.kind === 'action'));
  const spent = { ...foe, spent: { [foe.actions[0].id]: true }, actions: foe.actions.map((a, i) => (i ? a : { ...a, recharge: [5, 6] })) };
  assert.match(attackRows(s, spent)[0].why, /has not recharged/);
  assert.match(attackRows(s, spent)[0].sub, /recharge 5–6/);
});

// The turn's budget is on the sheet's filters (#2020 T3), no longer in the status line.
const onFilters = (s, e, budget = { ...s.encounter.budget }) => Object.fromEntries(AP.sheetPlan(s, e, groupsFor(s, e, panelContext(s, e, { mine: true, dm: false }), {}), { budget }).filters.map((f) => [f.id, f.sub]));

test('Haste (#1066): with only the extra action left, Dash, Disengage and an attack are offered; Dodge and Search are not; the status shows the extra action', () => {
  const s = newGame(7), e = inFightAs(s, 'fighter');
  s.effects.push({ id: 'fxh', name: 'Haste', spell: 'haste', source: e.id, conc: true, lasts: '1 minute', until: null, parts: [{ target: e.id, extra: ['attack', 'dash', 'disengage', 'hide', 'utilize'] }] });
  ok(apply(s, { type: 'dodge', actor: e.id }, DM));
  assert.equal(s.encounter.budget.action, 0);
  const rows = moveRows(s, e);
  for (const id of ['dash', 'disengage']) assert.equal(rows.find((r) => r.id === id).why, '');
  for (const id of ['dodge', 'search']) assert.match(rows.find((r) => r.id === id).why, /already used an action/);
  assert.equal(attackRows(s, e).find((r) => r.id.startsWith('atk:')).why, '');
  assert.equal(onFilters(s, e).action, 'ready', 'the extra action is an action to use');
  ok(apply(s, { type: 'dash', actor: e.id }, DM));
  assert.match(moveRows(s, e).find((r) => r.id === 'dash').why, /already used an action/);
});

test('Move: Dash, Disengage, Dodge, Hide, Search and the objects in reach, each with its cost and its reason; the meter is the speed left', () => {
  const s = newGame(7), e = inFightAs(s, 'fighter');
  door(s, e.pos); const rows = moveRows(s, e);
  assert.deepEqual(ids(rows).slice(0, 5), ['dash', 'disengage', 'dodge', 'leap', 'hide']);
  assert.ok(ids(rows).some((x) => x.startsWith('use:door')));
  assert.equal(rows.find((r) => r.id === 'dash').chip, 'Action'); assert.equal(whys(rows).filter((r) => r.id !== 'hide').length, 0);
  assert.deepEqual(moveBudget(s, e), { left: 30, max: 30, prone: false });
  ok(apply(s, { type: 'dash', actor: e.id }, DM));
  assert.deepEqual(moveBudget(s, e), { left: 60, max: 60, prone: false });
  const spent = moveRows(s, e);
  for (const id of ['dash', 'disengage', 'dodge', 'search']) assert.match(spent.find((r) => r.id === id).why, /already used an action/);
  assert.ok(spent.find((r) => r.id.startsWith('use:door')).chip, 'an object row names its cost');
  assert.equal(moveBudget(newGame(7), e), null, 'no budget outside a fight');
  const fly = moveRows(s, e, { fly: { aloft: true, alt: 0 } });
  assert.equal(fly.find((r) => r.id === 'fly-up').delta, 5); assert.match(fly.find((r) => r.id === 'fly-down').why, /as low as it goes/);
  assert.equal(moveRows(s, e, { fly: { aloft: true, alt: 10 } }).find((r) => r.id === 'fly-down').why, '');
});

test('Bonus: the Bonus Action things from every kind, and the reason when there is none left', () => {
  const s = hero({ ...fighter(2) }), e = inFightAs(s, 'hero');
  let b = bonusRows(s, e);
  assert.equal(b.available, true);
  assert.ok(ids(b.rows).includes('feat:second-wind'), ids(b.rows).join());
  assert.ok(b.rows.every((r) => r.time === 'bonus'));
  s.encounter.budget.bonus = 0;
  b = bonusRows(s, e);
  assert.equal(b.available, false); assert.match(b.why, /already used a Bonus Action/);
  assert.ok(b.rows.length && b.rows.every((r) => r.why), 'each row is greyed with the reason');
  // A wizard with a Bonus Action spell lists it; Nimble Escape and Cunning Action make the standard actions Bonus Actions.
  const w = newGame(7); w.entities.wizard.spells.push('misty-step');
  const we = inFightAs(w, 'wizard');
  assert.ok(ids(bonusRows(w, we).rows).includes('spell:misty-step'));
  const r = hero({ name: 'Ro', class: 'rogue', level: 2, abilities: { ...A, dex: 16 }, skills: ['stealth', 'perception', 'acrobatics', 'sleight-of-hand'], expertise: ['stealth', 'acrobatics'], weapons: ['shortsword'] });
  const re = inFightAs(r, 'hero');
  assert.deepEqual(ids(bonusRows(r, re).rows).sort(), ['dash-bonus', 'disengage-bonus', 'hide-bonus']);
  assert.equal(bonusRows(r, re).rows.find((x) => x.id === 'dash-bonus').send.bonus, true);
});

test('Bonus tab: a spell that lends a Bonus Action (Conjure Woodland Beings) offers Disengage while it lasts, and not after', () => {
  const w = newGame(7); w.entities.wizard.spells.push('conjure-woodland-beings'); w.entities.wizard.slots[4] = 1; w.entities.wizard.slotsMax[4] = 1;
  const we = inFightAs(w, 'wizard');
  assert.deepEqual(ids(bonusRows(w, we).rows).filter((x) => x.endsWith('-bonus')), []);
  ok(apply(w, { type: 'cast', actor: 'wizard', spell: 'conjure-woodland-beings', spare: [] }, DM));
  const row = bonusRows(w, we).rows.find((x) => x.id === 'disengage-bonus');
  assert.ok(row, 'Disengage (Bonus) is offered'); assert.equal(row.send.bonus, true);
  assert.deepEqual(ids(bonusRows(w, we).rows).filter((x) => x.endsWith('-bonus')), ['disengage-bonus']);
  ok(apply(w, { type: 'endEffect', actor: 'wizard', effect: w.effects.find((x) => x.name === 'Conjure Woodland Beings').id }, DM));
  assert.equal(bonusRows(w, we).rows.some((x) => x.id === 'disengage-bonus'), false);
});

test('Features: pips from what is left, how it comes back, a reason when none is left or it is not your turn', () => {
  const s = hero(fighter(5)), e = s.entities.hero;
  let rows = featureRows(s, e);
  const sw = rows.find((r) => r.id === 'feat:second-wind');
  assert.ok(sw, ids(rows).join());
  assert.equal(sw.chip, 'Bonus'); assert.ok(sw.pips.max >= 1 && sw.pips.left === sw.pips.max); assert.match(sw.pips.text, /^Back on a (Short|Long) Rest/);
  e.uses['second-wind'] = 0;
  assert.match(featureRows(s, e).find((r) => r.id === 'feat:second-wind').why, /no uses of Second Wind left/);
  const f = inFightAs(s, 'rogue'); void f;
  for (const r of featureRows(s, e).filter((x) => x.kind !== 'none')) assert.match(r.why, /isn't Tor's turn|no uses|full/, `${r.id}: ${r.why}`);
  assert.deepEqual(tabRows(s, e, 'features').map((r) => r.id), featureRows(s, e).map((r) => r.id));
});

test('Features: a chooser feature has a row that opens its card, with its pool as pips; a feature with uses and no button is listed without one', () => {
  const s = hero({ name: 'Pal', class: 'paladin', level: 5, subclass: 'devotion', abilities: { ...A, cha: 14 }, skills: ['athletics', 'religion'], weapons: ['longsword'] });
  const rows = featureRows(s, s.entities.hero), loh = rows.find((r) => r.id === 'feat:lay-on-hands');
  assert.ok(loh, ids(rows).join());
  assert.equal(loh.kind, 'chooser'); assert.equal(loh.feature, 'lay-on-hands'); assert.equal(loh.pips.unit, 'HP'); assert.equal(loh.pips.left, loh.pips.max);
  for (const r of rows) if (r.kind === 'none') assert.ok(r.sub, `${r.id} says why it has no button`);
});

test('movement left is shown in whole feet, rounded down, on a square map only; the pills and the Move tab agree', () => {
  const sq = { map: { grid: 'square' } }, hx = { map: { grid: 'hex' } };
  assert.equal(feetShown(sq, 30), 30);
  assert.equal(feetShown(sq, 30 - 5 * Math.SQRT2), 22);          // one diagonal step spent: 22.93 ft left shows as 22
  assert.equal(feetShown(sq, 9.999999999), 10, 'a float that fell a hair short of a whole foot is that foot');
  assert.equal(feetShown(sq, 0.4), 0);
  assert.equal(feetShown(hx, 22.93), 22.93, 'hex maps show the number as it is');
  assert.equal(feetShown({}, 12.5), 12.5);
  const s = newGame(7, { grid: 'square' }), e = inFightAs(s, 'fighter');
  s.encounter.budget.move = 30 - 5 * Math.SQRT2;
  assert.equal(moveBudget(s, e).left, 22);
  assert.equal(onFilters(s, e, { ...s.encounter.budget, attacksLeft: 0 }).move, '22 ft left');
  assert.doesNotMatch(statusHtml(s, e, { full: true }), /Move|Action|data-cost/, 'the status line holds no time chips');
});

// ---------- the Spells tab (T4b) ----------
const cleric = (s) => s.entities.cleric;
test('spell rows carry level, cost, range, concentration and kinds; a spell with kinds [] says nothing is known', () => {
  const s = newGame(7), rows = spellRows(s, cleric(s)), by = Object.fromEntries(rows.map((r) => [r.spell, r]));
  assert.deepEqual(rows.map((r) => r.spell).sort(), ['cure-wounds', 'healing-word', 'sacred-flame', 'shield-of-faith']);
  assert.equal(by['sacred-flame'].level, 0); assert.equal(by['healing-word'].cast, 'Bonus'); assert.equal(by['healing-word'].chip, 'Bonus');
  assert.match(by['sacred-flame'].sub, /Cantrip · 60 ft/); assert.ok(by['shield-of-faith'].conc); assert.match(by['shield-of-faith'].sub, /Concentration/);
  assert.ok(by['cure-wounds'].kinds.includes('healing'));
});

test('every spell row says its roll (#605): a save names the ability, a heal says none, and the tag is in the markup rules the CSS styles', () => {
  const s = newGame(7), by = Object.fromEntries(spellRows(s, cleric(s)).map((r) => [r.spell, r]));
  assert.equal(by['sacred-flame'].roll, 'save:dex'); assert.equal(by['cure-wounds'].roll, 'none'); assert.equal(by['healing-word'].roll, 'none');
  for (const r of Object.values(by)) assert.ok(/^(attack|none|save:(str|dex|con|int|wis|cha))$/.test(r.roll), r.spell);
});

test('the slot strip: one entry per level with what is left; Pact slots are one row labelled so', () => {
  const s = newGame(7), e = cleric(s);
  assert.deepEqual(slotStrip(e), [{ level: 1, left: 2, max: 2, label: 'Level 1' }]);
  e.slots[1] = 0; assert.equal(slotStrip(e)[0].left, 0);
  assert.deepEqual(slotStrip({ slots: { 3: 1 }, slotsMax: { 3: 2 }, pact: true }), [{ level: 3, left: 1, max: 2, label: 'Pact slots, level 3' }]);
  assert.deepEqual(slotStrip({ spells: [] }), [], 'no slots: no strip');
});

test('sort: Level groups Cantrips first, Name is one list, School and Casting time group', () => {
  const s = newGame(7), rows = spellRows(s, cleric(s));
  assert.deepEqual(sortSpells(rows, 'level').map((g) => g.head), ['Cantrips', 'Level 1']);
  assert.deepEqual(sortSpells(rows, 'name').map((g) => g.rows.map((r) => r.spell)), [['cure-wounds', 'healing-word', 'sacred-flame', 'shield-of-faith']]);
  assert.deepEqual(sortSpells(rows, 'school').map((g) => g.head), ['Abjuration', 'Evocation']);
  assert.deepEqual(sortSpells(rows, 'time').map((g) => g.head), ['Action', 'Bonus']);
  assert.deepEqual(sortSpells([], 'name'), []);
});

test('filters combine: any one chip of a kind, every kind that is on; Prepared is "not a cantrip"; a spell of unknown kind passes every Kind chip', () => {
  const s = newGame(7), rows = spellRows(s, cleric(s)), f = (o) => ({ ...noFilters(), ...o }), names = (o) => filterSpells(rows, f(o)).map((r) => r.spell).sort();
  assert.deepEqual(names({}), ['cure-wounds', 'healing-word', 'sacred-flame', 'shield-of-faith']);
  assert.deepEqual(names({ level: ['cantrip'] }), ['sacred-flame']);
  assert.deepEqual(names({ level: ['prepared'] }), ['cure-wounds', 'healing-word', 'shield-of-faith']);
  assert.deepEqual(names({ level: ['cantrip', 'prepared'] }).length, 4);
  assert.deepEqual(names({ level: ['prepared'], kind: ['healing'] }), ['cure-wounds', 'healing-word']);
  assert.deepEqual(names({ level: ['prepared'], kind: ['healing'], cast: ['Bonus'] }), ['healing-word']);
  assert.deepEqual(names({ cast: ['Action', 'Bonus'], conc: true }), ['shield-of-faith']);
  assert.deepEqual(names({ ritual: true }), []);
  const unknown = rows.map((r) => ({ ...r, kinds: [] }));
  assert.equal(filterSpells(unknown, f({ kind: ['damage'] })).length, 4, 'kind not known: shown under every kind');
  assert.equal(filtersOn(f({ level: ['cantrip'], kind: ['healing', 'damage'], can: true })), 4);
  assert.equal(castGroup({ time: 'minute' }), 'Longer'); assert.equal(castGroup({ time: 'reaction' }), 'Reaction');
});

test('Can cast now follows the greyed state; a spell with no slot left says so, and out of turn the engine\'s own words', () => {
  const s = fight(), cur = s.entities[current(s)], other = Object.values(s.entities).find((e) => e.id !== cur.id && e.spells?.length && s.encounter.order.some((o) => o.id === e.id));
  const rows = spellRows(s, other);
  assert.ok(rows.every((r) => r.why), 'not its turn: every row is greyed');
  assert.match(rows[0].why, /isn't .+ turn/);
  assert.equal(filterSpells(rows, { ...noFilters(), can: true }).length, 0);
  const mine = Object.values(s.entities).find((e) => e.spells?.includes('cure-wounds'));
  mine.slots[1] = 0;
  assert.ok(spellRows(s, mine).filter((r) => r.level > 0).every((r) => r.why));
});

test('a creature spell with nobody within its range is greyed "Nobody within N ft."; an area, a self spell and a spell with someone in range are not', () => {
  const s = newGame(7);
  const e = cleric(s), foes = Object.values(s.entities).filter((x) => x.side === 'foe');
  for (const x of Object.values(s.entities)) if (x.id !== e.id) x.pos = { q: e.pos.q + 40, r: e.pos.r };            // everyone far out of every range (the engine's list counts allies too)
  const by = Object.fromEntries(spellRows(s, e).map((r) => [r.spell, r]));
  assert.equal(by['sacred-flame'].why, 'Nobody within 60 ft.');
  assert.equal(by['healing-word'].why, '', 'it can be aimed at the caster');
  foes[0].pos = { q: e.pos.q + 1, r: e.pos.r };
  assert.equal(spellRows(s, e).find((r) => r.spell === 'sacred-flame').why, '');
});

test('Explore\'s healing shortcut for a spell jumps to its row in the Spells tab', () => {
  const s = newGame(7), e = cleric(s);
  e.hp = 2;
  const j = rankExplore(s, e).find((r) => r.id === 'heal:cure-wounds');
  assert.ok(j, 'a hurt cleric is offered Cure Wounds');
  assert.equal(j.jumpTab, 'spells'); assert.equal(j.jump, 'spell:cure-wounds');
  assert.ok(spellRows(s, e).some((r) => r.id === j.jump), 'the row it jumps to exists');
});

// ---------- the Items tab (T4b, E18) ----------
const DMCTX = { role: 'dm', userId: 'dm' };
const ABIL = { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 8 };
const sheetOf = (items) => ({ name: 'Brenna', class: 'fighter', level: 5, subclass: 'champion', abilities: ABIL, skills: ['athletics', 'perception'], choices: { 'fighting-style': 'defense' }, weapons: ['longbow'], items });
// A built character joins the party beside the others; returns its id.
function built(s, items) {
  const r = apply(s, { type: 'setSheet', sheet: sheetOf(items) }, DMCTX); ok(r);
  return r.events.find((x) => x.type === 'spawned').id;
}

test('items: a hand-typed creature has its kit as names only, no Use rows; the tab is drawn when something is carried', () => {
  const s = newGame(7), it = itemRows(s, s.entities.fighter);
  assert.deepEqual([it.uses, it.gear.map((g) => g.key)], [[], ['chain-mail']], 'no magic items: only its plain suit (T163)');
  assert.ok(it.also.includes('Longsword') && it.any, 'kit names are listed');
  assert.equal(itemRows(s, s.entities.m1).any, false, 'a monster carries nothing: no tab');
  assert.equal(itemRows(s, s.entities.m1).light, null);
  const m1 = s.entities.m1;
  assert.equal(sheetPlan(s, m1, groupsFor(s, m1, panelContext(s, m1, { mine: true }), { dm: true })).filters.some((f) => f.id === 'item'), false, 'no Item filter');
});

test('items: a Use row per use of an item with the engine\'s reason, charges as left/max and the cost; ungreyed rows first', () => {
  const s = newGame(7), id = built(s, [{ id: 'i1', item: 'potion-of-healing' }, { id: 'i2', item: 'wand-of-magic-missiles' }, { id: 'i3', item: 'staff-of-healing', equipped: true }]);
  const it = itemRows(s, s.entities[id]), by = Object.fromEntries(it.uses.map((r) => [r.id, r]));
  assert.deepEqual(Object.keys(by).sort(), ['item:i1:0', 'item:i2:0', 'item:i3:0', 'item:i3:1', 'item:i3:2']);
  assert.equal(by['item:i1:0'].why, '');
  assert.equal(by['item:i1:0'].chip, 'Bonus');
  assert.deepEqual(by['item:i1:0'].send, { type: 'use', actor: id, item: 'i1', which: 0 });
  assert.equal(by['item:i1:0'].reach, 5, 'a potion is given to someone within 5 ft');
  assert.match(by['item:i2:0'].why, /must be held to be used/, 'the wand is in the pack, not held');
  assert.match(by['item:i3:0'].why, /attuned/);
  assert.equal(by['item:i2:0'].pips.max, 7);
  assert.equal(by['item:i2:0'].pips.left, 7, 'full when the sheet says nothing');
  assert.ok(by['item:i1:0'] === it.uses[0], 'what can be done now comes first');
  assert.ok(it.uses.slice(1).every((r) => r.why));
  // a charge spent shows as left / max
  s.entities[id].sheet.items.find((x) => x.id === 'i2').charges = 3; s.entities[id].sheet.items.find((x) => x.id === 'i2').equipped = true;
  const w = itemRows(s, s.entities[id]).uses.find((r) => r.id === 'item:i2:0');
  assert.deepEqual([w.why, w.pips.left, w.pips.max], ['', 3, 7]);
  // and a row sent through apply does what the row says
  assert.equal(w.aimed, true, 'a spell from an item is aimed: the engine\'s "Pick a target" means arm, not greyed');
  assert.deepEqual([w.level, w.upTo, w.cost], [1, 3, 1]);
  assert.match(apply(s, w.send, { role: 'dm' }).error, /Pick a target for Magic Missile/, 'the engine does ask for the aim');
  inFightAs(s, id);                                              // a harmful spell outside a fight only starts one and spends nothing
  const before = s.entities[id].sheet.items.length, r = ok(apply(s, { ...w.send, targets: ['m1'] }, { role: 'dm' }));
  assert.ok(r.events.some((x) => x.type === 'item'));
  assert.equal(s.entities[id].sheet.items.find((x) => x.id === 'i2').charges, 2);
  assert.equal(s.entities[id].sheet.items.length, before);
});

test('items: a potion offers the creatures within reach, not those further off, not the dead; a fight offers only those in it', () => {
  const s = newGame(7), id = built(s, [{ id: 'i1', item: 'potion-of-healing' }]), me = s.entities[id];
  ['fighter', 'wizard', 'cleric', 'rogue'].forEach((o, i) => ok(apply(s, { type: 'place', actor: o, to: { q: me.pos.q + 6 + i, r: me.pos.r } }, DMCTX)));
  assert.deepEqual(potionTargets(s, me, 5), [], 'nobody within reach');
  ok(apply(s, { type: 'place', actor: 'rogue', to: { q: me.pos.q + 1, r: me.pos.r } }, DMCTX));
  ok(apply(s, { type: 'place', actor: 'cleric', to: { q: me.pos.q + 4, r: me.pos.r } }, DMCTX));
  assert.deepEqual(potionTargets(s, s.entities[id], 5).map((t) => t.id), ['rogue']);
  s.entities.rogue.hp = 0;
  assert.deepEqual(potionTargets(s, s.entities[id], 5).map((t) => [t.id, t.down]), [['rogue', true]], 'at 0 Hit Points a creature can still be given one');
  s.entities.rogue.dead = true;
  assert.deepEqual(potionTargets(s, s.entities[id], 5), []);
  assert.deepEqual(potionTargets(s, me, 0), [], 'an item with no reach has no one to give it to');
  const row = itemRows(s, s.entities[id]).uses[0];
  ok(apply(s, { ...row.send }, DMCTX));
});

test('items: gear says carried, worn or held and attuned; Wear and Attune are buttons that send equip and attune, greyed in a fight with the engine\'s words', () => {
  const s = newGame(7), id = built(s, [{ id: 'i1', item: 'staff-of-striking' }, { id: 'i2', item: 'ring-of-jumping' }, { id: 'i3', item: 'chime-of-opening' }]);
  let g = Object.fromEntries(gearRows(s, s.entities[id]).map((x) => [x.key, x]));
  assert.equal(g.i1.sub, 'Not held · Needs attunement');
  assert.deepEqual(g.i1.acts.map((a) => [a.label, a.why, a.send.type]), [['Wield', '', 'equip'], ['Attune', '', 'attune']]);
  assert.equal(g.i3.sub, 'Carried');
  assert.deepEqual(g.i3.acts, [], 'carried: nothing to put on, no attunement');
  ok(apply(s, g.i1.acts[0].send, DMCTX));
  ok(apply(s, g.i2.acts[0].send, DMCTX));
  ok(apply(s, g.i1.acts[1].send, DMCTX));
  g = Object.fromEntries(gearRows(s, s.entities[id]).map((x) => [x.key, x]));
  assert.equal(g.i1.sub, 'Held · Attuning at the next Short Rest');
  assert.deepEqual(g.i1.acts.map((a) => a.label), ['Put away', 'Cancel attuning']);
  assert.equal(g.i2.sub, 'Worn · Needs attunement');
  ok(apply(s, g.i1.acts[1].send, DMCTX));
  assert.equal(gearRows(s, s.entities[id]).find((x) => x.key === 'i1').sub, 'Held · Needs attunement', 'cancelled');
  s.entities[id].sheet.items[0].attuned = true;
  const a = gearRows(s, s.entities[id]).find((x) => x.key === 'i1');
  assert.equal(a.sub, 'Held · Attuned');
  assert.deepEqual(a.acts[1].send, { type: 'attune', actor: id, item: 'i1', end: true });
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DMCTX));
  const f = gearRows(s, s.entities[id]).find((x) => x.key === 'i2');
  assert.match(f.acts[0].why, /can't change what they wear in the middle of a fight/);
  assert.match(f.acts[1].why, /can't attune to an item in the middle of a fight/);
  const refused = apply(s, f.acts[0].send, DMCTX);
  assert.equal(refused.ok, false);
  assert.match(refused.error, /in the middle of a fight/, 'the row\'s words are the engine\'s');
});

test('items: the light row: the DM lights or puts out; the one who plays the hero lights what its gear carries (#2010); a creature with nothing and no light has none', () => {
  const s = newGame(7), f = s.entities.fighter;
  // The DM: a torch, free, whatever the gear.
  assert.deepEqual(lightRow(s, f, { dm: true }).send, { type: 'setLight', actor: 'fighter', item: 'torch' });
  assert.equal(lightRow(s, f, { dm: true }).why, '');
  // A player: the gear is the Explorer's Pack, which holds torches (SRD): the row is live and sends what the engine takes.
  const mine = lightRow(s, f, { dm: false });
  assert.equal(mine.why, '');
  assert.equal(mine.label, 'Light a torch');
  const PLAYER = { role: 'player', userId: 'pat' };
  ok(apply(s, { type: 'claim', entity: 'fighter', user: 'pat', userName: 'Pat' }, PLAYER));
  ok(apply(s, mine.send, PLAYER));
  const out = lightRow(s, s.entities.fighter, { dm: false });
  assert.match(out.label, /Put out the torch/);
  assert.match(out.sub, /Bright 20 ft, then Dim 20 ft/);
  assert.equal(out.why, '');
  assert.deepEqual(out.send, { type: 'setLight', actor: 'fighter', item: null });
  ok(apply(s, out.send, PLAYER));
  assert.equal(s.entities.fighter.light, undefined);
  // Nothing carried: greyed, with a reason; the engine refuses it in the same words.
  s.entities.fighter.gear = ['Rope'];
  const none = lightRow(s, s.entities.fighter, { dm: false });
  assert.match(none.why, /carries no torch, lamp or candle/);
  assert.equal(apply(s, none.send, PLAYER).ok, false);
  assert.equal(lightRow(s, s.entities.fighter, { dm: true }).why, '', 'the DM hands one out all the same');
  // A light the DM set by radii is not one the player carries.
  ok(apply(s, { type: 'setLight', actor: 'fighter', light: { bright: 15, dim: 30 } }, DMCTX));
  assert.match(lightRow(s, s.entities.fighter, { dm: false }).why, /not one you carry/);
  assert.equal(lightRow(s, s.entities.fighter, { dm: true }).why, '');
  ok(apply(s, { type: 'setLight', actor: 'fighter', item: null }, DMCTX));
});
test('items: the light row in a fight names its price: a Bonus Action to light, the Utilize action to put out burning Oil, and its reason when it is not the hero\'s turn', () => {
  const s = newGame(7), f = s.entities.fighter;
  f.gear = ['Torch', 'Lamp'];
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DMCTX));
  const row = lightRow(s, f, { dm: false });
  assert.match(row.sub, /Bonus Action/);
  if (current(s) !== 'fighter') assert.match(row.why, /isn't Brenna's turn/);
  assert.equal(lightRow(s, f, { dm: true }).why, '', 'the DM is not held to a turn');
  while (current(s) !== 'fighter') ok(apply(s, { type: 'endTurn', actor: current(s) }, DMCTX));
  assert.equal(lightRow(s, f, { dm: false }).why, '');
  ok(apply(s, { type: 'claim', entity: 'fighter', user: 'pat', userName: 'Pat' }, { role: 'player', userId: 'pat' }));
  ok(apply(s, { type: 'setLight', actor: 'fighter', item: 'lamp' }, { role: 'player', userId: 'pat' }));
  assert.match(lightRow(s, s.entities.fighter, { dm: false }).sub, /Action/, 'a Lamp is put out as the Utilize action');
});
test('the DM override has "Give a torch" beside Condition, wired like the Map screen\'s button', async () => {
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8'), app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const box = html.slice(html.indexOf('id="dm-override"'), html.indexOf('<div id="dm-table">'));
  const cond = box.split('\n').find((l) => l.includes('id="dmo-cond"'));
  assert.ok(cond.includes('data-dmo="torch"') && cond.includes('Give a torch'), 'on the Condition row');
  assert.match(app, /dmoTorch\(\)\.onclick = \(\) => \{ const e = overridePick\(\); if \(e\) act\(\{ type: 'setLight', actor: e\.id, item: e\.light \? null : 'torch' \}\); \};/);
  assert.match(app, /t\.textContent = e\?\.light \? 'Put out the light' : 'Give a torch'/);
});

test('items: two of the same potion are one row marked x2 that sends the first; different items and charged items are not merged', () => {
  const s = newGame(7), id = built(s, [{ id: 'i1', item: 'potion-of-healing' }, { id: 'i2', item: 'potion-of-healing' }, { id: 'i3', item: 'potion-of-heroism' }]);
  const uses = itemRows(s, s.entities[id]).uses;
  assert.equal(uses.length, 2);
  const heal = uses.find((r) => /Healing/.test(r.sub));
  assert.match(heal.sub, /x2/);
  assert.equal(heal.send.item, 'i1');
  assert.doesNotMatch(uses.find((r) => /Heroism/.test(r.sub)).sub, /x\d/);
  ok(apply(s, heal.send, DMCTX));
  assert.equal(itemRows(s, s.entities[id]).uses.find((r) => /Healing/.test(r.sub)).sub.includes('x2'), false, 'one left: no count');
});

test('items: an item spell is armed from its row (not greyed for lacking a target); a use with upTo offers the levels; other reasons still grey it', () => {
  const s = newGame(7), id = built(s, [{ id: 'i2', item: 'wand-of-magic-missiles', equipped: true }, { id: 'i3', item: 'ring-of-jumping', equipped: true, attuned: true }, { id: 'i4', item: 'wand-of-magic-missiles' }]);
  const rows = itemRows(s, s.entities[id]).uses, by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.equal(by['item:i2:0'].why, ''); assert.equal(by['item:i2:0'].aimed, true);
  assert.match(by['item:i4:0'].why, /must be held/, 'a wand not held is still greyed with its own reason');
  assert.equal(by['item:i3:0'].aimed, false, 'a self spell is sent at once');
  const armed = itemRows(s, s.entities[id], { mode: { kind: 'spell', id: 'magic-missile', item: { key: 'i2', which: 0, base: 1 } } }).uses.find((r) => r.id === 'item:i2:0');
  assert.equal(armed.armed, true);
  assert.equal(spellRow(s, s.entities[id], 'magic-missile', { mode: { kind: 'spell', id: 'magic-missile', item: { key: 'i2', which: 0, base: 1 } } }).armed, false, 'it does not arm the Spells tab row');
  // the aim and the level are sent as `use` takes them
  inFightAs(s, id);
  const r = ok(apply(s, { ...by['item:i2:0'].send, targets: ['m1', 'm1', 'm2', 'm2'], level: 2 }, DMCTX));
  assert.equal(s.entities[id].sheet.items.find((x) => x.id === 'i2').charges, 5, 'level 2 costs 2 charges');
  assert.ok(r.events.some((x) => x.type === 'cast'));
});


// ---------- the martial classes, levels 7 to 15 (#230, DEBT T19) ----------
const BARB = { name: 'Ur', class: 'barbarian', level: 14, subclass: 'berserker', abilities: { str: 18, dex: 14, con: 16, int: 8, wis: 12, cha: 10 }, skills: ['athletics', 'survival', 'perception'], weapons: ['greataxe', 'shortbow'] };
const ROGUE = { name: 'Sly', class: 'rogue', level: 14, subclass: 'thief', abilities: { ...A, dex: 18 }, skills: ['stealth', 'perception', 'acrobatics', 'deception'], expertise: ['stealth', 'perception', 'acrobatics', 'deception'], weapons: ['rapier', 'shortbow', 'club'] };
const MONK = { name: 'Lo', class: 'monk', level: 15, subclass: 'open-hand', abilities: { str: 10, dex: 16, con: 14, int: 10, wis: 14, cha: 8 }, skills: ['acrobatics', 'insight'], weapons: ['quarterstaff'] };
const FIGHTER = { name: 'Fi', class: 'fighter', level: 13, subclass: 'champion', abilities: A, skills: ['athletics', 'perception'], weapons: ['longsword'] };
function martial(sheet) {
  const s = hero(sheet);
  for (const id of Object.keys(s.entities)) if (id !== 'hero') delete s.entities[id];
  const g = ok(apply(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: 1, r: 0 } }, DM)).events[0].id;
  s.entities[g].hp = s.entities[g].maxHp = 500;
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM));
  turnOf(s, 'hero');
  return s;
}

test('Brutal Strike: a row after each Strength attack that can take it, greyed with the engine\'s words until Reckless Attack, and the options are the record\'s', () => {
  const s = martial(BARB), e = s.entities.hero;
  const rows = attackRows(s, e);
  assert.deepEqual(ids(rows), ['atk:greataxe', 'strike:greataxe', 'atk:shortbow', 'atk:unarmed-strike', 'strike:unarmed-strike', 'strike:unarmed-strike:grapple', 'strike:unarmed-strike:push', 'strike:unarmed-strike:prone'], 'the shortbow is a Dexterity attack: no row; the Unarmed Strike (Strength) has one, and its Grapple and Shove rows (#486)');
  assert.match(rows[1].why, /Brutal Strike needs Reckless Attack this turn/);
  assert.match(rows[1].label, /Greataxe with Brutal Strike/);
  const ch = strikeChoices(s, e, e.attacks[0]);
  assert.deepEqual(ch.brutal.options.map((o) => o.id), ['forceful-blow', 'hamstring-blow', 'staggering-blow', 'sundering-blow'], 'level 14: the two improved options too');
  assert.equal(ch.brutal.dice, '1d10');
  assert.equal(ch.cunning, null);
  ok(apply(s, { type: 'feature', actor: 'hero', feature: 'reckless-attack' }, DM));
  const after = attackRows(s, e).find((r) => r.id === 'strike:greataxe');
  assert.equal(after.why, '');
  // what the card sends is what the engine takes
  const foe = Object.keys(s.entities).find((i) => i !== 'hero');
  const r = ok(apply(s, { type: 'attack', actor: 'hero', target: foe, attack: 'greataxe', brutal: 'staggering-blow' }, DM));
  assert.ok(r.events.some((x) => x.type === 'attack'));
  assert.match(attackRows(s, e).find((x) => x.id === 'strike:greataxe').why, /already used Brutal Strike this turn/);
});

test('Brutal Strike: not on another creature\'s turn, and the attack row\'s own reason comes first', () => {
  const s = martial(BARB);
  ok(apply(s, { type: 'endTurn', actor: 'hero' }, DM));
  const row = attackRows(s, s.entities.hero).find((r) => r.id === 'strike:greataxe');
  assert.ok(row.why, 'greyed');
  assert.equal(row.why, attackRows(s, s.entities.hero).find((r) => r.id === 'atk:greataxe').why, "the turn's reason, as the attack row");
  assert.equal(strikeChoices(s, s.entities.hero, s.entities.hero.attacks[0]).brutal.why, "Brutal Strike is used on Ur's turn.");
});

test('Brutal Strike: the armed row is the strike row, and the plain row is not armed with it', () => {
  const s = martial(BARB), e = s.entities.hero;
  ok(apply(s, { type: 'feature', actor: 'hero', feature: 'reckless-attack' }, DM));
  const plain = attackRows(s, e, { mode: { kind: 'attack', id: 'greataxe' } });
  assert.equal(plain[0].armed, true); assert.equal(plain[1].armed, false);
  const withExtra = attackRows(s, e, { mode: { kind: 'attack', id: 'greataxe', extra: { brutal: 'forceful-blow' }, label: 'Forceful Blow' } });
  assert.equal(withExtra[0].armed, false); assert.equal(withExtra[1].armed, true);
});

test('Cunning Strike: a row for a Finesse or Ranged attack, dice from the Sneak Attack, the gear and hiding greyed with the engine\'s words', () => {
  const s = martial(ROGUE), e = s.entities.hero;
  const rows = attackRows(s, e), by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.ok(by['strike:rapier'] && by['strike:shortbow'], 'rapier (Finesse) and shortbow (Ranged)');
  assert.equal(by['strike:club'], undefined, 'a club is neither');
  assert.equal(by['strike:rapier'].why, '');
  const ch = strikeChoices(s, e, e.attacks.find((a) => a.id === 'rapier')).cunning;
  assert.equal(ch.dice, 7); assert.equal(ch.max, 2, 'two effects from level 11');
  assert.deepEqual(ch.options.map((o) => [o.id, o.cost]), [['poison', 1], ['trip', 1], ['withdraw', 1], ['stealth-attack', 1], ['daze', 2], ['knock-out', 6], ['obscure', 3]]);
  const o = (id) => ch.options.find((x) => x.id === id);
  assert.match(optionWhy(e, o('poison')), /needs a Poisoner's Kit/);
  assert.match(optionWhy(e, o('stealth-attack')), /made while hidden/);
  assert.equal(optionWhy(e, o('trip')), '');
  e.gear = ["Poisoner's Kit"]; e.hiding = { dc: 15 };
  assert.equal(optionWhy(e, o('poison')), ''); assert.equal(optionWhy(e, o('stealth-attack')), '');
});

test('Cunning Strike: what the card sends is taken, and a second attack the same turn is greyed', () => {
  const s = martial(ROGUE), e = s.entities.hero, foe = Object.keys(s.entities).find((i) => i !== 'hero');
  e.gear = ["Poisoner's Kit"];
  const r = ok(apply(s, { type: 'attack', actor: 'hero', target: foe, attack: 'rapier', cunning: ['poison', 'trip'] }, DM));
  assert.ok(r.events.some((x) => x.type === 'attack'));
  if (s.encounter.flags[`sneak:hero`]) assert.match(attackRows(s, e).find((x) => x.id === 'strike:rapier').why, /already dealt Sneak Attack this turn/);
});

test('Cunning Strike: a rogue with one Sneak Attack die has none to spend', () => {
  const s = martial({ ...ROGUE, level: 1, subclass: undefined, expertise: ['stealth', 'perception'] });
  const e = s.entities.hero;
  assert.equal(strikeChoices(s, e, e.attacks.find((a) => a.id === 'rapier')), null, 'no Cunning Strike before level 5');
});

test('Intimidating Presence: a chooser of creatures (targets), paid from Rage when its own use is spent', () => {
  const s = martial(BARB), e = s.entities.hero, f = e.feats.find((x) => x.id === 'intimidating-presence');
  assert.equal(kindOf(f), 'targets');
  let b = chooserButtons(s, e).find((x) => x.feature === 'intimidating-presence');
  assert.ok(b && b.kind === 'targets' && b.time === 'bonus' && b.why === '');
  assert.deepEqual(ids(featureRows(s, e)).filter((i) => i === 'feat:intimidating-presence'), ['feat:intimidating-presence'], 'one row');
  assert.equal(featureRows(s, e).find((r) => r.id === 'feat:intimidating-presence').kind, 'chooser');
  e.uses['intimidating-presence'] = 0;
  assert.equal(payFor(e, f).rage, true);
  b = chooserButtons(s, e).find((x) => x.feature === 'intimidating-presence');
  assert.equal(b.why, '', 'Rage pays for it');
  assert.match(b.sub, /paid from Rage/);
  e.uses.rage = 0;
  assert.match(chooserButtons(s, e).find((x) => x.feature === 'intimidating-presence').why, /no uses of Intimidating Presence left/);
  // what the card sends is taken
  e.uses.rage = 2;
  const foe = Object.keys(s.entities).find((i) => i !== 'hero');
  const r = ok(apply(s, { type: 'feature', actor: 'hero', feature: 'intimidating-presence', targets: [foe] }, DM));
  assert.ok(r.events.some((x) => x.type === 'save' && x.id === foe));
  assert.equal(e.uses.rage, 1, 'a use of Rage paid for it');
});

test('Patient Defense and Step of the Wind: the Focus Point rows say what they spend and do, and grey when the points are gone', () => {
  const s = martial(MONK), e = s.entities.hero;
  const rows = panelFeatureRows(s, e), by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.match(by['feat:patient-defense'].sub, /Spend 1 Focus Points?: Disengage and Dodge/);
  assert.match(by['feat:step-of-the-wind'].sub, /Disengage and Dash/);
  assert.equal(by['feat:patient-defense'].why, ''); assert.equal(by['feat:patient-defense'].time, 'bonus');
  assert.ok(by['feat:patient-defense'].pips.max >= 1, 'the pool is shown');
  e.uses['monks-focus'] = 0;
  const grey = panelFeatureRows(s, e).find((r) => r.id === 'feat:step-of-the-wind');
  assert.match(grey.why, /no uses of Monk's Focus left/);
  // the free versions stay Bonus Action rows of Disengage and Dash
  const bonus = bonusRows(s, e).rows;
  assert.ok(bonus.some((r) => r.id === 'disengage-bonus') && bonus.some((r) => r.id === 'dash-bonus'));
  assert.ok(bonus.some((r) => r.id === 'feat:patient-defense'), 'the Focus Point version is a Bonus row too');
});

test('Reactions: the free instructions are listed apart, say they do nothing until set, and do not make the Reaction usable', () => {
  const s = martial(FIGHTER), e = s.entities.hero;
  const html = reactionsHtml(s, e, { panel: true });
  // Since #2314 (docs/specs/prompts.md, Q2) a player's Indomitable starts at `ask`: its row says the player is asked. Set to Never it says what it said before.
  assert.match(html, /data-rx-group="free"/); assert.match(html, /not Reactions/); assert.match(html, /You are asked when it applies/); assert.match(html, /does nothing while set to Never/);
  { const t = structuredClone(s); ok(apply(t, { type: 'reactions', actor: 'hero', set: { indomitable: 'never' } }, DM)); assert.match(reactionsHtml(t, t.entities.hero, { panel: true }), /Does nothing until set to Always/); }
  assert.match(html, /data-rx-set="indomitable"/);
  assert.ok(html.indexOf('data-rx-group="free"') < html.indexOf('data-rx-set="indomitable"'), 'the heading comes first');
  const real = html.slice(0, html.indexOf('data-rx-group="free"'));
  assert.doesNotMatch(real, /data-rx-set="indomitable"/);
  const st = reactionState(s, e);
  assert.equal(st.ok, true, 'the fighter\'s Opportunity Attack is a real Reaction');
  assert.equal(st.free, 3, 'Indomitable, Tactical Mind (#2327), and Heroic Inspiration (#1312: a Champion has it; it has its own row, not in the free group, but it is on the tab)');
  // a creature with nothing but free instructions has no Reaction, and says so, but its tab still has them
  e.attacks = []; e.actions = undefined;
  assert.equal(reactionState(s, e).ok, false); assert.match(reactionState(s, e).why, /has no reactions/); assert.equal(reactionState(s, e).free, 3);
  const none = reactionsHtml(s, e, { panel: true });
  assert.match(none, /data-rx-set="indomitable"/); assert.doesNotMatch(none, /rx-status/, 'no "Reaction this round" line without one');
  // the instruction is sent as before
  ok(apply(s, { type: 'reactions', actor: 'hero', set: { indomitable: 'always' } }, DM));
  assert.match(reactionsHtml(s, e, { panel: true }), /<option value="always" selected>/);
});

test('Features: a feature that works through a standing instruction says what it is set to, and that it is not a Reaction', () => {
  const s = martial(FIGHTER), e = s.entities.hero;
  const row = panelFeatureRows(s, e).find((r) => r.id === 'feat:indomitable');
  // The hero is a player's, and since #2314 (docs/specs/prompts.md, Q2) a player's reroll feature starts at `ask`, not `never`: the row says so, and no longer that it does nothing.
  assert.equal(row.chip, 'Not a Reaction'); assert.match(row.sub, /Standing instruction: Ask\. You are asked when it applies/); assert.doesNotMatch(row.sub, /does nothing/i);
  // Set to Never it says what it said before, and that it does nothing until set to Always.
  ok(apply(s, { type: 'reactions', actor: 'hero', set: { indomitable: 'never' } }, DM));
  const never = panelFeatureRows(s, e).find((r) => r.id === 'feat:indomitable');
  assert.equal(never.chip, 'Not a Reaction'); assert.match(never.sub, /Never/); assert.match(never.sub, /does nothing until set to Always/i);
  ok(apply(s, { type: 'reactions', actor: 'hero', set: { indomitable: 'always' } }, DM));
  const always = panelFeatureRows(s, e).find((r) => r.id === 'feat:indomitable').sub;
  assert.match(always, /Always/); assert.doesNotMatch(always, /does nothing|asked/i);
});

// ---- E17: Give..., Drop and Pick up in the Items tab ----
const { view } = await import(pathToFileURL(join(tmp, 'shared/view.js')));
// Brenna (built) beside the rogue, a rope and an item or two.
function beside(items, gear) {
  const s = newGame(7), id = built(s, items);
  for (const m of Object.keys(s.entities)) if (!['rogue', id].includes(m)) delete s.entities[m];
  const r = s.entities.rogue, at = { ...r.pos };
  for (const d of [{ q: 1, r: 0 }, { q: -1, r: 0 }, { q: 0, r: 1 }, { q: 0, r: -1 }]) {
    const t = { ...at, q: at.q + d.q, r: at.r + d.r };
    if (apply(s, { type: 'place', actor: id, to: t }, DMCTX).ok) break;
  }
  if (gear) s.entities[id].gear = gear;
  return { s, id };
}

test('items: Give... and Drop on each thing carried, from the engine\'s own lists; a worn or held thing has neither and says take it off first', () => {
  const { s, id } = beside([{ id: 'i1', item: 'potion-of-healing' }, { id: 'i2', item: 'wand-of-magic-missiles', equipped: true }], ['Rope', 'Rope', 'Torch']);
  const it = itemRows(s, s.entities[id], { dm: true });
  const g = Object.fromEntries(it.gear.map((x) => [x.key, x]));
  assert.deepEqual(g.i1.acts.map((a) => a.label), ['Give...', 'Drop']);
  assert.deepEqual(g.i1.acts[1].send, { type: 'drop', actor: id, item: 'i1' });
  assert.deepEqual(g.i1.acts[0].give, { item: 'i1' });
  assert.deepEqual(g.i2.acts.map((a) => a.label), ['Put away'], 'held: no Give or Drop, only what was there'); assert.match(g.i2.note, /Take it off first/);
  assert.deepEqual(it.names.map((n) => [n.label, n.count]), [['Rope', 2], ['Torch', 1]]);
  assert.deepEqual(it.names[0].acts[1].send, { type: 'drop', actor: id, item: 'Rope' });
  assert.deepEqual(it.targets.map((t) => t.id), ['rogue'], 'the creatures the engine offers');
  assert.equal(it.targets[0].why, ''); assert.equal(g.i1.acts[0].why, '');
  // what is sent is accepted by the engine
  ok(apply(s, { type: 'pass', actor: id, item: 'i1', to: it.targets[0].id }, DMCTX));
  ok(apply(s, it.names[0].acts[1].send, DMCTX));
  assert.equal(s.entities[id].sheet.items.some((x) => x.id === 'i1'), false);
  assert.equal(s.entities[id].gear.filter((x) => x === 'Rope').length, 1);
});

test('items: nobody within 5 ft greys Give... with a reason; in a fight the engine\'s words grey both, and the time is free then the action', () => {
  const { s, id } = beside([{ id: 'i1', item: 'potion-of-healing' }], ['Rope']);
  ok(apply(s, { type: 'place', actor: id, to: { q: s.entities.rogue.pos.q + 6, r: s.entities.rogue.pos.r } }, DMCTX));
  let g = itemRows(s, s.entities[id]).gear[0];
  assert.equal(g.acts[0].why, 'Nobody is within 5 feet.'); assert.equal(g.acts[1].why, '');
  const { s: f, id: fid } = beside([{ id: 'i1', item: 'potion-of-healing' }], ['Rope']);
  ok(apply(f, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DMCTX));
  if (current(f) !== fid) {
    g = itemRows(f, f.entities[fid]).gear[0];
    assert.match(g.acts[1].why, /isn't Brenna's turn/); assert.match(g.acts[0].why, /isn't Brenna's turn/);
  }
  for (let i = 0; i < 20 && current(f) !== fid; i++) ok(apply(f, { type: 'endTurn', actor: current(f) }, DMCTX));
  const it = itemRows(f, f.entities[fid]);
  assert.equal(it.time, 'free'); assert.equal(it.gear[0].acts[1].why, '');
  ok(apply(f, it.gear[0].acts[1].send, DMCTX));
  assert.equal(itemRows(f, f.entities[fid]).time, 'action', 'the second handling takes the action');
});

test('items: a pile in reach lists a Pick up for each thing and Take all outside a fight; the tab is drawn for it; in a fight there is no Take all', () => {
  const { s, id } = beside([{ id: 'i1', item: 'potion-of-healing' }], ['Rope']);
  const e = () => s.entities[id];                       // a sheet change remakes the creature
  ok(apply(s, { type: 'drop', actor: id, item: 'i1' }, DMCTX)); ok(apply(s, { type: 'drop', actor: id, item: 'Rope' }, DMCTX));
  assert.equal(itemRows(s, e()).gear.length, 0);
  const it = itemRows(s, e(), { dm: false });
  assert.equal(it.any, true, 'the tab is there for a pile alone');
  assert.equal(it.ground.length, 1);
  const p = it.ground[0];
  assert.deepEqual(p.things.map((x) => x.label), ['Potion of Healing', 'Rope']);
  assert.deepEqual(p.things[1].send, { type: 'pickUp', actor: id, object: p.object, item: s.map.objects.find((o) => o.id === p.object).contents[1].id });
  assert.deepEqual(p.all.send, { type: 'pickUp', actor: id, object: p.object });
  assert.equal(p.unseen, false);
  ok(apply(s, p.things[0].send, DMCTX));
  assert.equal(itemRows(s, e()).ground[0].all, null, 'one thing left: no Take all');
  ok(apply(s, itemRows(s, e()).ground[0].things[0].send, DMCTX));
  assert.equal(itemRows(s, e()).ground.length, 0, 'an empty pile leaves the list');
  // in a fight: a pile of two has no Take all, only a Pick up for each, greyed until it is the creature's turn
  const w = beside([], ['Rope', 'Torch']);
  ok(apply(w.s, { type: 'drop', actor: w.id, item: 'Rope' }, DMCTX)); ok(apply(w.s, { type: 'drop', actor: w.id, item: 'Torch' }, DMCTX));
  ok(apply(w.s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DMCTX));
  for (let i = 0; i < 20 && current(w.s) !== w.id; i++) ok(apply(w.s, { type: 'endTurn', actor: current(w.s) }, DMCTX));
  const g = itemRows(w.s, w.s.entities[w.id]).ground[0];
  assert.equal(g.things.length, 2); assert.equal(g.all, null); assert.equal(g.time, 'free');
  ok(apply(w.s, g.things[0].send, DMCTX));
});

test('items: a player is offered only the creatures and piles the engine sent; a hidden creature is not a Give... target, a pile dropped unseen is not listed', () => {
  const { s, id } = beside([], ['Rope']);
  s.entities[id].owner = 'pat'; s.entities[id].ownerName = 'pat';
  const rogue = s.entities.rogue; rogue.hidden = true;
  const PAT = { role: 'player', userId: 'pat' };
  const seen = view(s, PAT);
  assert.deepEqual(handRows(seen, seen.entities[id]).targets, [], 'a player\'s view offers nobody it does not know of');
  assert.deepEqual(handRows(s, s.entities[id], { dm: false }).targets, [], 'and what the full state holds is filtered for a player as well');
  assert.deepEqual(handRows(s, s.entities[id], { dm: true }).targets.map((t) => t.id), ['rogue'], 'the DM may');
  const dm = handRows(s, s.entities[id], { dm: true });
  assert.equal(dm.ground.length, 0);
});

// The Shield button (#453, client half of #449): one row, in the Move tab's standard actions; the engine decides, the row only sends.
test('Shield: Put Shield away / Take up Shield for a built character; the action in a fight, free outside; greyed with the engine\'s words; the label says which way', async () => {
  const { describeStep, mark } = await import(pathToFileURL(join(tmp, 'shared/history.js')));
  const { shieldRow } = await import(pathToFileURL(join(tmp, 'actionpanel.js')));
  const A = { str: 16, dex: 14, con: 14, int: 10, wis: 8, cha: 8 };
  const sheet = { name: 'Fi', class: 'fighter', level: 5, subclass: 'champion', abilities: A, skills: ['athletics', 'perception'], choices: { 'fighting-style': 'defense' }, armour: 'chain-mail', shield: true, weapons: ['greatsword'] };
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(sheet).record, { id: 'hero', kind: 'pc', side: 'party', pos: { q: 0, r: 0, z: 0 } });
  s.entities.hero.sheet = structuredClone(sheet);
  const hero = () => s.entities.hero, find = () => moveRows(s, hero()).find((r) => r.id === 'shield');
  // Outside a fight: free, always available.
  assert.deepEqual([find().label, find().chip, find().why, find().send], ['Put Shield away', 'Free', '', { type: 'shield', actor: 'hero', on: false }]);
  const b = mark(s), r = ok(apply(s, find().send, DM));
  assert.equal(describeStep(find() && { type: 'shield', actor: 'hero', on: false }, r.events, b, s).label, 'Shield away');
  assert.deepEqual([find().label, find().send], ['Take up Shield', { type: 'shield', actor: 'hero', on: true }]);
  assert.equal(describeStep({ type: 'shield', actor: 'hero', on: true }, [{ type: 'shield', id: 'hero', on: true }], b, s).label, 'Shield up');
  // In a fight: costs the action, greyed when it is spent or it is not the turn.
  ok(apply(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: 1, r: 0 } }, DM));
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM));
  while (current(s) !== 'hero') ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  assert.deepEqual([find().chip, find().time, find().why], ['Action', 'action', '']);
  ok(apply(s, find().send, DM));
  assert.equal(find().label, 'Put Shield away');
  assert.match(find().why, /already used an action/);
  ok(apply(s, { type: 'endTurn', actor: 'hero' }, DM));
  assert.match(find().why, /isn't Fi's turn/);
  // No Shield, no row; a hand-typed creature has none.
  const bare = { ...hero(), sheet: { ...sheet, shield: false } };
  assert.equal(shieldRow(s, bare), null);
  assert.equal(shieldRow(s, { ...hero(), sheet: undefined }), null);
});

test('Shield: a Shield the sheet keeps put away survives an edit (buildsheet keeps shieldStowed)', async () => {
  const { readFileSync } = await import('node:fs');
  assert.match(readFileSync(join(tmp, 'buildsheet.js'), 'utf8').match(/const KEEP = \[[^\]]*\]/)[0], /'shieldStowed'/);
});

// Fix round 1 of #467: the words for Investment of the Chain Master's trigger, and its default worked out from who runs the master.
test('reactions: the familiarDamaged trigger has words in the sheet and the prompt; its default is Ask for a player\'s master, Always for the DM\'s', async () => {
  const { TRIGGER, reactionRows } = await import(pathToFileURL(join(tmp, 'reactionsheet.js')));
  const { triggerText } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')));
  for (const t of ['leave', 'hit', 'targeted', 'cast', 'damaged', 'familiarDamaged']) {
    assert.ok(TRIGGER[t], `the sheet has words for ${t}`);
    assert.notEqual(triggerText({ trigger: t }), 'Something has happened that a reaction answers.', `the prompt has words for ${t}`);
  }
  assert.equal(triggerText({ trigger: 'familiarDamaged', dtype: 'acid' }), 'Your familiar is taking acid damage. Your Reaction can give it Resistance to it.');
  const sheet = { name: 'Mor', class: 'warlock', level: 5, subclass: 'fiend', abilities: { str: 8, dex: 14, con: 14, int: 10, wis: 12, cha: 18 }, skills: ['arcana', 'deception'],
    spells: ['eldritch-blast', 'chill-touch', 'hex'], choices: { 'eldritch-invocations': ['pact-of-the-chain', 'investment-of-the-chain-master'] } };
  const s = newGame(7);
  s.entities.mor = makeEntity(derive(sheet).record, { id: 'mor', kind: 'pc', side: 'party', pos: { q: 0, r: 0, z: 0 } });
  const row = () => reactionRows(s, s.entities.mor).find((r) => r.on === 'familiarDamaged');
  assert.equal(row().now, 'always'); assert.equal(row().dflt, 'always');
  s.entities.mor.owner = 'u1';
  assert.equal(row().now, 'ask'); assert.equal(row().dflt, 'ask');
});

test('Features: a built Fighter\'s Second Wind is greyed at full Hit Points, with the words, and live once she is hurt (#672)', () => {
  const s = newGame(7), e = s.entities.fighter;
  const row = () => panelFeatureRows(s, e).find((r) => r.id === 'feat:second-wind');
  assert.match(row().why, /Brenna is at full Hit Points\./);
  e.hp = 5;
  assert.equal(row().why, '');
});

test('Explore: a hurt leader\'s healing stays among the first four rows, ahead of Formation... (#671)', () => {
  const s = newGame(7, { follow: true }), e = s.entities.fighter;
  e.hp = 3;
  const rows = rankExplore(s, e);
  assert.ok(rows.some((r) => r.id === 'formation'), 'the fighter leads');
  const heal = rows.find((r) => r.id === 'heal:secondWind' || r.id.startsWith('heal:'));
  assert.ok(heal && heal.grid, `healing is on the grid: ${ids(rows)}`);
});

// ---------- A friend is down: Stabilize in the Heal group (#781) ----------
test('Heal lists a Stabilize row for each dying ally first, greyed with its reason out of reach, and what it sends the engine takes', () => {
  const s = hero(fighter()), e = s.entities.hero;
  s.entities.pal = makeEntity(derive({ ...fighter(), name: 'Pal' }).record, { id: 'pal', kind: 'pc', side: 'party', pos: { q: 4, r: 0, z: 0 }, owner: 'u2' });
  assert.deepEqual(stabilizeRows(s, e), [], 'nobody is down');
  s.entities.pal.hp = 0;
  let rows = stabilizeRows(s, e);
  assert.equal(rows.length, 1);
  assert.match(rows[0].why, /out of reach/);
  assert.equal(groupRows(s, e, 'heal')[0].id, 'stabilize:pal', 'first in the group');
  s.entities.pal.pos = { q: 1, r: 0, z: 0 };
  rows = stabilizeRows(s, e);
  assert.equal(rows[0].why, ''); assert.equal(rows[0].chip, '');
  // Since #2327 a player's Tactical Mind starts at `ask`, so a failed check would stop for its card: set to Never here, where only the check is wanted.
  ok(apply(s, { type: 'reactions', actor: 'hero', set: { 'tactical-mind': 'never' } }, DM));
  const r = ok(apply(s, rows[0].send, { role: 'player', userId: 'u1' }));
  assert.ok(r.events.some((x) => x.type === 'check' && x.stabilize === 'pal'));
  s.entities.pal.hp = 0; delete s.entities.pal.cond.stable; s.entities.pal.cond.stable = true;
  assert.deepEqual(stabilizeRows(s, e), [], 'a Stable friend has no row');
  s.entities.pal.cond = {};
  inFightAs(s, 'hero');
  assert.equal(stabilizeRows(s, e)[0].chip, 'Action');
  s.encounter.budget.action = 0;
  assert.match(stabilizeRows(s, e)[0].why, /action/i);
});

// ---------- Wake a friend: the shake row in the Heal group (#1614, DEBT T354) ----------
// A Pseudodragon stings the wizard (a save it always fails): Poisoned and Unconscious, the Unconscious one a shake ends. Open ground, the fighter beside it.
function stung(gap = 1) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== 'party') delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: 'grass' };
  apply(s, { type: 'setting', key: 'autoEngage', value: false }, DM);
  s.settings.legendaryWindows = false;
  apply(s, { type: 'place', actor: 'wizard', to: { q: 0, r: 0 } }, DM);
  apply(s, { type: 'place', actor: 'fighter', to: { q: -gap, r: 0 } }, DM);
  Object.assign(s.entities.wizard, { hp: 900, maxHp: 900, ac: 0, saveBonus: { con: -100 } });
  const m = s.entities[ok(apply(s, { type: 'spawn', monster: 'pseudodragon', at: { q: 1, r: 0 } }, DM)).events[0].id];
  Object.assign(m, { hp: 900, maxHp: 900 });
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM));
  turnOf(s, m.id);
  ok(apply(s, { type: 'act', actor: m.id, action: 'sting', target: 'wizard' }, DM));
  assert.ok(s.entities.wizard.cond.unconscious, 'the sting put the wizard to sleep');
  return { s, m };
}
test('Heal offers Wake <name> for an ally within 5 feet with a part a shake ends: the Action chip in a fight, greyed with its reason, and what it sends the engine takes', () => {
  const { s } = stung(), f = s.entities.fighter;
  let rows = shakeRows(s, f);
  assert.equal(rows.length, 1); assert.equal(rows[0].label, `Wake ${s.entities.wizard.name}`);
  assert.deepEqual(rows[0].send, { type: 'use', actor: 'fighter', shake: 'wizard' });
  assert.ok(groupRows(s, f, 'heal').some((r) => r.id === 'shake:wizard'), 'in the Heal group');
  assert.deepEqual(shakeRows(s, s.entities.wizard), [], 'nobody else is asleep: the sleeper has no row for itself');
  turnOf(s, 'fighter');
  rows = shakeRows(s, f);
  assert.equal(rows[0].chip, 'Action'); assert.equal(rows[0].why, '');
  s.encounter.budget.action = 0;
  assert.match(shakeRows(s, f)[0].why, /action/i, 'the Action is spent');
  s.encounter.budget.action = 1;
  s.entities.fighter.cond.stunned = true;
  assert.match(shakeRows(s, f)[0].why, /can't act/, 'Incapacitated');
  delete s.entities.fighter.cond.stunned;
  const r = ok(apply(s, shakeRows(s, f)[0].send, { role: 'dm', userId: 'dm' }));
  assert.ok(r.events.some((x) => x.type === 'std' && x.action === 'Shake awake'));
  assert.ok(!s.entities.wizard.cond.unconscious, 'awake');
  assert.deepEqual(shakeRows(s, f), [], 'nothing left to end: no row');
});
test('the shake row is greyed at 10 feet, and not offered for a part with no `shake`, for a foe or for a creature the view holds hidden', () => {
  const { s } = stung(3), f = s.entities.fighter;
  assert.match(shakeRows(s, f)[0].why, /turn/, 'not its turn: the engine\'s own words');
  turnOf(s, 'fighter');
  assert.match(shakeRows(s, f)[0].why, /out of reach/);
  for (const fx of s.effects) for (const p of fx.parts) if (p.ends) delete p.ends.shake;
  assert.deepEqual(shakeRows(s, f), [], 'a part with no shake: no row');
  const t = stung(1); t.s.entities.wizard.hidden = true;
  assert.deepEqual(shakeRows(t.s, t.s.entities.fighter), [], 'a creature the client cannot see is never offered');
  const u = stung(1);
  u.s.entities.wizard.side = 'foe';
  assert.deepEqual(shakeRows(u.s, u.s.entities.fighter), [], 'not for a foe');
});

// ---------- the Leap row (#818) ----------
const { leapState } = await import(pathToFileURL(join(tmp, 'leapui.js')));

test('leap row: Strength in feet outside a fight, armed by a tap, Jump as a second row only when lent', () => {
  const s = newGame(7), e = s.entities.fighter ?? Object.values(s.entities).find((x) => x.side === 'party' && Number.isInteger(x.abil?.str));
  const L = leapState(s, e), want = Math.floor(e.abil.str / 5) * 5;
  assert.equal(L.why, ''); assert.equal(L.sub, `Up to ${want} ft`);
  const rows = moveRows(s, e, {}), leap = rows.find((r) => r.id === 'leap');
  assert.ok(leap); assert.equal(leap.kind, 'arm'); assert.deepEqual(leap.mode, { kind: 'leap', id: e.id, spell: false });
  assert.ok(!rows.some((r) => r.id === 'leap-jump'));
  assert.equal(moveRows(s, e, { mode: leap.mode }).find((r) => r.id === 'leap').armed, true);
  s.entities.wizard.spells.push('jump'); Object.assign(s.entities.wizard, { slots: { 1: 4 }, slotsMax: { 1: 4 } });
  ok(apply(s, { type: 'place', actor: 'wizard', to: { q: e.pos.q + 1, r: e.pos.r } }, DM));
  ok(apply(s, { type: 'cast', actor: 'wizard', spell: 'jump', target: e.id, slot: 1 }, DM));
  const J = leapState(s, e);
  assert.ok(J.spellFree); assert.match(J.sub, /Up to 30 ft \(Jump\)/);
  const j = moveRows(s, e, {}).find((r) => r.id === 'leap-jump');
  assert.ok(j); assert.deepEqual(j.mode, { kind: 'leap', id: e.id, spell: true });
});

test('leap row: greyed with the reason (not its turn, Prone, Speed 0, no movement)', () => {
  const s = fight(), cur = current(s), other = Object.values(s.entities).find((x) => x.id !== cur && x.side === 'party' && Number.isInteger(x.abil?.str));
  assert.match(leapState(s, other).why, /outside the battle|turn/);
  const me = s.entities[cur]; me.abil = { ...(me.abil ?? {}), str: me.abil?.str ?? 15 };
  if (me.side === 'party') {
    const clean = leapState(s, me); assert.equal(clean.why, '');
    s.encounter.budget.move = 0; assert.match(leapState(s, me).why, /no movement/);
    s.encounter.budget.move = 30; me.cond = { ...me.cond, prone: true }; assert.match(leapState(s, me).why, /Prone/);
  }
});

test('leap row: a standing start in a fight is half, and the sub-line says how to run', () => {
  const s = fight(), me = s.entities[current(s)];
  me.abil = { ...(me.abil ?? {}), str: 16 };
  s.encounter.budget.move = 25; s.encounter.flags = { [`leapm:${me.id}`]: 0 };
  const L = leapState(s, me);
  if (me.speed) { assert.equal(L.run, me.speed - 25 >= 10); }
  s.encounter.flags = null; assert.equal(leapState(s, me).run, null); assert.match(leapState(s, me).sub, /half from a standing start/);
});

// ---------- Merged with stone: one Step out row (#827, for Meld into Stone, #826) ----------
test('a creature merged with stone is offered Step out and its spells on itself, the header says so, and what Step out sends the engine takes', () => {
  const s = newGame(9), e = s.entities.wizard;
  ok(apply(s, { type: 'setting', key: 'autoEngage', value: false }, DM));
  Object.assign(e, { owner: 'pat', slots: { 1: 4, 3: 3 }, slotsMax: { 1: 4, 3: 3 } });
  e.spells.push('meld-into-stone', 'mage-armor', 'fireball', 'false-life');
  const G = gridOf(s.map), c = G.center(e.pos);
  s.map.walls = [{ id: 'w1', level: s.map.levels[0].id, kind: 'wall', a: [c[0] + 2.5, c[1] - 30], b: [c[0] + 2.5, c[1] + 30] }];
  const P = { role: 'player', userId: 'pat' };
  ok(apply(s, { type: 'cast', actor: 'wizard', spell: 'meld-into-stone', slot: 3, wall: { level: s.map.levels[0].id, x: c[0] + 2.5, y: c[1] } }, P));
  assert.ok(e.melded, 'merged');
  const ctx = panelContext(s, e, { mine: true }), G1 = groupsFor(s, e, ctx, {});
  assert.deepEqual(G1.shown.map((g) => g.id), ['stone', 'spells'], 'only Step out and the self spells');
  assert.deepEqual(G1.shown[0].rows.map((r) => r.id), ['unmeld']);
  assert.ok(G1.shown[1].rows.length > 0 && G1.shown[1].rows.every((r) => SPELLS[r.spell].aim === 'self'), `self spells only: ${ids(G1.shown[1].rows)}`);
  assert.ok(!G1.shown[1].rows.some((r) => r.spell === 'fireball' || r.spell === 'meld-into-stone'), 'an aimed spell is not offered');
  assert.match(statusHtml(s, e, { mine: true, full: true }), /Melded into stone/);
  assert.ok(meldedLeft(s, e) === '' || /until|rounds left/.test(meldedLeft(s, e)));
  assert.equal(stepOutRow(s, e).why, '', 'outside a fight it costs nothing');
  // a fight: out of turn it is greyed with the engine's reason; with under 5 ft left too
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM));
  const first = current(s);
  if (first !== 'wizard') {
    assert.match(stepOutRow(s, e).why, /isn't .*'s turn/);
    assert.equal(apply(s, stepOutRow(s, e).send, P).ok, false, 'the engine refuses it too');
    const plan = sheetPlan(s, e, groupsFor(s, e, panelContext(s, e, { mine: true }), {}));
    assert.deepEqual(plan.sections.find((x) => x.id === 'stone')?.rows.map((r) => r.id), ['unmeld'], 'the one list keeps the greyed Step out');
    s.encounter.turn = s.encounter.order.findIndex((o) => (o.id ?? o) === 'wizard');
  }
  assert.equal(current(s), 'wizard');
  s.encounter.budget.move = 0;
  assert.match(stepOutRow(s, e).why, /takes 5 ft of movement/);
  assert.equal(apply(s, stepOutRow(s, e).send, P).ok, false);
  s.encounter.budget.move = 30;
  assert.equal(stepOutRow(s, e).why, '');
  ok(apply(s, stepOutRow(s, e).send, P));
  assert.equal(e.melded, undefined, 'out of the stone');
});

// Issue 1220: armour worn without training bars every spell; the rows are greyed with the reason, before any aiming.
test('a caster in armour worn without training has every spell row (and ritual) greyed with the armour named; a form or trained wearer is not', () => {
  const s = newGame(7), e = cleric(s);
  assert.ok(spellRows(s, e).every((r) => !/without training/.test(r.why)));
  e.untrained = ['Scale Mail'];
  const rows = spellRows(s, e);
  assert.ok(rows.length > 0);
  for (const r of rows) assert.match(r.why, /Scale Mail worn without training/);
  e.form = { id: 'wolf' };
  assert.ok(spellRows(s, e).every((r) => !/without training/.test(r.why)), 'in a form the armour is not worn');
});

// #1934: a creature in a form casts nothing (engine/casting.js); the rows say so in its words before any aiming.
test('#1934 a caster in a form has every spell row greyed with the engine\'s words; out of the form the rows are back', () => {
  const s = newGame(7), e = cleric(s);
  const open = spellRows(s, e).filter((r) => !r.why).length;
  assert.ok(open > 0);
  e.form = { id: 'baboon', name: 'Baboon' };
  const rows = spellRows(s, e);
  assert.ok(rows.length > 0);
  for (const r of rows) assert.equal(r.why, `${e.name} can't cast spells in the form of a Baboon.`);
  e.form = { id: 'frog', name: 'Frog', whole: true };
  for (const r of spellRows(s, e)) assert.match(r.why, new RegExp(`^${e.name} can't speak or cast spells in the form of a Frog(, and .* has a Verbal component)?\\.$`));
  delete e.form;
  assert.equal(spellRows(s, e).filter((r) => !r.why).length, open);
});

test('#1223 Ready: pins first, then up to three recent casts, moved out of the rest; nothing when empty', () => {
  const rows = ['a', 'b', 'c', 'd', 'e', 'f'].map((spell) => ({ spell, id: `spell:${spell}`, label: spell, why: spell === 'c' ? 'No slot' : '' }));
  const none = readyRows(rows, [], []);
  assert.deepEqual(none.ready, []); assert.equal(none.rest.length, 6);
  const r = readyRows(rows, ['d', 'zz', 'c'], ['d', 'a', 'b', 'e', 'f']);
  assert.deepEqual(r.ready.map((x) => `${x.spell}:${x.ready}`), ['d:pin', 'c:pin', 'a:recent', 'b:recent', 'e:recent']);
  assert.equal(RECENT_MAX, 3);
  assert.equal(r.ready[1].why, 'No slot');                                    // a greyed row keeps its reason
  assert.deepEqual(r.rest.map((x) => x.spell), ['f']);                        // moved, not repeated
  assert.deepEqual(readyRows(rows.slice(0, 2), ['a'], ['a', 'b']).ready.map((x) => x.spell), ['a', 'b']);
});

test('#1223 pins and recents: bad stored data is ignored, toggle and noteCast behave', () => {
  assert.deepEqual(pinsOf(null, 'x'), []); assert.deepEqual(pinsOf({ x: 'no' }, 'x'), []); assert.deepEqual(pinsOf({ x: ['a', 3, 'b'] }, 'x'), ['a', 'b']);
  assert.deepEqual(togglePin(['a'], 'b'), ['a', 'b']); assert.deepEqual(togglePin(['a', 'b'], 'a'), ['b']);
  assert.deepEqual(noteCast(['a', 'b'], 'b'), ['b', 'a']); assert.equal(noteCast(['1', '2', '3', '4', '5', '6', '7', '8', '9'], 'x').length, RECENT_MAX + 6);
});

test('#1223 Ready works on real spell rows of a caster, cantrips and levelled', () => {
  const s = newGame(7), e = s.entities.cleric, rows = spellRows(s, e), lv = rows.find((r) => r.level > 0), ca = rows.find((r) => r.level === 0);
  assert.ok(lv && ca);
  const r = readyRows(rows, [lv.spell], [ca.spell]);
  assert.deepEqual(r.ready.map((x) => x.spell), [lv.spell, ca.spell]); assert.equal(r.rest.length, rows.length - 2);
});

test('#1255: while a Short Rest is open the Rest group offers Spend a Hit Die to whoever it names; it goes with the rest', () => {
  const s = newGame(7), e = s.entities.fighter;
  assert.deepEqual(hitDieRows(s, e), [], 'no rest open: no row');
  e.hp = 5; e.hd = 2; s.restOpen = { ids: [e.id] };
  const [r] = hitDieRows(s, e);
  assert.match(r.label, /^Spend a Hit Die \(d\d+( [+-] \d+)?\)$/);
  assert.match(r.sub, /HP 5\/\d+ · 2 Hit Point Dice left/);
  assert.deepEqual(r.send, { type: 'spendHitDie', id: e.id }); assert.equal(r.why, '');
  assert.deepEqual(hitDieRows(s, s.entities.cleric), [], 'a creature the rest does not name has none');
  assert.ok(ids(groupRows(s, e, 'rest', { dm: false })).includes('spendHitDie'), 'a player sees it in the Rest group');
  assert.ok(!ids(groupRows(s, e, 'rest', { dm: false })).includes('closeRest'), 'and cannot close the rest');
  assert.ok(ids(groupRows(s, e, 'rest', { dm: true })).includes('closeRest'));
  e.hd = 0; assert.match(hitDieRows(s, e)[0].why, /no Hit Point Dice left/);
  e.hd = 2; e.hp = 0; assert.match(hitDieRows(s, e)[0].why, /0 Hit Points/);
  e.hp = 5; ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM));
  assert.deepEqual(hitDieRows(s, e), [], 'no row in a fight');
  delete s.restOpen; assert.equal(restOpenFor(s, e), false);
  s.encounter = null;
  assert.ok(groupsFor(s, e, panelContext(s, e), { dm: false }).shown.every((g) => g.id !== 'rest'), 'the group is not there once the rest closes');
});

// Issue 1249: find a spell by name; say why a caster in unfit armour has no spells.
test('#1249 findSpells narrows by name (case-insensitive substring), Ready stays first, clearing restores; the field shows only for a long list or while typed in', () => {
  const s = newGame(7), e = s.entities.cleric, rows = spellRows(s, e);
  assert.deepEqual(findSpells(rows, ''), rows); assert.deepEqual(findSpells(rows, '   '), rows); assert.deepEqual(findSpells(rows, null), rows);
  const w = rows[0].label, hit = findSpells(rows, w.slice(1, 4).toUpperCase());
  assert.ok(hit.includes(rows[0]) && hit.every((r) => r.label.toLowerCase().includes(w.slice(1, 4).toLowerCase())));
  assert.deepEqual(findSpells(rows, 'zzzzqq'), []);
  const named = ['Cone of Cold', 'Flame Strike', 'Fire Bolt', 'Dissonant Whispers'].map((label, i) => ({ id: `spell:${i}`, spell: `s${i}`, label, why: '' }));
  const f = findSpells(named, 'fl'), r = readyRows(f, ['s1'], []);                  // the filtered rows still feed Ready
  assert.deepEqual(r.ready.map((x) => x.label), ['Flame Strike']); assert.equal(r.rest.length, 0);
  assert.equal(FIND_MIN, 8); assert.equal(findShown(8, ''), false); assert.equal(findShown(9, ''), true); assert.equal(findShown(3, 'fi'), true);
});

test('#1249 a caster in unfit armour: one line names the armour; the Cast group stays in a fight with that reason; a form or trained wearer has none', () => {
  const s = fight(), e = s.entities.cleric;
  assert.equal(untrainedLine(e), '');
  e.untrained = ['Scale Mail'];
  assert.match(untrainedLine(e), /^Scale Mail worn without training: .* can't cast spells\.$/);
  const id = 'cleric'; s.encounter.turn = s.encounter.order.findIndex((o) => (o.id ?? o) === id);
  assert.equal(current(s), id); assert.ok(s.entities[id].spells.length);
  const before = groupsFor(s, { ...s.entities[id], untrained: [] }, panelContext(s, s.entities[id]), {}).groups.find((x) => x.id === 'spells');
  assert.ok(before.shown && before.offered.length);
  s.entities[id].untrained = ['Scale Mail', 'Shield'];
  const G = groupsFor(s, s.entities[id], panelContext(s, s.entities[id]), {}), g = G.groups.find((x) => x.id === 'spells');
  assert.ok(g.shown, 'the Cast group is there in a fight'); assert.equal(g.offered.length, 0); assert.match(g.why, /Scale Mail and Shield worn without training/); assert.match(g.tip, /without training/);
  s.entities[id].form = { id: 'wolf' };
  assert.equal(untrainedLine(s.entities[id]), '');
});

test('items: a plain suit carried gets a Wear button and a worn one Take off, each sending equip with the suit id (T163)', () => {
  const s = newGame(7), r0 = apply(s, { type: 'setSheet', sheet: { ...sheetOf([]), armourCarried: 'chain-mail' } }, DMCTX); ok(r0);
  const id = r0.events.find((x) => x.type === 'spawned').id;
  const rowOf = () => gearRows(s, s.entities[id]).find((x) => x.key === 'chain-mail');
  let r = rowOf();
  assert.equal(r.sub, 'Carried, not worn'); assert.equal(r.acts[0].label, 'Wear');
  assert.deepEqual(r.acts[0].send, { type: 'equip', actor: id, item: 'chain-mail', on: true });
  ok(apply(s, { ...r.acts[0].send }, DMCTX));
  r = rowOf(); assert.equal(r.sub, 'Worn'); assert.equal(r.acts[0].label, 'Take off'); assert.equal(r.acts[0].send.on, false);
  assert.equal(itemRows(s, s.entities[id]).gear.find((x) => x.key === 'chain-mail').acts.length, 1, 'no Give or Drop for a plain suit');
});

test('#1350: Dice of more than one size left give a Spend a Hit Die row for each size, each sending its size', () => {
  const s = newGame(7), e = s.entities.fighter;
  e.hp = 5; e.hd = 3; e.hdBy = { 6: 1, 10: 2 }; s.restOpen = { ids: [e.id] };
  const rows = hitDieRows(s, e);
  assert.deepEqual(rows.map((r) => r.send), [{ type: 'spendHitDie', id: e.id, size: 10 }, { type: 'spendHitDie', id: e.id, size: 6 }]);
  assert.match(rows[0].label, /^Spend a Hit Die \(d10/); assert.match(rows[1].label, /^Spend a Hit Die \(d6/);
  assert.equal(new Set(rows.map((r) => r.id)).size, 2);
  e.hdBy = { 6: 0, 10: 2 }; e.hd = 2;
  assert.deepEqual(hitDieRows(s, e).map((r) => r.send), [{ type: 'spendHitDie', id: e.id }], 'one size left: one row, no size');
});

// ---------- Study beside Search (#1541, DEBT T302) ----------
test('Study: a row next to Search out of a fight, with its skill, bonus and reach, and the Study action to send', () => {
  const s = newGame(7), e = s.entities.fighter;
  for (const passive of ['off', 'all']) {
    s.settings.passiveFind = passive;
    const list = ids(rankExplore(s, e, { dm: true }));
    assert.equal(list.indexOf('study'), list.indexOf('search') + 1, `Study follows Search (${passive}): ${list.join()}`);
  }
  s.settings.passiveFind = 'off';
  const rows = rankExplore(s, e), study = rows.find((r) => r.id === 'study'), search = rows.find((r) => r.id === 'search');
  assert.deepEqual(study.send, { type: 'search', mode: 'study', actor: e.id });
  assert.deepEqual(search.send, { type: 'search', actor: e.id }, 'a Search is unchanged');
  assert.equal(study.label, 'Study'); assert.equal(study.kind, 'send'); assert.equal(study.why, '');
  assert.match(study.sub, /^Intelligence \(Investigation\) [+-]\d+ · .* · 5 ft$/);
  assert.match(search.sub, /^Perception [+-]\d+ · .* · 15 ft$/);
  const sb = skillBonus(s, e, 'investigation');
  assert.ok(study.sub.includes(`(Investigation) ${sb >= 0 ? '+' : ''}${sb} `), `the bonus is the sheet's: ${study.sub}`);
  const found = ids(rankExplore(s, e, { dm: true, found: true }));
  assert.ok(found.indexOf('search') <= 3 && found.indexOf('study') === found.indexOf('search') + 1, 'a find moves Search up and Study with it');
});

test('Study: the same row in a fight (Move and Defend), greyed with the engine\'s own reason once the action is spent', () => {
  const s = newGame(7), e = inFightAs(s, 'fighter');
  const rows = moveRows(s, e);
  assert.equal(ids(rows).indexOf('study'), ids(rows).indexOf('search') + 1);
  const study = rows.find((r) => r.id === 'study');
  assert.equal(study.chip, 'Action'); assert.equal(study.time, 'action'); assert.equal(study.why, '');
  assert.deepEqual(study.send, { type: 'search', mode: 'study', actor: e.id });
  assert.deepEqual(ids(groupRows(s, e, 'defend')).filter((x) => x === 'search' || x === 'study'), ['search', 'study']);
  const list = ids(rankExplore(s, e));
  assert.equal(list.indexOf('study'), list.indexOf('search') + 1);
  assert.match(rankExplore(s, e).find((r) => r.id === 'study').sub, /^Action · Intelligence \(Investigation\)/);
  ok(apply(s, { type: 'dash', actor: e.id }, DM));
  for (const r of [moveRows(s, e), rankExplore(s, e)]) for (const id of ['search', 'study']) assert.match(r.find((x) => x.id === id).why, /already used an action/);
  assert.equal(groupRows(s, e, 'defend').find((r) => r.id === 'study').why, moveRows(s, e).find((r) => r.id === 'study').why, 'Study is greyed as Search is');
});

test('Study: the row\'s action is the engine\'s Study, and the log and the dice word its check as a Study', () => {
  const s = newGame(7), e = s.entities.fighter;
  const study = findRow(s, e, 'study'), r = ok(apply(s, study.send, DM));
  const ev = r.events.find((x) => x.type === 'check');
  assert.ok(ev?.study && ev.search && ev.skill === 'investigation', JSON.stringify(ev));
  assert.deepEqual(findWords({ ...ev, found: 0 }), { verb: 'studies (Investigation)', end: ' and finds nothing.' });
  assert.deepEqual(findWords({ ...ev, found: 1 }), { verb: 'studies (Investigation)', end: ' and finds something.' });
  assert.equal(findWords({ search: true, found: 2 }).end, ' and finds 2 things.');
  // #2028: an empty Search ends with the hint, the same words whatever the event holds; a Search that finds something and a Study do not.
  assert.deepEqual(findWords({ search: true, found: 0 }), { verb: 'searches', end: ' and finds nothing. A careful Study might find what a look cannot.' });
  assert.equal(findWords({ search: true, found: 0, total: 27, id: 'x' }).end, findWords({ search: true, found: 0 }).end);
  assert.equal(findWords({ type: 'check', skill: 'athletics' }), null);
  assert.equal(titleOf(ev, s), `${e.name}: Study (Investigation)`);
  assert.equal(titleOf({ ...ev, study: undefined }, s), `${e.name}: Search`);
  const search = ok(apply(s, findRow(s, e, 'search').send, DM)).events.find((x) => x.type === 'check');
  assert.ok(!search.study && search.search);
});

// ---------- Study is a tile (#1550, DEBT T303 (2)) ----------
test('Study is on the grid beside Search, whatever the passive-find setting and a find, and no other tile leaves it', () => {
  const s = newGame(7), e = s.entities.fighter;
  for (const passive of ['off', 'all']) for (const found of [false, true]) {
    s.settings.passiveFind = passive;
    const rows = rankExplore(s, e, { dm: true, found }), grid = rows.filter((r) => r.grid);
    if (passive === 'off' || found) { assert.ok(grid.some((r) => r.id === 'study') && grid.some((r) => r.id === 'search'), `Search and Study are tiles (${passive}, ${found}): ${ids(grid)}`); }
    assert.ok(grid.length === 4 || (grid.length === 5 && grid[4].id === 'study'), `four tiles, or five ending in Study: ${ids(grid)}`);
  }
  // With the DM's rests and a hurt party the fourth row is Search and Study makes the fifth tile.
  s.settings.passiveFind = 'off';
  const rows = rankExplore(s, e, { dm: true, found: true }), top = rows.slice(0, 5).map((r) => r.id);
  for (const r of rows) assert.equal(r.grid, rows.indexOf(r) < 4 || r.id === 'study', `${r.id}: ${top}`);
});

test('items: a Light scroll is an armed row while an object is in reach and sends at once when none is (#1562, T313)', () => {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== 'wizard') delete s.entities[id];
  const w = s.entities.wizard, level = s.map.levels[0];
  w.sheet.items = [{ id: 'sc', item: 'spell-scroll', spell: 'light' }];
  const at = { q: w.pos.q + 1, r: w.pos.r };
  level.tiles[`${at.q},${at.r}`] ??= { t: 'grass', h: 0 };
  const row = () => itemRows(s, w).uses.find((r) => r.id === 'item:sc:0');
  assert.equal(row().aimed, false, 'no object in reach: the row is sent at once');
  assert.equal(row().why, '');
  s.map.objects.push({ id: 'crate1', def: 'crate', level: level.id, at, state: 'standing' });
  assert.equal(row().aimed, true, 'an object in reach: a tap arms it, and the map asks where it shines');
  assert.equal(row().why, '', 'armed, not greyed');
  assert.deepEqual(row().send, { type: 'use', actor: 'wizard', item: 'sc', which: 0 });
});

// ---------- the Aura row beside Search and Study (#1574, DEBT T321) ----------
test('Aura: a row only while the creature runs Detect Magic, in Explore, Move and Defend, with the engine\'s own refusal as its reason', () => {
  const s = newGame(7), e = s.entities.wizard;
  Object.assign(e, { slots: { 1: 4 }, slotsMax: { 1: 4 } }); e.spells.push('detect-magic');
  for (const rows of [rankExplore(s, e), moveRows(s, e), groupRows(s, e, 'defend')]) assert.ok(!ids(rows).includes('aura'), 'no row without the spell running');
  const dry = (a) => { const r = apply(structuredClone(s), a, DM); return r.ok ? '' : r.error; };
  ok(apply(s, { type: 'cast', actor: e.id, spell: 'detect-magic', slot: 1 }, DM));
  const rows = rankExplore(s, e, { dry }), list = ids(rows);
  assert.equal(list.indexOf('aura'), list.indexOf('study') + 1, `Aura follows Study: ${list}`);
  const aura = rows.find((r) => r.id === 'aura');
  assert.deepEqual(aura.send, { type: 'search', actor: e.id, mode: 'aura' });
  assert.equal(aura.label, 'Aura (Detect Magic)'); assert.equal(aura.kind, 'send');
  assert.equal(aura.why, dry(aura.send), 'the reason is the engine\'s own words');
  // A ring of protection in a pile beside it: the aura is allowed, and the engine takes the row's action.
  const lvl = e.pos.level ?? s.map.levels[0].id;
  s.map.objects = [...(s.map.objects ?? []), { id: 'cache', def: 'pile', level: lvl, at: { q: e.pos.q + 1, r: e.pos.r }, state: 'lying', contents: [{ id: 'cache1', item: 'ring-of-protection' }] }];
  const live = rankExplore(s, e, { dry }).find((r) => r.id === 'aura');
  assert.equal(live.why, '', `allowed once there is magic to see: ${live.why}`);
  assert.equal(rankExplore(s, e).find((r) => r.id === 'aura').why, '', 'with no dry the row is open for the table to decide');
  assert.equal(ids(moveRows(s, e)).includes('aura'), true); assert.ok(ids(groupRows(s, e, 'defend', { dry })).includes('aura'));
  const r = ok(apply(s, live.send, DM));
  assert.ok(r.events.some((x) => (x.type === 'privateNote' || x.type === 'manual') && /Ring of Protection/.test(x.text)), JSON.stringify(r.events));       // a creature nobody owns is read to the DM; a player's is told by privateNote (detect-magic.test.js)
  assert.ok(!r.events.some((x) => x.type === 'check'), 'it rolls nothing');
});

test('Aura: in a fight it is a chip and an action, greyed as Search is once the action is spent', () => {
  const s = newGame(7), e0 = s.entities.wizard;
  Object.assign(e0, { slots: { 1: 4 }, slotsMax: { 1: 4 } }); e0.spells.push('detect-magic');
  ok(apply(s, { type: 'cast', actor: e0.id, spell: 'detect-magic', slot: 1 }, DM));
  const e = inFightAs(s, 'wizard');
  const aura = moveRows(s, e).find((r) => r.id === 'aura');
  assert.equal(aura.chip, 'Action'); assert.equal(aura.time, 'action');
  assert.match(rankExplore(s, e).find((r) => r.id === 'aura').sub, /^Action · /);
  ok(apply(s, { type: 'dash', actor: e.id }, DM));
  assert.equal(moveRows(s, e).find((r) => r.id === 'aura').why, moveRows(s, e).find((r) => r.id === 'search').why);
  assert.match(groupRows(s, e, 'defend').find((r) => r.id === 'aura').why, /already used an action/);
});

test('Heal lists a Potion of Healing as Give <potion>, with the same row id and the same pick as Inventory (T383)', () => {
  const s = newGame(7), id = built(s, [{ id: 'i1', item: 'potion-of-healing' }, { id: 'i2', item: 'wand-of-magic-missiles', equipped: true }]), me = s.entities[id];
  const inv = itemRows(s, me), pot = inv.uses.find((r) => r.id === 'item:i1:0');
  assert.equal(pot.label, 'Drink');
  assert.ok(healsRow(pot), 'a potion that heals is a Heal row though its label is Drink');
  assert.ok(!healsRow(inv.uses.find((r) => r.id.startsWith('item:i2'))), 'a wand of missiles is not');
  const heal = groupRows(s, me, 'heal', { inv }).find((r) => r.id === 'item:i1:0');
  assert.ok(heal, 'in Heal');
  assert.equal(heal.label, 'Give Potion of Healing');
  assert.equal(heal.reach, 5, 'leads to the same Give it to pick');
  assert.ok(!groupRows(s, me, 'heal', { inv }).some((r) => r.id.startsWith('item:i2')));
});

// #1703: a foe the party's caster holds by Dominate Monster, as the caster's player is sent it on the turn commanded (rules view.js, thrallView): its actions, Speeds, the mark and the turn's budget, no
// ability scores. The mark makes it the player's (`playsIt`, app.js `mine()`), the rows draw with blank check bonuses and no throw, and the turn bar shows its budget.
test('a held foe on its commanded turn: the mark makes it the player\'s, rows draw with no ability scores (blank bonuses, one space), the turn bar shows its budget', async () => {
  const { view } = await import(pathToFileURL(join(tmp, 'shared/view.js')));
  const { playsIt, turnBarShown } = await import(pathToFileURL(join(tmp, 'actionpanel.js')));
  const PAT = { role: 'player', userId: 'pat' };
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== 'party') delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: 'grass' };
  s.encounter = null; s.settings.autoEngage = false;
  for (const [id, q, r] of [['wizard', 0, 0], ['fighter', -2, 0], ['rogue', -4, 4], ['cleric', -1, 1]]) ok(apply(s, { type: 'place', actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { slots: { 8: 1 }, owner: 'pat' }); s.entities.wizard.spells.push('dominate-monster');
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 300;
  const g = s.entities[ok(apply(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: 3, r: 0 } }, DM)).events[0].id];
  g.saveBonus = { wis: -30 };
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 12 }, DM));
  for (let i = 0; i < 20 && current(s) !== 'wizard'; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  ok(apply(s, { type: 'cast', actor: 'wizard', spell: 'dominate-monster', target: g.id }, { role: 'player', userId: 'pat' }));
  ok(apply(s, { type: 'command', actor: 'wizard', ids: [g.id] }, { role: 'player', userId: 'pat' }));
  for (let i = 0; i < 20 && current(s) !== g.id; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  const v = view(s, PAT), rec = v.entities[g.id];
  assert.equal(rec.commanded, true);
  assert.equal(rec.abil, undefined, 'no ability scores');
  assert.ok(playsIt(v, rec, 'pat'), 'the mark makes it the player\'s');
  assert.ok(!playsIt(v, { ...rec, commanded: undefined }, 'pat'), 'without it, a foe is no player\'s');
  assert.ok(turnBarShown(rec, false) && !turnBarShown({ ...rec, commanded: undefined }, false));
  // Every group draws; the check rows show no bonus, with one space.
  const G = groupsFor(v, rec, panelContext(v, rec, { mine: true, dm: false }), {});
  assert.ok(G.shown.some((x) => x.id === 'attacks'));
  const rows = ['move', 'defend', 'use', 'attacks'].flatMap((id) => groupRows(v, rec, id));
  assert.deepEqual(ids(rows.filter((r) => r.id.startsWith('act:'))), ['act:scimitar', 'act:shortbow']);
  assert.ok(rows.filter((r) => r.id.startsWith('act:')).every((r) => !r.why), 'its attacks are open on its turn');
  const hide = rows.find((r) => r.id === 'hide'), search = rows.find((r) => r.id === 'search');
  assert.match(hide.sub, /^Stealth · DC 15$/);
  assert.match(search.sub, /^(?:\S.* )?Perception · /);
  assert.ok(rows.every((r) => !/ {2}/.test(r.sub ?? '')), 'no doubled space');
  const on = onFilters(v, rec, { ...v.encounter.budget, attacksLeft: 0 });
  assert.equal(on.move, '30 ft left');
  assert.equal(on.action, 'ready');
});

// #1712: the same foe with Spellcasting (a Mage), as the caster's player is sent it on the commanded turn: its spell lines and the features it can use, with their uses left, and the numbers its casts use, no ability scores. The Spells group
// and the Features group draw as they do for the DM, the rows that roll a save or an attack say the number, and a tap sends the cast through its line.
test('a held Mage on its commanded turn: its spells and lines are rows with their uses and the DC or attack bonus, and a row sends the cast through its line', async () => {
  const { view } = await import(pathToFileURL(join(tmp, 'shared/view.js')));
  const { castNote, lineSpells } = await import(pathToFileURL(join(tmp, 'actionpanel.js')));
  const { isMonsterCast, monsterCast } = await import(pathToFileURL(join(tmp, 'classes.js')));
  const PAT = { role: 'player', userId: 'pat' }, as = { role: 'player', userId: 'pat' };
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== 'party') delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: 'grass' };
  s.encounter = null; s.settings.autoEngage = false;
  for (const [id, q, r] of [['wizard', 0, 0], ['fighter', -2, 0], ['rogue', -4, 4], ['cleric', -1, 1]]) ok(apply(s, { type: 'place', actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { slots: { 8: 1 }, slotsMax: { 8: 1 }, owner: 'pat' }); s.entities.wizard.spells.push('dominate-monster');
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 300;
  const g = s.entities[ok(apply(s, { type: 'spawn', monster: 'mage', at: { q: 3, r: 0 } }, DM)).events[0].id];
  g.saveBonus = { wis: -30 };
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 12 }, DM));
  for (let i = 0; i < 20 && current(s) !== 'wizard'; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  ok(apply(s, { type: 'cast', actor: 'wizard', spell: 'dominate-monster', target: g.id }, as));
  ok(apply(s, { type: 'command', actor: 'wizard', ids: [g.id] }, as));
  for (let i = 0; i < 20 && current(s) !== g.id; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  const v = view(s, PAT), rec = v.entities[g.id];
  assert.equal(rec.abil, undefined, 'no ability scores');
  assert.deepEqual(rec.castStats, { dc: 14, attack: 6 });
  const rows = groupRows(v, rec, 'spells');
  const by = Object.fromEntries(rows.map((r) => [r.spell, r]));
  assert.deepEqual(Object.keys(by).sort(), ['cone-of-cold', 'detect-magic', 'fireball', 'fly', 'invisibility', 'light', 'mage-armor', 'mage-hand', 'prestidigitation']);
  assert.match(by.fireball.sub, /DEX save DC 14 · 2 a day, 2 left at level 4$/);
  assert.match(by['cone-of-cold'].sub, /CON save DC 14 · 1 a day, 1 left$/);
  assert.match(by.light.sub, /At will$/);
  assert.ok(Object.values(by).every((r) => !r.why), 'its turn, its uses: every one is open');
  assert.equal(by.fireball.via, 'spellcasting-2', 'a row casts through its line');
  assert.equal(castNote({}, SPELLS.fireball), '', 'a creature sent no numbers shows none');
  assert.equal(castNote(rec, SPELLS['fire-bolt']), 'spell attack +6');
  // Its lines are in the Features group, with uses left; its Reaction line is not sent at all.
  const feats = groupRows(v, rec, 'features');
  assert.deepEqual(feats.filter((r) => r.id.startsWith('feat:')).map((r) => r.id), ['feat:spellcasting-1', 'feat:spellcasting-2', 'feat:spellcasting-3', 'feat:spellcasting-4', 'feat:spellcasting-5']);
  assert.ok(rec.feats.every((f) => isMonsterCast(rec, f)));
  assert.match(monsterCast(rec, rec.feats[1]).sub, /2 a day, 2 left at level 4/);
  assert.equal(lineSpells(rec).length, 9);
  // A use spent shows spent: the engine takes the cast from its line, the next view says one is left.
  ok(apply(s, { type: 'cast', actor: g.id, spell: 'invisibility', target: g.id, via: 'spellcasting-3' }, as));
  const v2 = view(s, PAT), by2 = Object.fromEntries(groupRows(v2, v2.entities[g.id], 'spells').map((r) => [r.spell, r]));
  assert.match(by2.invisibility.sub, /2 a day, 1 left$/);
  assert.match(by2.invisibility.why, /action/i, 'its action is spent');
  // The rest of the panel draws with no ability score (the sheet's rows, the heal text of a spell that adds the modifier).
  assert.ok(spellRows(v2, v2.entities[g.id]).length >= 9);
});

// #1973: the note of a spell that attacks with a weapon (True Strike) names a number only for a weapon the cast would accept: the cast refuses one whose hands are full (`attackRefusal`), and so does the panel.
test('True Strike\'s note gives a to-hit only for a weapon the cast accepts: a Shield takes the hands a Two-Handed weapon needs', () => {
  const MI = { id: 'magic-initiate', at: 'background', list: 'wizard', ability: 'cha', spells: ['true-strike', 'light', 'magic-missile'] };
  const s = hero({ name: 'Ka', class: 'paladin', level: 3, subclass: 'devotion', abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 16 }, skills: ['athletics', 'religion'], choices: { 'fighting-style': 'defense' }, armour: 'chain-mail', weapons: ['longsword', 'greatsword'], feats: [MI] });
  const e = s.entities.hero, sp = SPELLS['true-strike'];
  assert.deepEqual(e.attacks.filter((a) => a.weapon).map((a) => a.id), ['longsword', 'longsword-two-handed', 'greatsword']);
  const number = /^weapon attack [+-]\d+$/;
  assert.equal(castNote(e, sp, s), 'weapon attack', 'three weapons fit and none is chosen: no number');
  assert.match(castNote(e, sp, s, 'greatsword'), number, 'the greatsword is chosen and fits');
  e.shield = true;
  assert.equal(castNote(e, sp, s, 'greatsword'), 'weapon attack', 'the Shield takes the second hand: the cast refuses the greatsword, so no number');
  assert.match(castNote(e, sp, s, 'longsword'), number, 'the longsword still fits');
  e.attacks = e.attacks.filter((a) => a.id !== 'longsword-two-handed');      // (the Versatile two-handed record is not refused for a Shield by weapons.js: not this issue's)
  assert.equal(castNote(e, sp, s), castNote(e, sp, s, 'longsword'), 'the longsword is the only weapon that fits, so it needs no choice');
  assert.match(castNote(e, sp, s), number);
  // the engine agrees: it refuses the greatsword and accepts the longsword
  const g = (weapon) => apply(s, { type: 'cast', actor: 'hero', spell: 'true-strike', target: 'm1', weapon }, DM);
  assert.equal(g('greatsword').ok, false);
  assert.equal(castNote(e, sp), 'weapon attack', 'no game state: no number');
});

// #1980 (KT44): True Strike is greyed before any aiming when the caster has no weapon the cast can attack with, in the engine's own words (engine/casting.js `strikeFor`), and the row stays in a fight.
test('True Strike is greyed with the engine\'s reason when no weapon fits, before a foe is tapped; a weapon that fits opens it', () => {
  const MI = { id: 'magic-initiate', at: 'background', list: 'wizard', ability: 'cha', spells: ['true-strike', 'light', 'magic-missile'] };
  const s = hero({ name: 'Jed', class: 'paladin', level: 3, subclass: 'devotion', abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 16 }, skills: ['athletics', 'religion'], choices: { 'fighting-style': 'defense' }, armour: 'chain-mail', weapons: ['longsword'], feats: [MI] });
  const e = s.entities.hero, sp = SPELLS['true-strike'];
  assert.equal(spellRow(s, e, 'true-strike').why, '', 'a weapon fits: the row is open');
  e.attacks = e.attacks.filter((a) => !a.weapon);      // Unarmed Strike and the like only
  const row = spellRow(s, e, 'true-strike');
  assert.match(row.why, /has no weapon True Strike can attack with \(it has no weapon\)/);
  assert.ok(row.keep, 'greyed and kept in a fight');
  assert.doesNotMatch(row.sub, /0 ft/, 'no "reaches 0 ft" in its note');
  // the engine says the same words when the cast is sent
  const r = apply(s, { type: 'cast', actor: 'hero', spell: 'true-strike', target: 'm1' }, DM);
  assert.equal(r.ok, false);
  assert.ok(r.error.includes(row.why.replace(/\.$/, '')), `${r.error} / ${row.why}`);
  // a weapon the cast refuses is named with its reason, as the engine names it
  const s2 = hero({ name: 'Jed', class: 'paladin', level: 3, subclass: 'devotion', abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 16 }, skills: ['athletics', 'religion'], choices: { 'fighting-style': 'defense' }, armour: 'chain-mail', weapons: ['greatsword'], feats: [MI] });
  const e2 = s2.entities.hero; e2.attacks = e2.attacks.filter((a) => a.id === 'greatsword'); e2.shield = true;
  const why2 = spellRow(s2, e2, 'true-strike').why;
  assert.match(why2, /greatsword|Greatsword/i); assert.match(why2, /\(.*: .*\)/);
  const r2 = apply(s2, { type: 'cast', actor: 'hero', spell: 'true-strike', target: 'm1' }, DM);
  assert.ok(r2.error.includes(why2.replace(/\.$/, '')), `${r2.error} / ${why2}`);
  // in a fight the greyed row is kept on the Spells tab; a spell with no weapon step is untouched
  const f = inFightAs(s, 'hero');
  const g = groupsFor(s, f, panelContext(s, f, { mine: true }), {}).groups.find((x) => x.id === 'spells');
  assert.ok(g.offered.some((x) => x.id === 'spell:true-strike' && x.why), 'kept greyed in the fight');
  assert.doesNotMatch(g.tip, /True Strike/, 'the bar does not name it as something to cast');
  assert.equal(spellRow(s, f, 'light').why, '', 'Light is not a weapon spell');
  assert.ok(sp);
});

// #1980 (KT44): one spelling, and a downed friend out of reach keeps a greyed row in a fight.
test('Stabilise is spelled one way in the panel, and a friend 15 ft away keeps a greyed row in a fight, as in Explore', () => {
  const s = hero(fighter()), e = s.entities.hero;
  s.entities.pal = makeEntity(derive({ ...fighter(), name: 'Pal' }).record, { id: 'pal', kind: 'pc', side: 'party', pos: { q: 3, r: 0, z: 0 }, owner: 'u2' });
  s.entities.pal.hp = 0;
  assert.equal(stabilizeRows(s, e)[0].label, 'Stabilise Pal');
  assert.match(stabilizeRows(s, e)[0].why, /out of reach: stabilising/);
  const ex = exploreRows(s, e).find((r) => r.id === 'stabilize:pal');
  assert.match(ex.label, /^Stabilise with Medicine/);
  assert.match(ex.why, /out of reach/, 'Explore: greyed with the reason');
  const f = inFightAs(s, 'hero');
  const G = groupsFor(s, f, panelContext(s, f, { mine: true }), {}), heal = G.groups.find((x) => x.id === 'heal');
  const row = heal.offered.find((r) => r.id === 'stabilize:pal');
  assert.ok(row, 'the Heal tab shows the friend in a fight');
  assert.match(row.why, /out of reach/);
  assert.ok(G.shown.some((x) => x.id === 'heal'), 'the Heal tab is drawn');
  assert.match(heal.tip, /out of reach/, 'the bar names the reason, not a greyed row as something to do');
  assert.doesNotMatch(heal.tip, /Stabilise/);
  s.entities.pal.pos = { q: 1, r: 0, z: 0 };
  assert.equal(groupsFor(s, f, panelContext(s, f, { mine: true }), {}).groups.find((x) => x.id === 'heal').offered.find((r) => r.id === 'stabilize:pal').why, '', 'in reach: open');
  // a wall or a spent action still hides the row in a fight, as every greyed row is
  s.entities.pal.pos = { q: 3, r: 0, z: 0 }; s.encounter.budget.action = 0;
  assert.ok(!groupsFor(s, f, panelContext(s, f, { mine: true }), {}).groups.find((x) => x.id === 'heal').offered.some((r) => r.id === 'stabilize:pal'), 'action spent: not offered');
});

test('the digit keys 1 to 9 choose the tabs in the order drawn, as many as there are (#1840)', () => {
  assert.deepEqual(['Digit1', 'Digit5', 'Digit9', 'Digit0', 'Numpad1', 'KeyA', undefined].map(digitIndex), [0, 4, 8, -1, -1, -1, -1]);
  const ids = ['attacks', 'spells', 'move', 'sheet'];
  assert.deepEqual([0, 1, 2, 3].map((i) => tabAt(ids, i)), ids);
  assert.equal(tabAt(ids, 4), null, 'a digit past the last does nothing');
  assert.equal(tabAt(ids, digitIndex('Digit9')), null);
  assert.equal(tabAt([], 0), null);
  assert.equal(tabAt(ids, -1), null);
});

// ---- #1893: the Reactions bar out of a fight ----
test('Reactions out of a fight: last among the free bars, shown for a creature with something to instruct, absent for one with nothing; a standing answer is accepted and held', () => {
  const s = hero(FIGHTER), e = s.entities.hero;
  const G = groupsFor(s, e, panelContext(s, e, { mine: true }), {});
  assert.equal(G.fight, false);
  const g = G.groups.find((x) => x.id === 'reactions');
  assert.equal(G.groups[G.groups.length - 1].id, 'reactions', 'last, so it pushes no free-play bar down');
  assert.equal(g.shown, true); assert.equal(g.tip, 'Standing instructions'); assert.equal(g.why, '');
  assert.match(reactionsHtml(s, e, { panel: true }), /data-rx-set="indomitable"/);
  ok(apply(s, { type: 'reactions', actor: 'hero', set: { indomitable: 'always' } }, DM));
  assert.match(reactionsHtml(s, e, { panel: true }), /<option value="always" selected>/);
  // nothing to instruct: no bar, and the bars are those of free play
  const m = ok(apply(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: 3, r: 0 } }, DM)).events[0].id, mo = s.entities[m];
  mo.reactions = {}; mo.hitChoices = {};
  const none = groupsFor(s, { ...mo, attacks: [], actions: undefined, traits: [] }, panelContext(s, mo, { mine: true, dm: true }), { dm: true });
  assert.equal(none.groups.find((x) => x.id === 'reactions').shown, false);
  assert.ok(!none.shown.some((x) => x.id === 'reactions'));
});

const AP = await import(pathToFileURL(join(tmp, 'actionpanel.js')));
// ---------- #1994: the open group on a phone, a touch heal that cannot reach anyone hurt, a caster with no weapon ----------
test('1994: in the Heal group a touch healing spell is greyed when the only one hurt is out of reach, as Stabilise is; Healing Word, a hurt caster, a friend beside the caster and a party with nobody hurt change nothing', () => {
  const s = fight(), e = s.entities.cleric, pal = s.entities.rogue;
  e.pos = { q: 0, r: 0, z: 0 }; for (const x of Object.values(s.entities)) if (x.id !== e.id && x.side === 'party') x.pos = { q: 20 + (x.id.length), r: 20, z: 0 };
  const heal = () => Object.fromEntries(groupRows(s, e, 'heal').filter((r) => r.kind === 'spell').map((r) => [r.spell, r]));
  assert.equal(heal()['cure-wounds'].why, '', 'nobody hurt: as it was');
  pal.hp = 3; pal.pos = { q: 2, r: 0, z: 0 };
  let h = heal();
  assert.match(h['cure-wounds'].why, /Pip is 10 ft away: Cure Wounds reaches 5 ft/, h['cure-wounds'].why);
  assert.ok(h['cure-wounds'].keep && h['cure-wounds'].apart, 'it stays in a fight, greyed, and is no tip');
  assert.equal(h['healing-word'].why, '', '60 ft reaches him');
  assert.equal(spellRows(s, e).find((r) => r.spell === 'cure-wounds').why, '', 'the Spells group keeps its row');
  const lines = groupsFor(s, e, panelContext(s, e, { dm: true }), { dm: true }).groups.find((g) => g.id === 'heal');
  assert.ok(lines.rows.find((r) => r.spell === 'cure-wounds').why, 'in the group');
  pal.pos = { q: 1, r: 0, z: 0 };
  assert.equal(heal()['cure-wounds'].why, '', 'a friend beside the caster: it reaches');
  pal.pos = { q: 2, r: 0, z: 0 }; e.hp = e.maxHp - 1;
  assert.equal(heal()['cure-wounds'].why, '', 'the caster is hurt too: it can be aimed at the caster');
  e.hp = e.maxHp; pal.hp = 0;
  assert.match(heal()['cure-wounds'].why, /10 ft away/, 'a friend who is down, out of reach, too');
});

test('1994: a caster with no weapon has its attack cantrip on the Attack section of the sheet (the quick bar that led with it is gone, #2020)', () => {
  assert.equal(AP.quickRows, undefined);
  // a level 15 sorcerer as the page builds it
  const s = hero({ name: 'Jed', class: 'sorcerer', level: 15, abilities: { str: 8, dex: 14, con: 14, int: 10, wis: 12, cha: 20 }, skills: ['arcana', 'insight'], spells: ['fire-bolt', 'light', 'magic-missile', 'shield'] }), e = inFightAs(s, 'hero');
  const G = groupsFor(s, e, panelContext(s, e, { dm: true }), { dm: true }), rows = G.groups.find((g) => g.id === 'attacks').offered;
  const first = rows.filter((r) => !r.why);
  assert.ok(rows.some((r) => r.kind === 'spell' && r.spell === 'fire-bolt' && !r.why), `Fire Bolt is an Attack row: ${rows.map((r) => r.label)}`);
  assert.ok(rows.some((r) => /unarmed/i.test(r.label)), `and the punch is there too: ${rows.map((r) => r.label)}`);
  assert.equal(first[0].label, 'Fire Bolt', `the cantrip leads the section: ${first.map((r) => r.label)}`);
  assert.ok(/Unarmed/.test(first[1]?.label ?? ''), `the punch and its Grapple and Shove follow it (this sorcerer has no other attack spell): ${first.map((r) => r.label)}`);
  // a caster with a weapon keeps the order of the sheet: the weapon, then the cantrip
  const s2 = hero({ name: 'Wyn', class: 'wizard', level: 3, abilities: { str: 10, dex: 14, con: 14, int: 16, wis: 12, cha: 8 }, skills: ['arcana', 'history'], weapons: ['dagger'], spells: ['fire-bolt', 'magic-missile'] }), e2 = inFightAs(s2, 'hero');
  const armed = groupsFor(s2, e2, panelContext(s2, e2, { dm: true }), { dm: true }).groups.find((g) => g.id === 'attacks').offered.filter((r) => !r.why).map((r) => r.label);
  assert.ok(/Dagger/.test(armed[0] ?? '') && armed.indexOf('Fire Bolt') > 0, `the dagger leads, the cantrip is after it: ${armed}`);
});

test('1999: the Heal group lists what can be used now first and the greyed rows after, in a fight and out of one', () => {
  assert.deepEqual(usableFirst([{ id: 'a', why: 'far' }, { id: 'b', why: '' }, { id: 'c', why: 'far', armed: true }, { id: 'd' }]).map((r) => r.id), ['b', 'c', 'd', 'a'], 'usable and armed rows first, each kind in its own order');
  const s = hero(fighter()), e = s.entities.hero;
  for (const [id, name, q] of [['far', 'Aaa', 3], ['near', 'Zzz', 1]]) {
    s.entities[id] = makeEntity(derive({ ...fighter(), name }).record, { id, kind: 'pc', side: 'party', pos: { q, r: 0, z: 0 }, owner: 'u2' });
    s.entities[id].hp = 0;
  }
  const f = inFightAs(s, 'hero');
  for (const [label, who, fight] of [['out of a fight', e, false], ['in a fight', f, true]]) {
    const rows = groupRows(s, who, 'heal').filter((r) => r.id.startsWith('stabilize:'));
    assert.deepEqual(rows.map((r) => r.id), ['stabilize:near', 'stabilize:far'], `${label}: the one in reach leads although its name sorts last`);
    assert.ok(!rows[0].why && rows[1].why, label);
    if (fight) assert.equal(groupsFor(s, who, panelContext(s, who, { mine: true }), {}).groups.find((x) => x.id === 'heal').offered[0].id, 'stabilize:near');
  }
});

// #2020 review: under All an attack cantrip is on the page once, under Attack; a pin or the finder takes it to Cast, and the Cast filter has it either way. A sheet with no filters says the Reaction.
test('Cast finds and pins an attack cantrip: once under All, and under both the Attack and the Cast filter; the finder counts every spell', () => {
  const s = newGame(7), w = s.entities.wizard;
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 14 }, DM));
  s.encounter.turn = s.encounter.order.findIndex((o) => o.id === w.id);
  const G = groupsFor(s, w, panelContext(s, w, { dm: true }), { dm: true }), bolt = (plan, id) => !!plan.sections.find((x) => x.id === id)?.rows.some((r) => r.spell === 'fire-bolt');
  const plain = sheetPlan(s, w, G);
  assert.ok(bolt(plain, 'attacks') && !bolt(plain, 'spells'), 'once, under Attack');
  for (const extra of [{ find: 'fire' }, { pins: ['fire-bolt'] }]) {
    const p = sheetPlan(s, w, G, extra);
    assert.ok(bolt(p, 'spells') && !bolt(p, 'attacks'), `${JSON.stringify(extra)}: under Cast, once`);
  }
  assert.ok(bolt(sheetPlan(s, w, G, { filter: 'cast' }), 'spells') && bolt(sheetPlan(s, w, G, { filter: 'attack' }), 'attacks'));
  assert.ok(plain.sections.find((x) => x.id === 'spells').of > plain.sections.find((x) => x.id === 'spells').rows.length, 'the finder counts the cantrips too');
});

test('the status line says the Reaction only where no filter does', () => {
  const s = newGame(7), e = s.entities.fighter;
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 14 }, DM));
  assert.match(statusHtml(s, e, { full: true, reaction: true }), /Reaction ready/);
  e.reactionUsed = true;
  assert.match(statusHtml(s, e, { full: true, reaction: true }), /Reaction spent/);
  assert.doesNotMatch(statusHtml(s, e, { full: true }), /Reaction/);
});

// #2200: a cantrip's row says the dice this character rolls now, and a damage type still to be chosen is said in words.
test('a cantrip row has the dice of this level, and says the type is yours to choose', async () => {
  const { shortNow } = await import(pathToFileURL(join(tmp, 'actionpanel.js')));
  assert.equal(shortNow(SPELLS['fire-bolt'], 1), SPELLS['fire-bolt'].short);
  assert.match(shortNow(SPELLS['fire-bolt'], 5), /^2d10\b/);
  assert.match(shortNow(SPELLS['fire-bolt'], 17), /^4d10\b/);
  assert.match(shortNow(SPELLS['sorcerous-burst'], 1), /, type you choose$/);
  assert.doesNotMatch(shortNow(SPELLS['sorcerous-burst'], 1), /chosen/);
  assert.match(shortNow(SPELLS['eldritch-blast'], 5), / x2$/);
  assert.equal(shortNow(SPELLS['magic-missile'], 9), SPELLS['magic-missile'].short);
});

// #2200 (review): the name that is a readied weapon has Give and Drop greyed, saying what to do.
test('Give and Drop on a readied weapon\'s own name say to put it away first', () => {
  const s = newGame(5), e = s.entities.fighter, acts = (item) => itemRows(s, e).names.find((n) => n.label === item).acts.filter((a) => a.label !== 'Ready');
  assert.deepEqual(acts('Longsword').map((a) => a.why), Array(2).fill(`Put the Longsword away first: it is the one ${e.name} has ready.`));
});

test('#2404: the card of an effect from another creature says when it ends and offers End it only to who may end it', () => {
  const s = newGame(7), caster = s.entities.wizard, e = s.entities.fighter;
  caster.owner = 'dm-user'; e.owner = 'ann';
  s.effects = [{ id: 'fx1', name: 'Ray of Frost', source: caster.id, conc: false, lasts: 'special', until: null, parts: [{ target: e.id, modifier: { on: 'speed', op: 'add', value: -10 }, ends: { on: 'turnStart', of: 'source' } }] }];
  const k = howItEnds(s, e, 'fx:fx1', { mine: true, userId: 'ann' });
  assert.equal(k.end, null, 'the target did not cast it');
  assert.doesNotMatch(k.lines.join(' '), /special|DM ends/);
  assert.ok(k.lines.includes(`Until the start of ${caster.name}'s next turn.`), k.lines.join(' '));
  assert.equal(k.lines[0], 'Speed 10 ft less.');
  assert.equal(howItEnds(s, e, 'fx:fx1', { mine: false, userId: 'dm-user' }).end, 'fx1', "the caster's player may");
  assert.equal(howItEnds(s, e, 'fx:fx1', { mine: true, dm: true, userId: 'x' }).end, 'fx1', 'the DM may');
  s.effects[0].lasts = 'until the journey ends'; caster.owner = 'ann';
  assert.equal(howItEnds(s, e, 'fx:fx1', { mine: true, userId: 'ann' }).end, null, "a journey's pace is the DM's");
});

test('#2404: a worn suit and a held Shield are one row each, with no Give or Drop; a second suit keeps its own', () => {
  const s = newGame(7), e = s.entities.cleric;
  e.sheet = { armour: 'chain-mail', shield: true }; e.gear = ['Chain Mail', 'Shield', 'Rope'];
  let it = itemRows(s, e, { dm: true });
  assert.deepEqual(it.gear.map((g) => [g.label, g.sub]), [['Chain Mail', 'Worn']]);
  assert.deepEqual(it.names.map((n) => [n.label, n.sub]), [['Shield', 'Held'], ['Rope', undefined]]);
  assert.ok(![...it.gear, it.names[0]].some((g) => g.acts.some((a) => /^(give|drop):/.test(a.id))));
  e.gear.push('Chain Mail');
  it = itemRows(s, e, { dm: true });
  const spare = it.names.find((n) => n.label === 'Chain Mail');
  assert.equal(spare.count, 1); assert.ok(spare.acts.some((a) => a.id === 'drop:Chain Mail'));
  e.sheet = { armourCarried: 'chain-mail', shield: true, shieldStowed: true }; e.gear = ['Chain Mail', 'Shield'];
  assert.deepEqual(itemRows(s, e, { dm: true }).names.map((n) => n.label), ['Chain Mail', 'Shield'], 'not on: as before');
});

test('#2404: a player keeps the chip of an effect of their own that is on no creature, on the sheet too', () => {
  const s = newGame(7), e = s.entities.wizard;
  s.effects = [{ id: 'fx1', name: 'Web', source: e.id, conc: false, lasts: '1 hour', until: null, parts: [] }];
  assert.match(statusHtml(s, e, { full: true }), /data-how="fx:fx1"/);
  s.effects[0].parts = [{ target: 'fighter' }];
  assert.doesNotMatch(statusHtml(s, e, { full: true }), /fx:fx1/);
});

// #2441: a rider who steers its mount is shown the mount's movement, by its name, and a Ritual's time is the casting time plus 10 minutes.
test('mounted: the Move meter and the Move tab show the horse\'s movement left', () => {
  const s = newGame(7), e = inFightAs(s, 'fighter');
  const horse = s.entities[ok(apply(s, { type: 'spawn', monster: 'riding-horse', at: { q: 1, r: 0 } }, DM)).events[0].id];
  horse.side = 'party'; horse.name = 'Bess'; e.riding = { on: horse.id, controlled: true }; horse.rider = e.id;
  s.encounter.budget.move = 30; s.encounter.budget.mount = { move: 34, dashes: 0 };
  assert.deepEqual(moveBudget(s, e), { left: 34, max: horse.speed, prone: false, mount: 'Bess' });
  assert.equal(onFilters(s, e).move, '34 ft left (mount)');
  e.riding.controlled = false;                    // an independent mount goes on its own turn: the rider's own Speed, as before
  assert.deepEqual(moveBudget(s, e), { left: 30, max: 30, prone: false });
});

test('the Ritual row says the casting time plus 10 minutes', () => {
  const s = newGame(7), w = s.entities.wizard;
  w.spells = [...w.spells, 'find-familiar', 'alarm'];
  const sub = (id) => rankExplore(s, w).find((r) => r.id === `ritual:${id}`).sub;
  assert.equal(sub('find-familiar'), 'Ritual · no slot, 1 h 10 min');
  assert.equal(sub('alarm'), 'Ritual · no slot, 11 min');
});
