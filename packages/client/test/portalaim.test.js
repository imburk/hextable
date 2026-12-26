// Teleportation Circle from the spell sheet (issue #967): the list of circles, the taps, what the cast carries, the engine's own answer on a copy, the portal's mark and the split-party line.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'portalaim-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const P = await imp('portalaim.js');
const { isPortalSpell, portalTap, portalDests, portalDest, portalArgs, portalPreview, portalWords, destOptions, splitLine } = P;
const { SPELLS } = await imp('shared/content/index.js');
const { apply } = await imp('shared/engine.js');
const { gridOf } = await imp('shared/grid.js');
const { newGame } = await imp('shared/scenario.js');
const { view } = await imp('shared/view.js');
const { loadWorld, indexOf, storedWorld } = await imp('shared/worldpack.js');
const B = await imp('three-build.js');
const { riverPack } = await import(pathToFileURL(join(here, '../../rules/test/fixtures/world-pack.js')));
const { createTracker } = await imp('tracker.js');

const DM = { role: 'dm', userId: 'dm' }, PAT = { role: 'player', userId: 'pat' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
// The party at the keep with the tavern parked behind it, the wizard (Pat's) knowing the tavern's circle (as rules/test/portal-cross.test.js).
function game() {
  const p = riverPack();
  for (const [node, sigil] of [['tavern', 'Sun over wave'], ['keep', 'Three owls']]) {
    const m = p.maps[p.nodes.find((n) => n.id === node).map], at = m.starts[0];
    m.objects.push({ id: 'ring', def: 'teleportation-circle', at: { q: at.q, r: at.r }, level: 'ground', state: 'inscribed' });
    m.entries.push({ id: 'circle', name: 'The circle', kind: 'circle', object: 'ring', sigil });
    m.starts.push({ q: at.q, r: at.r, level: 'ground', entry: 'circle' });
  }
  const r = loadWorld(p);
  assert.ok(r.ok, r.problems?.join(' | '));
  const s = newGame({ seed: 3 });
  ok(apply(s, { type: 'worldIndex', index: indexOf(storedWorld(r.pack, {}), r.hash) }, DM));
  ok(apply(s, { type: 'setting', key: 'autoEngage', value: false }, DM));
  ok(apply(s, { type: 'loadMap', node: 'tavern', entry: 'door', map: structuredClone(p.maps['tavern-map']) }, DM));
  ok(apply(s, { type: 'loadMap', node: 'keep', entry: 'gate', map: structuredClone(p.maps['keep-map']) }, DM));
  Object.assign(s.entities.wizard, { owner: 'pat', level: 9, spells: [...s.entities.wizard.spells, 'teleportation-circle'], slots: { ...s.entities.wizard.slots, 5: 2 }, slotsMax: { ...s.entities.wizard.slotsMax, 5: 2 } });
  ok(apply(s, { type: 'sigil', who: 'wizard', node: 'tavern', entry: 'circle' }, DM));
  ok(apply(s, { type: 'place', actor: 'wizard', to: { q: -8, r: 3 } }, DM));
  return s;
}
const run = (copy, a) => apply(copy, a, DM);
const cast = (s, a, ctx = DM) => apply(s, { type: 'cast', actor: 'wizard', spell: 'teleportation-circle', slot: 5, ...a }, ctx);

test('only a spell with a portal step opens one', () => {
  assert.ok(isPortalSpell(SPELLS['teleportation-circle']));
  for (const id of ['glyph-of-warding', 'misty-step', 'fireball']) assert.ok(!isPortalSpell(SPELLS[id]), id);
  assert.ok(!isPortalSpell(undefined));
});

test('the circles the caster knows are listed by place and circle name: from the DM state in the pack ids, from a player view in the ids the player was given', () => {
  const s = game();
  const dm = portalDests(s, 'wizard');
  assert.equal(dm.length, 1);
  assert.deepEqual({ node: dm[0].node, entry: dm[0].entry, here: dm[0].here }, { node: 'tavern', entry: 'circle', here: false });
  assert.ok(dm[0].place && dm[0].circle === 'The circle');
  const v = view(s, PAT), pl = portalDests(v, 'wizard');
  assert.equal(pl.length, 1);
  assert.equal(pl[0].place, dm[0].place);
  assert.notEqual(pl[0].node, 'tavern', 'a player is sent the id the table gave them');
  assert.match(pl[0].node, /^pl\d+$/);
  assert.ok(!JSON.stringify(pl).includes('Sun over wave'), 'the runes are not shown');
  assert.deepEqual(portalDests(v, 'fighter'), []);
  assert.deepEqual(portalDests(null, 'wizard'), []);
  assert.deepEqual(portalDests(s, undefined), []);
});

test('a circle in the place in play is listed but cannot be named; a lone circle is chosen for the caster', () => {
  const s = game();
  ok(apply(s, { type: 'sigil', who: 'wizard', node: 'keep', entry: 'circle' }, DM));
  const list = portalDests(s, 'wizard');
  assert.equal(list.length, 2);
  assert.deepEqual(list.map((d) => d.here), [false, true]);
  const here = list[1];
  assert.equal(portalDest(list, null).node, 'tavern', 'the only circle that can be named');
  assert.equal(portalDest(list, { node: here.node, entry: here.entry })?.node, 'tavern');
  assert.equal(portalDest([], null), null);
  const opts = destOptions(list, portalDest(list, null));
  assert.deepEqual(opts.map((o) => [o.value, o.on, !!o.why]), [['0', true, false], ['1', false, true]]);
  const two = [...list, { ...list[0], node: 'x', entry: 'y', here: false }];
  assert.equal(portalDest(two, null), null, 'two to choose from: none until one is chosen');
  assert.equal(portalDest(two, { node: 'x', entry: 'y' }).node, 'x');
});

test('taps: the first is the cell, a touching cell is added or taken off, up to seven, the words say portal', () => {
  const G = gridOf(newGame(5).map);
  let c = portalTap([], { q: 1, r: 0 }, G).cells;
  c = portalTap(c, { q: 1, r: -1 }, G).cells;
  assert.deepEqual(c.map((h) => `${h.q},${h.r}`), ['1,0', '1,-1']);
  c = portalTap(c, { q: 1, r: -1 }, G).cells;
  assert.equal(c.length, 1);
  for (const [q, r] of [[2, 0], [2, -1], [1, -1], [0, 0], [0, 1], [1, 1]]) c = portalTap(c, { q, r }, G).cells;
  assert.equal(c.length, 7);
  const full = portalTap(c, { q: 0, r: 0 }, G);
  assert.equal(full.cells.length, 6, 'a cell already in is taken off');
  const sq = { kind: 'square', dist: (a, b) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r)) };
  const w = portalTap([{ q: 0, r: 0 }, { q: 1, r: 0 }], { q: -1, r: 0 }, sq);
  assert.match(w.why, /portal is a block of two by two/);
  assert.doesNotMatch(w.why, /glyph/);
});

