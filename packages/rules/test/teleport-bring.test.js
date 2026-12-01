// #1083: a teleport that carries willing creatures (`bring` on the `teleport` step: Dimension Door's one, Teleport's eight), built to docs/specs/rules-expansion.md, "Build notes: #1083".
// The cast names them in `targets`; the engine checks each before anything is spent, places each, and runs the step's `blocked` steps or the Teleportation Outcome on each.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { gridOf } from "../src/grid.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const bad = (s, a, re, who = DM) => { const before = JSON.stringify(s), r = apply(s, a, who); assert.ok(!r.ok, "refused"); if (re) assert.match(r.error, re); assert.equal(JSON.stringify(s), before, "and nothing changed"); return r; };
// Open grass; the wizard at the origin, the fighter beside it, the others well away.
function field(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", 1, 0], ["rogue", -4, 4], ["cleric", -3, 3]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { slots: { 4: 1, 7: 1 }, slotsMax: { 4: 1, 7: 1 } });
  s.entities.wizard.spells.push("dimension-door", "teleport");
  return s;
}
const doorA = (extra = {}) => ({ type: "cast", actor: "wizard", spell: "dimension-door", slot: 4, hex: { q: 8, r: 0 }, targets: ["fighter"], ...extra });
const door = (s, extra = {}) => apply(s, doorA(extra), DM);
const dist = (s, a, b) => gridOf(s.map).dist(a, b);
const hurt = (r, id) => r.events.filter((e) => e.type === "damage" && e.target === id);
const goblin = (s, q, r, extra = {}) => ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r }, ...extra }, DM)).events[0].id;

test("the two spells carry the key, and the linter holds it to its shape", () => {
  assert.deepEqual(SPELLS["dimension-door"].def.effects[0].bring, { count: 1, within: 5 });
  assert.deepEqual(SPELLS.teleport.def.effects[0].bring, { count: 8, within: 10 });
  assert.deepEqual(SPELLS["dimension-door"].teleport.bring, { count: 1, within: 5 });
  const lint = (bring) => { const d = structuredClone(SPELLS["dimension-door"].def); d.effects[0].bring = bring; return lintEntry("spells", d, { strict: false }); };
  assert.deepEqual(lint({ count: 2, within: 10, size: "caster" }), []);
  assert.deepEqual(lint({ count: 2, within: 10, size: "large" }), []);
  for (const b of [{ count: 0, within: 5 }, { count: 1 }, { count: 1, within: 7 }, { count: 1, within: 5, size: "huge-ish" }, { count: 1, within: 5, extra: 1 }, [], 3]) assert.ok(lint(b).length > 0, JSON.stringify(b));
});

test("Dimension Door: a willing ally within 5 feet arrives beside the caster, in a space within 5 feet of the destination", () => {
  const s = field();
  const r = ok(door(s));
  assert.deepEqual({ q: s.entities.wizard.pos.q, r: s.entities.wizard.pos.r }, { q: 8, r: 0 });
  const f = s.entities.fighter.pos;
  assert.equal(dist(s, f, { q: 8, r: 0 }), 1, "one hex from the destination");
  assert.ok(r.events.some((e) => e.type === "moved" && e.id === "fighter" && e.teleport));
  assert.equal(s.entities.wizard.slots[4], 0);
});

const U1 = { role: "player", userId: "u1" };
test("willing: the DM may bring a creature on the caster's side and not a foe; a player may bring only a creature that player controls", () => {
  const s = field();
  const g = goblin(s, 1, -1);
  bad(s, doorA({ targets: [g] }), /not willing/);                      // the DM casting: a foe is not willing
  ok(door(s));                                                         // and an ally on its side is
  const p = field();
  p.entities.wizard.owner = "u1"; p.entities.fighter.owner = "u1";
  const g2 = goblin(p, 1, -1); p.entities[g2].owner = "u1";            // a creature the player controls, though a foe by side (a charmed goblin it plays)
  const r = apply(p, doorA({ targets: [g2] }), U1);
  assert.ok(r.ok, r.error);
  const q = field();
  q.entities.wizard.owner = "u1"; q.entities.fighter.owner = "u2";     // another player's character
  bad(q, doorA(), /not willing.*only a creature you control/, U1);
  q.entities.fighter.owner = null;                                     // a creature the DM plays
  bad(q, doorA(), /not willing/, U1);
  q.entities.fighter.owner = "u1";
  ok(apply(q, doorA(), U1));
});

