// Attacking a wall from the screen (issue #981, DEBT W84 (1)): the events of `hitWall` read right (log line, floating text, dice), which walls the aim offers, what a tap names, and what it sends.
// The pieces are the engine's own events and answers on a real game: Wall of Stone's panels from a cast, a fighter beside them.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'hitwall-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const H = await imp('hitwall.js');
const { apply } = await imp('shared/engine.js');
const { newGame } = await imp('shared/scenario.js');
const { gridOf } = await imp('shared/grid.js');
const { titleOf, nextSource } = await imp('dice.js');
const { barriers } = await imp('shared/walls.js');
const { view } = await imp('shared/view.js');
const { wallAt } = await imp('wallpick.js');

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
// Open grass, a Wall of Stone of ten panels down the line x = 20 feet, the fighter at (3,0) beside it (the rules' own hit-wall test builds it the same way).
function field(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== 'party') delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: 'grass' };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [['wizard', 0, 0], ['fighter', 3, 0], ['rogue', -4, 4], ['cleric', -1, 1]]) ok(apply(s, { type: 'place', actor: id, to: { q, r } }, DM));
  s.entities.wizard.spells.push('wall-of-stone');
  Object.assign(s.entities.wizard, { slots: { 5: 3 }, slotsMax: { 5: 3 } });
  ok(apply(s, { type: 'cast', actor: 'wizard', spell: 'wall-of-stone', slot: 5, hex: { q: 4, r: 0 } }, DM));
  return s;
}
const hit = (extra = {}) => ({ type: 'hitWall', actor: 'fighter', at: { x: 20, y: 1 }, attack: 'longsword', ...extra });
const sure = (s, over = {}) => Object.assign(s.entities.fighter.attacks.find((a) => a.id === 'longsword'), { bonus: 100, damage: '+7', ...over });
const strike = (s, extra) => ok(apply(s, hit(extra), DM)).events.find((e) => e.type === 'attack');
const name = (id) => (id === 'fighter' ? 'Brenna' : String(id));

test('a hit on a panel: the log line names the wall and the AC, the dice title and sub, no floating text', () => {
  const s = field(); sure(s);
  const ev = strike(s);
  assert.equal(ev.target, null); assert.equal(ev.wall, true);
  assert.ok(H.isWallAttack(ev));
  assert.ok(ev.hit !== undefined, 'a panel has a hit or a miss');
  assert.equal(H.wallTarget(ev), 'the wall');
  assert.equal(H.wallResult({ ...ev, hit: true, crit: false }), 'Hit.');
  assert.equal(H.wallResult({ ...ev, hit: true, crit: true }), 'Critical hit!');
  assert.equal(H.wallResult({ ...ev, hit: false, crit: false }), 'Miss.');
  assert.deepEqual(H.wallFloat({ ...ev, hit: true, crit: false }), null, 'a plain hit floats nothing: the engine\'s note tells what it did');
  assert.deepEqual(H.wallFloat({ ...ev, hit: true, crit: true }), ['fighter', 'Critical!', 'crit']);
  assert.deepEqual(H.wallFloat({ ...ev, hit: false, crit: false }), ['fighter', 'Miss', 'miss']);
  assert.match(H.wallSub({ ...ev, hit: true, crit: false, total: 22, ac: 15 }), /^22 vs AC 15 · Hit$/);
  assert.match(H.wallSub({ ...ev, hit: false, crit: false, total: 9, ac: 15 }), /^9 vs AC 15 · Miss$/);
  assert.equal(H.wallSub({ ...ev, hit: true, crit: false, total: 22, ac: undefined }), '22 · Hit', 'a player is sent no AC of a wall');
});

test('a wall with no Armor Class on the map: judged by the DM, in the log, the floating text and the dice', () => {
  const s = field(); sure(s);
  s.map.walls = [{ id: 'plain', kind: 'wall', level: s.map.levels[0].id, a: [20, -10], b: [20, 10] }];
  const ev = strike(s);
  assert.ok(H.judged(ev), 'no hit or miss was decided');
  assert.equal(H.wallTarget(ev), 'a wall');
  assert.equal(H.wallResult(ev), 'The DM judges it.');
  assert.equal(H.wallResult({ ...ev, crit: true }), 'A natural critical. The DM judges it.');
  assert.equal(H.wallFloat(ev), null);
  assert.match(H.wallSub({ ...ev, total: 12 }), /^12 · the DM judges it$/);
});

