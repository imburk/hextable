// Telekinesis's later turns (#1376): "as a Magic action on your later turns before the spell ends, you can exert your will on one creature or object that you can see within range ... You can affect the same
// target round after round or choose a new one at any time. If you switch targets, the prior target is no longer affected by the spell." The creature part is the `again` action
// (docs/specs/rules-expansion.md, "A spell's later action (`again`)", "Build notes: Telekinesis's later turns (#1376)"). Every action goes through apply(), on hexes and on squares.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { gridOf } from "../src/grid.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const GRIDS = ["hex", "square"];

// The wizard at 0,0 with level-5 slots, owned by a player; two goblins that always fail a Strength save, 20 ft and 25 ft away. A big open field.
function field(grid) {
  const s = newGame(5, { grid });
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (let q = -16; q <= 40; q++) for (let r = -12; r <= 12; r++) s.map.levels[0].tiles[`${q},${r}`] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -2, 0], ["rogue", -4, 2], ["cleric", -3, 0]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { slots: { 5: 2 }, slotsMax: { 5: 2 }, level: 9, owner: "pat" });
  s.entities.wizard.spells.push("telekinesis");
  const spawn = (at) => { const id = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at }, DM)).events[0].id; s.entities[id].hp = s.entities[id].maxHp = 300; s.entities[id].saveBonus = { str: -40 }; return id; };
  const g = spawn({ q: 4, r: 0 }), h = spawn({ q: 4, r: 4 });
  ok(apply(s, { type: "startEncounter", center: { q: 4, r: 2 }, radius: 14 }, DM));
  turnOf(s, "wizard");
  return { s, g, h };
}
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const later = (s) => { ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); turnOf(s, "wizard"); };
const fxOf = (s) => s.effects.find((x) => x.name === "Telekinesis");
const cast = (s, g, hex, who = DM) => apply(s, { type: "cast", actor: "wizard", spell: "telekinesis", slot: 5, targets: [g], hex }, who);
const again = (s, target, hex, who = DM) => apply(s, { type: "again", actor: "wizard", effect: fxOf(s).id, target, hex }, who);
const held = (s, id) => fxOf(s).parts.filter((p) => p.target === id && p.cond === "restrained" && !p.ended);
const at = (s, id) => [s.entities[id].pos.q, s.entities[id].pos.r];
// A refused later action leaves the whole state as it was (the dice too: the seed is part of it).
const refused = (s, re, ...args) => { const was = JSON.stringify(s); const r = again(s, ...args); assert.equal(r.ok, false, "refused"); assert.match(r.error, re); assert.equal(JSON.stringify(s), was, "nothing changed"); return r; };
// The goblin Restrained by a cast this turn, and the wizard's next turn.
function second(grid) {
  const f = field(grid);
  ok(cast(f.s, f.g, { q: 6, r: 3 }));
  assert.equal(held(f.s, f.g).length, 1);
  later(f.s);
  return f;
}

test("the entry: a Magic action again, the Restrained that keeps the spell going, a manual step for the object part only", () => {
  const d = SPELLS.telekinesis.def;
  assert.deepEqual(d.again, { time: "action", aim: "new" });
  assert.equal(d.tier, "assist");
  assert.deepEqual(lintEntry("spells", d, { strict: false }), []);
  const restrained = d.effects[0].onFail.find((x) => x.condition === "restrained");
  assert.deepEqual(restrained.ends, { on: "turnEnd", of: "source", keeps: true });
  const man = d.effects.filter((x) => "manual" in x);
  assert.equal(man.length, 1);
  assert.match(man[0].manual, /object/i);
  assert.match(man[0].manual, /lifted into the air/);
  assert.match(man[0].manual, /fine control/);
  assert.doesNotMatch(man[0].manual, /Strength saving throw, or you move it|creature part again/, "the creature part is no longer the DM's");
  assert.deepEqual(readEntry("spells", d, { strict: false }).problems ?? [], []);
});

