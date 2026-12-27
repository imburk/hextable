// What a 3D figure does with what it holds (#2212; docs/specs/model-packs.md, "Stances and hands"): which stance line it takes, what its hands show while a swing plays, and on a real loaded
// figure the fists some clips need and the stance's clips. The figure is the shipped one with made hand shapes; the clip names are written over its own.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), client = join(here, '..'), root = join(here, '../../..'), tmp = mkdtempSync(join(tmpdir(), 'stances-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
for (const f of ['models.js', 'three-build.js', 'floors.js', 'handslots.js']) cpSync(join(client, f), join(tmp, f));
cpSync(join(client, 'vendor/three'), join(tmp, 'vendor/three'), { recursive: true });
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)).href);
const { sidesOf, stanceOf, swingSides, carriedWeapons } = await load('handslots.js');
const M = await load('models.js');
const F = await import(pathToFileURL(join(root, 'packages/server/test/modelpack-fixtures.js')).href);

const rec = (weapon, id = weapon, name = weapon) => ({ id, weapon, name });
const ALL = ['longsword', 'spear', 'greatsword', 'dagger', 'shortbow', 'quarterstaff', 'hand-crossbow'];
const hero = (hands, more = {}) => ({ side: 'party', hands, attacks: [...ALL.map((w) => rec(w)), rec('longsword', 'longsword-two-handed', 'longsword (two hands)'), rec('dagger', 'dagger-thrown', 'dagger (thrown)')], ...more });
const say = (x) => (x ? `${x.l?.key ?? '-'}|${x.r?.key ?? '-'}` : null);

test('the stance line for what is in the hands', () => {
  const all = { long: { idle: 'long' }, longShield: { idle: 'longShield' }, one: { idle: 'one' }, two: { idle: 'two' } };
  const of = (hands, more) => { const e = hero(hands, more); return stanceOf(all, e, sidesOf(e))?.idle ?? null; };
  for (const w of ['spear', 'greatsword', 'shortbow', 'quarterstaff']) assert.equal(of([w]), 'long', w);
  for (const w of ['longsword', 'dagger', 'hand-crossbow']) assert.equal(of([w]), 'one', w);
  assert.equal(of([]), 'one', 'bare hands');
  assert.equal(of([], { shield: true }), 'one');
  assert.equal(of(['longsword'], { shield: true }), 'one');
  assert.equal(of(['spear'], { shield: true }), 'longShield');
  assert.equal(of(['quarterstaff'], { shield: true }), 'long', 'only a spear or trident has a line of its own with a Shield');
  assert.equal(of(['spear', 'dagger']), 'two');
  assert.equal(of(['longsword'], { light: { item: 'torch' } }), 'one', 'a light is no weapon');
  assert.equal(of(['longsword'], { side: 'foe' }), null, 'hands this screen is not told of');
  const e = hero(['greatsword']);
  assert.equal(stanceOf({ long: { idle: 'x', except: ['greatsword'] } }, e, sidesOf(e)), null, 'left out: the ordinary clips');
  assert.equal(stanceOf({ one: { idle: 'x' } }, e, sidesOf(e)), null, 'no line');
  assert.equal(stanceOf(undefined, e, sidesOf(e)), null);
  // A missing `longShield` uses `long`, a missing `two` uses `one`; no other line stands in, and a line that is there takes nothing from another.
  const few = { long: { idle: 'long', except: ['trident'] }, one: { idle: 'one', except: ['dagger'] } };
  const spear = hero(['spear'], { shield: true }), pair = hero(['longsword', 'shortbow']), left = hero(['longsword', 'dagger']);
  assert.equal(stanceOf(few, spear, sidesOf(spear)).idle, 'long', 'no longShield line');
  assert.equal(stanceOf(few, pair, sidesOf(pair)).idle, 'one', 'no two line');
  assert.equal(stanceOf(few, left, sidesOf(left)), null, "the line used instead keeps its `except`");
  assert.equal(stanceOf({ ...few, longShield: {} }, spear, sidesOf(spear)).idle, undefined, 'its own line, though empty');
  assert.equal(stanceOf({ one: { idle: 'one' } }, spear, sidesOf(spear)), null, '`longShield` does not go on to `one`');
  assert.equal(stanceOf({ long: { idle: 'long' } }, pair, sidesOf(pair)), null, '`two` does not use `long`');
  const great = hero(['greatsword']);
  assert.equal(stanceOf({ one: { idle: 'one' } }, great, sidesOf(great)), null, '`long` has no stand-in');
  const magic = { side: 'party', hands: ['item-i1'], attacks: [rec('spear', 'item-i1')], sheet: { items: [{ id: 'i1', item: 'weapon-plus-1' }] } };
  assert.equal(stanceOf(all, magic, sidesOf(magic)).idle, 'long', 'a magic weapon is the one it is made from');
});

