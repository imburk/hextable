// #1966 (sight.md, S9): light and "unseen" in the aim hint. The words are the engine's own answers (`sees`), so each case is held to `rollMode`'s reasons for the same attack on the same state.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'aimlight-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { aimLight, aimsAtSight, sightWords, sightBetween, closeWords, CLOSE_WORDS } = await imp('aimlight.js');
const { newGame } = await imp('shared/scenario.js');
const { rollMode } = await imp('shared/engine.js');
const { view } = await imp('shared/view.js');
const { remember } = await imp('shared/vision.js');
const { SPELLS } = await imp('shared/content/index.js');
const DM = { role: 'dm', userId: 'dm' }, ANA = { role: 'player', userId: 'ana' };

// The fighter and the first goblin side by side on a table that plays by `rule`, the ground lit `ambient`; `pcSense` and `foeSense` are their senses, `torch` a light the fighter carries.
function world({ rule = 'light', ambient = 'bright', pcSense = {}, foeSense = {}, torch = null } = {}) {
  const s = newGame(7), e = s.entities.fighter, t = Object.values(s.entities).find((x) => x.side !== 'party' && x.pos);
  s.settings.sight = rule; s.map.levels[0].light = ambient;
  t.pos = { q: e.pos.q + 1, r: e.pos.r, z: e.pos.z };
  e.senses = { ...pcSense }; t.senses = { ...foeSense };
  if (torch) e.light = torch;
  remember(s);      // what the party has made out, as a turn's end leaves it
  return { s, e, t };
}
const swing = (e) => e.attacks.find((a) => a.id === 'longsword');
const said = (s, e, t, opts = {}) => aimLight(s, e, [t.id], { kind: 'attack', dm: true, ...opts }).get(t.id) ?? [];
const reasons = (s, e, t) => { const m = rollMode(s, e, t, swing(e)); return { dis: m.dis.filter((r) => /^target /.test(r)), adv: m.adv.filter((r) => /^attacker /.test(r)) }; };

test('darkness: the foe cannot be seen (Disadvantage) and the fighter is unseen by it (Advantage), as the roll says', () => {
  const { s, e, t } = world({ ambient: 'dark' });
  assert.deepEqual(said(s, e, t), ["in darkness, you can't see it: Disadvantage", 'you stand in darkness, unseen by it: Advantage']);
  assert.deepEqual(reasons(s, e, t), { dis: ['target in darkness'], adv: ['attacker in darkness'] });
});

test('dim light: said, and the roll is untouched', () => {
  const { s, e, t } = world({ ambient: 'dim' });
  assert.deepEqual(said(s, e, t), ['dim light']);
  assert.deepEqual(reasons(s, e, t), { dis: [], adv: [] });
});

test('bright light and seen both ways: nothing is said', () => {
  const { s, e, t } = world();
  assert.deepEqual(said(s, e, t), []);
});

test('a darkvision attacker in darkness: no Disadvantage, as the roll', () => {
  const { s, e, t } = world({ ambient: 'dark', pcSense: { darkvision: 60 } });
  assert.deepEqual(said(s, e, t), ['dim light', 'you stand in darkness, unseen by it: Advantage']);
  assert.deepEqual(reasons(s, e, t), { dis: [], adv: ['attacker in darkness'] });
  const both = world({ ambient: 'dark', pcSense: { darkvision: 60 }, foeSense: { darkvision: 60 } });
  assert.deepEqual(said(both.s, both.e, both.t), ['dim light']);
  assert.deepEqual(reasons(both.s, both.e, both.t), { dis: [], adv: [] });
});

test('a torch carried lights the foe and the fighter alike: nothing is unseen', () => {
  const { s, e, t } = world({ ambient: 'dark', torch: { bright: 20, dim: 20 } });
  assert.deepEqual(said(s, e, t), []);
  assert.deepEqual(reasons(s, e, t), { dis: [], adv: [] });
});

test('a foe that is blinded cannot see the fighter: Advantage, said as the engine reads it', () => {
  const { s, e, t } = world();
  t.cond = { ...t.cond, blinded: true };
  assert.deepEqual(said(s, e, t), ['it is blinded: Advantage']);
  assert.ok(rollMode(s, e, t, swing(e)).adv.length > 0);
});

test('a table that plays by rooms is told of nothing, whatever the ground', () => {
  const { s, e, t } = world({ rule: 'rooms', ambient: 'dark' });
  assert.equal(sightBetween(s, e, t, { dm: true }), null);
  assert.deepEqual(said(s, e, t), []);
});

