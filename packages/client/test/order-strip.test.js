// The order strip (docs/specs/player-screen.md, Decision 2; #1954): a chip to a turn, the viewer's own says "You", a slot the viewer is not sent is one blank chip, and on a narrow width the
// strip starts where the current turn (and, when both fit, the viewer's own next one) is in view. The client imports the rules as ./shared, so the test lays the two side by side, as tracker.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'order-strip-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { orderChips, orderHTML, chipsSig, keepInView, chipLabel } = await import(pathToFileURL(join(tmp, 'tracker.js')));
const { apply, current } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));
const { view } = await import(pathToFileURL(join(tmp, 'shared/view.js')));

const DM = { role: 'dm', userId: 'dm' }, PAT = { role: 'player', userId: 'pat' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const mineOf = (e) => e.owner === 'pat';

// The valley, Pat plays the fighter, and a goblin the party cannot see is in the fight.
function fight() {
  const s = newGame(7);
  ok(apply(s, { type: 'claim', entity: 'fighter', user: 'pat', userName: 'pat' }, PAT));
  ok(apply(s, { type: 'setting', key: 'sight', value: 'light' }, DM));
  const foe = Object.values(s.entities).find((e) => e.side === 'foe');
  const ghost = s.entities[ok(apply(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: foe.pos.q + 1, r: foe.pos.r }, name: 'Secretgoblin' }, DM)).events[0].id];
  ok(apply(s, { type: 'condition', actor: ghost.id, condition: 'invisible' }, DM));
  ok(apply(s, { type: 'place', actor: 'fighter', to: { q: foe.pos.q - 1, r: foe.pos.r } }, DM));
  ok(apply(s, { type: 'startEncounter', center: foe.pos }, DM));
  return { s, ghost };
}
const chip = (name, o = {}) => ({ key: name, name, now: false, you: false, dead: false, unseen: false, ...o });

test('no chips outside a fight', () => {
  assert.deepEqual(orderChips(newGame(7), mineOf), []);
  assert.deepEqual(orderChips(null, mineOf), []);
});

test('one chip to a turn, in the order of the fight, one of them current, and only my own say You', () => {
  const { s } = fight();
  const chips = orderChips(s, mineOf);
  assert.deepEqual(chips.map((c) => c.id), s.encounter.order.map((o) => o.id));
  assert.equal(chips.filter((c) => c.now).length, 1);
  assert.equal(chips.find((c) => c.now).id, current(s));
  assert.deepEqual(chips.filter((c) => c.you).map((c) => c.id), ['fighter']);
  const html = orderHTML(chips);
  assert.equal((html.match(/class="ord-you"/g) ?? []).length, 1, 'one "You"');
  assert.match(html, /<span class="ord-n">[^<]*<\/span><span class="ord-you">You<\/span>/, 'under the name');
  assert.equal((html.match(/aria-current="true"/g) ?? []).length, 1);
  assert.match(chipLabel(chips.find((c) => c.id === 'fighter')), /, you/);
});

