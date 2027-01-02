// The DM's module panel, the pure part (adventurepanel.js; docs/specs/adventure-module.md, Decision 8, build row A6): the read-aloud lines, the level note, the module rows and
// their status, encounters' standing and XP, the notes of where the party is, the actions each button sends (and that the engine takes every one of them), the editing of an
// item through `prep` and its undo, the links and the clock. The page itself is the adventure smoke pass's. The client imports the rules as ./shared, so the test lays the two
// side by side in a temporary folder, as adventureimport.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'advpanel-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/]test$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const P = await import(pathToFileURL(join(tmp, 'adventurepanel.js')));
const Z = await import(pathToFileURL(join(tmp, 'modulezip.js')));
const { canonical, fillStage, startAdventure, rewriteAssets, moduleRecord } = await import(pathToFileURL(join(tmp, 'shared/adventure.js')));
const { apply } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { PREP_FIELDS } = await import(pathToFileURL(join(tmp, 'shared/engine/dm.js')));
const { gridOf } = await import(pathToFileURL(join(tmp, 'shared/grid.js')));
const { MONSTERS: _m, CONTENT } = await import(pathToFileURL(join(tmp, 'shared/content/index.js')));
const { run: assemble } = await import(pathToFileURL(join(here, '../../../scripts/adventure.mjs')));

const EXAMPLE = join(here, '../../../examples/adventures/flooded-mill');
const out = join(mkdtempSync(join(tmpdir(), 'advpanel-zip-')), 'mill.zip');
assert.equal((await assemble(['build', EXAMPLE, '-o', out])).code, 0);
const read = await Z.readModuleZip(new Uint8Array(readFileSync(out)));
assert.ok(read.ok, read.problems?.join(' '));
const DM = { role: 'dm', userId: 'dm' };
const sha = async (b) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b)), (x) => x.toString(16).padStart(2, '0')).join('');
const hash = await sha(new TextEncoder().encode(canonical(read)));
const mod = { manifest: read.manifest, data: rewriteAssets(read.data, {}).data };
const game = () => startAdventure(read, 3, { hash });
const send = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r.state ?? s; };

test('the panel edits what the engine lets `prep` edit, no more and no less', () => {
  assert.deepEqual(P.EDITABLE, PREP_FIELDS);
});

test('read aloud: sentences are kept whole in lines of at most 500 letters', () => {
  assert.deepEqual(P.aloudLines(''), []);
  assert.deepEqual(P.aloudLines('  Knee-deep black water.   Something swims. '), ['Knee-deep black water. Something swims.']);
  const long = Array.from({ length: 12 }, (_, i) => `Sentence number ${i} runs on for a good while about the water in the dark cellar.`).join(' ');
  const lines = P.aloudLines(long);
  assert.ok(lines.length > 1);
  assert.ok(lines.every((l) => l.length <= 500));
  assert.ok(lines.slice(0, -1).every((l) => /\.$/.test(l)), 'each line ends at the end of a sentence');
  assert.equal(lines.join(' '), long);
  const one = P.aloudLines('word '.repeat(300));
  assert.ok(one.every((l) => l.length <= 500) && one.length === 3);
  assert.deepEqual(P.sayActions('Hello there.'), [{ type: 'say', as: null, narration: true, text: 'Hello there.' }]);
});

test('the level note says what the import dialog says, and never blocks', () => {
  assert.equal(P.levelNote([4, 4], { start: 1, min: 1, max: 2 }), 'The party is level 4; this module expects 1 to 2.');
  assert.equal(P.levelNote([1], { start: 1, min: 1, max: 2 }), null);
  assert.equal(P.levelNote([], { start: 1 }), null);
  assert.equal(P.levelNote([1, 5], { start: 1, min: 1, max: 1 }), 'The party is levels 1 to 5; this module expects level 1.');
});

test('the module rows: order, status, and the module in play shown first', () => {
  let s = game();
  let rows = P.moduleRows(s);
  assert.deepEqual(rows.map((r) => [r.alias, r.status, r.current, r.level]), [['flooded-mill', 'begun', true, null]]);
  assert.equal(P.shownAlias(s, null), 'flooded-mill');
  assert.equal(P.shownAlias(s, 'nope'), 'flooded-mill');
  s = send(s, { type: 'retire', module: 'flooded-mill' });
  assert.equal(P.moduleRows(s)[0].status, 'retired');
  s = send(s, { type: 'retire', module: 'flooded-mill', back: true });
  assert.equal(P.moduleRows(s)[0].status, 'begun');
  s.campaign.modules['flooded-mill'].missing = true;
  assert.equal(P.moduleRows(s)[0].status, 'missing');
  assert.deepEqual(P.moduleRows({}), []);
});

test('encounters: not yet, staged, done; the XP is the pack\'s', () => {
  let s = game();
  const goblins = P.itemsOf(mod, s.campaign.modules['flooded-mill'], 'encounters').find((e) => e.id === 'loft-goblins');
  assert.equal(P.encounterState(s, 'flooded-mill', 'loft-goblins').status, 'not yet');
  assert.equal(P.encounterState(s, 'flooded-mill', 'cellar-rats').status, 'staged');
  assert.equal(P.encounterXp(goblins, CONTENT.monsters), 4 * CONTENT.monsters['goblin-warrior'].xp);
  assert.equal(P.creatureWords(goblins, CONTENT.monsters), `4 ${CONTENT.monsters['goblin-warrior'].name} (hidden)`);
  s = send(s, fillStage(s, { 'flooded-mill': mod }, { type: 'stage', encounter: 'flooded-mill/loft-goblins' }));
  const st = P.encounterState(s, 'flooded-mill', 'loft-goblins');
  assert.deepEqual([st.status, st.alive, st.times], ['staged', 4, 1]);
  for (const id of st.ids) s.entities[id].dead = true;
  assert.equal(P.encounterState(s, 'flooded-mill', 'loft-goblins').status, 'done');
});

test('the notes of where the party is: those of the map in play, and which of them hold the party', () => {
  const s = game();
  const notes = P.itemsOf(mod, s.campaign.modules['flooded-mill'], 'notes');
  const g = P.hereNotes(s, 'flooded-mill', notes);
  assert.equal(g.here.length + g.map.length, 2);
  assert.deepEqual(g.elsewhere, []);
  const cellar = s.map.regions.find((r) => r.id === 'cellar');
  const pc = Object.values(s.entities).find((e) => e.kind === 'pc');
  const [q, r] = cellar.hexes[0].split(',').map(Number);
  pc.pos = { ...pc.pos, q, r };
  assert.deepEqual(P.hereNotes(s, 'flooded-mill', notes).here.map((n) => n.id), ['n-cellar']);
  s.map.from = 'flooded-mill/other';
  assert.equal(P.hereNotes(s, 'flooded-mill', notes).elsewhere.length, 2);
});

test('opening the gate scene brings Oswin with his roleplay note; a scene going now is ended first; the engine takes every step', () => {
  let s = game();
  const rec = s.campaign.modules['flooded-mill'], npcs = P.itemsOf(mod, rec, 'npcs'), gate = P.itemsOf(mod, rec, 'scenes')[0];
  assert.equal(s.scene.from, 'flooded-mill/gate');
  assert.deepEqual(P.sceneSteps('flooded-mill', gate, npcs, s.scene), [], 'already open');
  s = send(s, { type: 'endScene' });
  const steps = P.sceneSteps('flooded-mill', gate, npcs, s.scene);
  assert.deepEqual(steps.map((a) => a.type), ['scene', 'sceneNpc']);
  assert.match(steps[1].npc.notes, /ashamed/);
  for (const a of steps) s = send(s, a);
  assert.equal(s.scene.open, true);
  assert.deepEqual(s.scene.present.map((p) => p.name), ['Oswin the miller']);
  // prepared, then opened
  s = send(s, { type: 'endScene' });
  for (const a of P.prepareSteps('flooded-mill', gate, npcs, s.scene)) s = send(s, a);
  assert.equal(s.scene.open, false);
  assert.deepEqual(P.sceneSteps('flooded-mill', gate, npcs, s.scene), [{ type: 'scene', scene: { open: true } }]);
  assert.deepEqual(P.prepareSteps('flooded-mill', gate, npcs, s.scene), []);
  // another scene going: ended first
  const other = { ...gate, id: 'cellar-door', title: 'The door' };
  assert.equal(P.sceneSteps('flooded-mill', other, npcs, s.scene)[0].type, 'endScene');
});

test('a handout of the module is made once as the table\'s, then shown to one player', () => {
  let s = game();
  const rec = s.campaign.modules['flooded-mill'], ledger = P.itemsOf(mod, rec, 'handouts')[0];
  const first = P.handoutSteps('flooded-mill', ledger, s.handouts, ['p1']);
  assert.equal(first.id, null);
  assert.equal(first.make.handout.from, 'flooded-mill/ledger');
  s = send(s, first.make);
  const again = P.handoutSteps('flooded-mill', ledger, s.handouts, ['p1']);
  assert.equal(again.make, null, 'made already: nothing to remake');
  assert.ok(again.id);
  s = send(s, { ...again.show, handout: again.id });
  assert.deepEqual(s.handouts[0].shown, ['p1']);
  assert.equal(P.handoutSteps('flooded-mill', ledger, s.handouts, null).show, null);
});

