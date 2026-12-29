// #2288: a creature a player runs that holds a Reaction spell is asked before an Opportunity Attack, so that the Reaction Shield or Counterspell needs is not spent unasked.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { instruction, mayAsk, OPPORTUNITY, reactionsOf } from "../src/reactions.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const oa = (s, e) => instruction(e, reactionsOf(e).find((r) => r.id === OPPORTUNITY), s);

// The wizard beside a goblin; `spells` are added to the wizard's (the scenario's wizard holds no Reaction spell).
function field({ claim = true, spells = ["shield"] } = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["wizard", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.wizard.spells.push(...spells);
  if (claim) ok(apply(s, { type: "claim", entity: "wizard", user: "pat", userName: "Pat" }, PAT));
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 500;
  return s;
}
// The goblin walks out of the wizard's reach on its own turn.
function leave(s) {
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 20 && current(s) !== "m1"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  return ok(apply(s, { type: "move", actor: "m1", to: { q: 3, r: 0 } }, DM));
}
const struck = (r) => r.events.some((e) => e.type === "attack" && e.opportunity);

test("a player's creature with a Reaction spell is asked, and keeps its Reaction until it answers", () => {
  for (const spell of ["shield", "counterspell", "hellish-rebuke"]) {
    const s = field({ spells: [spell] });
    assert.equal(oa(s, s.entities.wizard), "ask", spell);
  }
  const s = field();
  assert.ok(mayAsk(s));
  const r = leave(s);
  assert.equal(struck(r), false);
  assert.equal(s.pending.ask.reactor, "wizard");
  assert.equal(s.pending.ask.trigger, "leave");
  assert.equal(s.pending.ask.options[0].reaction, OPPORTUNITY);
  assert.equal(s.entities.wizard.reactionUsed, false);
});

test("a choice already set is kept, `always` among them", () => {
  for (const w of ["always", "never"]) {
    const s = field();
    ok(apply(s, { type: "reactions", actor: "wizard", set: { [OPPORTUNITY]: w } }, PAT));
    assert.equal(s.entities.wizard.reactions[OPPORTUNITY], w);
    const r = leave(s);
    assert.equal(struck(r), w === "always", w);
    assert.equal(s.pending, undefined);
  }
});

test("no Reaction spell, or nobody who owns the creature: the Opportunity Attack is `always`, as before", () => {
  for (const s of [field({ spells: [] }), field({ claim: false })]) {
    assert.equal(oa(s, s.entities.wizard), "always");
    assert.equal(oa(s, s.entities.m1), "always");
    const r = leave(s);
    assert.ok(struck(r));
    assert.equal(s.pending, undefined);
  }
});

test("a monster that holds a Reaction spell is not asked", () => {
  const s = field({ claim: false });
  s.entities.m1.spells = ["shield"];
  assert.equal(oa(s, s.entities.m1), "always");
});
