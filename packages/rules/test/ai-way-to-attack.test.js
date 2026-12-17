// A monster with no attack to make from where it stands looks for a place to attack from (#1898; docs/DESIGN.md, "A monster that cannot attack from where it stands").
// The playtest of the Warden's fight found foes beside a hero with a wall edge between them, total cover, ending their turn with their whole movement left. Here the
// maps are our own: open grass with walls laid along hex edges.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../src/ai.js";
import { apply, current, unblocked } from "../src/engine.js";
import { apart } from "../src/space.js";
import { gridOf } from "../src/grid.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const FAR = [{ q: -13, r: 0 }, { q: -13, r: 1 }, { q: -12, r: 0 }, { q: -12, r: 1 }];
const PARTY = ["fighter", "rogue", "cleric", "wizard"];
const spawned = (r) => r.events.find((x) => x.type === "spawned").id;
const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6;

// A wall along the edge two neighbouring hexes share.
function wallBetween(s, h1, h2, n) {
  const G = gridOf(s.map), a = G.corners(h1, 1), b = G.corners(h2, 1);
  const shared = a.filter((p) => b.some((q) => near(p, q)));
  assert.equal(shared.length, 2, `${JSON.stringify(h1)} and ${JSON.stringify(h2)} share an edge`);
  s.map.walls.push({ id: `t-w${n}`, level: s.map.levels[0].id, a: shared[0], b: shared[1], kind: "wall" });
}
// The wall line that separates the columns q = 2 and q = 3 for rows 0 to 4: a zigzag of ten edges.
function zigzag(s, rows = [0, 1, 2, 3, 4]) {
  let n = 0;
  for (const r of rows) { wallBetween(s, { q: 2, r }, { q: 3, r }, n++); wallBetween(s, { q: 2, r }, { q: 3, r: r - 1 }, n++); }
}
const ringOf = (h) => [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]].map(([dq, dr]) => ({ q: h.q + dq, r: h.r + dr }));