test('editing: prep sets the changed fields, a field back to the module\'s own goes back, Undo my edit takes every edit away; the edit shows in the item', () => {
  let s = game();
  const rec = () => s.campaign.modules['flooded-mill'];
  const oswin = () => P.itemsOf(mod, rec(), 'npcs').find((n) => n.id === 'miller');
  assert.equal(P.prepSet(mod, rec(), 'npcs', 'miller', { name: 'Oswin the miller', roleplay: oswin().roleplay }), null, 'nothing changed');
  const a = P.prepSet(mod, rec(), 'npcs', 'miller', { name: 'Oswin the miller', roleplay: '  Calm, and lying.  ' });
  assert.deepEqual(a, { type: 'prep', module: 'flooded-mill', item: 'npcs/miller', set: { roleplay: 'Calm, and lying.' } });
  s = send(s, a);
  assert.equal(oswin().roleplay, 'Calm, and lying.');
  assert.deepEqual(oswin().edited, ['roleplay']);
  assert.equal(P.prepSet(mod, rec(), 'npcs', 'miller', { roleplay: 'Calm, and lying.' }), null, 'the same again changes nothing');
  assert.equal(P.prepSet(mod, rec(), 'npcs', 'miller', { name: 'Oswin the miller', roleplay: oswin().roleplay, nonsense: 'x' }), null, 'a field not editable is ignored');
  const second = P.prepSet(mod, rec(), 'npcs', 'miller', { name: 'Oswin', roleplay: 'Calm, and lying.' });
  assert.deepEqual(second.set, { name: 'Oswin' });
  s = send(s, second);
  const back = P.prepSet(mod, rec(), 'npcs', 'miller', { roleplay: read.data.npcs[0].roleplay });
  assert.deepEqual(back.set, { roleplay: null }, 'the module\'s own text is the field set back');
  s = send(s, P.prepUndo(rec(), 'npcs', 'miller'));
  assert.deepEqual(oswin().edited, []);
  assert.equal(oswin().name, 'Oswin the miller');
  assert.equal(P.prepUndo(rec(), 'npcs', 'miller'), null);
  // an encounter's staging is a choice of two
  const e = P.prepSet(mod, rec(), 'encounters', 'loft-goblins', { stage: 'start' });
  assert.deepEqual(e.set, { stage: 'start' });
  send(s, e);
  // an edited scene opened brings the edited note along
  s = send(s, P.prepSet(mod, rec(), 'npcs', 'miller', { roleplay: 'Sly.' }));
  const steps = P.sceneSteps('flooded-mill', P.itemsOf(mod, rec(), 'scenes')[0], P.itemsOf(mod, rec(), 'npcs'), null);
  assert.equal(steps.find((x) => x.type === 'sceneNpc').npc.notes, 'Sly.');
});

test('links: Go on when the linked module is in the campaign, otherwise the author\'s words', () => {
  let s = game();
  assert.deepEqual(P.linkRows(s, mod), [{ to: 'drowned-chapel', text: 'The ledger\'s last line names the chapel downriver.', alias: null }]);
  const chapel = { ...read, manifest: { ...read.manifest, module: { ...read.manifest.module, id: 'drowned-chapel', title: 'The Drowned Chapel' } } };
  const r = apply(s, { type: 'campaign', add: moduleRecord('drowned-chapel', chapel, hash) }, { role: 'dm', server: true });
  assert.ok(r.ok, r.error); s = r.state ?? s;
  assert.equal(P.linkRows(s, mod)[0].alias, 'drowned-chapel');
});

test('the start: the clock advice is the time to let pass to the module\'s hour', () => {
  const s = { clock: 1080 - 30 };
  assert.deepEqual(P.clockAdvice(s, mod), { at: 1080, minutes: 30 });
  assert.equal(P.clockAdvice({ clock: 1080 }, mod).minutes, 0);
  assert.equal(P.clockAdvice({ clock: 1100 }, mod).minutes, 1420);
  assert.equal(P.clockAdvice({}, mod), null);
  assert.equal(P.clockText(1080), '18:00');
});

test('the panel is the DM\'s: it names no frame of a module for a player and draws nothing without a module', () => {
  assert.equal(P.moduleRows({ campaign: { order: [], modules: {} } }).length, 0);
  assert.equal(P.shownAlias({ campaign: { order: [], current: null, modules: {} } }, null), null);
});

test('editor and section state is keyed by module alias', () => {
  assert.notEqual(P.stateKey('a', 'notes/n1'), P.stateKey('b', 'notes/n1'));
  assert.equal(P.stateKey('a', 'here'), 'a/here');
});

// ---------- Begin with the module's heroes (#1728) ----------
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));
const { PREGEN_SHEETS } = await import(pathToFileURL(join(tmp, 'shared/content/index.js')));
const withHeroes = () => ({ manifest: mod.manifest, data: { ...structuredClone(mod.data), pregens: [{ id: 'brannoch', sheet: { ...structuredClone(PREGEN_SHEETS.fighter), name: 'Brannoch' } }, { id: 'isolt', sheet: { ...structuredClone(PREGEN_SHEETS.wizard), name: 'Isolt' } }] } });
// A new table with the module added and not begun.
const fresh = (m = withHeroes()) => {
  const s = newGame(3), add = { ...read, manifest: m.manifest, data: m.data };
  const r = apply(s, { type: 'campaign', add: moduleRecord('flooded-mill', add, hash) }, { role: 'dm', server: true });
  assert.ok(r.ok, r.error);
  return r.state ?? s;
};

test('the offer of the module\'s heroes: made on a new table, on by default; none for a module without heroes or a party that is not the starters', () => {
  const s = fresh();
  assert.deepEqual(P.heroesOffer(s, withHeroes()), { n: 2, names: ['Brannoch', 'Isolt'], byDefault: true });
  assert.equal(P.heroesOffer(s, mod), null, 'a module with no heroes of its own');
  assert.equal(P.heroesOffer(s, null), null);
  // A starter that has been hurt is the DM's now: the party is not only the untouched starters, so nothing is offered.
  const hurt = structuredClone(s); hurt.entities.fighter.hp -= 1;
  assert.equal(P.heroesOffer(hurt, withHeroes()), null);
  // A hero the DM brought beside the starters is not a starter: the module's heroes would stand beside them, so nothing is offered.
  const own = structuredClone(s); own.entities.zed = { ...structuredClone(own.entities.fighter), id: 'zed', name: 'Zed' };
  assert.equal(P.heroesOffer(own, withHeroes()), null);
  // No one at all: offered, but not by default.
  const empty = structuredClone(s); for (const id of ['fighter', 'wizard', 'rogue', 'cleric']) delete empty.entities[id];
  assert.deepEqual(P.heroesOffer(empty, withHeroes()), { n: 2, names: ['Brannoch', 'Isolt'], byDefault: false });
});

test('Begin with the heroes sends party "pregens" and the engine takes it; Begin without sends the plain step and keeps the party', () => {
  assert.deepEqual(P.beginStep('flooded-mill', false), { type: 'stage', begin: 'flooded-mill' });
  assert.deepEqual(P.beginStep('flooded-mill', true), { type: 'stage', begin: 'flooded-mill', party: 'pregens' });
  const m = withHeroes();
  let s = fresh(m);
  const party = (st) => Object.values(st.entities).filter((e) => e.side === 'party').map((e) => e.name).sort();
  const a = send(structuredClone(s), fillStage(s, { 'flooded-mill': m }, P.beginStep('flooded-mill', true)));
  assert.deepEqual(party(a), ['Brannoch', 'Isolt']);
  const b = send(structuredClone(s), fillStage(s, { 'flooded-mill': m }, P.beginStep('flooded-mill', false)));
  assert.equal(party(b).length, 4, 'the ready-made party stays');
});

test('a table that has begun no longer offers the heroes', () => {
  const m = withHeroes();
  const s = fresh(m), t = send(structuredClone(s), fillStage(s, { 'flooded-mill': m }, P.beginStep('flooded-mill', true)));
  assert.equal(P.heroesOffer(t, m), null);
});

// ---------- starting a staged fight (#1810) ----------
// The cells of a region as a creature stands on them (q, r and the height of the level's ground there).
const regionCells = (s, id) => { const rg = s.map.regions.find((r) => r.id === id), lv = s.map.levels.find((l) => l.id === rg.level); return rg.hexes.map((k) => { const [q, r] = k.split(',').map(Number); return { q, r, z: lv.z + (lv.tiles[k]?.h ?? 0) }; }); };
const withParty = (s, region) => { const cells = regionCells(s, region), pcs = Object.values(s.entities).filter((e) => e.kind === 'pc' && e.side === 'party'); pcs.forEach((p, i) => { p.pos = { ...cells[i % cells.length] }; }); return pcs; };
const placed = (s, ids, at) => ids.forEach((id, i) => { s.entities[id].pos = { ...at[i % at.length] }; });

test('the fight\'s centre and radius take in the living creatures and the party near them; the engine takes the step', () => {
  let s = game();
  s = send(s, fillStage(s, { 'flooded-mill': mod }, { type: 'stage', encounter: 'flooded-mill/loft-goblins' }));
  const rats = P.encounterState(s, 'flooded-mill', 'cellar-rats').ids, gobs = P.encounterState(s, 'flooded-mill', 'loft-goblins').ids;
  const plan = P.fightPlan(s, gobs);
  assert.ok(plan, 'a party near the goblins and the goblins give a plan');
  assert.ok(Number.isInteger(plan.radius) && plan.radius >= 6 && plan.radius <= 100);
  const G = gridOf(s.map);
  for (const id of [...plan.foes, ...plan.party]) assert.ok(G.dist(plan.center, s.entities[id].pos) <= plan.radius, `${s.entities[id].name} is inside the arena`);
  assert.deepEqual([...plan.foes].sort(), [...gobs].sort());
  s.map.regions.find((r) => r.id === 'loft').revealed = true;      // the engine leaves out a creature in a room the party has not been shown (hidden ones silently), as it always has
  const r = apply(s, P.fightStep(plan), DM);
  assert.ok(r.ok, r.error);
  const after = r.state ?? s;
  assert.ok(after.encounter);
  assert.ok(gobs.every((id) => after.encounter.order.some((o) => o.id === id)), 'every goblin rolls initiative');
  assert.ok(rats.length, 'the rats were staged too');
});

