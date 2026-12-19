// A species' features in the client (DEBT T121 (1), T122 (7); issue #1055): Breath Weapon's two shapes are aimed on the map and sent as `{ type: 'feature', mode, hex }`,
// Draconic Flight's effect is ended by its creature's owner from the pill's card, and the reactions list offers a Goliath's riders and Stone's Endurance, `always` reaching the
// engine. The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder, as classes.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'species-play-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (p) => import(pathToFileURL(join(tmp, p)).href);
const C = await imp('classes.js'), AP = await imp('actionpanel.js'), RX = await imp('reactionsheet.js'), F = await imp('features.js');
const { apply, current, makeEntity, areaHexes } = await imp('shared/engine.js');
const { newGame } = await imp('shared/scenario.js');
const { derive } = await imp('shared/derive.js');
const { effectsOf } = await imp('shared/durations.js');

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const A = { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 8 };
const fighter = (level, species, more = {}) => ({ name: 'Brann', class: 'fighter', level, ...(level >= 3 ? { subclass: 'champion' } : {}), abilities: A, skills: ['athletics', 'perception'],
  choices: { 'fighting-style': 'defense' }, armour: 'chain-mail', weapons: ['longsword'], species, ...more });
function field(sheet, foes = [['foe', 4, 0]]) {
  const s = newGame(11);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = 'grass';
  s.settings.autoEngage = false;
  const id = ok(apply(s, { type: 'setSheet', sheet, at: { q: 0, r: 0, z: 0 } }, DM)).events.find((e) => e.type === 'spawned').id;
  for (const [fid, q, r] of foes) { s.entities[fid] = makeEntity(derive(fighter(1, undefined, { name: fid })).record, { id: fid, kind: 'npc', side: 'foe', pos: { q, r, z: 0 } }); Object.assign(s.entities[fid], { hp: 200, maxHp: 200 }); }
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 10 }, DM));
  for (let i = 0; i < 8 && current(s) !== id; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  return { s, id };
}
const BW = 'species-red-breath-weapon', DF = 'species-draconic-flight';

test('Breath Weapon: the Cone mode is aimed by the action\'s area, the Line mode by its own, and both are offered as a chooser', () => {
  const { s, id } = field(fighter(5, { id: 'dragonborn', lineage: 'red' }));
  const e = s.entities[id], f = e.feats.find((x) => x.id === BW);
  assert.equal(C.kindOf(f), 'modes');
  const [cone, line] = f.action.modes;
  assert.deepEqual(C.modeAim(f, cone), { area: { shape: 'cone', size: 15 } });
  assert.deepEqual(C.modeAim(f, line), { area: { shape: 'line', size: 30, width: 5 } });
  const row = C.chooserButtons(s, e).find((b) => b.feature === BW);
  assert.ok(row && row.why === '', JSON.stringify(row));
  assert.match(row.sub, /3 left/);
  // The areas the aim lights are the ones the engine lays out: the Line reaches four hexes along the ground, the Cone does not.
  const at = { q: 4, r: 0, z: 0 }, lit = (a) => areaHexes(s, e, { area: a }, at).map((h) => `${h.q},${h.r}`);
  assert.ok(lit(line.target.area).includes('4,0'));
  assert.ok(!lit(cone.target?.area ?? f.action.target.area).includes('4,0'));
});

test('modeAim: a creature target, no target, and a mode without its own target take the action\'s', () => {
  assert.deepEqual(C.modeAim({ action: { target: { creature: { count: 1 } } } }, { id: 'm' }), { creature: true });
  assert.equal(C.modeAim({ action: { target: { self: true } } }, { id: 'm' }), null);
  assert.deepEqual(C.modeAim({ action: { target: { self: true } } }, { id: 'm', target: { area: { shape: 'cone', size: 15 } } }), { area: { shape: 'cone', size: 15 } });
  assert.equal(C.modeAim({}, undefined), null);
});

test('what the aimed tap sends is what the engine takes: the use and the attack are spent, the Line reaches the far foe', () => {
  const { s, id } = field(fighter(5, { id: 'dragonborn', lineage: 'red' }));
  // The page sends { type: 'feature', actor, feature, hex, mode } (app.js castAimed).
  const r = ok(apply(s, { type: 'feature', actor: id, feature: BW, hex: { q: 4, r: 0, z: 0 }, mode: 'line' }, DM));
  assert.equal(s.entities[id].uses[BW], 2);
  assert.equal(s.encounter.budget.action, 0);
  assert.ok(r.events.some((ev) => ev.type === 'save' && ev.id === 'foe'));
});