test('the dice and the beats read an event with no target: the title is the attack, the next roll is not explained by it', () => {
  const s = field(); sure(s);
  const ev = strike(s), src = nextSource(null, ev);
  assert.equal(src.target, null);
  assert.equal(titleOf(ev, s, null, true), `${s.entities.fighter.name}: ${ev.name}${/attack$/i.test(ev.name) ? '' : ' attack'}`);
  assert.equal(titleOf(ev, s, null, false).startsWith(`${s.entities.fighter.name}: `), true);
  assert.ok(Array.isArray(ev.dice) && ev.dice.length, 'the roll\'s dice are on the event');
});

test('app.js reads an attack at a wall through these functions, and its other readers survive `target: null`', () => {
  const src = readFileSync(join(here, '../app.js'), 'utf8');
  assert.match(src, /ev\.wall \? wallTarget\(ev\)/);
  assert.match(src, /if \(isWallAttack\(ev\)\) return wallFloat\(ev\)/);
  assert.match(src, /g\.sub = wallSub\(ev\)/);
});

test('a panel\'s removal changes what the walls are drawn from (the renderer rebuilds on the barriers\' signature)', () => {
  const s = field(); sure(s);
  const before = barriers(s.map).sig, panelsOf = () => s.map.walls.filter((w) => w.from);
  const p = panelsOf().find((w) => w.a[1] <= 1 && w.b[1] >= 1);
  s.map = { ...s.map, walls: s.map.walls.map((w) => (w.id === p.id ? { ...w, hp: 1 } : w)) };
  assert.equal(barriers(s.map).sig, before, 'a panel hurt but standing is drawn the same');
  const r = ok(apply(s, { type: 'hitWall', actor: 'fighter', at: { x: 20, y: 1 }, attack: 'longsword' }, DM));
  assert.ok(!panelsOf().some((w) => w.id === p.id), 'a sure hit of 7 broke a panel of 1 Hit Point');
  {
    assert.notEqual(barriers(s.map).sig, before, 'a panel broken is gone from what is drawn');
    assert.ok(r.events.some((e) => e.type === 'mapEdit'), 'and the map edit is an event, which makes the renderer snap');
  }
});

// ---------- the aim ----------
const longsword = (s) => s.entities.fighter.attacks.find((a) => a.id === 'longsword');
const centreOf = (s, hex) => gridOf(s.map).center(hex);

test('which walls are offered: panels within the attack\'s reach on the creature\'s level, nearest first; a javelin reaches further than a sword', () => {
  const s = field(), e = s.entities.fighter;
  assert.equal(H.reachOf(longsword(s)), 5);
  assert.equal(H.reachOf(e.attacks.find((a) => a.id === 'javelin-thrown')), e.attacks.find((a) => a.id === 'javelin-thrown').range[1]);
  assert.equal(H.reachOf(undefined), 0);
  const near = H.wallsToHit(s, e, longsword(s));
  assert.ok(near.length >= 1 && near.length <= 3, 'the panel beside the fighter and its neighbours, not the whole wall');
  assert.ok(near.every((o) => o.feet <= 5 && o.hexes.length));
  assert.deepEqual(near.map((o) => o.feet), [...near.map((o) => o.feet)].sort((a, b) => a - b), 'nearest first');
  const far = H.wallsToHit(s, e, e.attacks.find((a) => a.id === 'javelin-thrown'));
  assert.ok(far.length > near.length, 'a thrown javelin reaches more of the wall');
  assert.ok(far.length <= 12, 'and the list is kept short');
  assert.deepEqual(H.wallsToHit(s, e, null), []);
  s.entities.rogue.pos = { q: -4, r: 4 };
  assert.deepEqual(H.wallsToHit(s, s.entities.rogue, s.entities.rogue.attacks[0]), [], 'a creature a long way off is offered nothing');
});

