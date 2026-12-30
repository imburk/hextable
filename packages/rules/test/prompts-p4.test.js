// The roller's choices after a roll (docs/specs/prompts.md, stage P4; #2327): the Bardic die on a check, Peerless Skill, and the engine's part of Tactical Mind and Dark One's Own Luck.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { BARDIC_DIE, mayAsk, reactionsOf } from "../src/reactions.js";
import { viewEvents } from "../src/view.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const fighter = { name: "Fi", class: "fighter", level: 9, subclass: "champion", abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 8, cha: 8 }, skills: ["athletics", "perception"],
  choices: { "fighting-style": "defense", "additional-fighting-style": "archery" }, armour: "chain-mail", weapons: ["longsword", "longbow"] };
const bard = { name: "Zaa", class: "bard", level: 14, subclass: "lore", abilities: { str: 10, dex: 14, con: 12, int: 10, wis: 10, cha: 18 },
  skills: ["performance", "persuasion", "insight", "history", "arcana", "deception"], expertise: ["performance", "persuasion"], weapons: ["dagger"], spells: ["vicious-mockery"] };

// The creature `hero` (Pat's) from `sheet`, with a second bard beside it who can give it a die.
function field({ sheet = fighter, die = false, seed = 7 } = {}) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(sheet).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
  s.entities.zaa = makeEntity(derive(bard).record, { id: "zaa", kind: "npc", side: "party", pos: { q: 0, r: 1, z: 0 } });
  s.entities.hero.owner = "pat";
  // Tactical Mind's and Dark One's Own Luck's content is still `manual` (DEBT T533): the engine's part is tested with the grants they will have put on the features.
  const mind = s.entities.hero.feats.find((f) => f.id === "tactical-mind");
  if (mind) mind.modifiers = [{ on: "check", op: "add", value: "1d10", onFail: true, cost: "second-wind" }];
  const luck = s.entities.hero.feats.find((f) => f.id === "dark-ones-own-luck");
  if (luck) luck.modifiers = ["check", "save"].map((on) => ({ on, op: "add", value: "1d10", after: true, cost: "dark-ones-own-luck" }));
  if (die) ok(apply(s, { type: "feature", actor: "zaa", feature: "bardic-inspiration", target: "hero" }, DM));
  return s;
}
const hasDie = (s) => s.effects.some((x) => x.name === "Bardic Inspiration" && x.parts.some((p) => !p.ended && p.target === "hero"));
const check = (s, dc) => apply(s, { type: "check", actor: "hero", skill: "athletics", ...(dc === undefined ? {} : { dc }) }, DM);
const answer = (s, take) => apply(s, { type: "react", prompt: s.pending.n, take }, PAT);
const ids = (s) => s.pending.ask.options.map((o) => o.reaction);
const checkOf = (r) => r.events.find((x) => x.type === "check" && x.id === "hero");

test("the Bardic die on a check: a secret DC shows the card pass or fail; taken on a failure it is added and spent, on a pass it is added and kept", () => {
  for (const dc of [40, 1]) {
    const s = field({ die: true });
    assert.ok(mayAsk(s));
    ok(check(s, dc));
    assert.equal(s.pending.ask.trigger, "reroll"); assert.equal(s.pending.ask.roll, "check");
    assert.equal(s.pending.ask.failed, undefined); assert.equal(s.pending.ask.dc, undefined);
    assert.deepEqual(ids(s), [BARDIC_DIE, "tactical-mind"]);
    const r = ok(answer(s, BARDIC_DIE)), c = checkOf(r);
    assert.equal(c.total, c.roll + c.bonus + c.rescued.add);
    assert.equal(hasDie(s), dc === 1, "spent only where the check had failed");
    assert.ok(viewEvents(r.events, s, PAT).every((x) => x.type !== "condEnd" && x.type !== "effectEnd"), "nothing tells that it was spent");
  }
});

test("a check with no DC: the card every time; taken, the die is spent; let stand, nothing is", () => {
  const s = field({ die: true }), t = structuredClone(s);
  ok(check(s)); const r = ok(answer(s, BARDIC_DIE));
  assert.ok(checkOf(r).rescued); assert.equal(hasDie(s), false);
  ok(check(t)); const u = ok(answer(t, null));
  assert.equal(checkOf(u).rescued, undefined); assert.ok(hasDie(t));
});