test('only an attack, or a spell with an attack roll or one that needs a creature seen, is told of', () => {
  assert.deepEqual(aimsAtSight('attack'), { roll: true });
  assert.deepEqual(aimsAtSight('spell', SPELLS['ray-of-frost']), { roll: true });
  const plain = Object.values(SPELLS).find((sp) => sp.def?.roll?.startsWith?.('save') && sp.def.target?.creature?.see !== true && !JSON.stringify(sp.def.effects).includes('"attack"'));
  assert.ok(plain);
  assert.equal(aimsAtSight('spell', plain), null);
  assert.equal(aimsAtSight('action'), null);
  const seen = Object.values(SPELLS).find((sp) => sp.def?.target?.creature?.see === true);
  assert.deepEqual(aimsAtSight('spell', seen), { roll: false });
  const { s, e, t } = world({ ambient: 'dark' });
  assert.deepEqual(aimLight(s, e, [t.id], { kind: 'spell', sp: SPELLS['ray-of-frost'], dm: true }).get(t.id), ["in darkness, you can't see it: Disadvantage", 'you stand in darkness, unseen by it: Advantage']);
  assert.equal(aimLight(s, e, [t.id], { kind: 'spell', sp: plain, dm: true }).size, 0);
  assert.deepEqual(sightWords(sightBetween(s, e, t, { dm: true }), { roll: false }), ["in darkness, you can't see it"]);
});

test('a player is told from the light they were sent: the same words as the DM where the party sees the foe, and nothing of a foe they were not sent', () => {
  for (const ambient of ['dim', 'bright']) {
    const { s, e, t } = world({ ambient });
    const v = view(s, ANA);
    assert.ok(v.entities[t.id], `${ambient}: the foe is in the player's view`);
    assert.deepEqual(aimLight(v, v.entities[e.id], [t.id], { kind: 'attack' }).get(t.id) ?? [], said(s, e, t), ambient);
  }
  // dark ground with a torch whose Dim Light just reaches the foe: the foe is seen, in the dim, and the player was sent that cell's light, not the ground's
  const lit = world({ ambient: 'dark', torch: { bright: 0, dim: 10 }, pcSense: {} }), lv = view(lit.s, ANA);
  assert.ok(lv.entities[lit.t.id]);
  assert.deepEqual(aimLight(lv, lv.entities[lit.e.id], [lit.t.id], { kind: 'attack' }).get(lit.t.id), said(lit.s, lit.e, lit.t));
  assert.deepEqual(said(lit.s, lit.e, lit.t), ['dim light']);
  const dark = world({ ambient: 'dark' }), v = view(dark.s, ANA);
  assert.equal(v.entities[dark.t.id], undefined, 'a foe in the dark is not sent');
  assert.equal(aimLight(v, v.entities[dark.e.id], [dark.t.id], { kind: 'attack' }).size, 0);
  // a foe the DM hid is not in the player's state: nothing is said of it, whatever the ground
  const hid = world({ ambient: 'dim' }); hid.t.hidden = true;
  const hv = view(hid.s, ANA);
  assert.equal(aimLight(hv, hv.entities[hid.e.id], [hid.t.id], { kind: 'attack' }).size, 0);
  assert.ok(view(hid.s, DM));
});

// #2449: the foe beside the shooter, in the engine's own reason ('enemy within 5 ft').
test('a foe beside a ranged weapon or spell attack is said, as the roll has it', () => {
  const { s, e, t } = world();
  const bolt = SPELLS['fire-bolt'], bow = { id: 'shortbow', name: 'Shortbow', type: 'ranged', range: [80, 320], bonus: 4, damage: '1d6', dtype: 'piercing' };
  assert.equal(closeWords(s, e, [t.id], { sp: bolt, dm: true }), CLOSE_WORDS);
  assert.equal(closeWords(s, e, [t.id], { atk: bow, dm: true }), CLOSE_WORDS);
  assert.ok(rollMode(s, e, t, bow).dis.includes('enemy within 5 ft'));
  assert.equal(closeWords(view(s, ANA), view(s, ANA).entities.fighter, [t.id], { sp: bolt }), CLOSE_WORDS, 'a player is told of a foe their hero sees');
  assert.equal(closeWords(s, e, [t.id], { atk: swing(e), dm: true }), '', 'a melee attack');
  assert.equal(closeWords(s, e, [t.id], { sp: SPELLS['shocking-grasp'], dm: true }), '', 'a melee spell attack');
  assert.equal(closeWords(s, e, [t.id], { sp: SPELLS['sacred-flame'], dm: true }), '', 'a saving throw');
  t.pos = { ...t.pos, q: e.pos.q + 4 };
  assert.equal(closeWords(s, e, [t.id], { sp: bolt, dm: true }), '', 'nobody beside');
});

test('a foe the hero cannot see beside it is not named, though the roll has its Disadvantage', () => {
  const { s, e, t } = world();
  e.cond = { ...e.cond, blinded: true };
  remember(s);
  assert.ok(rollMode(s, e, t, { type: 'ranged', spell: true, range: [120, 120] }).dis.includes('enemy within 5 ft'), 'the roll does have Disadvantage');
  const seen = view(s, ANA);
  assert.ok(seen.entities[t.id], 'and the player is sent the creature');
  assert.equal(closeWords(seen, seen.entities.fighter, [t.id], { sp: SPELLS['fire-bolt'] }), '');
});