test("the cast's own Restrained no longer ends the spell at the end of the caster's next turn", () => {
  const { s, g } = field("hex");
  ok(cast(s, g, { q: 6, r: 3 }));
  later(s);
  assert.ok(s.entities[g].cond.restrained, "still held on the caster's next turn");
  ok(apply(s, { type: "endTurn", actor: "wizard" }, DM));
  assert.ok(!s.entities[g].cond.restrained, "gone at the end of the next turn");
  assert.ok(fxOf(s), "the spell goes on: Concentration is not lost with the hold");
});

for (const grid of GRIDS) {
  test(`${grid}: a later action on the same creature saves, moves it, and renews Restrained: one part, held to the end of the caster's next turn`, () => {
    const { s, g } = second(grid);
    const slots = s.entities.wizard.slots[5], was = fxOf(s).parts[0].born;
    const r = ok(again(s, g, { q: 8, r: 3 }));
    assert.deepEqual(at(s, g), [8, 3], "moved to the space named");
    assert.equal(s.entities.wizard.slots[5], slots, "no slot");
    assert.equal(s.encounter.budget.action, 0, "a Magic action");
    assert.ok(r.events.some((e) => e.type === "save" && e.id === g && e.abil === "str"));
    assert.ok(r.events.some((e) => e.type === "moved" && e.id === g && e.forced));
    assert.equal(held(s, g).length, 1, "one copy, not two");
    assert.notEqual(held(s, g)[0].born, was, "made new on this turn");
    assert.ok(s.entities[g].cond.restrained);
    assert.equal(fxOf(s).level ?? 5, 5);
    // Still on after the turn it was applied in ends, gone after the next one.
    ok(apply(s, { type: "endTurn", actor: "wizard" }, DM));
    assert.ok(s.entities[g].cond.restrained, "not ended at the end of the turn it was renewed in");
    turnOf(s, "wizard");
    assert.ok(s.entities[g].cond.restrained, "still held on the caster's next turn");
    ok(apply(s, { type: "endTurn", actor: "wizard" }, DM));
    assert.ok(!s.entities[g].cond.restrained, "gone at the end of the caster's next turn");
    assert.equal(held(s, g).length, 0);
    assert.ok(fxOf(s), "Telekinesis goes on");
  });

  test(`${grid}: a later action again and again keeps one part and one Restrained`, () => {
    const { s, g } = second(grid);
    ok(again(s, g, { q: 8, r: 3 }));
    later(s);
    ok(again(s, g, { q: 6, r: 3 }));
    assert.deepEqual(at(s, g), [6, 3]);
    assert.equal(fxOf(s).parts.filter((p) => p.target === g).length, 1, "no part piled up");
    later(s);
    assert.ok(s.entities[g].cond.restrained, "held through the turn after the last action");
  });

  test(`${grid}: a later action on another creature lets go of the first and holds the new one`, () => {
    const { s, g, h } = second(grid);
    ok(again(s, h, { q: 6, r: 5 }));
    assert.deepEqual(at(s, h), [6, 5]);
    assert.ok(s.entities[h].cond.restrained, "the new target is held");
    assert.equal(held(s, h).length, 1);
    assert.ok(!s.entities[g].cond.restrained, "\"the prior target is no longer affected\"");
    assert.equal(held(s, g).length, 0);
    assert.deepEqual(at(s, g), [6, 3], "where it was put stays");
    assert.ok(fxOf(s), "the spell goes on");
  });

  test(`${grid}: a later action the creature saves against moves nothing and renews nothing: the old hold ends when it was to`, () => {
    const { s, g } = second(grid);
    s.entities[g].saveBonus = { str: 40 };
    const was = JSON.stringify(fxOf(s).parts);
    const r = ok(again(s, g, { q: 8, r: 3 }));
    assert.deepEqual(at(s, g), [6, 3]);
    assert.ok(r.events.some((e) => e.type === "save" && e.id === g && e.success));
    assert.equal(JSON.stringify(fxOf(s).parts), was, "the hold is as it was");
    ok(apply(s, { type: "endTurn", actor: "wizard" }, DM));
    assert.ok(!s.entities[g].cond.restrained, "it falls at the end of the caster's next turn unless it fails the save again");
  });

  test(`${grid}: a later action refused for range, sight, the space named, the action and Concentration changes nothing`, () => {
    const { s, g, h } = second(grid);
    // The space: none named, too far from the creature, beyond the caster's range, occupied, where it already is.
    refused(s, /Pick the space/, g);
    refused(s, /30 ft/, g, { q: 6 + 7, r: 3 });
    refused(s, /already there/, g, { q: 6, r: 3 });
    refused(s, /occupied/, g, { q: 4, r: 4 });
    // A space within 30 ft of the goblin but 75 ft from the caster, on hexes (on squares every space 30 ft from it is within 60 ft of the caster).
    if (grid === "hex") refused(s, /reaches 60 ft/, g, { q: 12, r: 3 });
    // Out of range: the second goblin walked off to 70 ft.
    ok(apply(s, { type: "place", actor: h, to: { q: 14, r: 0 } }, DM));
    refused(s, /reaches 60 ft|away/, h, { q: 14, r: 3 });
    ok(apply(s, { type: "place", actor: h, to: { q: 4, r: 4 } }, DM));
    // Out of sight: a wall between.
    const c = gridOf(s.map).center(s.entities.wizard.pos);
    s.map.walls.push({ id: "gw", level: s.map.levels[0].id, kind: "wall", a: [c[0] + 12.5, c[1] - 200], b: [c[0] + 12.5, c[1] + 200] });
    const r = refused(s, /./, g, { q: 8, r: 3 });
    s.map.walls.pop();
    assert.ok(r.error);
    // A creature the party does not know of is refused as a creature that is not there is, in a player's hands.
    s.entities[h].hidden = true;
    const hid = refused(s, /./, h, { q: 6, r: 5 }, PAT), none = refused(s, /./, "nobody", { q: 6, r: 5 }, PAT);
    assert.equal(hid.error, none.error, "the same words");
    s.entities[h].hidden = false;
    // No action left.
    s.encounter.budget.action = 0;
    refused(s, /action/i, g, { q: 8, r: 3 });
    s.encounter.budget.action = 1;
    // Not the caster's effect, not a creature's turn.
    const was = JSON.stringify(s), bad = apply(s, { type: "again", actor: "fighter", effect: fxOf(s).id, target: g, hex: { q: 8, r: 3 } }, DM);
    assert.equal(bad.ok, false); assert.equal(JSON.stringify(s), was);
    // Concentration ended: nothing to act on.
    ok(apply(s, { type: "endEffect", effect: fxOf(s).id }, DM));
    const gone = JSON.stringify(s), r2 = apply(s, { type: "again", actor: "wizard", effect: "fx0", target: g, hex: { q: 8, r: 3 } }, DM);
    assert.equal(r2.ok, false); assert.equal(JSON.stringify(s), gone);
    assert.ok(!s.entities[g].cond.restrained, "the hold went with the spell");
  });

  test(`${grid}: a player's later action is the caster's, and a creature bigger than Huge is passed over with a note`, () => {
    const { s, g } = second(grid);
    s.entities[g].size = "gargantuan";
    const r = ok(again(s, g, { q: 8, r: 3 }, PAT));
    assert.deepEqual(at(s, g), [6, 3], "too big to move");
    assert.ok(r.events.some((e) => e.type === "note" && /bigger than Huge/.test(e.text)));
  });
}

test("a later action that names no space is refused with the cast's words, and changes nothing", () => {
  const { s, g } = second("hex");
  const was = JSON.stringify(s), r = apply(s, { type: "again", actor: "wizard", effect: fxOf(s).id, target: g }, DM);
  assert.equal(r.ok, false);
  assert.match(r.error, /Pick the space Telekinesis moves/);
  assert.equal(JSON.stringify(s), was);
});
