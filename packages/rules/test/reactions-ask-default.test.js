// #1222: a reaction that spends a slot or a use (Shield, Hellish Rebuke, a feature with uses) starts at `ask` for a creature a player owns, as
// Find Familiar's Investment always did; what a player set is kept; the DM's creatures and the monster AI keep their old defaults.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { aiStep } from "../src/ai.js";
import { CONTENT } from "../src/content/index.js";
import { defaultOf, instruction, mayAsk, reactionsOf } from "../src/reactions.js";
import { newGame } from "../src/scenario.js";
import { view } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" }, KIM = { role: "player", userId: "kim" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

function field(claim = true) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["wizard", "fighter", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.wizard.spells.push("shield");
  if (claim) {
    ok(apply(s, { type: "claim", entity: "wizard", user: "pat", userName: "Pat" }, PAT));
    ok(apply(s, { type: "claim", entity: "fighter", user: "kim", userName: "Kim" }, KIM));
  }
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -3, r: 0 } }, DM));
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 500;
  s.entities.m1.actions.find((a) => a.id === "scimitar").effects[0].bonus = 40;
  return s;
}
const fight = (s) => { ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM)); for (let i = 0; i < 20 && current(s) !== "m1"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); };
const swing = (s) => { s.encounter.budget.action = 1; return ok(apply(s, { type: "act", actor: "m1", action: "scimitar", target: "wizard" }, DM)); };
const shield = (e, s) => reactionsOf(e).find((r) => r.id === "shield");

test("a claimed wizard's Shield starts at ask: the hit waits for its player, who is shown the default", () => {
  const s = field();
  const r = shield(s.entities.wizard);
  assert.equal(r.dflt, "never");
  assert.equal(defaultOf(r, s, s.entities.wizard), "ask");
  assert.equal(instruction(s.entities.wizard, r, s), "ask");
  assert.equal(instruction(s.entities.wizard, r), "ask", "also for a caller with no game to hand: the creature has its own owner");
  assert.ok(mayAsk(s));
  fight(s);
  swing(s);
  assert.ok(s.pending, "the swing stopped to ask");
  assert.equal(s.pending.ask.reactor, "wizard");
  // The other player is told only that the table waits, nothing of the question.
  assert.deepEqual(view(s, KIM).prompt, { waiting: true, who: "wizard" });
});

test("a value the player set is kept, and a claim or a release does not turn it back", () => {
  for (const w of ["never", "always", "miss"]) {
    const s = field();
    ok(apply(s, { type: "reactions", actor: "wizard", set: { shield: w } }, PAT));
    assert.equal(s.entities.wizard.reactions.shield, w, "stored even when it is the old default");
    ok(apply(s, { type: "release", entity: "wizard" }, PAT));
    ok(apply(s, { type: "claim", entity: "wizard", user: "pat", userName: "Pat" }, PAT));
    assert.equal(instruction(s.entities.wizard, shield(s.entities.wizard), s), w);
  }
  const s = field();
  ok(apply(s, { type: "reactions", actor: "wizard", set: { shield: "never" } }, PAT));
  fight(s);
  assert.equal(swing(s).events.some((e) => e.type === "reactionAsked"), false);
  assert.equal(s.pending, undefined);
});

test("what the DM runs keeps its defaults: an unclaimed wizard, a monster, the AI and the cost of a question", () => {
  const s = field(false);
  const w = s.entities.wizard;
  assert.ok(!w.owner);
  assert.equal(instruction(w, shield(w), s), "never");
  assert.equal(instruction(w, shield(w)), "never");
  assert.equal(mayAsk(s), false, "no player could be asked: no copy of the game is taken");
  // Every reaction of every pack monster, unowned, is at its own `dflt`, with or without the game.
  for (const [id, m] of Object.entries(CONTENT.monsters)) {
    for (const r of reactionsOf({ ...m, tpl: id, id: "x" })) { assert.equal(instruction({ tpl: id }, r), r.dflt, `${id} ${r.id}`); assert.equal(instruction({ tpl: id }, r, s), r.dflt, `${id} ${r.id}`); }
  }
  // The goblin attacks the unclaimed wizard under the AI: nothing waits, whatever Shield is.
  fight(s);
  for (let i = 0; i < 5 && !s.encounter.budget.action; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  const before = JSON.stringify(s.entities.wizard.reactions ?? null);
  aiStep(s, "m1");
  assert.equal(s.pending, undefined);
  assert.equal(JSON.stringify(s.entities.wizard.reactions ?? null), before);
});

test("a feature that spends a use on a reaction asks for an owned creature; one that costs only the Reaction is as before", () => {
  const s = field();
  const w = s.entities.wizard;
  w.feats = [...(w.feats ?? []),
    { id: "t-spend", name: "Spends", uses: { max: 1, recharge: "long" }, reaction: { on: "damaged", cut: "1d6" } },
    { id: "t-free", name: "Free", reaction: { on: "damaged", cut: "1d6" } }];
  const by = (id) => reactionsOf(w).find((r) => r.id === id);
  assert.equal(instruction(w, by("t-spend"), s), "ask");
  assert.equal(instruction(w, by("t-free"), s), "always");
  assert.equal(instruction(w, by("opportunity-attack"), s), "ask");   // #2288: this wizard holds Shield, a Reaction spell, so its Opportunity Attack asks
  const foe = structuredClone(w); delete foe.owner;
  assert.equal(instruction(foe, reactionsOf(foe).find((r) => r.id === "t-spend"), s), "never");
});