test('creatures spread over two regions: the centre is between them, both ends are inside, the radius no wider than it must be', () => {
  const s = game();
  const rats = P.encounterState(s, 'flooded-mill', 'cellar-rats').ids;
  const a = regionCells(s, 'cellar'), b = regionCells(s, 'loft');
  placed(s, rats, [a[0], b[0]]);                 // half the rats in the cellar, half up in the loft
  withParty(s, 'cellar');
  const plan = P.fightPlan(s, rats);
  assert.ok(plan);
  const G = gridOf(s.map), span = G.dist(a[0], b[0]);
  for (const id of rats) assert.ok(G.dist(plan.center, s.entities[id].pos) <= plan.radius, 'every rat is inside');
  assert.ok(plan.radius >= Math.ceil(span / 2), 'the radius reaches both ends from the middle');
  assert.ok(plan.radius <= Math.max(P.NEAR, 6) + span, 'and not much more');
  const r = apply(s, P.fightStep(plan), DM);
  assert.ok(r.ok, r.error);
});

test('the party far away is left out; with none near there is nothing to offer; a fight going on or too wide a reach offers none', () => {
  const s = game();
  const rats = P.encounterState(s, 'flooded-mill', 'cellar-rats').ids;
  const pcs = Object.values(s.entities).filter((e) => e.kind === 'pc' && e.side === 'party');
  assert.ok(pcs.length >= 2);
  const cell = regionCells(s, 'cellar')[0];
  placed(s, rats, [cell]);
  pcs.forEach((p, i) => { p.pos = { ...cell, q: cell.q + (i === 0 ? 2 : 60) }; });
  const plan = P.fightPlan(s, rats);
  assert.deepEqual(plan.party, [pcs[0].id], 'only the one near the rats');
  assert.ok(plan.radius < 20, 'the arena is not stretched to the one far off');
  assert.deepEqual(P.fightPlan(s, rats, [pcs[1].id]).party.sort(), [pcs[0].id, pcs[1].id].sort(), 'one far off comes only when asked for');
  pcs.forEach((p) => { p.pos = { ...cell, q: cell.q + 250 }; });
  assert.equal(P.fightPlan(s, rats), null, 'nobody near');
  assert.equal(P.fightPlan(s, rats, pcs.map((p) => p.id)), null, 'a reach of over 100 is more than the engine takes');
  pcs.forEach((p) => { p.pos = { ...cell, q: cell.q + 1 }; });
  assert.ok(P.fightPlan(s, rats));
  assert.equal(P.fightPlan(s, []), null, 'no creatures');
  rats.forEach((id) => { s.entities[id].dead = true; });
  assert.equal(P.fightPlan(s, rats), null, 'none living');
  const s2 = game();
  s2.encounter = {};
  assert.equal(P.fightPlan(s2, P.encounterState(s2, 'flooded-mill', 'cellar-rats').ids), null, 'a fight is on');
  const s3 = game();
  s3.map.holding = true;
  assert.equal(P.fightPlan(s3, P.encounterState(s3, 'flooded-mill', 'cellar-rats').ids), null, 'a map nobody fights on');
});

test('the prompt: staged, the party in the region of the encounter, no fight; once for an entry, again for the next', () => {
  const s = game();
  const rec = s.campaign.modules['flooded-mill'], mods = [{ alias: 'flooded-mill', mod, rec }];
  const pcs = withParty(s, 'cellar');
  let here = P.entering(s, mods);
  assert.deepEqual(here.map((x) => [x.key, x.id]), [['flooded-mill/cellar-rats', 'cellar-rats']], 'the rats are staged and the party is in the cellar');
  assert.equal(here[0].place, s.map.regions.find((r) => r.id === 'cellar').name || 'cellar');
  assert.deepEqual(here[0].who.sort(), pcs.map((p) => p.id).sort());
  let step = P.askStep(new Set(), here);
  assert.equal(step.show.length, 1, 'asked');
  step = P.askStep(step.asked, here);
  assert.equal(step.show.length, 0, 'not asked again while the party stays');
  // out of the room, then in again: asked again
  const loftCell = regionCells(s, 'loft')[0];
  pcs.forEach((p) => { p.pos = { ...loftCell }; });
  here = P.entering(s, mods);
  assert.deepEqual(here.map((x) => x.id), [], 'the goblins are not staged yet, the rats are in the other room');
  step = P.askStep(step.asked, here);
  assert.equal(step.asked.size, 0, 'the entry is over');
  withParty(s, 'cellar');
  step = P.askStep(step.asked, P.entering(s, mods));
  assert.equal(step.show.length, 1, 'the next entry asks again');
  // a second encounter: the goblins staged, the party in the loft
  const s2 = send(s, fillStage(s, { 'flooded-mill': mod }, { type: 'stage', encounter: 'flooded-mill/loft-goblins' }));
  const loft = regionCells(s2, 'loft')[0];
  Object.values(s2.entities).filter((e) => e.kind === 'pc' && e.side === 'party').forEach((p) => { p.pos = { ...loft }; });
  assert.deepEqual(P.entering(s2, mods).map((x) => x.id), ['loft-goblins']);
});

test('the prompt: not while a fight is on, not for what the DM was told at once, not for a party only in a creature\'s room by another map', () => {
  const s = game();
  const rec = s.campaign.modules['flooded-mill'], mods = [{ alias: 'flooded-mill', mod, rec }];
  withParty(s, 'cellar');
  const here = P.entering(s, mods);
  assert.equal(P.askStep(new Set(), here, { fight: true }).show.length, 0, 'a fight is on');
  const quiet = P.askStep(new Set(), here, { silent: true });
  assert.equal(quiet.show.length, 0, 'the party was there when the page opened');
  assert.equal(P.askStep(quiet.asked, here).show.length, 0, 'and it is not asked afterwards either');
  s.map.from = 'flooded-mill/other';
  assert.deepEqual(P.entering(s, mods), [], 'an encounter of another map');
  s.map.from = 'flooded-mill/mill';
  const st = P.encounterState(s, 'flooded-mill', 'cellar-rats');
  st.ids.forEach((id) => { s.entities[id].dead = true; });
  assert.deepEqual(P.entering(s, mods), [], 'none of them left');
});

// ---------- #1814: the parts of a module's page, and the foes a fight began without ----------

test('the parts: the one open is the DM\'s pick if the module has it, else Places on the module\'s map, else Encounters; a tap on the open one never folds it', () => {
  const all = ['places', 'encounters', 'scenes', 'handouts', 'npcs'];
  assert.equal(P.PART_ORDER[0], 'places', '#2022 (P3): Places is the first part, in the place of Here');
  assert.ok(!P.PART_ORDER.includes('here'));
  assert.equal(P.partOpen(all, undefined, true), 'places');
  assert.equal(P.partOpen(all, undefined, false), 'encounters', 'the party is not on its map: Places is not opened first');
  assert.equal(P.partOpen(all, 'scenes', true), 'scenes');
  assert.equal(P.partOpen(all, 'maps', true), 'places', 'a part the module has not (Maps was picked of another module) falls back');
  assert.equal(P.partOpen(['npcs'], undefined, true), 'npcs');
  assert.equal(P.partOpen([], 'places', true), null);
  assert.deepEqual(P.tapPart('places', 'encounters'), { part: 'encounters', redraw: true, scroll: true });
  assert.deepEqual(P.tapPart('places', 'places'), { part: 'places', redraw: false, scroll: true }, 'the open part is scrolled to, and stays open');
  for (const k of P.PART_ORDER) assert.ok(P.tapPart(k, k).part === k, `${k} stays open when tapped`);
});

// The goblins are staged hidden in the loft, a room not shown; the party is in the cellar with the rats; the fight is called for the rats and reaches the loft.
function fightWithout() {
  let s = game();
  s = send(s, fillStage(s, { 'flooded-mill': mod }, { type: 'stage', encounter: 'flooded-mill/loft-goblins' }));
  const rec = s.campaign.modules['flooded-mill'], mods = [{ alias: 'flooded-mill', mod, rec }];
  withParty(s, 'cellar');
  s.map.regions.find((r) => r.id === 'cellar').revealed = true;      // the party is in it
  const rats = P.encounterState(s, 'flooded-mill', 'cellar-rats').ids, gobs = P.encounterState(s, 'flooded-mill', 'loft-goblins').ids;
  const loft = s.map.regions.find((r) => r.id === 'loft');
  assert.ok(!loft.revealed && gobs.every((id) => s.entities[id].hidden), 'the goblins are hidden in a room not shown');
  return { s, mods, rats, gobs, loft };
}

test('a fight begun with foes in a room not shown: they wait, and the line says how many and where', () => {
  const { s, mods, rats, gobs, loft } = fightWithout();
  assert.deepEqual(P.waitingOut(s, mods), [], 'no fight, nobody waits');
  const plan = P.fightPlan(s, [...rats, ...gobs]);
  assert.ok(plan);
  const r = apply(s, P.fightStep(plan), DM);
  assert.ok(r.ok, r.error);
  const f = r.state ?? s;
  assert.ok(rats.every((id) => f.encounter.order.some((o) => o.id === id)), 'the rats are in');
  assert.ok(gobs.every((id) => !f.encounter.order.some((o) => o.id === id)), 'the goblins were left out, and the engine says nothing of them');
  const w = P.waitingOut(f, mods);
  assert.equal(w.length, 1);
  assert.deepEqual([w[0].key, w[0].region, w[0].place, [...w[0].ids].sort(), [...w[0].hidden].sort()], ['flooded-mill/loft-goblins', 'loft', loft.name || 'loft', [...gobs].sort(), [...gobs].sort()]);
  assert.equal(P.waitLine(w), `4 wait unseen in ${w[0].place}. They join when you show that room`);
  assert.ok(P.waitLine(w).length < 120, 'one line');
});