test('a player is sent nothing of a creature they cannot see until its turn, and then one blank chip: no name, no id, no number', () => {
  const { s, ghost } = fight();
  let sawBlank = false;
  for (let i = 0; i < 20; i++) {
    const V = view(s, PAT), chips = orderChips(V, mineOf), blank = chips.filter((c) => c.unseen);
    assert.equal(chips.length, V.encounter.order.length, 'a chip to a turn the view sends');
    assert.ok(blank.length <= 1);
    const html = orderHTML(chips);
    assert.ok(!html.includes('Secretgoblin') && !html.includes(ghost.id) && !JSON.stringify(chips).includes(ghost.id), 'the unseen name and id are nowhere in the strip');
    if (blank.length) {
      sawBlank = true;
      assert.deepEqual(Object.keys(blank[0]).sort(), ['dead', 'key', 'name', 'now', 'unseen', 'you']);
      assert.equal(blank[0].name, '');
      const one = orderHTML(blank);
      assert.match(one, /class="ord[^"]*unseen[^"]*"[^>]*aria-label="Someone unseen[^"]*"><\/button>/);
      assert.ok(!/\d/.test(one.replace(/data-ord="[^"]*"/, '')), 'no number');
    }
    ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  }
  assert.ok(sawBlank, 'the unseen goblin had a turn');
});

test("an unseen creature's turn is the current chip, still blank", () => {
  const { s } = fight();
  for (let i = 0; i < 20; i++) {
    const V = view(s, PAT), c = orderChips(V, mineOf).find((x) => x.now);
    if (c?.unseen) { assert.equal(c.name, ''); assert.match(chipLabel(c), /^Someone unseen, turn now$/); return; }
    ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  }
  assert.fail('the unseen goblin never had the turn');
});

test('a dead creature keeps its chip, struck, and says no You', () => {
  const { s } = fight();
  s.entities.fighter.dead = true;
  const c = orderChips(s, mineOf).find((x) => x.id === 'fighter');
  assert.equal(c.dead, true); assert.equal(c.you, false);
  assert.match(orderHTML([c]), /class="ord dead"/);
});

test('narrow strip: the current turn is in view, and my next turn with it when both fit', () => {
  // six chips of 60 px (gap included) and a room for three
  const names = ['A', 'B', 'C', 'D', 'E', 'F'], w = names.map(() => 60);
  const at = (now, you) => names.map((n, i) => chip(n, { now: i === now, you: i === you }));
  assert.equal(keepInView(at(1, 2), w, 180), 1, 'current B, mine C next to it: starts at B');
  assert.equal(keepInView(at(1, 3), w, 180), 1, 'mine D is the third chip: both fit');
  assert.equal(keepInView(at(1, 4), w, 180), 1, 'mine E does not fit with B: the current turn wins');
  assert.equal(keepInView(at(4, 1), w, 180), 3, 'mine is next round and B..E cannot fit: the current turn, with no gap at the right: D');
  assert.equal(keepInView(at(2, 0), w, 180), 0, 'mine A (next round) and the current C fit together: starts at A');
  assert.equal(keepInView(at(5, 4), w, 180), 3, 'the last turn: no empty room at the right');
  assert.equal(keepInView(at(0, 1), w, 1000), 0, 'everything fits: no scroll');
  assert.equal(keepInView(at(2, 2), w, 180), 2, 'my own turn is the current one');
  assert.equal(keepInView(at(2, -1), w, 180), 2, 'none of mine: the current turn');
  assert.equal(keepInView([], [], 100), 0);
});

test('a chip of mine that is dead is not my next turn', () => {
  const names = ['A', 'B', 'C', 'D'], w = names.map(() => 60);
  const chips = names.map((n, i) => chip(n, { now: i === 0, you: i === 1 || i === 3, dead: i === 1 }));
  chips[1].you = false;       // orderChips never marks a dead creature
  assert.equal(keepInView(chips, w, 120), 0, 'D does not fit with A: the current turn');
});

// #2020 (T1a): the strip is on the DM's screen too.
test('the DM\'s strip says the round and, under a hero another player plays, that player\'s name', () => {
  const s = fight().s; s.encounter.turn = s.encounter.order.findIndex((o) => o.id === 'fighter');
  const by = (e) => (e.owner === 'pat' ? 'Pat' : null);
  const chips = orderChips(s, (e) => e.side === 'party' && !e.owner, { player: by });
  const f = chips.find((c) => c.id === 'fighter'), c = chips.find((x) => x.id && x.id !== 'fighter' && !s.entities[x.id].owner);
  assert.equal(f.by, 'Pat'); assert.equal(c.by, '');
  assert.match(chipLabel(f), /Pat/);
  const html = orderHTML(chips, { round: 2 });
  assert.match(html, /^<span class="ord-round" data-round="2">Round 2<\/span><button/, 'the round stands at the start, and is no chip');
  assert.equal((html.match(/class="ord-by"/g) ?? []).length, 1, 'one name, under Pat\'s hero');
  assert.ok(!orderHTML(chips).includes('ord-round'), 'no round given, no label');
  assert.notEqual(chipsSig(chips), chipsSig(orderChips(s, () => false, { player: () => null })), 'the strip is redrawn when a player\'s name arrives');
  assert.deepEqual(orderChips(s, () => false).map((x) => x.by), chips.map(() => ''), 'a viewer who is told no names has none');
});