test('the cast carries node, entry, at and cells as the engine reads them; with no circle or no cell there is nothing to send', () => {
  const d = { node: 'tavern', entry: 'circle' };
  assert.equal(portalArgs(null, [{ q: 1, r: 0 }]), null);
  assert.equal(portalArgs(d, []), null);
  assert.deepEqual(portalArgs(d, [{ q: 1, r: 0 }]), { node: 'tavern', entry: 'circle', at: { q: 1, r: 0 } });
  assert.deepEqual(portalArgs(d, [{ q: 1, r: 0 }, { q: 2, r: 0 }, { q: 1, r: 1 }]), { node: 'tavern', entry: 'circle', at: { q: 1, r: 0 }, cells: [{ q: 2, r: 0 }, { q: 1, r: 1 }] });
});

test('a cast the aim builds is the cast the engine takes, as the DM and as the player with the ids the player was given', () => {
  const s = game(), p = s.entities.wizard.pos, at = { q: p.q - 1, r: p.r };
  const a = portalArgs(portalDests(s, 'wizard')[0], [at, { q: p.q - 2, r: p.r }]);
  const pv = portalPreview(s, { type: 'cast', actor: 'wizard', spell: 'teleportation-circle', slot: 5, ...a }, run);
  assert.equal(pv.ok, true);
  assert.equal(s.effects.length, 0, 'the preview ran on a copy');
  // the player's list, sent as the view has it, names the circle in ids the server turns back
  const t = game(), v = view(t, PAT), pa = portalArgs(portalDests(v, 'wizard')[0], [at]);
  ok(cast(t, pa, PAT));
  assert.equal(t.map.objects.filter((o) => o.def === 'portal').length, 1);
});