test("a creature that cannot act is not willing: unconscious, paralyzed or at 0 Hit Points", () => {
  for (const make of [(e) => { e.hp = 0; }, (e) => { e.cond = { ...e.cond, paralyzed: { } }; }, (e) => { e.cond = { ...e.cond, unconscious: {} }; }]) {
    const s = field();
    make(s.entities.fighter);
    bad(s, doorA(), /cannot be willing/);
  }
  const s = field();
  ok(door(s));
});

test("one out of reach, the caster itself, the same creature twice, too many, a dead one, and no destination are refused", () => {
  const s = field();
  const go = doorA;
  bad(s, go({ targets: ["rogue"] }), /away/);                            // 5 hexes off: far outside 5 feet
  bad(s, go({ targets: ["wizard"] }), /without being named/);
  s.entities.cleric.pos = { q: -1, r: 0, z: 0 };
  bad(s, go({ targets: ["fighter", "cleric"] }), /brings one creature/);
  bad(s, go({ hex: undefined }), /Name the destination/);
  s.entities.fighter.dead = true;
  bad(s, go(), /dead/);
});

test("a creature too large is refused when the step says a size; a smaller one comes", () => {
  const s = field();
  const def = SPELLS["dimension-door"].def, was = structuredClone(def.effects[0]);
  try {
    def.effects[0].bring = { count: 2, within: 5, size: "caster" };
    s.entities.wizard.size = "medium";
    s.entities.fighter.size = "large";
    bad(s, doorA(), /too large/);
    s.entities.fighter.size = "small";
    ok(door(s));
    assert.equal(dist(s, s.entities.fighter.pos, s.entities.wizard.pos), 1);
  } finally { def.effects[0] = was; }
});

test("a known creature in every space beside the destination leaves no room: refused; the caster alone still goes", () => {
  const s = field();
  const ring = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]];
  for (const [dq, dr] of ring) goblin(s, 8 + dq, 0 + dr);
  const before = s.entities.wizard.slots[4];
  bad(s, doorA(), /no room/i);
  assert.equal(s.entities.wizard.slots[4], before);
  ok(apply(s, { type: "cast", actor: "wizard", spell: "dimension-door", slot: 4, hex: { q: 8, r: 0 } }, DM));
});

test("Dimension Door's collision: the companion would arrive where a creature the party does not know of stands: nobody moves, each takes 4d6 force", () => {
  const s = field();
  const ring = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1]];
  for (const [dq, dr] of ring) goblin(s, 8 + dq, dr);
  const ghost = goblin(s, 7, 1, { hidden: true, name: "Ghost" });
  const r = ok(door(s));
  assert.deepEqual({ q: s.entities.wizard.pos.q, r: s.entities.wizard.pos.r }, { q: 0, r: 0 }, "the caster stays");
  assert.deepEqual({ q: s.entities.fighter.pos.q, r: s.entities.fighter.pos.r }, { q: 1, r: 0 }, "and so does the companion");
  assert.ok(!r.events.some((e) => e.type === "moved"));
  const dw = hurt(r, "wizard"), df = hurt(r, "fighter");
  assert.equal(dw.length, 1); assert.equal(df.length, 1);
  assert.equal(dw[0].dtype, "force"); assert.equal(dw[0].dice.length, 4);
  assert.ok(s.entities[ghost], "the hidden creature is where it was");
});

test("the caster's own destination taken (a creature it does not know of): the companion takes the 4d6 too, and neither moves", () => {
  const s = field();
  goblin(s, 8, 0, { hidden: true, name: "Ghost" });
  const r = ok(door(s));
  assert.deepEqual({ q: s.entities.fighter.pos.q, r: s.entities.fighter.pos.r }, { q: 1, r: 0 });
  assert.equal(hurt(r, "wizard").length, 1); assert.equal(hurt(r, "fighter").length, 1);
});

test("with no one named, Dimension Door is what it was: the caster alone", () => {
  const s = field();
  ok(door(s, { targets: undefined }));
  assert.deepEqual({ q: s.entities.fighter.pos.q, r: s.entities.fighter.pos.r }, { q: 1, r: 0 });
  assert.equal(s.entities.wizard.pos.q, 8);
});

test("a rejected cast changes nothing: the id of a creature that is nothing, and a list that is not flat", () => {
  const s = field();
  bad(s, doorA({ targets: ["nobody"] }), /No such creature/);
  bad(s, doorA({ targets: [["fighter"]] }), /No such creature/, { role: "player", userId: "u1" });
});

