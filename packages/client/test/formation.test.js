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
const { describeStep } = await import(pathToFileURL(join(tmp, 'shared/history.js')));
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
  const i = structuredClone(s); i.entities.fighter.follow = 'cleric';
  assert.ok(!F.askStands(i, ask), 'the leader stopped leading: it follows someone');
  const j = structuredClone(s); j.entities.rogue.riding = { mount: 'x' };
  assert.ok(!F.askStands(j, ask), 'a rider goes with its mount');
});

test('asks: the words', () => {
  assert.equal(F.askWords('Jed'), 'Follow Jed?');
  assert.equal(F.askedWords(['Sanator']), 'Asked Sanator to follow.');
  assert.equal(F.askedWords(['Sanator', 'Pip', 'Mira']), 'Asked Sanator, Pip and Mira to follow.');
  const ask = { leader: 'fighter', ids: ['rogue', 'cleric'], choosing: false, off: [] };
  assert.equal(F.followLabel(ask), 'All follow');
  assert.equal(F.followLabel({ ...ask, ids: ['rogue'] }), 'Follow');
  assert.equal(F.followLabel({ ...ask, choosing: true, off: ['rogue'] }), 'Follow (1)');
});

// #2083: one card a screen for all its heroes asked, which does not lapse with time.
const DMW = { dm: true, mine: () => true };
const askEv = (leader, ids) => ({ type: 'followAsked', leader, ids });
const owned = () => { const s = newGame(7); s.entities.fighter.owner = 'pat'; return s; };

test('one ask: all of a screen\'s heroes on one card, one follow each, in the order asked', () => {
  const s = owned(), card = F.nextAsk(s, null, askEv('fighter', ['rogue', 'cleric', 'wizard']), DMW);
  assert.deepEqual(card, { leader: 'fighter', ids: ['rogue', 'cleric', 'wizard'], choosing: false, off: [] });
  assert.deepEqual(F.followSends(card), ['rogue', 'cleric', 'wizard'].map((actor) => ({ type: 'follow', actor, leader: 'fighter' })));
  assert.deepEqual(F.followSends({ ...card, off: ['cleric'] }).map((a) => a.actor), ['rogue', 'wizard']);
  for (const a of F.followSends(card)) assert.ok(apply(s, a, DM).ok, a.actor);
  assert.equal(F.stillAsked(s, card, DMW), null, 'all follow: the card goes');
});

test('one ask: a newer lead replaces it, the same leader asking again keeps what was unticked, others leave it alone', () => {
  const s = owned(), first = { ...F.nextAsk(s, null, askEv('fighter', ['rogue', 'cleric']), DMW), choosing: true, off: ['cleric'] };
  assert.equal(F.nextAsk(s, first, { type: 'follow', id: 'rogue', leader: 'fighter' }, DMW), first);
  assert.deepEqual(F.nextAsk(s, first, askEv('fighter', ['rogue', 'cleric', 'wizard']), DMW), { leader: 'fighter', ids: ['rogue', 'cleric', 'wizard'], choosing: true, off: ['cleric'] });
  assert.deepEqual(F.nextAsk(s, first, askEv('rogue', ['cleric']), DMW), { leader: 'rogue', ids: ['cleric'], choosing: false, off: [] });
  const sam = { dm: false, mine: (e) => e.owner === 'sam' };
  assert.equal(F.nextAsk(s, first, askEv('rogue', ['cleric']), sam), null, 'another leads and asks nothing of this screen: the old ask is over');
});

test('one ask: a hero who follows or falls drops off; a player\'s card drops a hero no longer theirs', () => {
  const s = owned(); s.entities.rogue.owner = 'sam'; s.entities.cleric.owner = 'sam';
  const sam = { dm: false, mine: (e) => e.owner === 'sam' };
  const card = F.nextAsk(s, null, askEv('fighter', ['rogue', 'cleric', 'wizard']), sam);
  assert.deepEqual(card.ids, ['rogue', 'cleric']);
  s.entities.rogue.follow = 'fighter';
  assert.deepEqual(F.stillAsked(s, card, sam).ids, ['cleric']);
  delete s.entities.cleric.owner;
  assert.equal(F.stillAsked(s, card, sam), null);
});

test('one ask: the DM\'s Undo of the lead ends it, by the line the engine\'s history writes; another Undo does not', () => {
  const s = owned(), before = structuredClone(s), a = { type: 'partyFollow', leader: 'fighter' };
  const r = apply(s, a, { role: 'player', userId: 'pat' });
  assert.ok(r.ok, r.error);
  const card = F.nextAsk(s, null, r.events.find((e) => e.type === 'followAsked'), DMW), line = describeStep(a, r.events, before, s);
  for (const label of [line.label, line.shown]) assert.equal(F.nextAsk(s, card, { type: 'undone', label }, DMW), null, label);
  for (const label of ['Brenna moved', 'Brenna asked to step away', 'Pip started following Brenna']) assert.equal(F.nextAsk(s, card, { type: 'undone', label }, DMW), card, label);
  assert.equal(F.nextAsk(s, card, { type: 'redone', label: line.label }, DMW), card);
});

