// #2048 (dress rehearsal KT50, finding 2): a hero opened a door and stood beside it; the room behind stayed unseen and the DM was offered nothing on the die. The offer of #2035 ("... is close and not shown", Reveal)
// now covers the room behind an open way (a door, a gate, a raised portcullis) that a party creature stands beside, even where it stands so that every straight line from it to that room meets a wall.
// Laid out beside the rules as ./shared, as objectstate.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'doorreveal-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { roomsNearParty, roomsBehind, revealAction, objectRows } = await imp('objectstate.js');
const { newGame } = await imp('shared/scenario.js');
const { apply } = await imp('shared/engine.js');
const { STOCK_MAPS } = await imp('shared/content/maps/index.js');
const DM = { role: 'dm' };

// The stock keep, the yard shown and every other room not: the Stable doors (o7) are on the yard's edge, between the yard's hex 4,6 and the stable's 5,6 (and the yard's 5,5 and the stable's).
function keep(state = 'open') {
  const s = newGame(7);
  s.map = structuredClone(STOCK_MAPS.find((m) => m.id === 'keep').map);
  for (const r of s.map.regions) r.revealed = r.id === 'yard';
  const pcs = Object.values(s.entities).filter((e) => e.kind === 'pc');
  pcs.forEach((p, i) => { if (i) p.dead = true; });
  const door = s.map.objects.find((o) => o.id === 'o7');
  door.state = state;
  return { s, pc: pcs[0], door, at: (q, r) => { pcs[0].pos = { q, r, z: 0 }; return roomsNearParty(s).map((x) => x.id); } };
}

test('a hero beside an open door whose far side is a room not shown: the DM is offered that room, wherever the hero stands beside it', () => {
  const { s, door, at } = keep();
  assert.deepEqual(roomsBehind(s, door).map((r) => r.id), ['stable'], 'the way\'s own row offers it');
  assert.deepEqual(at(4, 6), ['stable'], 'on the yard side, off the line to every hex of the stable that is near');
  assert.deepEqual(at(4, 7), ['stable'], 'and on the other side of the door\'s hex');
  assert.deepEqual(at(5, 5), ['stable'], 'on the door\'s own hex');
  assert.deepEqual(at(6, 5), ['stable'], 'a hero in the stable, with the way open: the room it stands in is not shown either');
  const offer = roomsNearParty(s)[0], act = revealAction(s, offer.id);
  assert.equal(act.type, 'revealRegion', 'the offer is the Rooms and foes list\'s own action');
  assert.ok(apply(structuredClone(s), act, DM).ok, 'and the engine takes it');
});

test('and no more than that: a closed door, a hero away from it, a room shown already, nobody of the party alive', () => {
  const closed = keep('closed');
  assert.deepEqual(closed.at(4, 6), [], 'closed: the way\'s own offer once it is open (#2009), not the die\'s');
  const { s, pc, at } = keep();
  assert.deepEqual(at(-12, 8), [], 'far from the door: nothing');
  assert.deepEqual(at(4, 6), ['stable']);
  s.map.regions.find((r) => r.id === 'stable').revealed = true;
  assert.deepEqual(roomsNearParty(s), [], 'shown already');
  s.map.regions.find((r) => r.id === 'stable').revealed = false;
  pc.dead = true;
  assert.deepEqual(roomsNearParty(s), [], 'nobody of the party near it');
  pc.dead = false; pc.pos = { q: 4, r: 6, z: 0 };
  s.map.objects.find((o) => o.id === 'o7').state = 'broken';
  assert.ok(objectRows(s).length > 0 && roomsNearParty(s).map((r) => r.id).includes('stable'), 'a broken door is open too');
});

test('a raised portcullis is an open way as well, and a map with no regions has no offer', () => {
  const { s, pc } = keep();
  const gate = s.map.objects.find((o) => /portcullis/.test(o.def));
  assert.ok(gate, 'the keep has one');
  gate.state = 'raised';
  const rooms = roomsBehind(s, gate);
  pc.pos = { q: gate.at.q, r: gate.at.r, z: 0 };
  for (const r of rooms) assert.ok(roomsNearParty(s).some((x) => x.id === r.id), `${r.id} is offered beside the raised gate`);
  assert.deepEqual(roomsNearParty({ map: { regions: [], levels: [], objects: [] }, entities: {} }), []);
});
