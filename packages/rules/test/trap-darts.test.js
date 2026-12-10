// Poisoned Darts: each creature's own count of darts (#1577, DEBT T272 (6), T307 (3)). The SRD: "Each creature in the darts' path must succeed on a DC 13 Dexterity saving throw or be struck by 1d3 darts, taking 3 (1d6)
// Poison damage per dart." A `times` that is dice is rolled for each creature the steps reach, when its damage is rolled, which is after the save (a creature that saves rolls no count) and not before anyone's save,
// once for everyone as it was. Every test goes through apply(). docs/specs/maps-and-objects.md, "Build notes: a count of darts for each creature (#1577)".
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT, PACKS } from "../src/content/index.js";
import { lintPack } from "../src/content/schema.js";
import { apply } from "../src/engine.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { roll } from "../src/rng.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const of = (res, type) => res.events.filter((e) => e.type === type);
const thing = (id, def, q, r, more = {}) => ({ id, def, level: "ground", at: { q, r }, state: CONTENT.objects[def].initial, ...more });

// An open stone floor with the given objects on it. Pat's fighter stands at -2,0 and the wizard at 2,0; the cleric and the rogue are out of the way.
function floor(objects = []) {
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: "stone" }]));
  const s = newGame(8);
  ok(apply(s, { type: "loadMap", map: newMap({ id: "floor", name: "A floor", starts: [{ q: -4, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }], objects }) }, DM));
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT);
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -2, r: 0 } }, DM));
  [["wizard", 2, 0], ["cleric", 5, -4], ["rogue", 5, -3]].forEach(([id, q, r]) => ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM)));
  for (const e of Object.values(s.entities)) if (e.side === "party") e.hp = e.maxHp = 400;
  return s;
}
const walkTo = (s, q, r, actor = "fighter") => ok(apply(s, { type: "move", actor, to: { q, r } }, actor === "fighter" ? PAT : DM));
const darts = (save) => floor([thing("d", "poisoned-darts", 0, 0, { state: "found", dc: { save } })]);
// The stream of dice a walk onto the plate used: `rolls` made on a copy of the state from the same place, to be compared with where the real one ended.
const replay = (before, rolls) => { const c = structuredClone(before); const out = rolls(c); return { out, rng: c.rng }; };

test("a save that holds rolls no count of darts: the creature draws its save and nothing else", () => {
  const s0 = darts(1);
  for (let seed = 1; seed < 20; seed++) {
    const s = structuredClone(s0); s.rng = seed;
    const before = structuredClone(s);
    const r = walkTo(s, 0, 0);
    assert.equal(of(r, "save")[0].success, true);
    assert.equal(of(r, "damage").length, 0);
    assert.equal(s.rng, replay(before, (c) => roll(c, "1d20")).rng, "one die was drawn, the save's: no 1d3 came before it");
  }
});

test("a failed save rolls the count after the save, then one 1d6 for each dart", () => {
  const s0 = darts(40);
  const counts = new Set();
  for (let seed = 1; seed < 40; seed++) {
    const s = structuredClone(s0); s.rng = seed;
    const before = structuredClone(s);
    const r = walkTo(s, 0, 0);
    const hit = of(r, "damage")[0];
    const mine = replay(before, (c) => { roll(c, "1d20"); const n = roll(c, "1d3").total; const darts_ = Array.from({ length: n }, () => roll(c, "1d6")); return { n, total: darts_.reduce((t, x) => t + x.total, 0) }; });
    assert.equal(hit.dice.length, mine.out.n, "the darts are the count rolled after the save");
    assert.equal(hit.amount, mine.out.total);
    assert.equal(s.rng, mine.rng, "the save, the count and the darts, in that order, and nothing more");
    counts.add(mine.out.n);
  }
  assert.deepEqual([...counts].sort(), [1, 2, 3]);
});

// Poisoned Darts has no `area` or `cone` (the SRD gives the darts no path), so a trap that reaches several creatures is built here, from the same steps: a Cone, as the Fire-Casting Statue's is.
function withCone(run) {
  const def = structuredClone(CONTENT.objects["poisoned-darts"]);
  def.id = "test-dart-fan";
  def.triggers[0] = { ...def.triggers[0], cone: 15, effects: def.triggers[0].effects.filter((x) => !x.manual) };
  CONTENT.objects[def.id] = def;
  try { return run(); } finally { delete CONTENT.objects[def.id]; }
}

test("each creature a trap reaches rolls a count of its own, after its own save", () => {
  withCone(() => {
    const s0 = floor([thing("d", "test-dart-fan", 0, 0, { state: "found", dc: { save: 40 }, aim: { q: 3, r: 0 } })]);
    ok(apply(s0, { type: "place", actor: "fighter", to: { q: -1, r: 0 } }, DM));
    const differ = [];
    for (let seed = 1; seed < 60; seed++) {
      const s = structuredClone(s0); s.rng = seed;
      const r = walkTo(s, 0, 0);
      const hits = of(r, "damage");
      assert.deepEqual(hits.map((h) => h.target).sort(), ["fighter", "wizard"], "both are struck: each failed its own save");
      const n = Object.fromEntries(hits.map((h) => [h.target, h.dice.length]));
      assert.ok(Object.values(n).every((k) => k >= 1 && k <= 3));
      if (n.fighter !== n.wizard) differ.push(seed);
    }
    assert.ok(differ.length > 5, "the two counts are not one shared roll");
  });
});

test("a creature whose save holds rolls no count, and the one beside it that fails does", () => {
  withCone(() => {
    const s0 = floor([thing("d", "test-dart-fan", 0, 0, { state: "found", dc: { save: 16 }, aim: { q: 3, r: 0 } })]);
    ok(apply(s0, { type: "place", actor: "fighter", to: { q: -1, r: 0 } }, DM));
    let mixed = 0;
    for (let seed = 1; seed < 80 && mixed < 3; seed++) {
      const s = structuredClone(s0); s.rng = seed;
      const r = walkTo(s, 0, 0), saves = of(r, "save");
      if (saves.length !== 2 || saves[0].success === saves[1].success) continue;
      mixed++;
      const failed = saves.find((x) => !x.success).id;
      assert.deepEqual(of(r, "damage").map((h) => h.target), [failed], "only the creature that failed is struck");
    }
    assert.equal(mixed, 3, "seeds with one save held and one failed were found");
  });
});

test("dice for `times` are refused in a trigger with an `area`: a creature the party does not know of in it would draw a count of its own", () => {
  const bad = (change) => { const o = structuredClone(CONTENT.objects["poisoned-darts"]); change(o); return lintPack({ pack: PACKS[0].pack, objects: [o] }).join(" | "); };
  assert.equal(bad((o) => { o.triggers[0].cone = 15; }).includes("area"), false, "a cone is fine: it leaves out the creatures the party does not know of");
  assert.match(bad((o) => { o.triggers[0].area = 15; }), /dice for `times` are not for a trigger with an `area`/);
  assert.match(bad((o) => { o.triggers[0].area = 15; o.triggers[0].effects[0].onFail[0].times = 2; }), /^(?!.*dice for `times`)/, "a whole number is as it was");
});