// Open grass, one hero at `hero` (the rest off the field), the monster at `at` on its turn, everyone with Hit Points to last.
function field(monster, at, hero, edit = () => {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (/^m\d+$/.test(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  PARTY.forEach((id, i) => ok(apply(s, { type: "place", actor: id, to: i === 0 ? hero : FAR[i] }, DM)));
  const id = spawned(ok(apply(s, { type: "spawn", monster, at, name: "Foe" }, DM)));
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 500;
  edit(s, id);
  ok(apply(s, { type: "startEncounter", center: { q: 3, r: 2 }, radius: 10 }, DM));
  for (let i = 0; i < 30 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), id);
  return { s, id };
}
// The monster's turn as the DM's auto-play plays it: every step accepted.
function turn(s, id) {
  const sent = [];
  for (let n = 0; n < 25 && s.encounter && current(s) === id; n++) {
    const a = aiStep(s, id);
    assert.ok(a, "the AI has a step");
    sent.push(a);
    ok(apply(s, a, DM));
  }
  assert.ok(sent.length < 25, "the turn ends");
  return sent;
}
const afoot = (st, mid) => { st.entities[mid].speeds = { walk: 30 }; };           // the gargoyle's wings are left out: a walker
const types = (sent) => sent.map((a) => a.type);
const hero = (s) => s.entities.fighter;
const hits = (sent) => sent.filter((a) => a.type === "act" || a.type === "attack");

test("beside a hero with a wall edge between them (total cover), a melee monster steps to a place beside the hero it can strike from, and strikes", () => {
  const H = { q: 3, r: 2 }, M = { q: 2, r: 2 };
  const { s, id } = field("gargoyle", M, H, (st, mid) => { afoot(st, mid); wallBetween(st, M, H, 0); });
  assert.equal(unblocked(s, s.entities[id], hero(s)), false, "the wall is total cover");
  assert.equal(apart(s, s.entities[id], hero(s)), 1);
  const sent = turn(s, id);
  assert.deepEqual(types(sent).slice(0, 2), ["move", "act"]);
  assert.equal(sent[0].to.q === M.q && sent[0].to.r === M.r, false);
  assert.equal(apart(s, s.entities[id], hero(s)), 1, "beside the hero");
  assert.equal(unblocked(s, s.entities[id], hero(s)), true, "from a place with nothing between");
  assert.equal(sent.filter((a) => a.type === "move").length, 1, "one move, not to and fro");
  assert.ok(hero(s).hp < 500, "the strike landed");
});

test("a wall with a way round: it walks the cheapest way to a place it can strike from, when that is within its feet", () => {
  const H = { q: 3, r: 2 }, M = { q: 2, r: 2 };
  const { s, id } = field("gargoyle", M, H, (st, mid) => { afoot(st, mid); zigzag(st); });
  const sent = turn(s, id);
  assert.equal(sent[0].type, "move");
  assert.equal(sent.filter((a) => a.type === "move").length, 1);
  assert.ok(hits(sent).length >= 1, "it strikes after the walk");
  assert.equal(apart(s, s.entities[id], hero(s)), 1);
  assert.equal(unblocked(s, s.entities[id], hero(s)), true);
});

test("a wall with a way round that is longer than its feet: it walks as far along the way as the turn allows, and next turn gets there", () => {
  const H = { q: 3, r: 2 }, M = { q: 2, r: 2 };
  const { s, id } = field("gargoyle", M, H, (st, mid) => { afoot(st, mid); zigzag(st, [-3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7]); });
  const start = { ...s.entities[id].pos };
  const first = turn(s, id);
  assert.equal(hits(first).length, 0, "it cannot reach this turn");
  assert.equal(types(first)[0], "move", "it does not stand still");
  const after = s.entities[id].pos;
  assert.notDeepEqual([after.q, after.r], [start.q, start.r]);
  // The next round it is on the way and gets round the wall's end.
  for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  const second = turn(s, id);
  assert.ok(hits(second).length >= 1, "it strikes the next turn");
  assert.equal(unblocked(s, s.entities[id], hero(s)), true);
});

test("no way at all (the hero is walled in on every side): its turn ends at once, with no move to and fro", () => {
  const H = { q: 3, r: 2 }, M = { q: 2, r: 2 };
  const { s, id } = field("gargoyle", M, H, (st, mid) => { afoot(st, mid); ringOf(H).forEach((h, i) => wallBetween(st, H, h, i)); });
  assert.deepEqual(types(turn(s, id)), ["endTurn"]);
});

test("no way at all, and the hero farther off: it comes nearer as it did and the turn ends", () => {
  const H = { q: 6, r: 2 }, M = { q: 0, r: 2 };
  const { s, id } = field("gargoyle", M, H, (st, mid) => { afoot(st, mid); ringOf(H).forEach((h, i) => wallBetween(st, H, h, i)); });
  const sent = turn(s, id);
  assert.equal(hits(sent).length, 0);
  assert.equal(sent.at(-1).type, "endTurn");
  assert.ok(sent.filter((a) => a.type === "move").length <= 2);
});

test("a ranged monster behind a wall: it steps to a place it can shoot from, and shoots", () => {
  const H = { q: 4, r: 2 }, M = { q: 2, r: 2 };
  const { s, id } = field("bandit", M, H, (st, mid) => { zigzag(st); const e = st.entities[mid]; e.actions = e.actions.filter((a) => /crossbow/.test(a.id) && !a.multiattack); assert.ok(e.actions.length >= 1); });
  assert.equal(unblocked(s, s.entities[id], hero(s)), false);
  const sent = turn(s, id);
  assert.equal(sent[0].type, "move");
  assert.ok(hits(sent).length >= 1, "it shoots");
  assert.equal(unblocked(s, s.entities[id], hero(s)), true);
});

test("a flyer beside a hero across a wall edge: it moves and strikes", () => {
  const H = { q: 3, r: 2 }, M = { q: 2, r: 2 };
  const { s, id } = field("animated-flying-sword", M, H, (st) => wallBetween(st, M, H, 0));
  assert.equal(unblocked(s, s.entities[id], hero(s)), false);
  const sent = turn(s, id);
  assert.equal(sent[0].type, "move");
  assert.ok(hits(sent).length >= 1, "it strikes");
  assert.equal(unblocked(s, s.entities[id], hero(s)), true);
});

test("a monster that can strike from where it stands does not move (nothing changes for it)", () => {
  const H = { q: 3, r: 2 }, M = { q: 2, r: 2 };
  const { s, id } = field("gargoyle", M, H, afoot);
  const sent = turn(s, id);
  assert.equal(sent.some((a) => a.type === "move"), false);
  assert.ok(hits(sent).length >= 1);
});