test('the engine\'s own refusal leaves a wall out (the DM\'s and solo screens); with none, every wall in reach is offered (an online player)', () => {
  const s = field(), e = s.entities.fighter, asked = [];
  const dry = (a) => { asked.push(a); return a.attack === 'longsword' ? '' : 'No.'; };
  assert.ok(H.wallsToHit(s, e, longsword(s), H.wallOk('fighter', 'longsword', dry)).length >= 1);
  assert.ok(asked.every((a) => a.type === 'hitWall' && a.actor === 'fighter' && a.level && Number.isFinite(a.at.x) && Number.isFinite(a.at.y)));
  assert.deepEqual(H.wallsToHit(s, e, longsword(s), H.wallOk('fighter', 'longsword', () => 'No.')), []);
  // A real answer: apply on a copy, as app.js `dry` does. Out of reach and on someone else's turn are the engine's, not this module's.
  const real = (a) => { const r = apply(structuredClone(s), a, DM); return r.ok ? '' : r.error; };
  const live = H.wallsToHit(s, e, longsword(s), H.wallOk('fighter', 'longsword', real));
  assert.ok(live.length >= 1);
  assert.equal(H.wallsToHit(s, e, longsword(s), H.wallOk('fighter', 'no-such-attack', real)).length, 0, 'an attack the engine does not know offers nothing');
});

test('a tap beside a wall names it and the point of it nearest the tap; a tap away from every wall names none; what is sent is the engine\'s action', () => {
  const s = field(), e = s.entities.fighter, G = gridOf(s.map), offers = H.wallsToHit(s, e, longsword(s));
  const beside = { q: 4, r: 0 };       // the space between the fighter and the line x = 20
  const got = H.wallTapped(s, offers, beside, longsword(s), e, G);
  assert.ok(got, 'the space beside the wall is on it');
  assert.equal(got.point[0], 20, 'on the line the wall runs down');
  assert.equal(H.wallTapped(s, offers, { q: -4, r: 4 }, longsword(s), e, G), null, 'far from every wall');
  assert.equal(H.wallTapped(s, [], beside, longsword(s), e, G), null, 'nothing offered');
  const action = H.hitWallAction('fighter', 'longsword', got, offers);
  assert.deepEqual(Object.keys(action).sort(), ['actor', 'at', 'attack', 'level', 'type']);
  assert.equal(action.type, 'hitWall');
  assert.equal(action.level, s.map.levels[0].id);
  assert.deepEqual(action.at, { x: got.point[0], y: got.point[1] });
  sure(s);
  const r = ok(apply(s, action, DM));
  assert.ok(r.events.some((ev) => ev.type === 'attack' && ev.wall), 'the engine takes exactly what the aim sends');
});

test('an attack with an option (Shove, Grapple, a Cunning Strike) is not aimed at a wall; a plain one is', () => {
  assert.ok(H.wallable({ kind: 'attack', id: 'longsword' }));
  assert.ok(H.wallable({ kind: 'attack', id: 'longsword', flurry: true }));
  assert.ok(!H.wallable({ kind: 'attack', id: 'unarmed-strike', extra: { option: 'shove', shove: 'push' } }));
  assert.ok(!H.wallable({ kind: 'move' }));
  assert.ok(!H.wallable(null));
});

test('the hint says there is a wall to tap, beside the targets or alone, and nothing when there is none', () => {
  const s = field(), offers = H.wallsToHit(s, s.entities.fighter, longsword(s));
  assert.match(H.hitWords('Longsword', offers, true), /^, or tap (the|a) lit wall$/);
  assert.match(H.hitWords('Longsword', offers, false), /^Longsword: tap (the|a) lit wall to attack it$/);
  assert.equal(H.hitWords('Longsword', [], true), '');
  assert.equal(H.hitWords('Longsword', [], false), 'Longsword: nobody in reach');
  assert.match(H.hitWords('Longsword', [offers[0]], false), /the lit wall/);
});

test('an online player is offered only what the table sent them, and the table refuses the rest after Send', () => {
  const s = field(), player = { role: 'player', userId: 'u1' };
  s.entities.fighter.owner = 'u1';
  const seen = view(s, player), e = seen.entities.fighter;
  const offers = H.wallsToHit(seen, e, e.attacks.find((a) => a.id === 'longsword'));
  assert.ok(offers.length >= 1, 'the player\'s own view holds the wall beside their fighter');
  assert.ok(offers.every((o) => seen.map.walls.some((w) => w.id === o.id)), 'only walls the view holds');
  const got = H.wallTapped(seen, offers, { q: 4, r: 0 }, e.attacks.find((a) => a.id === 'longsword'), e, gridOf(seen.map));
  sure(s);
  ok(apply(s, H.hitWallAction('fighter', 'longsword', got, offers), player));
});

