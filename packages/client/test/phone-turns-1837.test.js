// #1837 (the Warden replay of 15 Dec, second pass on phone turns). The words are run; the engine's own answer for a foe behind a wall is asked through apply(); app.js's wiring is read as text
// (it runs a page), and the browser passes play it: scripts/smoke/nexttarget.mjs (the framing of eight foes, the tall hint bar, Fire Bolt behind a wall) and scripts/smoke/reactions.mjs (the hint bar over a question).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'phone1837-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const W = await imp('hints.js'), { apply, targetsFor } = await imp('shared/engine.js'), { newGame } = await imp('shared/scenario.js'), { derive } = await imp('shared/derive.js'), { gridOf } = await imp('shared/grid.js');
const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8'), renderer = readFileSync(new URL('../render-three.js', import.meta.url), 'utf8');
const DM = { role: 'dm', userId: 'dm' };

// A level 5 wizard with Fire Bolt and a goblin three hexes off; `wall` puts a wall between them (ready-made data only).
function scene(wall) {
  const s = newGame({ seed: 7 });
  for (const e of Object.values(s.entities)) if (e.side === 'foe') assert.ok(apply(s, { type: 'remove', actor: e.id }, DM).ok);
  const rec = derive({ name: 'Ria', class: 'wizard', level: 5, abilities: { str: 8, dex: 14, con: 14, int: 17, wis: 12, cha: 10 }, skills: ['arcana', 'history'], spells: ['fire-bolt'] }).record;
  assert.ok(apply(s, { type: 'addCharacter', record: rec, at: { q: -4, r: 3, z: 0 } }, DM).ok);
  const ria = Object.values(s.entities).find((e) => e.name === 'Ria'), G = gridOf(s.map);
  let gob = null;
  for (const c of G.range({ ...ria.pos, q: ria.pos.q + 3 }, 2)) {
    if (G.dist(c, ria.pos) < 3) continue;
    const r = apply(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: c.q, r: c.r, z: 0 } }, DM);
    if (r.ok) { gob = Object.values(s.entities).find((e) => e.side === 'foe'); break; }
  }
  assert.ok(gob, 'a goblin stands near her');
  if (wall) {
    const p = G.center(ria.pos), c = G.center(gob.pos), m = [(p[0] + c[0]) / 2, (p[1] + c[1]) / 2], len = Math.hypot(c[0] - p[0], c[1] - p[1]), n = [-(c[1] - p[1]) / len, (c[0] - p[0]) / len];
    assert.ok(apply(s, { type: 'mapEdit', ops: [{ op: 'wall', wall: { id: 'w1', kind: 'wall', level: s.map.levels[0].id, a: [m[0] + n[0] * 40, m[1] + n[1] * 40], b: [m[0] - n[0] * 40, m[1] - n[1] * 40] } }] }, DM).ok);
  }
  return { s, ria: Object.values(s.entities).find((e) => e.name === 'Ria'), gob };
}

test('a foe in range behind a wall is no target of Fire Bolt, and the engine says it is the wall', () => {
  const clear = scene(false);
  assert.ok(targetsFor(clear.s, clear.ria, { spell: 'fire-bolt' }).includes(clear.gob.id), 'in the clear the goblin is a target');
  const { s, ria, gob } = scene(true);
  assert.ok(!targetsFor(s, ria, { spell: 'fire-bolt' }).includes(gob.id), 'behind the wall it is none');
  const r = apply(structuredClone(s), { type: 'cast', actor: ria.id, spell: 'fire-bolt', target: gob.id }, DM);
  assert.equal(r.ok, false);
  assert.match(r.error, /^There is a wall between Ria and Goblin Warrior 1\.$/, 'the engine\'s own reason, the one the bar and the toast now use');
});

test('the bar says the engine\'s reason for the nearest foe, "nobody within" only where there is none to name', () => {
  assert.equal(W.nobodyWords('Fire Bolt', 120, { name: 'Archmage 1', feet: 15, why: 'There is a wall between Jed Skydancer and Archmage 1.' }), 'Fire Bolt: There is a wall between Jed Skydancer and Archmage 1');
  assert.equal(W.nobodyWords('Fire Bolt', 120, { name: 'Archmage 1', feet: 140 }), 'Fire Bolt: Archmage 1 is 140 ft away, and it reaches 120 ft');
  assert.match(app, /: spellNobody\(e, sp\);/, 'an armed creature spell with no one lit asks spellNobody');
  assert.match(app, /nearestFoe\(e, far, \(id\) => dry\(castAct\(\{ target: id \}\)\)\)/, 'which asks the engine on a copy, for the nearest foe');
  assert.match(app, /toast\((?:sightSay\()?dry\(castAct\(\{ target: id \}\)\)\)? \|\| `\$\{sp\.name\} can't reach/, 'and a tap on a foe it cannot reach says the engine\'s reason first (#1900: with what would do after it, where the reason is sight)');
});

test('the turn is framed with every foe in reach, and again when the hint bar grows, until the player takes the view', () => {
  assert.match(app, /FRAME_FOES = 12/, 'not the six nearest: the 7th and 8th stood cut by the edge with zoom to spare');
  assert.match(app, /turnFrame\(turnFramed, true\)/, 'the hint bar\'s resize frames the turn again');
  assert.match(app, /focus: \(id, rect\) => \{ turnFramed = null;/, 'Next target brings one creature to the middle and the refit lets go');
  assert.match(renderer, /if \(refit && this\.hand !== this\.handAt\) return false;/, 'a pan, a zoom or a turn of the player\'s since the last look drops it');
  assert.match(renderer, /Math\.hypot\(to\.x - this\.look\.x, to\.z - this\.look\.z\) > 0\.3\) return false;/, 'so does a view that stands anywhere else than that look left it');
  assert.match(renderer, /panBy\(c, dx, dy\); this\.hand\+\+;/);
  assert.match(renderer, /zoom\(f\) \{ this\.hand\+\+;/);
  assert.match(renderer, /#turned\(\) \{[^}]*this\.hand\+\+;/);
});

test('the aim\'s hint bar is put away while the reaction question\'s card waits for this viewer, and not otherwise', () => {
  assert.match(app, /\$\('hint'\)\.hidden = !hint \|\| questionUp\(\);/);
  assert.match(app, /const questionUp = \(\) => \{ if \(!S \|\| !answersAsk\(\)\) return false; const q = isDM\(\) \? S\.pending : S\.prompt; return !!q && !q\.waiting; \};/);
});