test('Show it: the hidden foes are shown, then the room, and the engine brings every one into the fight', () => {
  const { s, mods, rats, gobs } = fightWithout();
  let f = send(s, P.fightStep(P.fightPlan(s, [...rats, ...gobs])));
  const [g] = P.waitingOut(f, mods);
  const steps = P.showSteps(g);
  assert.equal(steps.length, gobs.length + 1);
  assert.deepEqual(steps.at(-1), { type: 'revealRegion', region: 'loft', revealed: true });
  // the room alone brings them in too (KT54, #2093): a foe the module staged is hidden only until its room is shown, as the engine's note at the call says. (Before #2093 it stayed out, and only Show it's steps brought it.)
  const only = send(structuredClone(f), steps.at(-1));
  assert.ok(gobs.every((id) => only.encounter.order.some((o) => o.id === id) && !only.entities[id].hidden), 'revealing the room alone brings the staged goblins in');
  for (const a of steps) f = send(f, a);
  assert.ok(gobs.every((id) => f.encounter.order.some((o) => o.id === id)), 'with the steps of Show it every goblin rolls initiative');
  assert.ok(gobs.every((id) => !f.entities[id].hidden));
  assert.deepEqual(P.waitingOut(f, mods), [], 'nobody waits any more');
});

test('waiting: not the dead, not those outside the arena, not those in a room shown or the fight\'s own; one line for several rooms; nothing without foes', () => {
  const { s, mods, rats, gobs } = fightWithout();
  const f = send(s, P.fightStep(P.fightPlan(s, [...rats, ...gobs])));
  const rehid = structuredClone(f);
  rehid.entities[gobs[0]].dmHid = true;
  assert.ok(!P.waitingOut(rehid, mods)[0].ids.includes(gobs[0]), 'one the DM hid again himself does not wait to join (#2093): showing the room leaves it his');
  const dead = structuredClone(f);
  dead.entities[gobs[0]].dead = true;
  assert.equal(P.waitingOut(dead, mods)[0].ids.length, 3, 'a dead goblin does not wait');
  gobs.forEach((id) => { dead.entities[id].dead = true; });
  assert.deepEqual(P.waitingOut(dead, mods), []);
  const far = structuredClone(f);
  far.encounter.arena = {};
  assert.deepEqual(P.waitingOut(far, mods), [], 'outside the arena they are not in this fight whatever is shown');
  const shown = structuredClone(f);
  shown.map.regions.find((r) => r.id === 'loft').revealed = true;
  assert.deepEqual(P.waitingOut(shown, mods), [], 'a room that is shown is not an unseen place (the engine\'s own note and `revealRegion` are for those)');
  assert.equal(P.waitLine([]), '');
  const one = { key: 'm/e', region: 'a', place: '2. Barracks', ids: ['x'], hidden: [] }, two = { key: 'm/e', region: 'b', place: '3. Cellar', ids: ['y', 'z'], hidden: [] };
  assert.equal(P.waitLine([one]), '1 waits unseen in 2. Barracks. It joins when you show that room');
  assert.equal(P.waitLine([one, two]), '3 wait unseen in 2. Barracks, 2 in 3. Cellar. They join when you show those rooms');
  assert.deepEqual(P.showSteps(one), [{ type: 'revealRegion', region: 'a', revealed: true }], 'a creature not hidden needs only the room');
});

test('KT54 (#2093): the foes\' card and the heroes\' card under it do not share a button name: "Bring the 6 foes in" / "Bring Sanator and Jed in"', async () => {
  const six = { key: 'out/hall', region: 'hall', place: '4. Great hall', shown: true, ids: ['a', 'b', 'c', 'd', 'e', 'f'], hidden: [] };
  assert.equal(P.bringWords(six), 'Bring the 6 foes in');
  assert.equal(P.bringWords({ ...six, ids: ['a'] }), 'Bring the foe in');
  const { joinWords } = await import(pathToFileURL(join(tmp, 'spawnfind.js')));
  const app = readFileSync(join(here, '../app.js'), 'utf8');
  assert.ok(app.includes("$('join-yes').textContent = `Bring ${w.who} in`"), 'the heroes\' button names them, however many');
  const heroes = `Bring ${joinWords(['Sanator', 'Jed']).who} in`;
  assert.equal(heroes, 'Bring Sanator and Jed in');
  assert.notEqual(heroes, P.bringWords(six));
  assert.ok(!/Bring them in/.test(readFileSync(join(here, '../adventurepanel.js'), 'utf8').replace(/^\s*\/\/.*$/gm, '')), 'no button of the desk\'s card says only "Bring them in"');
});

// ---------- #2055: every row says where (docs/specs/adventure-places.md, Decision 4) ----------
test('whereLine: a room, a cell in no room, a scene that hands it over, no place, a room gone; the `found` words follow', () => {
  assert.equal(P.whereLine({ name: 'Cellar', levelName: 'Cellar level' }, {}), 'Cellar \u00b7 Cellar level');
  assert.equal(P.whereLine({ name: 'Cellar', levelName: 'Cellar level' }, { found: 'Under the ladder.' }), 'Cellar \u00b7 Cellar level \u00b7 Under the ladder.');
  assert.equal(P.whereLine({ scene: 'At the mill gate' }, {}), 'In the scene: At the mill gate');
  assert.equal(P.whereLine(null, {}), 'No place given');
  assert.equal(P.whereLine(null, { found: 'Oswin has it.' }), 'No place given \u00b7 Oswin has it.');
  assert.equal(P.whereLine({ gone: true }, {}), 'Its room is not on the map now');
});

test('rowPlaces on the example: a room, a cell in a room and in none, a scene\'s handout, a room gone, a map not in play', () => {
  const s = game(), rec = s.campaign.modules['flooded-mill'];
  const line = (map, k, st = s) => { const w = P.rowPlaces(st, 'flooded-mill', map, rec).get(k); return w && { ...w, line: P.whereLine(w.place, P.itemsOf(map, rec, k.split('/')[0]).find((x) => x.id === k.split('/')[1])) }; };
  const ledger = line(mod, 'handouts/ledger'), cellar = s.map.regions.find((r) => r.id === 'cellar'), level = s.map.levels.find((l) => l.id === cellar.level);
  assert.match(ledger.line, new RegExp(`^${cellar.name} \u00b7 ${level.name} \u00b7 Wedged under the cellar ladder`));
  assert.deepEqual([ledger.spot.map, ledger.spot.level, ledger.spot.hexes], ['mill', cellar.level, cellar.hexes], 'the room is lit');
  assert.ok(cellar.hexes.includes(`${ledger.spot.q},${ledger.spot.r}`), 'the view goes to a cell of the room');
  for (const k of ['notes/n-cellar', 'encounters/cellar-rats', 'encounters/loft-goblins', 'scenes/gate']) assert.ok(line(mod, k).spot, `${k} is placed`);
  // a cell in a room: the room's name, the one cell lit
  const [q, r] = cellar.hexes[0].split(',').map(Number), edited = structuredClone(mod);
  edited.data.handouts[0].at = { map: 'mill', level: cellar.level, q, r };
  const inRoom = line(edited, 'handouts/ledger');
  assert.match(inRoom.line, new RegExp(`^${cellar.name} \u00b7 ${level.name}`));
  assert.deepEqual(inRoom.spot.hexes, [`${q},${r}`]);
  // a cell in none
  const taken = new Set(s.map.regions.filter((x) => x.level === level.id).flatMap((x) => x.hexes));
  const free = Object.keys(level.tiles).find((k) => !taken.has(k)) ?? '40,40', [fq, fr] = free.split(',').map(Number);
  edited.data.handouts[0].at = { map: 'mill', level: level.id, q: fq, r: fr };
  assert.match(line(edited, 'handouts/ledger').line, new RegExp(`^A spot outside any room \u00b7 ${level.name}`));
  // handed over in a scene
  delete edited.data.handouts[0].at; delete edited.data.handouts[0].found;
  edited.data.scenes[0].handouts = ['ledger'];
  const inScene = line(edited, 'handouts/ledger');
  assert.equal(inScene.line, 'In the scene: At the mill gate');
  assert.ok(inScene.spot, 'the scene is placed, so the row can show it');
  delete edited.data.scenes[0].at;
  assert.deepEqual(line(edited, 'handouts/ledger').spot, null, 'a scene away from the map shows nothing');
  delete edited.data.scenes[0].handouts;
  assert.equal(line(edited, 'handouts/ledger').line, 'No place given');
  // the live map lost the room
  const gone = structuredClone(s);
  gone.map.regions = gone.map.regions.filter((x) => x.id !== 'cellar');
  const lost = line(mod, 'handouts/ledger', gone);
  assert.match(lost.line, /^Its room is not on the map now/);
  assert.equal(lost.spot, null);
  // a map that is not in play is read from the module
  const away = structuredClone(gone);
  away.map.from = 'elsewhere/x';
  assert.equal(line(mod, 'handouts/ledger', away).spot.map, 'mill');
});

test('a handout the box makes holds the title, the text, the picture and where it is from: nothing of its place or how it is found', () => {
  const s = game(), ledger = P.itemsOf(mod, s.campaign.modules['flooded-mill'], 'handouts')[0];
  assert.ok(ledger.at && ledger.found);
  assert.deepEqual(Object.keys(P.handoutSteps('flooded-mill', { ...ledger, asset: 'a-1' }, s.handouts, null).make.handout).sort(), ['asset', 'from', 'text', 'title']);
});

// ---------- #2022 (docs/specs/adventure-places.md, P3): the Places part ----------
const { byPlace } = await import(pathToFileURL(join(tmp, 'shared/adventure.js')));
const placesOf = (s, m = mod) => { const rec = s.campaign.modules['flooded-mill']; return P.placeRows(byPlace(m, rec, P.placeOpts(s, 'flooded-mill', rec)), s, 'flooded-mill', rec); };
const heads = (rows) => rows.map((r) => [r.name, r.stand, r.done, r.next]);

