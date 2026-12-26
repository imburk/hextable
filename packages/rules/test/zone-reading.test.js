// A zone with steps of its own and no `atCast`: the spell's own list runs on nobody, and the reading says so instead of printing it (#2201).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apply, current } from '../src/engine.js';
import { newGame } from '../src/scenario.js';
import { loadPack, overlayOf, using } from '../src/content/registry.js';
import { readEntry } from '../src/content/reader.js';

const DM = { role: 'dm', userId: 'dm' };
const save = (dice, type) => ({ save: 'con', half: true, onFail: [{ damage: dice, type }] });
const mire = (zone, more = {}) => ({
  id: 'hb-z-mire', name: 'Mire', source: 'homebrew:z', level: 2, school: 'conjuration', classes: ['wizard'], time: 'action', range: 60, components: ['v', 's'], duration: '1 minute',
  concentration: true, ritual: false, target: { area: { shape: 'sphere', size: 10 } }, effects: [save('2d8', 'acid')], zone, tier: 'auto', checked: false, text: 'A sour mire.', ...more,
});
const lines = (e) => readEntry('spell', e).lines.join('\n');

// Cast on a goblin that stands there, then turns ended: every save and damage the engine rolled.
function play(entry) {
  const made = loadPack({ format: 'hextable-pack', v: 1, pack: { id: 'z', name: 'Z', version: 1, license: 'x', attribution: 'x' }, spells: [entry] });
  assert.ok(made.ok, made.problems?.join('\n'));
  return using(overlayOf([made.pack]), () => {
    const s = newGame(3), out = [];
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== 'party') delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: 'grass', lift: 0.6 };
    const act = (a) => { const r = apply(s, a, DM); assert.ok(r.ok, r.error); return r.events; };
    act({ type: 'setting', key: 'autoEngage', value: false });
    act({ type: 'place', actor: 'wizard', to: { q: 0, r: 0 } });
    const goblin = act({ type: 'spawn', monster: 'goblin-warrior', at: { q: 4, r: 0 } })[0].id;
    s.entities[goblin].hp = s.entities[goblin].hpMax = 60;
    s.entities.wizard.spells.push(entry.id);
    s.entities.wizard.slots = { 2: 4 }; s.entities.wizard.slotsMax = { 2: 4 };
    act({ type: 'startEncounter', center: { q: 0, r: 0 }, radius: 10 });
    for (let i = 0; i < 20 && current(s) !== 'wizard'; i++) act({ type: 'endTurn', actor: current(s) });
    const atCast = act({ type: 'cast', actor: 'wizard', spell: entry.id, slot: 2, hex: { q: 4, r: 0 } });
    for (let i = 0; i < 8; i++) out.push(...act({ type: 'endTurn', actor: current(s) }));
    const hurt = (ev) => ev.filter((e) => e.type === 'damage').map((e) => e.dtype);
    return { atCast: hurt(atCast), later: new Set(hurt(out)), said: atCast.filter((e) => e.type === 'manual').map((e) => e.text) };
  });
}

test('with steps of its own and no atCast, the spell\'s list never runs, and the reading does not print it', () => {
  const e = mire({ on: ['turnStart'], effects: [save('1d4', 'cold')] });
  const ran = play(e);
  assert.deepEqual([ran.atCast, [...ran.later]], [[], ['cold']]);
  const t = lines(e);
  assert.ok(t.includes('1d4 cold'), t);
  assert.ok(!t.includes('2d8'), t);
  assert.match(t, /The spell's own list of effects does nothing: the area affects nobody as it appears/);
});

test('with atCast both lists run, and both are read', () => {
  const e = mire({ on: ['turnStart'], atCast: true, effects: [save('1d4', 'cold')] });
  const ran = play(e);
  assert.deepEqual([ran.atCast, [...ran.later]], [['acid'], ['cold']]);
  const t = lines(e);
  assert.ok(t.includes('1d4 cold') && t.includes('2d8 acid'), t);
  assert.ok(!t.includes('does nothing'), t);
});

test('a note for the DM in the dead list is still said once at the cast, so it is read', () => {
  const e = mire({ on: ['turnStart'], effects: [save('1d4', 'cold')] }, { effects: [save('2d8', 'acid'), { manual: 'The reeds turn black.' }], tier: 'assist' });
  const ran = play(e);
  assert.deepEqual(ran.said, ['The reeds turn black.']);
  const t = lines(e);
  assert.ok(t.includes('The reeds turn black.') && !t.includes('2d8') && /mostly does nothing/.test(t), t);
});
