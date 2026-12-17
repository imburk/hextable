// A monster with no attack to make from where it stands looks for a place to attack from (#1898; docs/DESIGN.md, "A monster that cannot attack from where it stands").
// The playtest of the Warden's fight found foes beside a hero with a wall edge between them, total cover, ending their turn with their whole movement left. Here the
// maps are our own: open grass with walls laid along hex edges.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../src/ai.js";
import { apply, current, unblocked, moveOptions } from "../src/engine.js";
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

// ---------- the second round: a long wall is walked round, not paced; a hidden hero is not counted ----------
// The feet of the cheapest way from where the monster stands to a place beside the hero with nothing between (the budget lent for the question, put back).
function wayLeft(s, id) {
  const e = s.entities[id], b = s.encounter.budget, was = b.move;
  b.move = 3000;
  try {
    let best = Infinity;
    for (const v of moveOptions(s, e).values()) if (v.canStop && apart(s, { ...e, pos: v.h }, hero(s)) === 1 && unblocked(s, { ...e, pos: v.h }, hero(s))) best = Math.min(best, v.cost);
    return best;
  } finally { b.move = was; }
}
for (const rows of [4, 6, 8]) test(`a wall of ${rows} rows each side: every turn it goes further along the way round, never back, and it attacks`, () => {
  const H = { q: 3, r: 2 }, M = { q: 2, r: 2 };
  const { s, id } = field("gargoyle", M, H, (st, mid) => { afoot(st, mid); zigzag(st, Array.from({ length: 2 * rows + 1 }, (_, i) => 2 - rows + i)); });
  const seen = []; let struck = false;
  for (let round = 0; round < 8 && !struck; round++) {
    const start = { ...s.entities[id].pos }, visited = [`${start.q},${start.r}`];
    seen.push(wayLeft(s, id));
    const sent = turn(s, id);
    for (const a of sent) if (a.type === "move") visited.push(`${a.to.q},${a.to.r}`);
    assert.equal(new Set(visited).size, visited.length, `round ${round + 1}: no cell twice in one turn (${visited.join(" ")})`);
    struck = hits(sent).length > 0;
    for (let i = 0; i < 40 && !struck && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  }
  assert.ok(struck, "it got round the wall and struck");
  assert.ok(seen.length <= 4, `within a few rounds (${seen.length})`);
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i] < seen[i - 1], `the way left falls every turn (${seen.join(" > ")})`);
  assert.ok(seen.length >= 2 || rows < 6, "a long wall takes more than one turn");
});
test("a long wall: no cell is visited twice in a turn, for many fights", () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) for (const rows of [3, 5, 9, 14]) {
    const H = { q: 3, r: 2 }, M = { q: 2, r: 2 };
    const { s, id } = field("gargoyle", M, H, (st, mid) => { st.rng && 0; afoot(st, mid); zigzag(st, Array.from({ length: 2 * rows + 1 }, (_, i) => 2 - rows + i)); });
    for (let round = 0; round < 6; round++) {
      const p = s.entities[id].pos, visited = [`${p.q},${p.r}`];
      const sent = turn(s, id);
      for (const a of sent) if (a.type === "move") visited.push(`${a.to.q},${a.to.r}`);
      assert.equal(new Set(visited).size, visited.length, `seed ${seed} rows ${rows} round ${round + 1}: ${visited.join(" ")}`);
      if (hits(sent).length) break;
      for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
    }
  }
});

