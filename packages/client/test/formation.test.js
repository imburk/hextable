// The formation popup's pure part (formation.js): who is offered, what each preset shows, what a drop does, what OK sends, why a control is greyed.
// Laid beside the rules in a temporary folder, as actionpanel.test.js does. Run with the rest by `npm test`.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'formation-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const F = await import(pathToFileURL(join(tmp, 'formation.js')));
const { apply } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));
const { rankExplore } = await import(pathToFileURL(join(tmp, 'actionpanel.js')));

const DM = { role: 'dm', userId: 'dm' };
const led = () => { const s = newGame(7); const r = apply(s, { type: 'partyFollow', leader: 'fighter' }, DM); assert.ok(r.ok, r.error); return s; };

test('followers: only those the engine would place (following, living, not hidden), in marching order', () => {
  const s = led(), ids = F.followersOf(s, 'fighter').map((x) => x.id);
  assert.ok(ids.length >= 2 && !ids.includes('fighter'));
  const gone = ids[0]; s.entities[gone].hidden = true;
  assert.ok(!F.followersOf(s, 'fighter').some((x) => x.id === gone), 'a hidden creature is not offered');
  s.entities[ids[1]].dead = true;
  assert.ok(!F.followersOf(s, 'fighter').some((x) => x.id === ids[1]), 'a dead one is not offered');
});

test('presets show the engine\'s own places; the column is single file', () => {
  const s = led(), l = s.entities.fighter, ids = F.followersOf(s, l.id).map((x) => x.id);
  const pairs = F.shownSlots(s, l, 'pairs').slots;
  assert.deepEqual(Object.keys(pairs), ids);
  assert.deepEqual(pairs[ids[0]], { back: 0, side: 1 });
  assert.ok(Object.values(F.shownSlots(s, l, 'column').slots).every((x) => x.side === 0));
  assert.equal(F.currentShape(l), 'held');
});

test('place: swap with an occupant, never the leader\'s cell, never out of range', () => {
  const slots = { a: { back: 1, side: 0 }, b: { back: 1, side: 1 } };
  assert.deepEqual(F.place(slots, 'a', 1, 1), { a: { back: 1, side: 1 }, b: { back: 1, side: 0 } });
  assert.deepEqual(F.place(slots, 'a', 3, -2).a, { back: 3, side: -2 });
  assert.equal(F.place(slots, 'a', 0, 0), null);
  assert.equal(F.place(slots, 'a', -1, 0), null, 'nothing ahead of the leader');
  assert.equal(F.place(slots, 'a', 13, 0), null);
  assert.equal(F.place(slots, 'zz', 1, 1), null);
  assert.deepEqual(slots.a, { back: 1, side: 0 }, 'the input is not changed');
});

test('OK sends the engine\'s action, and the engine takes both', () => {
  const s = led(), l = s.entities.fighter;
  assert.equal(F.sendFor(l, { shape: 'held', slots: {}, edited: false }), null, 'nothing changed: nothing sent');
  const a = F.sendFor(l, { shape: 'pairs', slots: {}, edited: false });
  assert.deepEqual(a, { type: 'formation', leader: 'fighter', shape: 'pairs' });
  assert.ok(apply(s, a, DM).ok);
  const ids = F.followersOf(s, 'fighter').map((x) => x.id);
  const slots = F.place(F.shownSlots(s, s.entities.fighter, 'pairs').slots, ids[0], 2, -2);
  const b = F.sendFor(s.entities.fighter, { shape: 'pairs', slots, edited: true });
  const r = apply(s, b, DM); assert.ok(r.ok, r.error);
  assert.equal(s.entities.fighter.formation.shape, 'custom');
  assert.deepEqual(s.entities.fighter.formation.slots[ids[0]], { back: 2, side: -2 });
});