// Teleport: up to eight willing creatures within 10 feet, who share the caster's Teleportation Outcome.
function party(s) {
  const ids = ["fighter", "rogue", "cleric"];
  s.entities.rogue.pos = { q: -1, r: 1, z: 0 }; s.entities.cleric.pos = { q: 0, r: 2, z: 0 };
  [[-1, 0], [0, -1], [-2, 1], [2, -1], [1, -2]].forEach(([q, r], i) => { const g = goblin(s, q, r, { name: `Ally${i}` }); s.entities[g].side = "party"; ids.push(g); });
  return ids;
}
const tele = (s, targets, choice, extra = {}) => apply(s, { type: "cast", actor: "wizard", spell: "teleport", slot: 7, choice, hex: { q: 12, r: 0 }, targets, ...extra }, DM);
test("Teleport, on target: the caster and eight willing creatures land around the destination, each in a space of its own", () => {
  const s = field();
  const ids = party(s);
  assert.equal(ids.length, 8);
  const r = ok(tele(s, ids, "permanent-circle"));
  const seen = new Set();
  for (const id of ["wizard", ...ids]) {
    const p = s.entities[id].pos, k = `${p.q},${p.r}`;
    assert.ok(!seen.has(k), `${id} has a space of its own`); seen.add(k);
    assert.ok(dist(s, p, { q: 12, r: 0 }) <= 2, `${id} is within 10 feet of the destination`);
    assert.ok(r.events.some((e) => e.type === "moved" && e.id === id && e.teleport), id);
  }
  assert.deepEqual({ q: s.entities.wizard.pos.q, r: s.entities.wizard.pos.r }, { q: 12, r: 0 });
});

test("Teleport: nine named is one too many; an unwilling one is refused; a hostile goblin beside the caster does not come", () => {
  const s = field();
  const ids = party(s);
  const g = goblin(s, 2, 0);
  bad(s, { type: "cast", actor: "wizard", spell: "teleport", slot: 7, choice: "permanent-circle", hex: { q: 12, r: 0 }, targets: [...ids, "x"] }, /up to 8/);
  bad(s, { type: "cast", actor: "wizard", spell: "teleport", slot: 7, choice: "permanent-circle", hex: { q: 12, r: 0 }, targets: ["fighter", "fighter"] }, /twice/);
  bad(s, { type: "cast", actor: "wizard", spell: "teleport", slot: 7, choice: "permanent-circle", hex: { q: 12, r: 0 }, targets: [g] }, /not willing/);
});

test("Teleport, a Mishap: the caster and each companion take 3d10 force, rolled for each; and they arrive where the caster does, or nowhere", () => {
  let found = 0;
  for (let seed = 1; seed <= 80 && found < 2; seed++) {
    const s = field(seed);
    const ids = ["fighter", "rogue", "cleric"]; s.entities.rogue.pos = { q: -1, r: 1, z: 0 }; s.entities.cleric.pos = { q: 0, r: 2, z: 0 };
    const r = ok(tele(s, ids, "very-familiar"));
    if (!r.events.some((e) => e.type === "manual" && e.partial && /A Mishap|\d+ Mishaps/.test(e.text ?? ""))) continue;
    found++;
    for (const id of ["wizard", ...ids]) assert.ok(hurt(r, id).length >= 1, `${id} took Mishap damage (seed ${seed})`);
    const dice = new Set(["wizard", ...ids].map((id) => JSON.stringify(hurt(r, id)[0].dice)));
    assert.ok(dice.size > 1, "each rolled their own dice");
    // After a Mishap the table is rolled again: whoever arrives with the caster arrives hurt.
    const there = ids.filter((id) => dist(s, s.entities[id].pos, s.entities.wizard.pos) <= 2).length;
    assert.ok(there === 0 || there === ids.length, "the companions go where the caster goes");
  }
  assert.ok(found >= 1, "a seed with a Mishap was found");
});

test("Teleport, Similar Area or Off Target: nobody is moved and the DM is told the group", () => {
  let told = false;
  for (let seed = 1; seed <= 80 && !told; seed++) {
    const s = field(seed);
    const r = ok(tele(s, ["fighter"], "false-destination"));
    const note = r.events.find((e) => e.type === "manual" && e.partial && /Similar Area/.test(e.text));
    if (!note) continue;
    told = true;
    assert.ok(note.text.includes(s.entities.fighter.name), "the DM is told who is in the group");
    assert.equal(s.entities.wizard.pos.q, 0); assert.equal(s.entities.fighter.pos.q, 1);
  }
  assert.ok(told);
});