test('the card: a hero a player claims after the ask drops off the DM\'s card, and All follow leaves it', () => {
  const p = page();
  p.A.feed([askEv('fighter', ['rogue', 'cleric', 'wizard'])]);
  p.s.entities.cleric.owner = 'sam';
  p.tap({ follow: '' });      // before any redraw: the tap itself looks again
  assert.deepEqual(p.acts.map((a) => a.actor), ['rogue', 'wizard']);
  p.A.feed([askEv('fighter', ['rogue'])]);
  p.s.entities.rogue.owner = 'sam';
  p.A.sync();
  assert.equal(p.root.hidden, true);
});

// The card itself, on a stand-in for the page: what a tap sends, and that nothing puts it away by time.
function page({ sent = () => true } = {}) {
  const s = owned(), acts = [], on = {};
  const root = { hidden: true, innerHTML: '', setAttribute() {}, addEventListener: (k, f) => { on[k] = f; } };
  globalThis.document = { getElementById: () => ({}), createElement: () => root, body: { append() {} } };
  const A = F.initLeadAsks({ state: () => s, act: (a) => { const ok = sent(a); if (ok) acts.push(a); return ok; }, isDM: () => true, mine: () => true, name: (e) => e.name, toast() {}, skipping: () => false });
  const tap = (data) => on.click({ target: { closest: () => ({ dataset: data }) } });
  return { s, A, root, acts, tap };
}

test('the card: one for all, All follow sends a follow each and it goes', () => {
  const p = page();
  p.A.feed([askEv('fighter', ['rogue', 'cleric', 'wizard'])]);
  assert.equal(p.root.hidden, false);
  assert.equal(p.root.innerHTML.match(/class="la-card"/g).length, 1);
  assert.match(p.root.innerHTML, /All follow.*Choose.*Not now/);
  p.tap({ follow: '' });
  assert.deepEqual(p.acts.map((a) => a.actor), ['rogue', 'cleric', 'wizard']);
  assert.equal(p.root.hidden, true);
});

test('the card: Choose unticks a hero; Not now sends nothing', () => {
  const p = page();
  p.A.feed([askEv('fighter', ['rogue', 'cleric', 'wizard'])]);
  p.tap({ choose: '' });
  p.tap({ who: 'cleric' });
  assert.match(p.root.innerHTML, /Follow \(2\)/);
  p.tap({ follow: '' });
  assert.deepEqual(p.acts.map((a) => a.actor), ['rogue', 'wizard']);
  p.A.feed([askEv('fighter', ['cleric'])]);
  p.tap({ no: '' });
  assert.equal(p.acts.length, 2);
  assert.equal(p.root.hidden, true);
});

test('the card: stays however long, goes when the leader stops leading; what could not be sent stays on it', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const p = page({ sent: (a) => a.actor !== 'cleric' });
  p.A.feed([askEv('fighter', ['rogue', 'cleric', 'wizard'])]);
  t.mock.timers.tick(3600000);
  p.A.sync();
  assert.equal(p.root.hidden, false);
  p.tap({ follow: '' });
  assert.deepEqual(p.A.card().ids, ['cleric', 'wizard']);
  p.s.entities.fighter.follow = 'rogue';
  p.A.sync();
  assert.equal(p.root.hidden, true);
  assert.equal(p.A.card(), null);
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

test('#2344: the leader reads who was asked (players once, the DM last), and the card says that nobody moves yet', () => {
  const S = { entities: { a: { id: 'a', name: 'Ann\'s', owner: 'u1', ownerName: 'Sam' }, b: { id: 'b', name: 'Bo', owner: 'u1', ownerName: 'Sam' }, c: { id: 'c', name: 'Cy' }, d: { id: 'd', name: 'Di', owner: 'u2' } } };
  const name = (x) => x.name;
  assert.equal(F.askedWords(F.askedWho(S, ['c', 'a', 'b'], name)), 'Asked Sam and the DM to follow.');
  assert.deepEqual(F.askedWho(S, ['d', 'gone'], name), ['Di'], 'a player with no name on this screen is told by the hero');
  assert.deepEqual(F.askNotes('Ventus', true), ['Nobody plays them: you answer.', 'They set off when Ventus next walks.']);
  assert.deepEqual(F.askNotes('Ventus', false), ['They set off when Ventus next walks.']);
});
