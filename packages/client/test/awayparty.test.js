// The party's characters who are elsewhere (packages/client/awayparty.js; docs/specs/travel.md, "The screens"; #2183). The client imports the rules as ./shared,
// so the test lays them side by side in a temporary folder.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, cpSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'away-'));
mkdirSync(join(tmp, 'shared'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
for (const f of readdirSync(join(here, '..'))) if (f.endsWith('.js')) cpSync(join(here, '..', f), join(tmp, f));
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (p) => import(pathToFileURL(join(tmp, p)));
const AW = await load('awayparty.js');
const { apply } = await load('shared/engine.js');
const { newGame } = await load('shared/scenario.js');
const { view } = await load('shared/view.js');
const { indexOf, nodeMapOf, fillMap } = await load('shared/worldpack.js');
const { riverPack } = await import(pathToFileURL(join(here, '../../rules/test/fixtures/world-pack.js')));

const pack = riverPack(), DM = { role: 'dm', userId: 'dm' };
function play(s, ...actions) {
  for (const a of actions) {
    const r = apply(s, a.type === 'worldIndex' ? a : fillMap(s, a, pack), { ...DM, nodeMap: (id) => nodeMapOf(s, id, pack) });
    assert.ok(r.ok, `${a.type}: ${r.error}`);
  }
  return s;
}
// The fighter and the rogue in the port city (in play); the cleric and the wizard left at the keep.
function split() {
  const s = newGame({});
  s.entities.fighter.owner = 'pat'; s.entities.rogue.owner = 'pat'; s.entities.cleric.owner = 'sam'; s.entities.wizard.owner = 'sam';
  return play(s, { type: 'worldIndex', index: indexOf(pack, 'a'.repeat(64)) }, { type: 'loadMap', node: 'keep' }, { type: 'loadMap', node: 'port', who: ['fighter', 'rogue'] });
}
const seat = (s, u) => view(s, { role: 'player', userId: u });

test('a place in the words of the bar', () => {
  assert.equal(AW.atWords('The keep'), 'At the keep');
  assert.equal(AW.atWords('Saltmarsh'), 'At Saltmarsh');
  assert.equal(AW.atWords(undefined), 'Somewhere else');
});

test('the DM sees every character elsewhere, a player what their view holds; the watcher is told apart', () => {
  const s = split();
  assert.deepEqual(AW.awayList(s, true).map((r) => [r.id, r.where]), [['cleric', 'At Greywatch (small keep)'], ['wizard', 'At Greywatch (small keep)']]);
  assert.deepEqual([...AW.watchingIds(s)], ['sam'], 'Pat has characters in play');
  for (const u of ['pat', 'sam']) assert.deepEqual(AW.awayList(seat(s, u), false).map((r) => [r.id, r.where]).sort(), [['cleric', 'At Greywatch (small keep)'], ['wizard', 'At Greywatch (small keep)']], u);
  s.entities.fighter.owner = 'sam';
  assert.deepEqual([...AW.watchingIds(s)], [], 'one character in play is enough');
});

test('the sheet is read and not changed: nothing on it to press, for either seat', () => {
  const s = split(), v = seat(s, 'sam');
  for (const [S, dm] of [[s, true], [v, false]]) {
    const row = AW.awayList(S, dm).find((r) => r.id === 'cleric'), html = AW.awaySheetHtml(S, row, dm);
    assert.match(html, /At Greywatch \(small keep\)\. This sheet can be read, not changed\./);
    assert.match(html, new RegExp(`HP ${s.parked.keep.entities.cleric.hp} / `));
    assert.match(html, /Spells/);
    assert.doesNotMatch(html, /<button|<input|<select|data-skill|data-feat-use/);
  }
});
