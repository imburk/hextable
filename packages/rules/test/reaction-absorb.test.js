// #1048, part 3: a Reaction spell set off by taking damage of some types from any source (`reaction: { on: 'damaged', of: [...] }`), aimed at its caster, whose "chosen" damage type is the
// type taken: Resistance to it for the damage being taken and until the start of the caster's next turn, and dice that grow by slot added once to its next melee hit (Absorb Elements).
// The spell here is invented for the test; the party's own is in the private pack.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { lintPack } from "../src/content/schema.js";
import { spellProfile } from "../src/effects.js";
import { readEntry } from "../src/content/reader.js";
import { reactionsOf } from "../src/reactions.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const ABSORB = {
  ...structuredClone(CONTENT.spells.shield), id: "hb-absorb", name: "Absorb", source: "homebrew:test", level: 1, school: "abjuration", classes: ["wizard"], time: "reaction", range: "self", duration: "1 round", concentration: false,
  target: { self: true }, reaction: { on: "damaged", of: ["acid", "cold", "fire", "lightning", "thunder"] }, choice: { of: "damageType" },
  effects: [
    { modifier: { on: "damage.dealt", op: "add", value: "1d6", types: ["chosen"], uses: 1, when: ["attack.hit", "melee"] }, ends: { on: "turnStart" } },
    { modifier: { on: "damage.taken", op: "resist", types: ["chosen"] }, ends: { on: "turnStart" } },
  ],
  higher: { slot: { damage: "1d6" } }, tier: "auto", checked: false,
};
delete ABSORB.hit; delete ABSORB.roll;