// ---------- #986: outside a fight, and a monster's own weapon action ----------
const goblin = (s) => {
  const r = ok(apply(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: 3, r: 1 } }, DM));
  return s.entities[r.events.find((e) => e.id)?.id ?? Object.keys(s.entities).find((k) => s.entities[k].name?.startsWith('Goblin'))];
};
const real = (s) => (a) => { const r = apply(structuredClone(s), a, DM); return r.ok ? '' : r.error; };

test('the Explore tab offers "Attack a wall" for each attack record with a wall in reach, outside a fight only', () => {
  const s = field(), e = s.entities.fighter;
  const rows = H.wallRows(s, e, { dry: real(s) });
  assert.ok(rows.length >= 1 && rows.length <= 2);
  assert.equal(rows[0].label, 'Attack a wall');
  assert.equal(rows[0].kind, 'arm');
  assert.ok(rows.every((r) => r.mode.kind === 'attack' && r.id === `hitwall:${r.mode.id}` && /ft|beside/.test(r.sub)));
  assert.equal(H.wallRows(s, e, { dry: real(s), mode: rows[0].mode })[0].armed, true, 'the armed row can be tapped to put the aim down');
  assert.deepEqual(H.wallRows(s, { ...s.entities.rogue, attacks: s.entities.rogue.attacks.filter((a) => a.type === 'melee') }, { dry: real(s) }), [], 'no wall in reach of a sword: no row');
  assert.deepEqual(H.wallRows(s, e, { dry: () => 'No.' }), [], 'the engine would refuse: no row');
  assert.ok(H.wallRows(s, e).length >= 1, 'an online player is offered it by reach alone');
  s.encounter = { order: [], turn: 0 };
  assert.deepEqual(H.wallRows(s, e), [], 'in a fight the Attack group has the aim');
});

test('a player breaks a panel outside a fight from the row: the aim, the tap and the engine agree', () => {
  const s = field(), e = s.entities.fighter, row = H.wallRows(s, e, { dry: real(s) }).find((r) => r.mode.id === 'longsword');
  assert.ok(row);
  sure(s);
  const atk = e.attacks.find((a) => a.id === row.mode.id), offers = H.wallsToHit(s, e, atk, H.wallOk('fighter', atk.id, real(s)));
  const got = H.wallTapped(s, offers, { q: 4, r: 0 }, atk, e, gridOf(s.map));
  assert.ok(got);
  const r = ok(apply(s, H.hitWallAction('fighter', atk.id, got, offers), DM));
  assert.ok(r.events.some(H.isWallAttack));
  assert.equal(s.encounter ?? null, null, 'nothing started a fight');
});

test('a monster\'s single weapon action is read as the engine reads it, and aimed at a wall', () => {
  const s = field(), g = goblin(s), def = g.actions.find((x) => /scimitar/i.test(x.name));
  assert.ok(def, 'the goblin has a Scimitar');
  const atk = H.strikeOf(g, def.id);
  assert.equal(atk.type, 'melee');
  assert.equal(atk.reach, 5);
  assert.equal(H.reachOf(atk), 5);
  assert.equal(H.strikeOf(g, 'no-such'), null);
  assert.equal(H.strikeOf(g, g.actions.find((x) => x.multiattack)?.id ?? 'x'), null, 'a Multiattack is not a weapon attack');
  assert.equal(H.wallable({ kind: 'action', id: def.id, area: false }), true);
  assert.equal(H.wallable({ kind: 'action', id: def.id, area: true }), false);
  assert.equal(H.wallable({ kind: 'attack', id: 'x', extra: { option: 'shove' } }), false);
  const offers = H.wallsToHit(s, g, atk, H.wallOk(g.id, def.id, real(s)));
  assert.ok(offers.length >= 1, 'the engine takes the action at the wall beside it');
  const got = H.wallTapped(s, offers, { q: 4, r: 0 }, atk, g, gridOf(s.map));
  assert.ok(got);
  const a = H.hitWallAction(g.id, def.id, got, offers);
  assert.equal(a.attack, def.id);
  const r = ok(apply(s, a, DM));
  const ev = r.events.find(H.isWallAttack);
  assert.ok(ev, 'a wall attack event');
  assert.equal(ev.actor, g.id);
});

