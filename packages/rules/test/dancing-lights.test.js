// Dancing Lights (#2295; SRD 5.2.1, "Dancing Lights"): up to four torch-size lights within range, each Dim Light in a 10-foot radius, each within 20 feet of another, moved up to 60 feet by a Bonus Action,
// gone beyond the spell's range, held by Concentration. Engine: engine/lamps.js. Spec: docs/specs/rules-expansion.md, "Build notes: Dancing Lights (#2295)".
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apply, current, makeEntity } from '../src/engine.js';
import { derive } from '../src/derive.js';
import { newGame } from '../src/scenario.js';
import { effectsOf } from '../src/durations.js';
import { lightAt, lightSources } from '../src/sight.js';
import { playerView } from '../src/view.js';

const DM = { role: 'dm' };
const game = () => {
  const s = newGame(7), w = s.entities.wizard;
  w.spells = [...(w.spells ?? []), 'dancing-lights'];
  assert.deepEqual(w.pos, { q: -8, r: 3, z: 0 });
  return s;
};
const at = (s, q, r) => ({ q: -8 + q, r: 3 + r });
const cast = (s, points, more = {}) => apply(s, { type: 'cast', actor: 'wizard', spell: 'dancing-lights', points, ...more }, DM);
const ok = (r) => { assert.equal(r.ok, true, r.error); return r; };
const no = (r, words) => { assert.equal(r.ok, false); assert.match(r.error, words); };
const fx = (s) => effectsOf(s).find((x) => x.spell === 'dancing-lights');

test('four lights hang where the caster names them and shed Dim Light 10 feet, no farther', () => {
  const s = game();
  ok(cast(s, [at(s, 2, 0), at(s, 4, 0), at(s, 6, 0), at(s, 8, 0)]));
  const f = fx(s);
  assert.equal(f.conc, true);
  assert.equal(f.lamps.list.length, 4);
  assert.equal(lightSources(s).filter((l) => l.fx === f.id).length, 4);
  s.map.levels[0].light = 'dark';
  assert.equal(lightAt(s, { ...at(s, 8, 0), z: 0 }), 'dim');
  assert.equal(lightAt(s, { ...at(s, 10, 0), z: 0 }), 'dim');
  assert.equal(lightAt(s, { ...at(s, 11, 0), z: 0 }), 'dark');
});

test('each light is within 20 feet of another, at most four, within 120 feet', () => {
  const s = game(), before = JSON.stringify(s);
  no(cast(s, [at(s, 2, 0), at(s, 8, 0)]), /within 20 ft of another/);
  no(cast(s, [1, 2, 3, 4, 5].map((q) => at(s, q, 0))), /1 to 4/);
  no(cast(s, []), /1 to 4/);
  no(cast(s, [{ q: 40, r: 3 }]), /nothing there|reaches 120 ft/);
  no(cast(s, [at(s, 1, 0), at(s, 2, 0)], { choice: 'form' }), /one place/);
  assert.equal(JSON.stringify(s), before, 'a refused cast changes nothing');
  ok(cast(s, [at(s, 1, 0)], { choice: 'form' }));
  assert.equal(fx(s).lamps.form, true);
});

test('a Bonus Action moves them up to 60 feet, keeping the spacing; one not named stays', () => {
  const s = game();
  ok(cast(s, [at(s, 2, 0), at(s, 4, 0)]));
  const id = fx(s).id, move = (points) => apply(s, { type: 'again', actor: 'wizard', effect: id, points }, DM);
  no(move([{ light: 1, ...at(s, 16, 0) }]), /moves up to 60 ft/);
  no(move([{ light: 1, ...at(s, 10, 0) }]), /within 20 ft of another/);
  no(move([{ light: 3, ...at(s, 3, 0) }]), /by its number/);
  no(move([{ light: 1, ...at(s, 2, 0) }]), /there already/);
  const r = ok(move([{ light: 1, ...at(s, 6, 0) }]));
  assert.ok(r.events.some((e) => e.type === 'act' && e.action === 'again:dancing-lights'));
  assert.deepEqual(fx(s).lamps.list.map((p) => p.q), [at(s, 6, 0).q, at(s, 4, 0).q]);
});

test('in a fight the move spends the Bonus Action', () => {
  const s = game();
  ok(cast(s, [at(s, 2, 0)]));
  ok(apply(s, { type: 'startEncounter', center: { q: -6, r: 2 }, radius: 12 }, DM));
  while (current(s) !== 'wizard') ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  const id = fx(s).id;
  ok(apply(s, { type: 'again', actor: 'wizard', effect: id, points: [{ ...at(s, 3, 0) }] }, DM));
  assert.equal(s.encounter.budget.bonus, 0);
  no(apply(s, { type: 'again', actor: 'wizard', effect: id, points: [{ ...at(s, 4, 0) }] }, DM), /[Bb]onus/);
});

test('a light beyond range vanishes, and with none left the spell ends; Concentration ending takes them all', () => {
  const s = game();
  ok(cast(s, [at(s, 2, 0), at(s, 4, 0)]));
  fx(s).lamps.range = 20;
  ok(apply(s, { type: 'place', actor: 'wizard', to: at(s, -1, 0) }, DM));
  assert.equal(fx(s).lamps.list.length, 1, 'the light 25 ft off vanished');
  fx(s).lamps.range = 5;
  ok(apply(s, { type: 'place', actor: 'wizard', to: at(s, -3, 0) }, DM));
  assert.equal(fx(s), undefined);
  const t = game();
  ok(cast(t, [at(t, 2, 0)]));
  ok(apply(t, { type: 'endEffect', effect: fx(t).id }, DM));
  assert.equal(lightSources(t).length, 0);
});

test('players are sent the lights of their caster', () => {
  const s = game();
  ok(cast(s, [at(s, 2, 0), at(s, 4, 0)]));
  const sent = playerView(s, 'p1').effects.find((x) => x.spell === 'dancing-lights');
  assert.deepEqual(sent.lamps.list.map((p) => p.n), [1, 2]);
  assert.equal(sent.lamps.dim, 10);
});

test('Distant Spell doubles how far the lights may be from the caster, and they stay there', () => {
  const s = newGame(7);
  const sheet = { name: 'Jed', class: 'sorcerer', level: 2, abilities: { str: 8, dex: 14, con: 14, int: 10, wis: 12, cha: 18 }, skills: ['arcana', 'insight'], choices: { metamagic: ['distant', 'subtle'] }, spells: ['dancing-lights'] };
  s.entities.wizard = makeEntity(derive(sheet).record, { id: 'wizard', kind: 'pc', side: 'party', pos: { q: -8, r: 3, z: 0 } });
  ok(cast(s, [at(s, 2, 0)], { metamagic: ['distant'] }));
  assert.equal(fx(s)?.lamps.range, 240);
});