test('while a swing plays the weapon the attack names is in the right hand, and the one it replaces is not', () => {
  const swing = (hands, weapon, { use = 'one', name = weapon, drew = null, more } = {}) => { const e = hero(hands, more); return say(swingSides(e, sidesOf(e), { weapon, use, name }, drew)); };
  assert.equal(swing(['longsword'], 'longsword'), '-|longsword');
  assert.equal(swing(['longsword'], 'spear'), '-|spear', 'not held: in the hand for the swing');
  assert.equal(swing(['longsword'], 'spear', { more: { shield: true } }), 'shield|spear');
  assert.equal(swing(['longsword', 'dagger'], 'dagger', { drew: 'dagger' }), '-|dagger', 'drawn by this attack: the old one is not shown');
  assert.equal(swing(['longsword', 'dagger'], 'dagger'), 'dagger|longsword', 'a second weapon that was there already stays');
  assert.equal(swing(['longsword', 'dagger'], 'shortbow', { use: 'two' }), '-|shortbow');
  assert.equal(swing(['longsword', 'dagger'], 'longsword', { use: 'two', name: 'longsword (two hands)' }), '-|longsword');
  assert.equal(swing([], 'dagger', { use: 'thrown', name: 'dagger (thrown)' }), '-|dagger', 'thrown: the state no longer holds it');
  assert.equal(swing(['longsword'], 'unarmed-strike'), '-|longsword');
  assert.equal(swing(['longsword'], 'whip'), '-|longsword', 'a weapon it does not carry');
  const foe = hero(['longsword'], { side: 'foe' });
  assert.equal(swingSides(foe, sidesOf(foe), { weapon: 'spear' }), null, 'nothing of hands that are not told');
  assert.deepEqual(carriedWeapons({ attacks: [rec('dagger', 'dagger-thrown'), { id: 'fire-bolt', spell: true, weapon: 'x' }, { id: 'bite' }] }), [{ kind: 'weapon', key: 'dagger' }]);
});

// ---- on a loaded figure ----
const CLIP = { idle: 'Idle_A', walk: 'Walking_A', run: 'Running_A', hit: 'Hit_A', attack: 'Throw' };
// The shipped rig's file with more clips, each a copy of one of its own under a new name.
const more = (names) => {
  const b = F.RIG, n = b.readUInt32LE(12), json = JSON.parse(b.subarray(20, 20 + n).toString('utf8'));
  json.animations = names.map(([name, of]) => ({ ...json.animations.find((a) => a.name === of), name }));
  let text = Buffer.from(JSON.stringify(json)); text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const out = Buffer.concat([b.subarray(0, 20), text, b.subarray(20 + n)]); out.writeUInt32LE(out.length, 8); out.writeUInt32LE(text.length, 12);
  return out;
};

test('a figure closes the hands some moves need while they play, and stands and walks with its stance', async () => {
  const real = await load('vendor/three/three.module.js');
  globalThis.self ??= globalThis;
  const T = { ...real, TextureLoader: class { setCrossOrigin() {} setRequestHeader() {} load(url, ok) { const t = new real.Texture(); t.image = { width: 64, height: 64 }; ok(t); } } };
  const bytes = { hero: F.withHands(F.KNIGHT), rig: F.RIG, moves: more([['Spear', 'Throw'], ['Punch', 'Throw'], ['Slash', 'Throw'], ['StandOne', 'Hit_A'], ['WalkOne', 'Running_A']]) };
  const pack = { base: '', rigs: { rig: 'rig', moves: 'moves' }, models: { hero: { file: 'hero', rig: 'rig', clips: CLIP, moves: 'moves' } } };
  let done;
  const m = new M.Models(T, pack, { light: { value: null }, grade: { value: null }, fog: { value: null }, sky: { value: null } }, { source: async (f) => new Uint8Array(bytes[f]), onReady: () => done?.() });
  await new Promise((r) => { done = r; m.want('hero'); });
  const p = m.spawn('hero'), show = () => ['l', 'r'].map((s) => (p.hands[s].closed.visible ? 'closed' : 'open')).join(' ');
  // The stance is said before the second file has come: the ordinary clip until it has.
  p.stand({ idle: 'StandOne', walk: 'WalkOne', run: 'NotThere' });
  p.update(0.1);
  assert.equal(p.cur.getClip().name, 'Idle_A');
  for (let i = 0; i < 200 && !p.hasClip('StandOne'); i++) { m.want('hero'); await new Promise((r) => setTimeout(r, 10)); }
  p.update(0.1);
  assert.equal(p.cur.getClip().name, 'StandOne', 'crossed over when it came');
  p.setBase('walk'); assert.equal(p.cur.getClip().name, 'WalkOne');
  p.setBase('run'); assert.equal(p.cur.getClip().name, 'Running_A', 'a clip the figure lacks: the ordinary one');
  p.setBase('idle');

  assert.equal(show(), 'open open');
  for (const [clip, hands] of [['Spear', 'closed open'], ['Punch', 'closed closed'], ['Slash', 'open open']]) {
    const len = p.strike(clip);
    assert.equal(show(), hands, clip);
    p.update(len + 0.01);
    assert.equal(show(), 'open open', `${clip}: as before afterwards`);
    assert.equal(p.cur.getClip().name, 'StandOne');
  }
  p.hold('r', true, null); p.strike('Spear'); p.once('hit');
  assert.equal(show(), 'open closed', 'cut short by a hit: the left hand opens, the right keeps what it held');
  p.stand(null); p.update(1); p.update(0.1);
  assert.equal(p.cur.getClip().name, 'Idle_A', 'no stance: its own');
  p.go('hit', { hold: true }); p.update(0.5);
  assert.equal(p.cur.getClip().name, 'Hit_A', 'a clip started by hand stays: only a change of stance crosses over');
  p.dispose(); m.dispose();
});