test('an action that is not one weapon attack offers no wall', () => {
  const s = field(), g = goblin(s);
  const odd = { ...g, actions: [{ id: 'cloud', name: 'Cloud', target: { creature: {} }, effects: [{ save: 'dex' }] }, ...g.actions] };
  assert.equal(H.strikeOf(odd, 'cloud'), null);
});

test('a monster\'s Explore tab offers "Attack a wall" for its weapon action, after the attack records, two rows at most', () => {
  const s = field(), g = goblin(s), def = g.actions.find((x) => /scimitar/i.test(x.name));
  const rows = H.wallRows(s, g, { dry: real(s) });
  const row = rows.find((r) => r.id === `hitwall:${def.id}`);
  assert.ok(row, 'the Scimitar has a row');
  assert.equal(row.label, 'Attack a wall');
  assert.deepEqual(row.mode, { kind: 'action', id: def.id, area: false, aim: null });
  assert.match(row.sub, /^Scimitar · /);
  assert.ok(rows.length <= 2);
  assert.equal(H.wallRows(s, g, { dry: real(s), mode: row.mode }).find((r) => r.id === row.id).armed, true);
  assert.equal(H.wallRows(s, g, { dry: real(s), mode: { kind: 'attack', id: def.id } }).find((r) => r.id === row.id).armed, false, 'an attack mode is not the action');
  assert.deepEqual(H.wallRows(s, g, { dry: () => 'No.' }), [], 'the engine would refuse: no row');
  assert.ok(H.wallRows(s, g).some((r) => r.id === row.id), 'an online player is offered it by reach alone');
  const multi = { ...g, attacks: [], actions: g.actions.filter((x) => x.multiattack || !/scimitar/i.test(x.name)) };
  assert.ok(!H.wallRows(s, multi, { dry: real(s) }).some((r) => r.id === row.id), 'no Scimitar, no row');
  const many = { ...g, attacks: [{ id: 'a1', name: 'A1', type: 'melee', reach: 5 }, { id: 'a2', name: 'A2', type: 'melee', reach: 5 }] };
  assert.deepEqual(H.wallRows(s, many).map((r) => r.id), ['hitwall:a1', 'hitwall:a2'], 'attack records first, two rows in all');
  s.encounter = { order: [], turn: 0 };
  assert.deepEqual(H.wallRows(s, g), [], 'in a fight the Attack group has the aim');
});

test('a monster breaks a panel outside a fight from its action row: the row, the tap and the engine agree', () => {
  const s = field(), g = goblin(s), def = g.actions.find((x) => /scimitar/i.test(x.name)), row = H.wallRows(s, g, { dry: real(s) }).find((r) => r.mode.id === def.id);
  assert.ok(row);
  const atk = H.strikeOf(g, row.mode.id), offers = H.wallsToHit(s, g, atk, H.wallOk(g.id, row.mode.id, real(s)));
  const got = H.wallTapped(s, offers, { q: 4, r: 0 }, atk, g, gridOf(s.map));
  assert.ok(got);
  const r = ok(apply(s, H.hitWallAction(g.id, row.mode.id, got, offers), DM));
  assert.ok(r.events.some(H.isWallAttack));
  assert.equal(s.encounter ?? null, null);
});