function field(seed = 7) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (!["wizard", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  SPELLS[ABSORB.id] = spellProfile(ABSORB);
  const w = s.entities.wizard;
  w.spells.push(ABSORB.id);
  w.slots = { 1: 2, 2: 1 }; w.slotsMax = { 1: 2, 2: 1 };
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 500;
  s.entities.m1.ac = 1;
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  return s;
}
const set = (s, w) => ok(apply(s, { type: "reactions", actor: "wizard", set: { "hb-absorb": w } }, DM));
const PAT = { role: "player", userId: "pat", userName: "Pat" };
const harm = (s, amount, dtype) => ok(apply(s, { type: "harm", actor: "wizard", amount, dtype }, DM)).events;
const dmg = (ev) => ev.filter((e) => e.type === "damage");

test("lint: `reaction.of` lists damage types, on `damaged`, on a spell aimed at its caster with a damageType choice", () => {
  const bad = (over) => lintPack({ format: "hextable-pack", v: 1, pack: { id: "x", name: "X", version: 1, license: "CC0", attribution: "T" }, spells: [{ ...ABSORB, ...over, id: "hb-x-a", source: "homebrew:x" }] }, { strict: true }).join(" | ");
  assert.equal(bad({}), "");
  assert.match(bad({ reaction: { on: "damaged", of: ["fire", "fire"] } }), /reaction\.of/);
  assert.match(bad({ reaction: { on: "damaged", of: ["sparkle"] } }), /reaction\.of/);
  assert.match(bad({ reaction: { on: "hit", of: ["fire"] } }), /reaction\.of/);
  assert.match(bad({ target: { creature: { count: 1 } } }), /aimed at its caster/);
  assert.match(bad({ choice: undefined }), /choice|chosen/);
});

test("it is offered as a Reaction to damage, by instruction, and never cast at a hostile creature (Hellish Rebuke's way)", () => {
  const s = field();
  const r = reactionsOf(s.entities.wizard).find((x) => x.id === "hb-absorb");
  assert.deepEqual([r.on, r.of, r.dflt], ["damaged", ["acid", "cold", "fire", "lightning", "thunder"], "never"]);
  set(s, "always");
  const ev = ok(apply(s, { type: "act", actor: "m1", action: "scimitar", target: "wizard" }, DM)).events;
  assert.ok(!ev.some((e) => e.type === "reaction"), "a slashing hit is none of its types, and it was not aimed at the goblin");
});

const turnOf = (s, id) => { for (let i = 0; i < 20 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const staff = (s) => s.entities.wizard.attacks.find((a) => a.type === "melee" && a.id !== "unarmed-strike")?.id ?? "unarmed-strike";
// The wizard's melee hit on the goblin (AC 1: only a natural 1 misses): tried again on a miss.
function strike(s) {
  for (let i = 0; i < 12; i++) {
    const ev = ok(apply(s, { type: "attack", actor: "wizard", target: "m1", attack: staff(s) }, DM)).events;
    if (ev.find((e) => e.type === "attack").hit) return ev;
    turnOf(s, "m1"); turnOf(s, "wizard");
  }
  assert.fail("no hit");
}

test("damage of a listed type: Resistance applies to that very damage, the slot and Reaction are spent, and it lasts to the caster's next turn", () => {
  const s = field();
  turnOf(s, "m1");
  set(s, "always");
  const ev = harm(s, 20, "fire");
  assert.ok(ev.some((e) => e.type === "reaction" && e.reaction === "hb-absorb" && e.trigger === "damaged"));
  assert.deepEqual(dmg(ev).map((d) => [d.dtype, d.amount, d.note]), [["fire", 10, "resisted"]]);
  assert.equal(s.entities.wizard.slots[1], 1);
  assert.equal(s.entities.wizard.reactionUsed, true);
  const again = harm(s, 20, "fire");                         // no Reaction left, but the Resistance holds
  assert.deepEqual(dmg(again).map((d) => d.amount), [10]);
  assert.equal(dmg(harm(s, 20, "cold"))[0].amount, 20, "the type taken was fire: cold is not resisted");
  turnOf(s, "wizard"); set(s, "never");
  assert.equal(dmg(harm(s, 20, "fire"))[0].amount, 20, "at the start of its next turn the Resistance is over");
});

test("a type the spell does not list sets nothing off; a creature that said never casts nothing; one with no slot casts nothing", () => {
  const s = field();
  turnOf(s, "m1");
  set(s, "always");
  assert.ok(!harm(s, 5, "slashing").some((e) => e.type === "reaction"));
  set(s, "never");
  assert.ok(!harm(s, 5, "fire").some((e) => e.type === "reaction"));
  set(s, "always"); s.entities.wizard.slots = { 1: 0, 2: 0 };
  assert.ok(!harm(s, 5, "fire").some((e) => e.type === "reaction"));
});

test("the next melee hit before then deals the chosen type's die, once; a higher slot adds a die per level", () => {
  for (const [slot, dice] of [[1, 1], [2, 2]]) {
    const s = field();
    turnOf(s, "m1");
    set(s, "always");
    s.entities.wizard.slots = slot === 1 ? { 1: 1 } : { 1: 0, 2: 1 };
    harm(s, 6, "lightning");
    turnOf(s, "wizard");                                     // its next turn: what it carried ends at the start of it
    assert.ok(!(s.effects ?? []).some((fx) => fx.name === "Absorb" && fx.parts.some((p) => !p.ended)), "ended at the start of its next turn");
  }
  // Within the turn that the damage came on (a goblin's, before the wizard's own), the die is there to use on the wizard's own Opportunity Attack; here the effect is read directly.
  const s = field();
  turnOf(s, "m1"); set(s, "always"); s.entities.wizard.slots = { 1: 0, 2: 1 };
  harm(s, 6, "lightning");
  const fx = s.effects.find((x) => x.name === "Absorb");
  const dealt = fx.parts.map((p) => p.modifier).find((m) => m?.on === "damage.dealt");
  assert.deepEqual([dealt.value, dealt.types, dealt.uses], ["2d6", ["lightning"], 1], "a level 2 slot: 2d6, of the type taken");
  assert.deepEqual(fx.parts.map((p) => p.modifier).find((m) => m?.on === "damage.taken").types, ["lightning"]);
});

test("a hit with it uses the die up: the extra damage is of the chosen type and is dealt once", () => {
  const s = field();
  turnOf(s, "wizard");
  set(s, "always");
  s.entities.wizard.reactionUsed = false;
  // Cast on its own turn, as when damage lands from a trap or its own spell: the effect holds until the start of its next turn.
  harm(s, 6, "thunder");
  const first = strike(s);
  assert.deepEqual(first.filter((e) => e.type === "damage").map((e) => e.dtype), [first.find((e) => e.type === "damage").dtype, "thunder"], "the weapon's damage, then 1d6 thunder");
  assert.ok(!(s.effects ?? []).some((fx) => fx.name === "Absorb" && fx.parts.some((p) => p.modifier?.on === "damage.dealt" && !p.ended)), "spent: no second die");
});

test("the reader says when it is cast and what the type is", () => {
  const text = readEntry("spell", ABSORB).lines.join("\n");
  assert.match(text, /when the caster takes damage of one of these types, from any source, before it lands.*: acid, cold, fire, lightning or thunder/);
});

test("ask: a player's creature is asked, the damage waits, and the answer casts it at the slot chosen before the damage lands", () => {
  const s = field();
  ok(apply(s, { type: "claim", entity: "wizard", user: "pat", userName: "Pat" }, PAT));
  turnOf(s, "m1");
  ok(apply(s, { type: "reactions", actor: "wizard", set: { "hb-absorb": "ask" } }, PAT));
  const hp = s.entities.wizard.hp;
  const r = ok(apply(s, { type: "harm", actor: "wizard", amount: 20, dtype: "acid" }, DM));
  assert.ok(s.pending, "the action waits");
  assert.equal(s.entities.wizard.hp, hp, "no damage yet");
  assert.deepEqual([s.pending.ask.trigger, s.pending.ask.dtype, s.pending.ask.options.map((o) => [o.reaction, o.slots])], ["damaged", "acid", [["hb-absorb", [1, 2]]]]);
  void r;
  const done = ok(apply(s, { type: "react", prompt: s.pending.n, take: "hb-absorb", slot: 2 }, PAT));
  assert.equal(s.pending, undefined);
  assert.equal(s.entities.wizard.slots[2], 0, "the level 2 slot paid");
  assert.equal(s.entities.wizard.hp, hp - 10, "resisted, in the very damage that set it off");
  assert.ok(done.events.some((e) => e.type === "damage" && e.note === "resisted"));
});