test('Places: the headings come in the route (the map\'s room order), numbered, each folded to one line that says how it stands and what it holds', () => {
  const s = game(), rows = placesOf(s);
  assert.deepEqual(rows.map((r) => r.key), ['mill/yard', 'mill/cellar', 'mill/loft']);
  assert.deepEqual(rows.map((r) => r.n), [1, 2, 3]);
  const [yard, cellar, loft] = rows;
  assert.equal(yard.stand, 'here', 'the party begins in the yard');
  assert.equal(cellar.line, 'Cellar \u00b7 ahead \u00b7 1 note, 1 fight, 1 handout', '#2073: the box numbers no room');
  assert.equal(loft.line, 'Grain loft \u00b7 ahead \u00b7 1 note, 1 fight, 1 scene');
  assert.ok(cellar.next && !loft.next, 'the first place ahead is Next');
  assert.ok(yard.done, 'the gate scene was opened at Begin: the yard is ticked');
  // #2073: a number is the author's alone, so no unnumbered room can double one ("1. Outside the gate" beside "1. Gate passage"
  const numbered = structuredClone(s); numbered.map.regions.find((r) => r.id === 'cellar').name = '9. The cellar'; numbered.map.regions.find((r) => r.id === 'loft').name = 'R2 Loft';
  assert.deepEqual(placesOf(numbered).map((r) => r.line.split(' \u00b7 ')[0]), ['Mill yard', '9. The cellar', 'R2 Loft']);
  // with a route the order follows it, and the rooms it leaves out come after in the map's order
  const routed = structuredClone(mod); routed.data.route = [{ map: 'mill', region: 'loft' }];
  assert.deepEqual(placesOf(s, routed).map((r) => r.key), ['mill/loft', 'mill/yard', 'mill/cellar']);
});

test('Places through a walk: yard, cellar, loft; a fight done, a handout shown, a scene opened', () => {
  let s = game();
  const rec = () => s.campaign.modules['flooded-mill'];
  withParty(s, 'cellar');
  let rows = placesOf(s);
  assert.deepEqual(heads(rows), [['Mill yard', 'behind', true, false], ['Cellar', 'here', false, false], ['Grain loft', 'ahead', false, true]], 'the yard is shown and left: behind; the cellar is here; the loft is next');
  s.map.regions.find((r) => r.id === 'yard').revealed = false;
  assert.equal(placesOf(s)[0].stand, 'ahead', 'a room not shown to the players is ahead');
  s.map.regions.find((r) => r.id === 'yard').revealed = true;
  s.map.regions.find((r) => r.id === 'cellar').revealed = true;
  // the ledger shown to the table, the rats done: the cellar is ticked once the party has gone on
  s = send(s, P.handoutSteps('flooded-mill', P.itemsOf(mod, rec(), 'handouts')[0], s.handouts, null).make);
  assert.equal(P.standing(s, 'flooded-mill', byPlace(mod, rec(), P.placeOpts(s, 'flooded-mill', rec()))[1]).used, 0, 'made, not shown: not used');
  s = send(s, { type: 'showHandout', handout: s.handouts[0].id, to: 'all' });
  P.encounterState(s, 'flooded-mill', 'cellar-rats').ids.forEach((id) => { s.entities[id].dead = true; });
  withParty(s, 'loft');
  rows = placesOf(s);
  assert.deepEqual(heads(rows), [['Mill yard', 'behind', true, false], ['Cellar', 'behind', true, false], ['Grain loft', 'here', false, false]]);
  // a scene opened makes its place used: the gate scene's id is in the record's `opened`
  assert.ok(P.itemUsed(s, 'flooded-mill', rec(), { section: 'scenes', id: 'gate' }));
  assert.ok(!P.itemUsed(s, 'flooded-mill', { ...rec(), opened: [] }, { section: 'scenes', id: 'gate' }));
  assert.ok(!P.itemUsed(s, 'flooded-mill', rec(), { section: 'notes', id: 'n-cellar' }), 'a note is never used');
});

test('Places of a module with no places at all: one heading, No place given, and the parts by kind as before', () => {
  const s = game(), bare = structuredClone(mod);
  bare.data.notes = []; bare.data.encounters = [];
  for (const h of bare.data.handouts) { delete h.at; delete h.found; }
  for (const sc of bare.data.scenes) delete sc.at;
  bare.data.start = { ...bare.data.start, scene: undefined };
  const rows = placesOf(s, bare);
  assert.deepEqual(rows.map((r) => [r.kind, r.name, r.n, r.stand, r.line]), [['none', 'No place given', null, null, 'No place given \u00b7 2 scenes, 1 handout']]);
  assert.ok(P.PART_ORDER.includes('handouts') && P.PART_ORDER.includes('scenes'), 'the parts by kind stay');
});

test('on arrival: the card names what is found in the room the party walked into and is not used yet; a fight of the room is entering\'s, under the same place', () => {
  let s = game();
  const rec = () => s.campaign.modules['flooded-mill'], mods = () => [{ alias: 'flooded-mill', mod, rec: rec() }];
  assert.deepEqual(P.arrivals(s, mods()), [], 'in the yard: the gate scene is opened already');
  withParty(s, 'cellar');
  const a = P.arrivals(s, mods());
  assert.deepEqual(a.map((x) => [x.key, x.place, x.placeKey, x.found.map((f) => [f.section, f.id, f.title])]), [['flooded-mill/at/cellar', 'Cellar', 'flooded-mill/cellar', [['handouts', 'ledger', P.itemsOf(mod, rec(), 'handouts')[0].title]]]]);
  const fight = P.entering(s, mods());
  assert.equal(fight[0].placeKey, 'flooded-mill/cellar', 'the staged rats are the same place: one card');
  const step = P.askStep(new Set(), [...fight, ...a]);
  assert.equal(step.show.length, 2);
  assert.deepEqual(P.askStep(step.asked, [...fight, ...a]).show, [], 'asked once for the entry');
  assert.deepEqual(P.askStep(new Set(), a, { fight: true }).show, [], 'never while a fight is on');
  s = send(s, P.handoutSteps('flooded-mill', P.itemsOf(mod, rec(), 'handouts')[0], s.handouts, null).make);
  s = send(s, { type: 'showHandout', handout: s.handouts[0].id, to: 'all' });
  assert.deepEqual(P.arrivals(s, mods()), [], 'shown: nothing is left to name');
});

// ---------- #2022, after review: the page itself, in a page thin enough to draw the panel and its card in ----------
// `innerHTML` is kept as the text written; the focus is what `hold` puts in the box; `tap` is a tap on a button of the card.
function panelPage(t, { solo = false, game: s = game(), module = mod } = {}) {
  const el = () => ({ innerHTML: '', hidden: false, dataset: {}, listeners: {}, offsetHeight: 0, style: { setProperty() {} }, setAttribute() {}, appendChild() {}, addEventListener(type, f) { this.listeners[type] = f; }, querySelector: () => null, querySelectorAll: () => [], contains: () => false, closest: () => null, getClientRects: () => [] });
  const mount = el(), made = [], doc = { activeElement: null, body: el(), createElement: () => { const x = el(); made.push(x); return x; }, getElementById: () => null };
  const had = globalThis.document;
  globalThis.document = doc;
  t.after(() => { globalThis.document = had; });
  mount.contains = (x) => !!x;
  const page = { mount, s, sent: [] };
  const AP = P.initAdventurePanel({ mount, state: () => page.s, isDM: () => true, act: (a) => { page.sent.push(a); page.s = send(page.s, a); }, transport: () => ({ solo }), monsters: () => CONTENT.monsters, aim: () => { page.aimed = (page.aimed ?? 0) + 1; } });
  AP.copies.set('flooded-mill', { hash, manifest: module.manifest, data: module.data });
  page.AP = AP;
  page.sync = () => AP.sync(page.s);
  page.card = () => (made[0].hidden ? '' : made[0].innerHTML);
  page.hold = (tagName, type) => { doc.activeElement = { tagName, type }; };
  page.tap = (what, row) => made[0].listeners.click({ target: { closest: () => ({ dataset: { do: what }, closest: () => ({ dataset: row }) }) } });
  page.headed = (region) => new RegExp(`<li class="(ap-place[^"]*)" data-place="mill/${region}"`).exec(mount.innerHTML)?.[1] ?? null;
  page.sync();
  return page;
}

test('the box is redrawn while the "Marks on the map" switch holds the focus; a text being typed is left alone', (t) => {
  const page = panelPage(t);
  assert.match(page.headed('yard'), /ap-here/);
  page.hold('INPUT', 'checkbox');
  withParty(page.s, 'cellar');
  page.sync();
  assert.match(page.headed('cellar'), /ap-here/, 'the party has moved and the box says so');
  page.hold('INPUT', 'text');
  withParty(page.s, 'loft');
  page.sync();
  assert.match(page.headed('cellar'), /ap-here/, 'not redrawn under a typing hand');
});

test('solo, a made handout is used: it leaves the arrival card, its button goes, and its place ticks; at a table it waits to be shown', (t) => {
  for (const solo of [true, false]) {
    const page = panelPage(t, { solo });
    P.encounterState(page.s, 'flooded-mill', 'cellar-rats').ids.forEach((id) => { page.s.entities[id].dead = true; });
    withParty(page.s, 'cellar');
    page.sync();
    assert.match(page.card(), /Found here/);
    assert.match(page.mount.innerHTML, /data-do="handout"|class="ap-to"/);
    page.tap('handout', { k: 'handouts/ledger', alias: 'flooded-mill' });
    if (!solo) page.tap('handout', { k: 'handouts/ledger', alias: 'flooded-mill' });
    assert.equal(page.s.handouts.length, 1, 'the handout is made');
    page.sync();
    withParty(page.s, 'loft');
    page.sync();
    withParty(page.s, 'cellar');
    page.sync();
    if (solo) {
      assert.doesNotMatch(page.card(), /Found here/, 'not on the card at the next entry');
      assert.doesNotMatch(page.mount.innerHTML, /data-do="handout"/, 'no button that does nothing');
      assert.match(page.headed('cellar'), /ap-done/);
    } else {
      assert.match(page.card(), /Found here/);
      assert.doesNotMatch(page.headed('cellar'), /ap-done/);
    }
  }
  const s = send(game(), P.handoutSteps('flooded-mill', P.itemsOf(mod, game().campaign.modules['flooded-mill'], 'handouts')[0], [], null).make);
  withParty(s, 'cellar');
  const rec = s.campaign.modules['flooded-mill'];
  const words = (solo) => P.marksFor(byPlace(mod, rec, P.placeOpts(s, 'flooded-mill', rec)), s, { alias: 'flooded-mill', mod, rec, solo }).find((m) => m.key === 'mill/cellar').words;
  assert.match(words(true), /\(made\)/);
  assert.match(words(false), /\(not shown\)/);
});

