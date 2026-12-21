// #2041 (dress rehearsal KT49, minor 4): the phones are told of a room the DM shows and of a turn the DM skips, a fall stays as the last line on every phone, and the line at ground not shown says to ask the DM.
// All of it is read from events a viewer was already sent (view-events.js); nothing is added to a view and the engine is as it was. The page code is laid beside the rules as ./shared.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'revealtoast-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { noticeToast, lastLineOwns, askTheDm, fallLine } = await import(pathToFileURL(join(tmp, 'logview.js')));
const LL = await import(pathToFileURL(join(tmp, 'lastline.js')));
const { apply, current } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));
const { view, viewEvents } = await import(pathToFileURL(join(tmp, 'shared/view.js')));
const app = readFileSync(join(here, '../app.js'), 'utf8');
const DM = { role: 'dm', userId: 'dm' }, PAT = { role: 'player', userId: 'pat' };
const must = (s, a, who = DM) => { const r = apply(s, a, who); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };

function yard() {
  const s = newGame(5), lv = s.map.levels[0];
  s.map.regions.push({ id: 'gate', name: '2. Gatehouse yard', level: lv.id, hexes: ['5,0', '6,0', '5,1', '6,-1'], revealed: false });
  s.map.regions.push({ id: 'cellar', name: 'Cellar', level: lv.id, hexes: ['9,0', '10,0'], revealed: false });
  for (const id of ['wizard', 'fighter', 'cleric', 'rogue']) { s.entities[id].owner = 'pat'; s.entities[id].ownerName = 'Pat'; }
  return s;
}
const words = (ev) => (ev.type === 'region' ? [`The party sees ${ev.name}.`] : ev.type === 'skipped' ? [`The DM skipped ${ev.id}'s turn.`] : null);

test('the DM showing a room toasts the region name on a phone that is sent it, and only where its own map has it', () => {
  const s = yard(), r = must(s, { type: 'revealRegion', region: 'gate', revealed: true });
  const told = viewEvents(r.events, s, PAT).filter((e) => e.type === 'region'), map = view(s, PAT).map;
  assert.equal(told.length, 1, 'players are sent the event as it is');
  assert.deepEqual(noticeToast(told[0], words(told[0]), { map, items: told.map((ev) => ({ ev })) }), { text: 'The party sees 2. Gatehouse yard.', ms: 4500 });
  assert.equal(noticeToast(told[0], words(told[0]), { map: { regions: [] }, items: [] }), null, 'a viewer whose map does not have the region is told nothing of it');
  assert.equal(noticeToast(told[0], words(told[0]), { map: { regions: [{ id: 'gate', revealed: false }] }, items: [] }), null);
  assert.equal(noticeToast(told[0], null, { map, items: [] }), null, 'a roof layer has no line (describe), so no toast');
});

test('walking into a room shows it too, and the walker sees that: no toast when the same update moves someone', () => {
  const ev = { type: 'region', region: 'gate', name: 'Gatehouse yard' }, map = { regions: [{ id: 'gate', revealed: true }] };
  assert.equal(noticeToast(ev, words(ev), { map, items: [{ ev: { type: 'moved', id: 'rogue' } }, { ev }] }), null);
  assert.ok(noticeToast(ev, words(ev), { map, items: [{ ev }] }));
});

test("the DM's skipped turn is toasted to every seat that is sent it, and a creature the party does not know of is told of to nobody", () => {
  const s = yard();
  must(s, { type: 'startEncounter', center: s.entities.fighter.pos, radius: 30 });
  for (let i = 0; i < 40 && s.entities[current(s)].owner !== 'pat'; i++) must(s, { type: 'endTurn', actor: current(s) });
  const id = current(s), r = must(s, { type: 'endTurn', actor: id, skip: true });
  for (const who of [PAT, DM, { role: 'player', userId: 'sam' }]) {
    const ev = viewEvents(r.events, s, who).find((e) => e.type === 'skipped');
    assert.ok(ev, `${who.userId} is sent it`);
    assert.deepEqual(noticeToast(ev, words(ev), { map: null, items: [{ ev }] }), { text: `The DM skipped ${id}'s turn.`, ms: 4500 });
  }
  assert.equal(noticeToast({ type: 'skipped', id }, null, {}), null, 'no line, no toast');
  assert.equal(noticeToast({ type: 'turn', id }, ['x'], {}), null, 'nothing else is a notice');
});

test("a fall stays as the last line of a player who does not own the faller, and of the faller; another's attack still does not", () => {
  const fell = { type: 'fell', id: 'zaarth', feet: 30, level: 'Cellars' }, say = [fallLine(fell, (i) => i), 'bad'];
  const mine = (id) => id === 'pip', now = 1000;
  const other = LL.create();
  LL.feed(other, fell, say, { owns: lastLineOwns(fell, mine), now });
  assert.equal(LL.choose(other, { now, any: true })?.text, 'zaarth falls 30 ft into the Cellars.');
  const own = LL.create();
  LL.feed(own, fell, say, { owns: lastLineOwns(fell, (id) => id === 'zaarth'), now });
  assert.equal(LL.choose(own, { now, any: true })?.text, 'zaarth falls 30 ft into the Cellars.');
  const atk = { type: 'damage', target: 'zaarth', actor: 'm1' }, quiet = LL.create();
  LL.feed(quiet, atk, ['Goblin hits Zaarth.', ''], { owns: lastLineOwns(atk, mine), now });
  assert.equal(LL.choose(quiet, { now, any: true }), null, 'only a fall is everyone\'s');
  assert.equal(lastLineOwns(atk, mine), mine);
});

test('the line at ground the DM has not shown says to ask the DM', () => {
  assert.equal(askTheDm('The DM has not shown that yet.'), 'The DM has not shown that yet; ask the DM.');
  assert.equal(askTheDm(''), '');
  assert.ok(!/nothing|rock|room|wall|empty/i.test(askTheDm('The DM has not shown that yet.')), 'still says nothing of what lies there');
});

test('app.js plays them: the notice toast, the fall as everyone\'s last line, the ask on a tap past the edge', () => {
  assert.match(app, /noticeToast\(ev, line, \{ map: S\.map, items: ctx\?\.update\?\.items \}\)/);
  assert.match(app, /\(T\.solo \|\| !isDM\(\) \|\| ev\.type === 'skipped'\)\) toast\(nt\.text, true, nt\.ms\)/, 'the DM who showed the room needs no toast; a skip is told to every seat');
  assert.match(app, /owns: lastLineOwns\(ev, llOwns\)/);
  assert.match(app, /askTheDm\(pastEdge\(/);
});