test('a mouse over a space names the one wall a click there would attack, as a tap does; over a creature, or away from every wall, it names none (#1001)', () => {
  const s = field(), e = s.entities.fighter, G = gridOf(s.map), offers = H.wallsToHit(s, e, longsword(s)), beside = { q: 4, r: 0 };
  const o = H.wallHovered(s, offers, beside, longsword(s), e, G);
  assert.ok(o, 'the space beside the wall lights a wall');
  assert.equal(o.id, H.wallTapped(s, offers, beside, longsword(s), e, G).id, 'the same wall a tap there names');
  assert.equal(H.wallHovered(s, offers, beside, longsword(s), e, G, 'fighter')?.id, o.id, 'the attacker itself under the pointer is no target');
  assert.equal(H.wallHovered(s, offers, beside, longsword(s), e, G, 'wizard'), null, 'another creature there is what a click attacks');
  assert.equal(H.wallHovered(s, offers, { q: -4, r: 4 }, longsword(s), e, G), null, 'far from every wall');
  assert.equal(H.wallHovered(s, [], beside, longsword(s), e, G), null, 'nothing offered');
  assert.match(H.hoverWords({ feet: 10, dir: 'north' }), /^Click to attack this wall: 10 ft north$/);
  assert.match(H.hoverWords({ feet: 0, dir: 'east' }), /beside you, east$/);
  assert.equal(H.hoverWords({ feet: 0, dir: '' }), 'Click to attack this wall: beside you');
});

// ---------- #1812: a wall is struck only when the tap is on the wall ----------
test('a tap on the space where a creature stands or a dead one lies names no wall; nor does open floor off the wall\'s line; the attacker\'s own space still does', () => {
  const s = field(), e = s.entities.fighter, G = gridOf(s.map), offers = H.wallsToHit(s, e, longsword(s)), beside = { q: 4, r: 0 };
  assert.ok(H.wallTapped(s, offers, beside, longsword(s), e, G), 'the space beside the wall is on it');
  ok(apply(s, { type: 'spawn', monster: 'goblin-warrior', at: beside }, DM));
  const foe = Object.values(s.entities).find((x) => x.side !== 'party' && x.pos.q === beside.q && x.pos.r === beside.r);
  assert.ok(foe, 'a goblin stands beside the wall');
  assert.equal(H.wallTapped(s, offers, beside, longsword(s), e, G), null, 'a creature there is what the tap means (app.js sends it the attack)');
  assert.equal(H.wallHovered(s, offers, beside, longsword(s), e, G), null, 'and a mouse over it lights no wall');
  foe.hp = 0; foe.dead = true;
  assert.equal(H.wallTapped(s, offers, beside, longsword(s), e, G), null, 'the dead one\'s space is no wall (Zaarth and the Greataxe, T14 Dec)');
  const spots = [...new Set(offers.flatMap((o) => o.hexes))];
  const off = Object.keys(s.map.levels[0].tiles).map((k) => ({ q: +k.split(',')[0], r: +k.split(',')[1] })).filter((h) => !spots.includes(`${h.q},${h.r}`) && wallAt(s, offers, h) );
  assert.ok(off.length, 'there is open floor within a finger of the line that is not beside it');
  for (const h of off) assert.equal(H.wallTapped(s, offers, h, longsword(s), e, G), null, `open floor ${h.q},${h.r} off the line`);
  // the attacker's own space is never blocked by the attacker: say the wall's space is the attacker's
  const own = offers.map((o) => ({ ...o, hexes: [`${e.pos.q},${e.pos.r}`] }));
  assert.ok(H.wallTapped(s, own, e.pos, longsword(s), e, G), 'a wall beside the attacker is tapped on the attacker\'s own space');
  assert.equal(H.wallTapped(s, own, e.pos, longsword(s), { ...e, id: 'someone-else' }, G), null, 'and on anyone else\'s it is the creature standing there');
});
test('a tap that is none of these says what can be tapped', () => {
  const s = field(), offers = H.wallsToHit(s, s.entities.fighter, longsword(s));
  assert.match(H.strayWords('Longsword', offers), /^Longsword: tap a foe in reach, or (the|a) lit wall\.$/);
  assert.equal(H.strayWords('Longsword', []), 'Longsword: tap a foe in reach.');
});
test('app.js asks before a touch tap sends a guessed attack, and says what a stray tap with a weapon armed can tap (#1812)', () => {
  const src = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(src, /wallOk, strayWords \}/);
  assert.equal(src.match(/return toast\(strayWords\(/g)?.length, 2, 'both armed branches (an attack, a monster\'s action) say it and keep the aim');
  assert.match(src, /tap again to attack/);
  assert.match(src, /D\.changedAt < DRAWER_QUIET_MS/);
});