test('two fights staged in one room: the card names both and starts one fight with both', (t) => {
  const both = structuredClone(mod), gobs = both.data.encounters.find((e) => e.id === 'loft-goblins');
  gobs.region = 'cellar';
  for (const c of gobs.creatures) delete c.at?.region;
  let s = send(game(), fillStage(game(), { 'flooded-mill': mod }, { type: 'stage', encounter: 'flooded-mill/loft-goblins' }));
  const page = panelPage(t, { game: s, module: both });
  withParty(page.s, 'cellar');
  page.sync();
  const [rats, goblins] = ['cellar-rats', 'loft-goblins'].map((id) => both.data.encounters.find((e) => e.id === id).name);
  assert.ok(page.card().includes(`${rats} and ${goblins} are staged here.`), page.card());
  const ids = ['cellar-rats', 'loft-goblins'].flatMap((id) => P.encounterState(page.s, 'flooded-mill', id).ids);
  // #2078: the card says first that starting shows the hidden ones (the staged creatures are hidden); the step names both encounters and their room, so the engine takes their creatures and that room's, never the next room's.
  page.tap('ask-fight', {});
  assert.deepEqual(page.sent, [], 'nothing is sent before the DM answers');
  assert.match(page.card(), /Starting shows the \d+ hidden ones( and the rooms? [^<]+)? to the players\./, 'and (#2093) the rooms not yet shown that it shows');
  assert.match(page.card(), /data-do="ask-go"[^>]*>Start the fight<[\s\S]*data-do="ask-back"[^>]*>Not yet</);
  page.tap('ask-back', {});
  assert.ok(page.card().includes(`${rats} and ${goblins} are staged here.`), 'Not yet brings the card back');
  page.tap('ask-fight', {});
  const staged = ['cellar-rats', 'loft-goblins'].map((id) => ({ key: `flooded-mill/${id}`, rooms: ['cellar'], ids: P.encounterState(page.s, 'flooded-mill', id).ids, who: Object.values(page.s.entities).filter((e) => e.kind === 'pc').map((e) => e.id) }));
  const want = P.stagedFight(page.s, staged).step;
  page.tap('ask-go', {});
  assert.deepEqual(page.sent, [want]);
  assert.deepEqual(want.encounters, ['flooded-mill/cellar-rats', 'flooded-mill/loft-goblins']);
  assert.deepEqual(want.rooms, ['cellar']);
  assert.ok(!('hidden' in want), 'no choice to keep them hidden: starting shows them');
  assert.ok(page.s.encounter, 'the engine took the step');
  for (const o of page.s.encounter.order) { const e = page.s.entities[o.id]; assert.ok(e.side === 'party' || want.encounters.includes(e.enc), `${e.name} is of the two`); }
});

test('#2078: Start the fight on a staged encounter takes its room only: a staged creature of the next room stays out, and the card does not offer it after', () => {
  let s = game();
  const rats = P.encounterState(s, 'flooded-mill', 'cellar-rats').ids;
  assert.ok(rats.length, 'the rats are staged at the start');
  const e = P.itemsOf(mod, s.campaign.modules['flooded-mill'], 'encounters').find((x) => x.id === 'cellar-rats');
  const rooms = P.encounterRooms(s, e);
  assert.ok(rooms.length, 'the module says where the rats are');
  // A foe of another room, shown to the party and standing near the rats: the plain step pulls it in, the staged one does not.
  withParty(s, rooms[0]);
  const near = s.entities[rats[0]].pos, other = s.map.regions.find((r) => !rooms.includes(r.id) && r.hexes?.length);
  assert.ok(other, 'the map has another room');
  const spot = other.hexes.map((h) => h.split(',').map(Number)).map(([q, r]) => ({ q, r })).find((h) => P.fightPlan(s, rats) && Math.abs(h.q - near.q) + Math.abs(h.r - near.r) <= 8 && !Object.values(s.entities).some((x) => x.pos && x.pos.q === h.q && x.pos.r === h.r));
  if (!spot) return;                                    // no cell of another room near enough on this map: the rules test (packages/rules/test/encounter-start.test.js) holds the case
  other.revealed = true;
  s = send(s, { type: 'spawn', monster: 'goblin-warrior', at: spot, name: 'Yard guard' });
  const guard = Object.values(s.entities).find((x) => x.name === 'Yard guard');
  const plan = P.fightPlan(s, rats, Object.values(s.entities).filter((x) => x.kind === 'pc').map((x) => x.id));
  const plain = structuredClone(s);
  assert.ok(apply(plain, P.fightStep(plan), DM).ok);
  const step = P.fightStep(plan, [{ key: 'flooded-mill/cellar-rats', rooms }]);
  const r = apply(s, step, DM);
  assert.ok(r.ok, r.error);
  assert.ok(!s.encounter.order.some((o) => o.id === guard.id), 'the next room\'s foe is not in the fight');
  assert.ok(s.encounter.apart.includes(guard.id));
  assert.ok(!P.foesOut(s).some((g) => g.ids.includes(guard.id)), 'and the card does not offer it');
  if (plain.encounter.arena[`${guard.pos.q},${guard.pos.r}`]) assert.ok(plain.encounter.order.some((o) => o.id === guard.id), 'where the plain call would have taken it');
});

// ---------- Call for initiative beside a staged encounter (#2463) ----------
// The goblins staged in the loft, not shown to the players; the party in the yard under it. `spot` is ground beside the party.
function beside() {
  let s = game();
  s = send(s, fillStage(s, { 'flooded-mill': mod }, { type: 'stage', encounter: 'flooded-mill/loft-goblins' }));
  const gobs = P.encounterState(s, 'flooded-mill', 'loft-goblins').ids, hero = Object.values(s.entities).find((e) => e.kind === 'pc' && e.side === 'party');
  const mods = [{ alias: 'flooded-mill', mod, rec: s.campaign.modules['flooded-mill'] }];
  return { s, gobs, mods, spot: { q: hero.pos.q + 3, r: hero.pos.r + 1 } };       // between the party and the loft: all of them within the call's arena
}
const inYard = (s, id) => { const taken = new Set(Object.values(s.entities).filter((e) => e.pos).map((e) => `${e.pos.q},${e.pos.r}`)); s.entities[id].pos = { ...regionCells(s, 'yard').find((c) => !taken.has(`${c.q},${c.r}`)) }; };
const name = mod.data.encounters.find((e) => e.id === 'loft-goblins').name;

test('#2463: a call beside a staged encounter the players have not been shown asks, naming it and how many would be left out; the staged start takes them', () => {
  const { s, gobs, mods, spot } = beside();
  const ask = P.callAsk(s, mods, spot);
  assert.ok(ask, 'asked');
  assert.equal(ask.n, gobs.length);
  assert.ok(ask.words.startsWith(`${name}: ${gobs.length} foes would be left out, where the players have not been shown. Starting that fight shows `), ask.words);
  assert.deepEqual(ask.fights.map((f) => f.key), ['flooded-mill/loft-goblins'], 'the rats down in the cellar are shown to nobody either, but are not of this fight');
  assert.deepEqual(ask.step, P.stagedFight(s, ask.fights).step, 'the staged card\'s own start');
  const plain = send(structuredClone(s), { type: 'startEncounter', center: spot });
  assert.equal(gobs.filter((id) => !plain.encounter.order.some((o) => o.id === id)).length, ask.n, 'the count is what the call does leave out');
  const staged = send(structuredClone(s), ask.step);
  assert.ok(gobs.every((id) => staged.encounter.order.some((o) => o.id === id)), 'and the offered start takes them all');
});

test('#2463: one in the open is taken by the call and is not counted', () => {
  const { s, gobs, mods, spot } = beside();
  inYard(s, gobs[0]);
  const ask = P.callAsk(s, mods, spot);
  assert.equal(ask.n, gobs.length - 1);
  const plain = send(structuredClone(s), { type: 'startEncounter', center: spot });
  assert.deepEqual(gobs.filter((id) => plain.encounter.order.some((o) => o.id === id)), [gobs[0]]);
});

test('#2463: no question where nothing staged would be left out, none about an encounter far off, none in a fight', () => {
  const { s, gobs, mods, spot } = beside();
  assert.equal(P.callAsk(s, mods, { q: spot.q + 40, r: spot.r }), null, 'far off');
  assert.equal(P.callAsk(s, [], spot), null, 'no module');
  const shown = structuredClone(s);
  shown.map.regions.find((r) => r.id === 'loft').revealed = true;
  assert.equal(P.callAsk(shown, mods, spot), null, 'the room shown: the call takes the hidden ones itself');
  // Not hidden, and no foe the party can know of: the call puts them in the order unseen (#1749).
  const open = structuredClone(s);
  for (const id of gobs) open.entities[id].hidden = false;
  assert.equal(P.callAsk(open, mods, spot), null);
  const dead = structuredClone(s);
  for (const id of gobs) dead.entities[id].dead = true;
  assert.equal(P.callAsk(dead, mods, spot), null, 'none living');
  assert.equal(P.callAsk(send(structuredClone(s), { type: 'startEncounter', center: spot }), mods, spot), null, 'a fight is on');
});

test('#2463: the card asks once, with three answers; each does what it says', (t) => {
  const { s, spot } = beside();
  const page = panelPage(t, { game: s });
  assert.equal(page.AP.askCall({ q: spot.q + 40, r: spot.r }), false, 'far off: the call goes as it is');
  assert.equal(page.AP.askCall(spot), true);
  assert.match(page.card(), /would be left out[\s\S]*data-do="call-go"[^>]*>Start that fight<[\s\S]*data-do="call-without"[^>]*>Start without them<[\s\S]*data-do="call-back"[^>]*>Back</);
  assert.deepEqual(page.sent, [], 'nothing is sent before the DM answers');
  page.tap('call-back', {});
  assert.equal(page.aimed, 1, 'Back: the tap on the map is armed again');
  assert.doesNotMatch(page.card(), /would be left out/);
  assert.deepEqual(page.sent, []);
  page.AP.askCall(spot);
  const want = P.callAsk(page.s, [{ alias: 'flooded-mill', mod, rec: page.s.campaign.modules['flooded-mill'] }], spot).step;
  page.tap('call-go', {});
  assert.deepEqual(page.sent, [want]);
  page.sync();
  assert.doesNotMatch(page.card(), /would be left out/, 'the card goes with the fight');
  const other = panelPage(t, { game: beside().s });
  other.AP.askCall(spot);
  other.tap('call-without', {});
  assert.deepEqual(other.sent, [{ type: 'startEncounter', center: spot }]);
});