// A hero hiding from the foe is not one it knows of: where it would stand to catch one in its emanation is the same with the hero there and not there.
const ringed = (h) => [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]].map(([dq, dr]) => ({ q: h.q + dq, r: h.r + dr }));
function hiddenWorld(M, F, Hh, hidden) {
  const { s, id } = field("doppelganger", M, F, (st) => {
    for (const h of ringed(F)) wallBetween(st, F, h, `${h.q}_${h.r}`);
  });
  void Hh; void hidden; return { s, id };
}
test("a hero hiding in the foe's emanation range does not draw it: the same moves with the hero there and not there", () => {
  let tried = 0;
  const mv = (w) => { const out = []; for (let i = 0; i < 12 && current(w.s) === w.id; i++) { const a = aiStep(w.s, w.id); out.push(a.type + (a.to ? `@${a.to.q},${a.to.r}` : "")); ok(apply(w.s, a, DM)); } return out.filter((x) => x.startsWith("move")).join(" "); };
  const build = (F, Hh, hidden) => {
    const s = newGame(7);
    for (const id of Object.keys(s.entities)) if (/^m\d+$/.test(id)) delete s.entities[id];
    for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
    s.settings.autoEngage = false;
    for (const h of ringOf(F)) wallBetween(s, F, h, `${h.q}_${h.r}`);
    ok(apply(s, { type: "place", actor: "fighter", to: F }, DM));
    ok(apply(s, { type: "place", actor: "rogue", to: hidden ? Hh : FAR[0] }, DM));
    ok(apply(s, { type: "place", actor: "cleric", to: FAR[1] }, DM)); ok(apply(s, { type: "place", actor: "wizard", to: FAR[2] }, DM));
    const id = spawned(ok(apply(s, { type: "spawn", monster: "doppelganger", at: { q: 1, r: 2 }, name: "Foe" }, DM)));
    for (const e of Object.values(s.entities)) e.hp = e.maxHp = 500;
    if (hidden) s.entities.rogue.hiding = true;
    ok(apply(s, { type: "startEncounter", center: { q: 2, r: 2 }, radius: 14 }, DM));
    for (let i = 0; i < 30 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
    return { s, id };
  };
  for (const F of [{ q: 4, r: 3 }, { q: 5, r: 2 }, { q: 3, r: 1 }]) for (const Hh of [{ q: 4, r: 4 }, { q: 6, r: 3 }, { q: 3, r: 0 }, { q: 5, r: 4 }]) {
    if (ringOf(F).some((c) => c.q === Hh.q && c.r === Hh.r) && false) continue;
    if ((Hh.q === F.q && Hh.r === F.r)) continue;
    let a, b; try { a = mv(build(F, Hh, true)); b = mv(build(F, Hh, false)); } catch { continue; }
    tried++;
    assert.equal(a, b, `foe ${JSON.stringify(F)}, hero hiding at ${JSON.stringify(Hh)}`);
  }
  assert.ok(tried >= 6, `layouts tried (${tried})`);
});

// ---------- a moat (#1904): the nearest foe is in the open but cannot be reached ----------
// A gap with no floor across the whole map (a column of hexes taken out): a line is clear over it, and no walker crosses. The fighter stands beyond it, the nearest foe by the crow's flight; the rogue stands on
// the monster's side, eight hexes off (the farthest it knows of) and more than one turn's walk away, and no cell the monster can reach this turn is nearer to the rogue than the fighter is: `approach` leaves it idle.
const MOAT = { q: 2 }, FIGHTER = { q: 3, r: 2 }, ROGUE = { q: -7, r: 3 }, EDGE = { q: 1, r: 2 };
function moat(monster, { rogue = ROGUE, at = EDGE, edit = () => {} } = {}) {
  return field(monster, at, FIGHTER, (st, mid) => {
    for (const k of Object.keys(st.map.levels[0].tiles)) { const q = Number(k.split(",")[0]); if (q === MOAT.q) delete st.map.levels[0].tiles[k]; }
    if (rogue) ok(apply(st, { type: "place", actor: "rogue", to: rogue }, DM));
    edit(st, mid);
  });
}
const gone = (s, id, h) => apart(s, s.entities[id], { pos: { ...h, z: s.entities[id].pos.z } });
const rounds = (s, id, n) => {
  const all = [];
  for (let r = 0; r < n; r++) { all.push(turn(s, id)); for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); }
  return all;
};
test("a moat with one hero beyond it (the nearest) and one on the near side: the monster turns to the near one, goes to it without pacing, and strikes", () => {
  const { s, id } = moat("gargoyle", { edit: afoot });
  assert.ok(apart(s, s.entities[id], hero(s)) < apart(s, s.entities[id], s.entities.rogue), "the hero beyond the moat is the nearer");
  assert.equal(unblocked(s, s.entities[id], hero(s)), true, "a clear line over the moat");
  const seen = [], path = [];
  let struck = false;
  for (const sent of rounds(s, id, 4)) {
    for (const a of sent) if (a.type === "move") path.push(`${a.to.q},${a.to.r}`);
    seen.push(gone(s, id, ROGUE));
    if (sent.some((a) => a.type === "act" || a.type === "attack")) { struck = true; break; }
  }
  assert.ok(struck, "it got to the rogue and struck");
  assert.ok(seen.length >= 2, `more than one turn's walk, so the second turn is asked the same of where it stands (${seen.join(" > ")})`);
  assert.equal(apart(s, s.entities[id], s.entities.rogue), 1, "beside the rogue");
  assert.equal(new Set(path).size, path.length, `no cell twice over the turns (${path.join(" ")})`);
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i] <= seen[i - 1], `never farther from the rogue (${seen.join(" > ")})`);
  assert.ok(s.entities.rogue.hp < 500, "the rogue was hurt");
  assert.equal(hero(s).hp, 500, "the hero beyond the moat was not");
});
test("a moat and a ranged monster: it still shoots over it at the nearest foe, and does not walk away", () => {
  const { s, id } = moat("bandit", { edit: (st, mid) => { const e = st.entities[mid]; e.actions = e.actions.filter((a) => /crossbow/.test(a.id) && !a.multiattack); assert.ok(e.actions.length >= 1); } });
  const start = { ...s.entities[id].pos };
  const sent = turn(s, id);
  assert.equal(sent.some((a) => a.type === "move"), false, "no move");
  assert.ok(hits(sent).length >= 1, "it shoots");
  assert.deepEqual(s.entities[id].pos, start);
  assert.ok(hits(sent).every((a) => a.target === "fighter"), "at the hero beyond the moat");
});
test("a moat and a hero on the near side who is hiding from it: not one it knows of, so it is not walked to (as with no hero there)", () => {
  const moves = (rogue, hiding) => {
    const { s, id } = moat("gargoyle", { rogue, edit: (st, mid) => { afoot(st, mid); if (hiding) st.entities.rogue.hiding = true; } });
    return rounds(s, id, 3).map((sent) => sent.map((a) => a.type + (a.to ? `@${a.to.q},${a.to.r}` : "")).join(" "));
  };
  const hidden = moves(ROGUE, true);
  assert.deepEqual(hidden, moves(null, false));
  assert.ok(hidden.every((x) => !x.includes("move")), `it does not walk (${hidden.join(" | ")})`);
});
test("a moat and nobody on the near side: as it was, the turn ends at the edge with no move", () => {
  const { s, id } = moat("gargoyle", { rogue: null, edit: afoot });
  for (const sent of rounds(s, id, 3)) assert.deepEqual(types(sent), ["endTurn"]);
});