test('Draconic Flight: a button from level 5, and its owner ends the effect from the pill\'s card', () => {
  const { s, id } = field(fighter(4, { id: 'dragonborn', lineage: 'red' }));
  assert.ok(!s.entities[id].feats.some((f) => f.id === DF), 'not before level 5');
  const five = field(fighter(5, { id: 'dragonborn', lineage: 'red' })), S = five.s, me = S.entities[five.id];
  const row = F.featureRows(S, me).find((r) => r.feature === DF);
  assert.ok(row && row.kind === 'send' && row.why === '', JSON.stringify(row));
  assert.deepEqual(row.send, { type: 'feature', actor: me.id, feature: DF });
  ok(apply(S, row.send, DM));
  const fx = effectsOn(S, me.id);
  assert.ok(fx, 'a lasting effect');
  assert.match(AP.statusHtml(S, me, { mine: true, full: true }), new RegExp(`data-how="fx:${fx.id}"`));
  assert.equal(AP.howItEnds(S, me, `fx:${fx.id}`, { mine: true }).end, fx.id);
  assert.equal(AP.howItEnds(S, me, `fx:${fx.id}`, { mine: false }).end, null, 'not offered to one who does not own it');
  me.owner = 'pat';
  ok(apply(S, { type: 'endEffect', effect: fx.id }, { role: 'player', userId: 'pat' }));
  assert.equal(effectsOn(S, me.id), undefined);
});
const effectsOn = (s, id) => effectsOf(s).find((x) => x.source === id && x.feature === DF);

test('Goliath: the reactions list holds the rider and Stone\'s Endurance with their words, and a change to Always is the action the engine takes', () => {
  const fire = field(fighter(5, { id: 'goliath', lineage: 'fire' })), me = fire.s.entities[fire.id];
  const html = RX.reactionsHtml(fire.s, me, { panel: true });
  assert.match(html, /data-rx="species-fire-fires-burn"/);
  const burn = html.match(/<div class="rx rx-free" data-rx="species-fire-fires-burn">[\s\S]*?<\/div>/)[0];
  assert.match(burn, /when your hit deals damage/);
  assert.match(burn, /Does nothing until set to Always/);
  assert.match(burn, /<option value="never" selected>Never \(default\)<\/option>/);
  const stone = field(fighter(5, { id: 'goliath', lineage: 'stone' })), st = stone.s.entities[stone.id];
  const sh = RX.reactionsHtml(stone.s, st, { panel: true, edit: true });       // #1954: a Reaction is a summary line until Change opens its select
  assert.match(RX.reactionsHtml(stone.s, st, { panel: true }), /data-rx-line="species-stone-stones-endurance">Stone&#39;s Endurance \u00b7 never/);
  assert.match(sh.match(/<div class="rx" data-rx="species-stone-stones-endurance">[\s\S]*?<\/div>/)[0], /when a creature damages it/);
  // Setting it: the select's change sends `reactions`, and the engine keeps it.
  const sent = [], sel = { dataset: { rxSet: 'species-fire-fires-burn' }, value: 'always' };
  RX.bindReactions({ querySelectorAll: (q) => (q === '[data-rx-set]' ? [sel] : []) }, me, (a) => sent.push(a));
  sel.onchange();
  assert.deepEqual(sent, [{ type: 'reactions', actor: me.id, set: { 'species-fire-fires-burn': 'always' } }]);
  ok(apply(fire.s, sent[0], DM));
  assert.match(RX.reactionsHtml(fire.s, fire.s.entities[fire.id], { panel: true }), /value="always" selected/);
});

test('Breath Weapon in place of the second attack: with the Action spent on the first, an attack left keeps the row usable; with none left it is greyed', () => {
  const { s, id } = field(fighter(5, { id: 'dragonborn', lineage: 'red' }));
  const why = () => C.chooserButtons(s, s.entities[id]).find((b) => b.feature === BW).why;
  assert.equal(why(), '');
  ok(apply(s, { type: 'feature', actor: id, feature: BW, mode: 'cone', hex: { q: 4, r: 0, z: 0 } }, DM));
  assert.equal(s.encounter.budget.action, 0);
  assert.equal(why(), '', 'the second attack is still to make: the row is offered, as the engine would take it');
  ok(apply(s, { type: 'feature', actor: id, feature: BW, mode: 'line', hex: { q: 4, r: 0, z: 0 } }, DM));
  assert.match(why(), /already used an action/, 'no attack left: the Action is what it would cost');
});