test('a retired module has no marks on the map', () => {
  const s = game(), rec = s.campaign.modules['flooded-mill'];
  const marks = (r) => P.marksFor(byPlace(mod, r, P.placeOpts(s, 'flooded-mill', r)), s, { alias: 'flooded-mill', mod, rec: r });
  assert.ok(marks(rec).length);
  assert.deepEqual(marks({ ...rec, status: 'retired' }), []);
});

test('#2073: a split party is here in every room a hero stands in, one that holds nothing of the module too', (t) => {
  const bare = structuredClone(mod);
  bare.data.notes = bare.data.notes.filter((n) => n.at?.region !== 'loft');
  bare.data.encounters = bare.data.encounters.filter((e) => e.region !== 'loft');
  bare.data.scenes = bare.data.scenes.filter((x) => x.at?.region !== 'loft');       // the ending (#2112)
  const page = panelPage(t, { module: bare });
  assert.equal(page.headed('loft'), null, 'nothing of the module is in the loft, and nobody: not listed');
  withParty(page.s, 'cellar');
  const [hero] = Object.values(page.s.entities).filter((e) => e.kind === 'pc' && e.side === 'party');
  const loft = page.s.map.regions.find((r) => r.id === 'loft'), [q, r] = loft.hexes[0].split(',').map(Number);
  hero.pos = { q, r, z: page.s.map.levels.find((l) => l.id === loft.level).z };
  page.sync();
  assert.match(page.headed('cellar'), /ap-here/);
  assert.match(page.headed('loft'), /ap-here/);
  assert.match(page.mount.innerHTML, /<span class="ap-pl">Grain loft \u00b7 here<\/span>/);
  assert.match(page.mount.innerHTML, /Nothing of the module is here/);
  const rec = page.s.campaign.modules['flooded-mill'];
  assert.deepEqual(P.listedPlaces(page.s, 'flooded-mill', bare, rec).map((p) => [p.key, p.items.length > 0]), [['mill/yard', true], ['mill/cellar', true], ['mill/loft', false]], 'in its place in the route');
  assert.ok(!page.AP.marks().some((m) => m.key === 'mill/loft'), 'no mark for a room that holds nothing');
});