test('the engine refuses in its own words, and they are the preview', () => {
  const s = game(), p = s.entities.wizard.pos, d = portalDests(s, 'wizard')[0];
  const far = portalArgs(d, [{ q: p.q - 7, r: p.r }]);
  const pv = portalPreview(s, { type: 'cast', actor: 'wizard', spell: 'teleportation-circle', slot: 5, ...far }, run);
  assert.equal(pv.ok, false);
  assert.match(pv.why, /out of reach|no ground/i);
  assert.match(portalWords('Teleportation Circle', [d], d, [{ q: 1, r: 0 }], pv), new RegExp(pv.why.slice(0, 20).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  // the same circle in this place: refused by name
  ok(apply(s, { type: 'sigil', who: 'wizard', node: 'keep', entry: 'circle' }, DM));
  const here = portalArgs({ node: 'keep', entry: 'circle' }, [{ q: p.q - 1, r: p.r }]);
  assert.match(portalPreview(s, { type: 'cast', actor: 'wizard', spell: 'teleportation-circle', slot: 5, ...here }, run).why, /in this place/);
});

test('a player view holds no world: nothing is judged on the copy, and the table\'s refusal is what is shown', () => {
  const s = game(), v = view(s, PAT);
  assert.equal(v.world, undefined);
  assert.deepEqual(portalPreview(v, { type: 'cast', actor: 'wizard', spell: 'teleportation-circle' }, run), { ok: null });
  assert.deepEqual(portalPreview(null, {}, run), { ok: null });
});

test('the hint says what is missing, in order', () => {
  const n = 'Teleportation Circle', d = { node: 'a', entry: 'b', place: 'The Tavern', circle: 'The circle', here: false };
  assert.match(portalWords(n, [], null, [], null), /nobody here knows the sigil/);
  assert.match(portalWords(n, [{ ...d, here: true }], null, [], null), /only circle known is in this place/);
  assert.match(portalWords(n, [d, { ...d, entry: 'c' }], null, [], null), /choose which circle/);
  assert.match(portalWords(n, [d], d, [], null), /The circle, The Tavern: tap the cell/);
  assert.match(portalWords(n, [d], d, [{ q: 1, r: 0 }, { q: 2, r: 0 }], { ok: true, told: [] }), /2 cells.*then the die/);
  assert.match(portalWords(n, [d], d, [{ q: 1, r: 0 }], { ok: false, why: 'Too far.' }), /Too far\.$/);
});

test('the party split across places: a line from the DM state, the same from the player view; none while together', () => {
  const s = game();
  assert.equal(splitLine(s), null);
  assert.equal(splitLine(view(s, PAT)), null);
  assert.equal(splitLine(null), null);
  ok(cast(s, { node: 'tavern', entry: 'circle', at: { q: s.entities.wizard.pos.q - 1, r: s.entities.wizard.pos.r } }));
  const o = s.map.objects.find((x) => x.def === 'portal');
  ok(apply(s, { type: 'place', actor: 'fighter', to: { q: o.at.q - 1, r: o.at.r } }, DM));
  ok(apply(s, { type: 'move', actor: 'fighter', to: o.at }, DM));
  assert.equal(s.place, 'tavern');
  const dm = splitLine(s), pl = splitLine(view(s, PAT));
  assert.match(dm, /^3 of the party are at /);
  assert.equal(pl, dm, 'a player is sent no more than the DM line says, the same words');
  assert.ok(!/keep/i.test(pl) || /keep/i.test(dm));
});

test('the portal gets a mark of its own on the map (more than the generic marker, drawn once found or not), and a permanent circle one too', () => {
  const s = game(), theme = {};
  const draw = (map) => { const w = B.buildWalls({ map, theme, ceiling: Infinity, floorData: [], cut: null, doors: new Map() }); return w.b.count; };
  const base = draw(s.map);                 // the circle of the keep is already an object
  ok(cast(s, { node: 'tavern', entry: 'circle', at: { q: s.entities.wizard.pos.q - 1, r: s.entities.wizard.pos.r } }));
  const o = s.map.objects.find((x) => x.def === 'portal');
  assert.equal(o.state, 'open');
  const withPortal = draw(s.map);
  assert.ok(withPortal > base, 'the portal is drawn');
  const generic = structuredClone(s.map); generic.objects.find((x) => x.def === 'portal').def = 'chest';
  assert.notEqual(draw(generic), withPortal, 'and not as a plain marker');
  const hid = structuredClone(s.map); hid.objects.find((x) => x.def === 'portal').state = 'hidden';
  assert.ok(draw(hid) > 0);
});

test('the tracker shows the split line and hides it when the party is together', () => {
  const s = game();
  const root = { hidden: false, classList: { toggle() {}, contains: () => false }, innerHTML: '', _q: {}, querySelector(sel) { return (this._q[sel] ??= { textContent: '', hidden: false, innerHTML: '', scrollTop: 0, addEventListener() {}, setAttribute() {}, querySelector: () => null, classList: { toggle() {}, contains: () => false } }); }, addEventListener() {} };
  let S = s;
  const tr = createTracker({ root, state: () => S, isDM: () => true, mine: () => false, act() {}, pick() {}, openSheet() {}, toast() {}, link: () => null });
  tr.render();
  assert.equal(root._q['#tr-split'].hidden, true);
  ok(cast(s, { node: 'tavern', entry: 'circle', at: { q: s.entities.wizard.pos.q - 1, r: s.entities.wizard.pos.r } }));
  const o = s.map.objects.find((x) => x.def === 'portal');
  ok(apply(s, { type: 'place', actor: 'fighter', to: { q: o.at.q - 1, r: o.at.r } }, DM));
  ok(apply(s, { type: 'move', actor: 'fighter', to: o.at }, DM));
  S = s; tr.render();
  assert.equal(root._q['#tr-split'].hidden, false);
  assert.match(root._q['#tr-split'].textContent, /3 of the party are at/);
});

// ---------- studying a circle (issue #974) ----------
const { studyOffers, studyRow, NO_WORLD, sigilPanel } = P;
const { rankExplore, groupsFor, panelContext } = await imp('actionpanel.js');
const ring = (s) => s.map.objects.find((o) => o.def === 'teleportation-circle');
// The wizard beside the keep's circle; `dryFor` is app.js's `dry`: the engine's answer on a copy, as the viewer.
function beside(who = 'wizard') {
  const s = game(), o = ring(s);
  ok(apply(s, { type: 'place', actor: who, to: { q: o.at.q, r: o.at.r + 1 } }, DM));
  return s;
}
const dryFor = (S, ctx) => (a) => { const r = apply(structuredClone({ ...S, timeline: [] }), a, ctx); return r.ok ? '' : r.error; };

test('study: offered beside a circle with a sigil the creature has not learned, as the DM and in a solo game', () => {
  const s = beside();
  const o = ring(s), list = studyOffers(s, s.entities.wizard, dryFor(s, DM));
  assert.deepEqual(list, [{ object: o.id, name: 'Teleportation circle' }]);
  const r = studyRow(s.entities.wizard, list[0]);
  assert.equal(r.label, 'Study the circle (1 minute)');
  assert.deepEqual(r.send, { type: 'study', actor: 'wizard', object: o.id });
  assert.equal(r.why, '');
  assert.ok(ok(apply(structuredClone(s), r.send, DM)).events.some((e) => e.type === 'studied'), 'the row sends what the engine takes');
});

test('study: not offered where the engine would refuse (far, in a fight, down, already known, no sigil, no world, not the viewer\'s creature)', () => {
  const s = beside(), dry = (S) => dryFor(S, DM);
  assert.equal(studyOffers(s, s.entities.fighter, dry(s)).length, 0, 'the fighter stands elsewhere');
  const far = structuredClone(s); ok(apply(far, { type: 'place', actor: 'wizard', to: { q: -8, r: 3 } }, DM));
  assert.equal(studyOffers(far, far.entities.wizard, dry(far)).length, 0);
  const fight = structuredClone(s); fight.encounter = { id: 'x', order: [], round: 1, turn: 0 };
  assert.equal(studyOffers(fight, fight.entities.wizard, dry(fight)).length, 0);
  const down = structuredClone(s); down.entities.wizard.hp = 0;
  assert.equal(studyOffers(down, down.entities.wizard, dry(down)).length, 0);
  const known = structuredClone(s); ok(apply(known, { type: 'sigil', who: 'wizard', node: 'keep', entry: 'circle' }, DM));
  assert.equal(studyOffers(known, known.entities.wizard, dry(known)).length, 0, 'already known');
  const bare = structuredClone(s); delete bare.world.nodes.keep.entries.find((x) => x.id === 'circle').sigil;
  assert.equal(studyOffers(bare, bare.entities.wizard, dry(bare)).length, 0, 'no sigil to learn');
  assert.equal(studyOffers(s, s.entities.wizard, null).length, 0, 'no engine to ask');
  assert.equal(studyOffers(null, s.entities.wizard, dry(s)).length, 0);
  // Not Pat's creature: the engine's own refusal.
  const other = dryFor(s, { role: 'player', userId: 'sam' });
  assert.equal(studyOffers(s, s.entities.wizard, other).length, 0);
});

test('study: a player\'s view holds no world, so the copy answers "no world" and the atlas decides whether a circle is left to learn', () => {
  const s = beside(), v = view(s, PAT), dry = dryFor(v, PAT);
  assert.equal(dry({ type: 'study', actor: 'wizard', object: ring(s).id }), NO_WORLD);
  assert.equal(studyOffers(v, v.entities.wizard, dry).length, 1);
  // After studying (the engine's own, on the full state) the atlas lists the sigil: nothing is left to learn here.
  ok(apply(s, { type: 'study', actor: 'wizard', object: ring(s).id }, PAT));
  const after = view(s, PAT);
  assert.equal(studyOffers(after, after.entities.wizard, dryFor(after, PAT)).length, 0);
  // A fight and another player's creature are the engine's own refusals, ahead of the world's.
  const fight = structuredClone(v); fight.encounter = { id: 'x', order: [], round: 1, turn: 0 };
  assert.equal(studyOffers(fight, fight.entities.wizard, dryFor(fight, PAT)).length, 0);
  assert.equal(studyOffers(v, v.entities.wizard, dryFor(v, { role: 'player', userId: 'sam' })).length, 0);
});

test('study: the Explore tab lists it with the objects in reach, only when asked with the engine\'s answer', () => {
  const s = beside(), e = s.entities.wizard;
  const rows = rankExplore(s, e, { dm: true, dry: dryFor(s, DM) });
  const row = rows.find((r) => r.id.startsWith('study:'));
  assert.ok(row && row.label === 'Study the circle (1 minute)' && !row.why);
  assert.ok(!rankExplore(s, e, { dm: true }).some((r) => r.id.startsWith('study:')), 'with no engine to ask nothing is offered');
  const far = structuredClone(s); ok(apply(far, { type: 'place', actor: 'wizard', to: { q: -8, r: 3 } }, DM));
  assert.ok(!rankExplore(far, far.entities.wizard, { dm: true, dry: dryFor(far, DM) }).some((r) => r.id.startsWith('study:')));
  const G = groupsFor(s, e, panelContext(s, e, { mine: true, dm: true }), { dm: true, dry: dryFor(s, DM) });
  assert.ok(G.groups.find((g) => g.id === 'explore').rows.some((r) => r.id.startsWith('study:')));
});

test('the DM\'s sigils: every circle of the world by place and circle name, the known first, the engine\'s refusals as the reason, nothing for a player', () => {
  const s = game(), dry = dryFor(s, DM);
  let list = sigilPanel(s, 'fighter', dry);
  assert.deepEqual(list.map((r) => [r.node, r.entry, r.has, r.why]), [['keep', 'circle', false, ''], ['tavern', 'circle', false, '']]);
  assert.ok(list.every((r) => r.place && r.circle === 'The circle' && !JSON.stringify(r).includes('Sun over wave')));
  assert.deepEqual(list[0].send, { type: 'sigil', who: 'fighter', node: 'keep', entry: 'circle' });
  // The wizard knows the tavern's: it comes first and the button takes it.
  list = sigilPanel(s, 'wizard', dry);
  assert.deepEqual(list.map((r) => [r.node, r.has]), [['tavern', true], ['keep', false]]);
  assert.deepEqual(list[0].send, { type: 'sigil', who: 'wizard', node: 'tavern', entry: 'circle', take: true });
  ok(apply(s, list[0].send, DM));
  assert.equal(sigilPanel(s, 'wizard', dry).filter((r) => r.has).length, 0);
  // A refusal is the engine's: a creature that is not there.
  assert.match(sigilPanel(s, 'nobody', dry)[0].why, /No such creature/);
  // A player's view holds no world; a state with none lists none; nothing to ask lists none.
  const v = view(s, PAT);
  assert.deepEqual(sigilPanel(v, 'wizard', dryFor(v, PAT)), []);
  assert.deepEqual(sigilPanel(s, 'wizard', null), []);
  assert.deepEqual(sigilPanel(newGame({ seed: 1 }), 'wizard', dry), []);
  // A player is refused by the engine, whatever a screen offers.
  assert.match(sigilPanel(s, 'fighter', dryFor(s, PAT))[0].why, /DM/);
});

test('the pack\'s warnings are shown to the DM in the linter\'s words, a few of them, and nothing when there are none', () => {
  const { worldWarningText } = P;
  assert.equal(worldWarningText({ t: 'world', world: {} }), null);
  assert.equal(worldWarningText({ warnings: [] }), null);
  assert.equal(worldWarningText(null), null);
  assert.equal(worldWarningText({ warnings: [3, '', null] }), null);
  assert.equal(worldWarningText({ warnings: ['Battle map "a": Entry "c" is odd.'] }), 'The world pack loaded, with a warning: Battle map "a": Entry "c" is odd.');
  const many = worldWarningText({ warnings: ['One.', 'Two.', 'Three.', 'Four.', 'Five.'] });
  assert.equal(many, 'The world pack loaded, with 5 warnings: One. Two. Three. (and 2 more)');
});

// ---- Teleport to a place of the world, and Word of Recall (#2207) ----
test("Teleport names a place the viewer knows and those who go; Word of Recall goes home or makes one; with no world both are aimed as before", () => {
  const s = game(), sp = SPELLS.teleport, wor = SPELLS["word-of-recall"];
  const pv = view(s, PAT);
  assert.equal(P.farKind(s, sp), "teleport"); assert.equal(P.farKind(pv, wor), "recall"); assert.equal(P.farKind(s, SPELLS["dimension-door"]), null);
  assert.equal(P.farKind(newGame(3), sp), null); assert.equal(P.farKind(view(newGame(3), PAT), wor), null);
  const dm = P.farDests(s), pat = P.farDests(pv);
  assert.ok(dm.some((d) => d.node === "tavern" && !d.entry) && dm.some((d) => d.node === "tavern" && d.entry === "circle"));
  assert.ok(!dm.some((d) => d.node === "keep"), "not where they are");
  assert.ok(pat.length && pat.every((d) => /^pl\d+$/.test(d.node)), "a player's ids");
  const w = s.entities.wizard; s.entities.rogue.pos = { ...w.pos }; s.entities.fighter.pos = { ...w.pos }; s.entities.cleric.pos = { ...w.pos, q: w.pos.q + 9 };
  const who = P.farWho(s, w, sp.teleport.bring).map((c) => c.id);
  assert.deepEqual(who.sort(), ["fighter", "rogue"]);
  const list = P.farWho(s, w, sp.teleport.bring);
  assert.deepEqual(P.farPicked(list, undefined, 1).length, 1); assert.deepEqual(P.farPicked(list, [], 8), []); assert.deepEqual(P.farPicked(list, ["rogue", "gone"], 8), ["rogue"]);
  assert.deepEqual(P.farArgs("teleport", dm.find((d) => d.entry === "circle"), ["rogue"], false), { node: "tavern", entry: "circle", targets: ["rogue"] });
  assert.deepEqual(P.farArgs("recall", null, ["rogue"], true), { designate: true }); assert.deepEqual(P.farArgs("recall", null, [], false), {});
  assert.deepEqual(P.farArgs("teleport", { node: "tavern" }, [], false, "very-familiar"), { node: "tavern", choice: "very-familiar" });
  const rows = P.rowOptions(["very-familiar", "false-destination"], null, (v) => v.toUpperCase()); assert.deepEqual(rows.map((o) => o.on), [true, false, false]); assert.ok(P.rowOptions(["very-familiar"], "very-familiar", (v) => v)[1].on);
  assert.equal(P.farOptions(dm, "tavern").filter((o) => o.on).length, 1); assert.ok(P.farOptions(dm, null)[0].on); assert.ok(P.recallOptions(false)[0].on);
  assert.match(P.worldWords("Teleport", "teleport", dm[0], ["Pip"], false, ""), /with Pip/); assert.match(P.worldWords("Teleport", "teleport", dm[0], [], false, "No."), /No\.$/);
});

test("a Teleport or a Word of Recall from a scroll is armed, so that the sheet asks where; with no world it is sent as before (#2207)", async () => {
  const { itemRows } = await imp("actionpanel.js");
  for (const [w, s] of [[true, game()], [false, newGame(3)]]) for (const spell of ["teleport", "word-of-recall"]) {
    const e = s.entities[spell === "teleport" ? "wizard" : "cleric"]; e.sheet.items = [{ id: "sc", item: "spell-scroll", spell }];
    const r = itemRows(s, e).uses.find((x) => x.spell === spell);
    assert.equal(r.aimed, w, `${spell}, ${w ? "a" : "no"} world`); assert.equal(r.why, "");
  }
});

test("the line of what just happened to a hero says where a Teleport took them, or what it came to, after the cast (#2207)", async () => {
  const LL = await imp("lastline.js"), st = LL.create(), say = (ev, text) => { LL.feed(st, P.farNews(ev), [text], { owns: (id) => id === "wizard", now: 1 }); return LL.choose(st, { now: 2 }).text; };
  assert.equal(say({ type: "cast", actor: "wizard" }, "casts"), "casts");
  assert.equal(say({ type: "note", id: "wizard", text: "x" }, "another note"), "casts");
  assert.equal(say({ type: "note", id: "wizard", why: "teleport", text: "x" }, "astray"), "astray");
  assert.equal(say({ type: "arrived", ids: ["rogue"] }, "others arrive"), "astray");
  assert.equal(say({ type: "arrived", ids: ["rogue", "wizard"] }, "arrive"), "arrive");
});