test("`always` on a secret check is still a card; `never` is none", () => {
  const s = field({ die: true });
  ok(apply(s, { type: "reactions", actor: "hero", set: { [BARDIC_DIE]: "always", "tactical-mind": "never" } }, PAT));
  ok(check(s, 30)); assert.deepEqual(ids(s), [BARDIC_DIE]);
  const t = field({ die: true });
  ok(apply(t, { type: "reactions", actor: "hero", set: { [BARDIC_DIE]: "never", "tactical-mind": "never" } }, PAT));
  ok(check(t, 30)); assert.equal(t.pending, undefined);
});

const warlock = { name: "Wa", class: "warlock", level: 6, subclass: "fiend", abilities: { str: 10, dex: 14, con: 14, int: 10, wis: 10, cha: 16 }, skills: ["arcana", "deception"], weapons: ["dagger"] };
// A DC 10 Medicine check whose result everybody is told (stabilize): the card is shown only where it failed. Runs seeds until one fails.
function failedCheck(sheet, feature, extra = () => {}) {
  for (let seed = 1; seed < 80; seed++) {
    const s = field({ sheet, seed });
    s.entities.zaa.hp = 0; s.entities.zaa.cond.unconscious = {}; s.entities.zaa.death = { s: 0, f: 0 };
    extra(s);
    const r = apply(s, { type: "stabilize", actor: "hero", target: "zaa" }, DM);
    ok(r);
    if (s.pending) { assert.equal(s.pending.ask.failed, true); assert.ok(ids(s).includes(feature)); return s; }
    assert.ok(checkOf(r).success, "no card on a check that passed");
  }
  assert.fail("no seed failed the check");
}

test("Tactical Mind: 1d10 on a failed check, the Second Wind use kept if it still fails", () => {
  const seen = new Set();
  const s = failedCheck(fighter, "tactical-mind");
  const uses = s.entities.hero.uses["second-wind"];
  for (let i = 0; i < 1; i++) {
    const c = checkOf(ok(answer(s, "tactical-mind")));
    assert.equal(c.rescued.name, "Tactical Mind"); assert.equal(c.total, c.roll + c.bonus + c.rescued.add);
    assert.equal(s.entities.hero.uses["second-wind"], c.success ? uses - 1 : uses);
    seen.add(c.success);
  }
});

test("Peerless Skill on a check: a Bardic Inspiration use, kept if it still fails", () => {
  const s = failedCheck(bard, "peerless-skill");
  const uses = s.entities.hero.uses["bardic-inspiration"];
  const c = checkOf(ok(answer(s, "peerless-skill")));
  assert.equal(c.rescued.name, "Peerless Skill");
  assert.equal(s.entities.hero.uses["bardic-inspiration"], c.success ? uses - 1 : uses);
});

test("Dark One's Own Luck: a use, spent when rolled, on a failed check and a failed save", () => {
  const s = failedCheck(warlock, "dark-ones-own-luck");
  const uses = s.entities.hero.uses["dark-ones-own-luck"];
  const c = checkOf(ok(answer(s, "dark-ones-own-luck")));
  assert.equal(c.rescued.name, "Dark One's Own Luck");
  assert.equal(s.entities.hero.uses["dark-ones-own-luck"], uses - 1);
  const t = field({ sheet: warlock });
  ok(apply(t, { type: "save", who: "hero", ability: "str", dc: 30 }, DM));
  assert.deepEqual(ids(t), ["dark-ones-own-luck"]);
  const r = ok(answer(t, "dark-ones-own-luck")), sv = r.events.find((x) => x.type === "save");
  assert.equal(sv.total, sv.roll + sv.bonus + sv.rescued.add);
  assert.equal(t.entities.hero.uses["dark-ones-own-luck"], uses - 1);
});

test("the DM's creatures: Peerless Skill keeps its default on attacks, the others are never used unasked", () => {
  const rows = (sheet) => Object.fromEntries(reactionsOf(field({ sheet }).entities.hero).filter((r) => r.on === "reroll").map((r) => [r.id, [r.dflt, r.dfltPlayer]]));
  assert.deepEqual(rows(bard)["peerless-skill"], ["always", "ask"]);
  assert.deepEqual(rows(warlock)["dark-ones-own-luck"], ["never", "ask"]);
  assert.deepEqual(rows(fighter)["tactical-mind"], ["never", "ask"]);
});