test('#2073: once an encounter is staged its line no longer says when it will be', (t) => {
  const page = panelPage(t);
  const [hero] = Object.values(page.s.entities).filter((e) => e.kind === 'pc' && e.side === 'party');
  const loft = page.s.map.regions.find((r) => r.id === 'loft'), [q, r] = loft.hexes[0].split(',').map(Number);
  const yard = { ...hero.pos }, up = { q, r, z: page.s.map.levels.find((l) => l.id === loft.level).z };
  const go = (pos) => { Object.values(page.s.entities).find((e) => e.id === hero.id).pos = { ...pos }; page.sync(); };
  go(up);       // one hero in the loft: its heading is open
  assert.match(page.mount.innerHTML, /XP \u00b7 staged when/);
  go(yard);       // the loft is small: the goblins need all of it
  page.s = send(page.s, fillStage(page.s, { 'flooded-mill': mod }, { type: 'stage', encounter: 'flooded-mill/loft-goblins' }));
  go(up);
  assert.match(page.mount.innerHTML, /ap-staged">staged</);
  assert.doesNotMatch(page.mount.innerHTML, /XP \u00b7 staged/);
});

test('#2073: the map is given no mark of a level two steps from the heroes', (t) => {
  const page = panelPage(t);
  assert.deepEqual(page.AP.marks().map((m) => m.key), ['mill/yard', 'mill/cellar', 'mill/loft']);
  const cellar = page.s.map.levels.find((l) => l.id === 'cellar');
  page.s.map.levels.push({ id: 'between', name: 'Between', z: cellar.z + 5, tiles: {} });
  page.sync();
  assert.deepEqual(page.AP.marks().map((m) => m.key), ['mill/yard', 'mill/loft']);
});

test('KT53 (#2078): a staged fight takes the party on its rooms\' levels: a hero on another level close above is left for the desk to offer', () => {
  const s = game();
  const rats = P.encounterState(s, 'flooded-mill', 'cellar-rats').ids;
  const e = P.itemsOf(mod, s.campaign.modules['flooded-mill'], 'encounters').find((x) => x.id === 'cellar-rats');
  const rooms = P.encounterRooms(s, e), levels = P.stagedLevels(s, rooms, rats);
  const below = s.entities[rats[0]].pos, lvOf = (p) => s.map.levels.find((l) => l.id === levels[0]);
  assert.ok(levels.length && lvOf(), 'the rats\' room has a level');
  const pcs = withParty(s, rooms[0]);
  // One hero up on another level, straight above the rats where there is ground: near by distance, but not on the fight's level.
  const other = s.map.levels.find((l) => !levels.includes(l.id) && l.tiles[`${below.q},${below.r}`]);
  assert.ok(other, 'the mill has ground above the cellar');
  {
    pcs[0].pos = { q: below.q, r: below.r, z: other.z };
    const plan = P.fightPlan(s, rats, [], { levels, rooms });
    assert.ok(plan, 'a fight with the others');
    assert.ok(!plan.party.includes(pcs[0].id), 'the hero above is not taken');
    assert.ok(P.fightPlan(s, rats).party.includes(pcs[0].id), 'where the plain plan would take it');
  }
  assert.equal(P.askWords(1), 'Starting shows the hidden one to the players.');
  assert.equal(P.askWords(6), 'Starting shows the 6 hidden ones to the players.');
  assert.deepEqual(P.hiddenOf(s, rats), rats.filter((id) => s.entities[id].hidden));
});

test('#2093 (review): the card names the rooms a staged start will show, with or without hidden ones; nothing new to show, no question', () => {
  const s = game();
  const rats = P.encounterState(s, 'flooded-mill', 'cellar-rats').ids;
  const e = P.itemsOf(mod, s.campaign.modules['flooded-mill'], 'encounters').find((x) => x.id === 'cellar-rats');
  const rooms = P.encounterRooms(s, e);
  withParty(s, rooms[0]);
  const f = [{ key: 'flooded-mill/cellar-rats', rooms, ids: rats }];
  const sf = s.entities[rats[0]].pos && s.map.regions.find((r) => r.id === rooms[0]), name = String(sf.name || sf.id);
  sf.revealed = false;
  rats.forEach((id) => { delete s.entities[id].hidden; });
  assert.deepEqual(P.roomsShown(s, rats, P.stagedFight(s, f).plan), [name]);
  const inRoom = P.shownOf(s, rats, P.stagedFight(s, f).plan).length;
  assert.ok(inRoom > 0, 'the rats stand in the room not shown');
  assert.equal(P.startAsk(s, f), `Starting shows the ${inRoom === 1 ? 'hidden one' : `${inRoom} hidden ones`} and the room ${name} to the players.`, 'no hidden one, but a room is shown with the rats in it: the card counts them (#2102, 2) and names the room');
  s.entities[rats[0]].hidden = true;
  // Every creature the start shows is counted (#2102, 2): the hidden one and the others in the room not shown, all shown when the fight starts.
  const shown = P.shownOf(s, rats, P.stagedFight(s, f).plan);
  assert.deepEqual([...shown].sort(), [...rats].filter((id) => !s.entities[id].dead).sort(), 'every rat: one hidden, the rest in the room not shown');
  assert.equal(P.startAsk(s, f), `Starting shows ${shown.length === 1 ? 'the hidden one' : `the ${shown.length} hidden ones`} and the room ${name} to the players.`);
  assert.equal(P.askWords(6, ['4. Great hall', '4a. Gallery']), 'Starting shows the 6 hidden ones and the rooms 4. Great hall and 4a. Gallery to the players.');
  sf.revealed = true;
  assert.equal(P.startAsk(s, f), 'Starting shows the hidden one to the players.', 'the room shown, only the hidden one is new');
  delete s.entities[rats[0]].hidden;
  assert.equal(P.startAsk(s, f), '', 'nothing new to show: no question');
});

// #2248: after Open the DM's card offers the next step, Read aloud and ending the scene; a scene with no text offers nothing new.
// the steps of Open go one at a time (the panel's own queue): time for them all to land.
const landed = () => new Promise((r) => setTimeout(r, 600));
test('#2248: after Open on the arrival card, the card offers Read aloud and ending the scene; nothing is said until Read aloud', async (t) => {
  const quiet = structuredClone(mod), sc = quiet.data.scenes.find((x) => x.id === 'ending');
  sc.readAloud = 'The wheel is still. Water laps at the door.';
  for (const text of [sc.readAloud, '']) {
    const copy = structuredClone(quiet);
    copy.data.scenes.find((x) => x.id === 'ending').readAloud = text;
    const page = panelPage(t, { module: copy });
    page.s = send(page.s, { type: 'endScene' });       // the gate's scene, on at the start
    page.sync();
    withParty(page.s, 'loft');
    page.sync();
    page.tap('ask-open', { k: `scenes/${sc.id}`, alias: 'flooded-mill' });
    await landed();
    assert.equal(page.s.scene?.from, `flooded-mill/${sc.id}`, 'the scene is open');
    assert.ok(!page.sent.some((a) => a.type === 'say'), 'Open reads nothing');
    page.sync();
    if (!text) { assert.doesNotMatch(page.card(), /after-|Scene open/, 'no text, nothing new'); continue; }
    assert.match(page.card(), /Scene open: [\s\S]*data-do="after-aloud"[^>]*>Read aloud<[\s\S]*>End the scene<[\s\S]*>Not now</);
  }
});

test('#2248: Read aloud on the card says the scene\'s own text; ending takes a second tap; Not now and a scene ended elsewhere take the card away', async (t) => {
  const copy = structuredClone(mod), sc = copy.data.scenes.find((x) => x.id === 'ending');
  sc.readAloud = 'The wheel is still. Water laps at the door.';
  const open = async () => {
    const page = panelPage(t, { module: copy });
    page.s = send(page.s, { type: 'endScene' });       // the gate's scene, on at the start
    page.sync();
    withParty(page.s, 'loft');
    page.sync();
    page.tap('ask-open', { k: `scenes/${sc.id}`, alias: 'flooded-mill' });
    await landed();
    page.sync();
    page.sent.length = 0;
    return page;
  };
  let page = await open();
  page.tap('after-aloud', {});
  assert.deepEqual(page.sent, P.sayActions(sc.readAloud));
  assert.doesNotMatch(page.card(), /after-aloud/, 'read once');
  assert.match(page.card(), /End the scene<[\s\S]*Keep it open</);
  page.tap('after-end', {});
  assert.equal(page.sent.length, 1, 'the first tap only arms it');
  assert.match(page.card(), /Tap again to end it/);
  page.tap('after-end', {});
  assert.equal(page.sent.at(-1).type, 'endScene');
  assert.equal(page.s.scene, null);
  page.sync();
  assert.doesNotMatch(page.card(), /Scene open/);
  page = await open();
  page.tap('after-no', {});
  assert.doesNotMatch(page.card(), /Scene open/);
  assert.deepEqual(page.sent, []);
  page = await open();
  page.s = send(page.s, { type: 'endScene' });
  page.sync();
  assert.doesNotMatch(page.card(), /Scene open/);
});

test('#2248: the scene card gives way when the party walks into something new: the staged fight is not hidden behind it', async (t) => {
  const page = panelPage(t);
  page.s = send(page.s, { type: 'endScene' });
  page.sync();
  withParty(page.s, 'loft');
  page.sync();
  page.tap('ask-open', { k: 'scenes/ending', alias: 'flooded-mill' });
  await landed();
  page.sync();
  assert.match(page.card(), /Scene open/);
  withParty(page.s, 'cellar');
  page.sync();
  assert.match(page.card(), /The party is in Cellar\./);
  assert.doesNotMatch(page.card(), /Scene open/);
});

test('#2253: a Begin shows the DM the scene\'s card; another game taken up in the same page does not', (t) => {
  const begun = game();
  const added = structuredClone(begun);
  added.campaign.modules['flooded-mill'].begun = null;
  const page = panelPage(t, { game: added });
  page.s = begun;
  page.sync();
  assert.match(page.card(), /data-do="after-aloud"/, 'the module begun in this game');
  const other = panelPage(t, { game: added });
  other.s = begun;
  other.AP.fresh(other.s);       // another game, loaded: its first state
  other.sync();
  assert.doesNotMatch(other.card(), /Scene open/);
});

test('the stable (A13): the heroes of every active module, none of a retired or missing one; what a tap sends is what the table fills and the engine takes', () => {
  const sheet = (name) => ({ ...structuredClone(PREGEN_SHEETS.fighter), name });
  const rec = (alias, extra = {}) => ({ alias, id: alias, title: `The ${alias}`, version: 1, status: 'added', begun: null, staged: {}, delta: { maps: {}, prep: {} }, ...extra });
  const mod = (...names) => ({ manifest: {}, data: { pregens: names.map((n) => ({ id: n.toLowerCase(), sheet: sheet(n) })) } });
  const copies = new Map([['mill', mod('Brannoch', 'Isolt')], ['chapel', mod('Oda')], ['cave', mod('Pell')], ['gone', mod('Quin')]]);
  const s = { campaign: { order: ['mill', 'chapel', 'cave', 'gone'], modules: { mill: rec('mill'), chapel: rec('chapel', { status: 'begun', begun: 0 }), cave: rec('cave', { status: 'retired' }), gone: rec('gone', { missing: true }) } },
    entities: { pc1: { kind: 'pc', side: 'party', name: 'Isolt', level: 1 }, pc2: { kind: 'pc', side: 'party', name: 'Oda', dead: true } } };
  const got = P.stableOf(s, copies);
  assert.deepEqual(got.map((h) => [h.key, h.name, h.inParty, h.title]), [['mill/brannoch', 'Brannoch', false, 'The mill'], ['mill/isolt', 'Isolt', true, 'The mill'], ['chapel/oda', 'Oda', false, 'The chapel']]);
  assert.match(got[0].what, /^level 1 /);
  s.parked = { old: { entities: { pc3: { kind: 'pc', side: 'party', name: 'Brannoch' }, pc4: { kind: 'pc', side: 'party', name: 'Oda', dead: true } } } };
  assert.deepEqual(P.stableOf(s, copies).map((h) => h.inParty), [true, true, false], 'one left behind in a parked place is still in play');
  assert.deepEqual(P.heroStep('mill/brannoch'), { type: 'addCharacter', stable: 'mill/brannoch' });
  assert.deepEqual(P.heroStep('mill/brannoch', { id: 'u1', name: 'Pia' }), { type: 'addCharacter', stable: 'mill/brannoch', user: 'u1', userName: 'Pia' });
  const state = startAdventure({ manifest: read.manifest, data: read.data }, 3, { hash });
  state.campaign.modules['flooded-mill'] ??= moduleRecord('flooded-mill', { manifest: read.manifest, data: read.data }, hash);
  const mine = { manifest: read.manifest, data: { ...read.data, pregens: [{ id: 'brannoch', sheet: sheet('Brannoch') }] } };
  const res = apply(state, fillStage(state, { 'flooded-mill': mine }, P.heroStep('flooded-mill/brannoch')), DM);
  assert.ok(res.ok, res.error);
  assert.ok(P.stableOf(state, new Map([['flooded-mill', mine]]))[0].inParty);
});

test('#2322: a finger beside a mark but on a creature is given to the map; on the mark, on bare ground or by mouse it stays the mark\'s', () => {
  const on = {}, win = { addEventListener: (t, f) => { on[t] = f; } }, taps = [];
  let creature = 'goblin';
  P.strayTaps(win, { hitAt: () => ({ id: creature }), tapAt: (x, y) => taps.push([x, y]) });
  const mark = { getBoundingClientRect: () => ({ left: 100, right: 146, top: 200, bottom: 244 }), closest: () => mark, contains: (t) => t === mark };
  const tap = (y, pointerType = 'touch', held = 100) => {
    let stopped = false;
    on.pointerdown({ pointerType, target: mark, clientX: 120, clientY: y, timeStamp: 0 });
    on.click({ target: mark, timeStamp: held, stopPropagation: () => { stopped = true; } });
    return stopped;
  };
  assert.equal(tap(198), true);
  assert.deepEqual(taps.splice(0), [[120, 198]]);
  assert.equal(tap(220), false);                  // on the mark
  assert.equal(tap(198, 'mouse'), false);
  creature = null;
  assert.equal(tap(198), false);                  // nothing there: a near miss still opens the mark
  creature = 'goblin';
  assert.equal(tap(198, 'touch', 900), true);     // a long press opens nothing and taps nothing
  assert.deepEqual(taps, []);
});

// #2449: the module's first step on the DM's opening screen.
test('the opening offer: the one read-aloud where the party starts, and gone when it is used, a fight is on, or the party has gone on', () => {
  const s = send(game(), { type: 'endScene' }), start = mod.data.start, alias = 'flooded-mill';
  const spot = mod.data.maps[start.map].starts[0], at = { map: start.map, level: spot.level, q: spot.q, r: spot.r };
  const copy = structuredClone(mod);
  delete copy.data.start.scene;
  copy.data.scenes = [{ id: 'door', title: 'At the door', readAloud: 'Rain.', at }];
  copy.data.notes = [{ id: 'hint', title: 'A hint', readAloud: 'Mud.', at }];
  assert.deepEqual(P.openingOf(s, alias, copy), { section: 'scenes', id: 'door', title: 'At the door' });
  assert.equal(P.openingOf(game(), alias, copy), null, 'a scene is on already');
  assert.equal(P.openingOf({ ...s, encounter: { id: 'x' } }, alias, copy), null, 'a fight');
  assert.equal(P.openingOf({ ...s, map: { ...s.map, from: `${alias}/elsewhere` } }, alias, copy), null, 'another map');
  const moved = structuredClone(s);
  for (const e of Object.values(moved.entities)) if (e.kind === 'pc') e.pos = { q: spot.q + 40, r: spot.r, z: e.pos.z };
  assert.equal(P.openingOf(moved, alias, copy), null, 'the party has gone on');
  const rec = s.campaign.modules[alias];
  assert.equal(P.openingOf(s, alias, copy, { ...rec, opened: ['door'] }), null, 'used');
  copy.data.scenes = [];
  assert.deepEqual(P.openingOf(s, alias, copy), { section: 'notes', id: 'hint', title: 'A hint' });
  copy.data.notes.push({ id: 'other', title: 'Another', readAloud: 'Fog.', at });
  assert.equal(P.openingOf(s, alias, copy), null, 'nothing is clearly first');
  assert.equal(P.openingOf(s, alias, mod), null, 'the module names a start scene, and it has been opened');
});

test('the scene the Begin card offers is not on the arrival card too; anything else found there stays', () => {
  const card = (found) => ({ key: 'k', alias: 'm', found });
  const door = { section: 'scenes', id: 'door' }, letter = { section: 'handouts', id: 'door' };
  assert.deepEqual(P.notTwice([card([door])], new Set(['m/door'])), []);
  assert.deepEqual(P.notTwice([card([door, letter])], new Set(['m/door'])), [card([letter])]);
  assert.deepEqual(P.notTwice([card([door])], new Set()), [card([door])]);
});