test('greyed reasons', () => {
  const s = newGame(7), e = s.entities.fighter;
  assert.equal(F.formationWhy(s, e, { mine: true }), '');
  assert.match(F.formationWhy(s, e, { mine: false }), /Only the DM or .*'s player can lead/);
  assert.equal(F.whyNoFormation(s, e, { mine: true }), `${e.name} isn't leading anyone.`);
  for (const x of Object.values(s.entities)) if (x.side === 'party' && x.id !== e.id) x.dead = true;
  assert.equal(F.formationWhy(s, e, { mine: true }), 'Nobody else in the party can follow.');
  const f = newGame(7); apply(f, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM);
  assert.equal(F.formationWhy(f, f.entities.fighter, { mine: true }), 'Nobody falls into line in a fight.');
});

test('Explore: Lead for a player outside a fight, Formation... once someone follows, neither in a fight', () => {
  const s = newGame(7), e = s.entities.fighter, ids = (r) => r.map((x) => x.id);
  assert.ok(ids(rankExplore(s, e, { dm: false })).includes('lead'));
  assert.ok(!ids(rankExplore(s, e, { dm: false })).includes('formation'));
  const l = led();
  assert.ok(ids(rankExplore(l, l.entities.fighter, { dm: false })).includes('formation'));
  const f = newGame(7); apply(f, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM);
  assert.ok(!ids(rankExplore(f, f.entities.fighter, { dm: false })).some((x) => x === 'lead' || x === 'formation'));
});

test('ghosts: cells of the places, none until the leader has a facing', () => {
  const s = led(), l = s.entities.fighter, { slots } = F.shownSlots(s, l, 'pairs');
  l.formation = { ...(l.formation ?? { shape: 'held' }) }; delete l.formation.face;
  assert.deepEqual(F.ghostCells(s, l, slots), []);
  l.formation.face = 0;
  const g = F.ghostCells(s, l, slots);
  assert.ok(g.length >= 1 && g.every((k) => /^-?\d+,-?\d+/.test(k)));
});

// #1811: a player's Lead asks the heroes they do not control; whoever controls an asked hero is shown "X wants to lead. Follow with Y?".
test('asks: the DM answers for a hero nobody plays, a player for their own, nobody for another player\'s', () => {
  const s = newGame(7);
  s.entities.fighter.owner = 'pat'; s.entities.cleric.owner = 'sam';
  const ev = { type: 'followAsked', leader: 'fighter', ids: ['rogue', 'cleric', 'wizard'] };
  const dm = { dm: true, mine: () => true }, sam = { dm: false, mine: (e) => e.owner === 'sam' }, pat = { dm: false, mine: (e) => e.owner === 'pat' };
  assert.deepEqual(F.asksIn(s, ev, dm).map((a) => a.id), ['rogue', 'wizard'], 'the DM is asked only for the heroes nobody plays');
  assert.deepEqual(F.asksIn(s, ev, sam).map((a) => a.id), ['cleric']);
  assert.deepEqual(F.asksIn(s, ev, pat), [], 'the one who asked is not asked');
  assert.deepEqual(F.asksIn(s, { type: 'follow', id: 'rogue', leader: 'fighter' }, dm), [], 'only a followAsked');
  assert.deepEqual(F.asksIn(s, { ...ev, leader: 'nobody' }, dm), []);
  assert.deepEqual(F.asksIn(null, ev, dm), []);
});

test('asks: one stands until the hero follows, a fight starts, or either is gone or down', () => {
  const s = newGame(7), ask = { leader: 'fighter', id: 'rogue' };
  assert.ok(F.askStands(s, ask));
  const f = structuredClone(s); f.entities.rogue.follow = 'fighter';
  assert.ok(!F.askStands(f, ask), 'agreed');
  const g = structuredClone(s); g.encounter = { id: 1 };
  assert.ok(!F.askStands(g, ask), 'a fight');
  const d = structuredClone(s); d.entities.rogue.dead = true;
  assert.ok(!F.askStands(d, ask), 'the hero is dead');
  const h = structuredClone(s); delete h.entities.fighter;
  assert.ok(!F.askStands(h, ask), 'the leader is gone');
  assert.ok(!F.askStands(null, ask));
});

test('asks: the words', () => {
  assert.equal(F.askWords('Jed', 'Sanator'), 'Jed wants to lead. Follow with Sanator?');
  assert.equal(F.askedWords(['Sanator']), 'Asked Sanator to follow.');
  assert.equal(F.askedWords(['Sanator', 'Pip', 'Mira']), 'Asked Sanator, Pip and Mira to follow.');
});

test('asks: a player\'s engine lead leaves the others where they are, and the prompt answers with the engine\'s own follow', () => {
  const s = newGame(7), PAT = { role: 'player', userId: 'pat' }, SAM = { role: 'player', userId: 'sam' };
  s.entities.fighter.owner = 'pat'; s.entities.cleric.owner = 'sam';
  const r = apply(s, { type: 'partyFollow', leader: 'fighter' }, PAT); assert.ok(r.ok, r.error);
  const ev = r.events.find((e) => e.type === 'followAsked');
  assert.deepEqual(ev.ids, ['rogue', 'cleric', 'wizard']);
  const [mine] = F.asksIn(s, ev, { dm: false, mine: (e) => e.owner === 'sam' });
  assert.deepEqual(mine, { leader: 'fighter', id: 'cleric' });
  const a = { type: 'follow', actor: mine.id, leader: mine.leader };
  assert.ok(apply(s, a, SAM).ok);
  assert.equal(s.entities.cleric.follow, 'fighter');
  assert.ok(!F.askStands(s, mine), 'the prompt goes once they follow');
});

// #1828: Lead the party sends the shape last used at this table, in this browser.
const memory = () => { const m = new Map(); return { m, get: (k) => (m.has(k) ? m.get(k) : null), set: (k, v) => { m.set(k, v); return true; } }; };

test('lead: the first time it is the engine\'s own partyFollow, no shape asked for', () => {
  const st = memory();
  assert.equal(F.lastShape(st, 'ABC123'), null);
  assert.deepEqual(F.leadAction('fighter', F.lastShape(st, 'ABC123')), { type: 'partyFollow', leader: 'fighter' });
});

test('lead: the shape last used is sent with it, kept for each table apart, and the engine takes it', () => {
  const st = memory();
  assert.ok(F.rememberShape(st, 'ABC123', 'wedge'));
  assert.equal(F.lastShape(st, 'ABC123'), 'wedge');
  assert.equal(F.lastShape(st, 'ZZZ999'), null, 'another table has its own');
  assert.equal(F.lastShape(st, undefined), null, 'solo is a table of its own');
  const a = F.leadAction('fighter', F.lastShape(st, 'ABC123'));
  assert.deepEqual(a, { type: 'partyFollow', leader: 'fighter', shape: 'wedge' });
  const s = newGame(7), r = apply(s, a, DM);
  assert.ok(r.ok, r.error);
  assert.equal(s.entities.fighter.formation.shape, 'wedge');
  assert.ok(F.followersOf(s, 'fighter').length >= 2, 'the party follows at once');
});

test('lead: "as they stand" is a shape too, and "your own places" asks for none (the leader keeps them)', () => {
  const st = memory();
  F.rememberShape(st, 'T', 'held'); assert.equal(F.leadAction('fighter', F.lastShape(st, 'T')).shape, 'held');
  F.rememberShape(st, 'T', 'custom'); assert.equal(F.lastShape(st, 'T'), 'custom');
  assert.ok(!('shape' in F.leadAction('fighter', F.lastShape(st, 'T'))));
});

test('lead: a stored value that is no shape is not believed, and a store that throws changes nothing', () => {
  const st = memory(); st.m.set(F.leadKey('T'), '__proto__'); st.m.set(F.leadKey('U'), { shape: 'wedge' });
  assert.equal(F.lastShape(st, 'T'), null); assert.equal(F.lastShape(st, 'U'), null);
  assert.equal(F.rememberShape(st, 'T', 'sphere'), false);
  const bad = { get() { throw new Error('storage blocked'); }, set() { throw new Error('storage blocked'); } };
  assert.equal(F.lastShape(bad, 'T'), null); assert.equal(F.rememberShape(bad, 'T', 'wedge'), false);
  assert.deepEqual(F.leadAction('fighter', null), { type: 'partyFollow', leader: 'fighter' });
});
