// A party character nobody has claimed is asked about Divine Smite through the DM (#1527, DEBT T270; the lead's ruling of 8 Dec 2026). Its default instruction is
// `ask`, as a claimed hero's is, and the question at its hit is put to whoever runs it: the DM (in a solo game, the solo player, who is the DM and whose heroes are
// all unclaimed). It is the question a claimed hero's player gets (`ownHit`), answered with `react`. A monster, a companion or any other creature of the DM's keeps
// `never`, and `ask` set on one is still only a note (test/hit-smite.test.js). hitchoices.js `heroOfNobody`; engine/resolve.js `hitStage`; engine/shared.js `ask`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { newGame } from "../src/scenario.js";
import { hitInstruction, mayAskHit } from "../src/hitchoices.js";
import { mayAsk } from "../src/reactions.js";
import { playerView, viewEvents, viewPrompt } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" }, KIM = { role: "player", userId: "kim" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false, "should have been refused"); if (re) assert.match(r.error, re); };
const paladin = (level) => ({ name: "Ka", class: "paladin", level, ...(level >= 3 ? { subclass: "devotion" } : {}), abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 16 },
  skills: ["athletics", "religion"], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword", "longbow", "handaxe"] });
const SMITE = { id: "divine-smite" };

// A level 5 paladin nobody has claimed beside a goblin it cannot miss (Armor Class 1), and Kim's rogue out of the way. `over` changes the paladin's record.
function field({ seed = 7, crit = false, over = {} } = {}) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (!["rogue", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(paladin(5)).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, ...over });
  s.entities.rogue.owner = "kim";
  if (crit) s.entities.hero.critOn = 2;
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -3, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  Object.assign(s.entities.m1, { hp: 500, maxHp: 500, ac: 1 });
  return s;
}
const turnOf = (s, id) => { for (let i = 0; i < 20 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const ready = (o) => { const s = field(o); ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM)); turnOf(s, "hero"); return s; };
const hit = (s, ctx = DM, more = {}) => apply(s, { type: "attack", actor: "hero", target: "m1", attack: "longsword", ...more }, ctx);
const answer = (s, take, slot, ctx = DM) => apply(s, { type: "react", prompt: s.pending.n, take, ...(slot !== undefined ? { slot } : {}) }, ctx);
const radiant = (ev) => ev.filter((e) => e.type === "damage" && e.from === "Divine Smite");
const dice = (ev) => radiant(ev).reduce((n, e) => n + e.dice.length, 0);

test("the default: `ask` for a party character nobody has claimed, `never` for any other creature of the DM's", () => {
  const s = field(), { hero } = s.entities;
  assert.equal(hero.owner, null);
  assert.equal(hero.hitChoices, undefined, "nothing is stored for a default");
  assert.equal(hitInstruction(s, hero, SMITE), "ask");
  assert.equal(mayAskHit(s), true, "so the engine copies the game before an action that could wait");
  assert.equal(mayAsk(s), true);
  // The same paladin as a creature of the DM's that is no party character, as a foe built as a character, and as a companion: never, and no copy is taken for it.
  for (const over of [{ kind: "npc" }, { kind: "pc", side: "foe" }, { kind: "npc", bond: { to: "m1" } }]) {
    const t = field({ over });
    assert.equal(hitInstruction(t, t.entities.hero, SMITE), "never", JSON.stringify(over));
    assert.equal(mayAskHit(t), false, JSON.stringify(over));
  }
  // What was set is read before the default, and a dead hero asks nothing.
  hero.hitChoices = { "divine-smite": "never" };
  assert.equal(hitInstruction(s, hero, SMITE), "never");
  assert.equal(mayAskHit(s), false);
  delete hero.hitChoices; hero.dead = true;
  assert.equal(mayAskHit(s), false);
});

test("the solo flow: an unclaimed level 5 paladin hits a goblin, the DM is asked, and the answer casts the smite for a slot and the Bonus Action", () => {
  const s = ready();
  const before = JSON.stringify({ e: s.entities, seed: s.seed, rng: s.rng, enc: s.encounter });
  const r = ok(hit(s));
  // The action only asked: the game is as it was (the dice too), and the question waits on the DM.
  assert.deepEqual(r.events.map((e) => e.type), ["reactionAsked"]);
  assert.equal(r.events[0].to, null, "no player is asked");
  assert.equal(JSON.stringify({ e: s.entities, seed: s.seed, rng: s.rng, enc: s.encounter }), before);
  const p = s.pending;
  assert.ok(p.n < 0, "numbered from the DM's own counter, so players' numbers do not move (#878)");
  assert.equal(s.asked, undefined);
  assert.equal(p.ask.reactor, "hero");
  assert.equal(p.ask.trigger, "ownHit");
  assert.equal(p.ask.moment, "hit");
  assert.equal(p.ask.target, "m1");
  assert.equal(p.ask.attack, "Longsword");
  assert.deepEqual(p.ask.options.map((o) => [o.reaction, o.slots ?? null, !!o.free]), [["divine-smite", [1, 2], false], ["divine-smite@paladins-smite", null, true]]);
  // The DM is sent the whole question; the table waits and nothing else goes on.
  assert.equal(viewPrompt(s, DM).n, p.n);
  assert.equal(viewPrompt(s, DM).trigger, "ownHit");
  no(apply(s, { type: "endTurn", actor: "hero" }, DM), /waiting/);
  no(hit(s), /waiting/);
  // The answer: Divine Smite with a level 1 slot. 2d8 Radiant joins the hit, the slot and the Bonus Action are spent.
  const a = ok(answer(s, "divine-smite", 1));
  assert.equal(s.pending, undefined);
  assert.deepEqual(a.events.find((e) => e.type === "reactionAnswered"), { type: "reactionAnswered", id: "hero", n: p.n, take: "divine-smite", by: "dm" });
  const cast = a.events.find((e) => e.type === "cast");
  assert.equal(cast.spell, "divine-smite"); assert.equal(cast.actor, "hero"); assert.deepEqual(cast.targets, ["m1"]);
  assert.equal(dice(a.events), 2);
  assert.equal(radiant(a.events)[0].dtype, "radiant");
  const { hero, m1 } = s.entities;                       // read after the action: a question puts the game back from a copy
  assert.equal(hero.slots[1], hero.slotsMax[1] - 1);
  assert.equal(hero.slots[2], hero.slotsMax[2]);
  assert.equal(s.encounter.budget.bonus, 0);
  assert.ok(m1.hp < 500);
  assert.equal(a.events.some((e) => e.type === "manual"), false, "nothing is left to the DM to apply by hand");
  assert.deepEqual(s.todo?.cards ?? [], []);
  // The second attack of the Attack action hits too: no Bonus Action is left, so nothing is asked.
  const again = ok(hit(s));
  assert.equal(s.pending, undefined);
  assert.equal(dice(again.events), 0);
});

test("the other answers: a level 2 slot, the free use of Paladin's Smite, and not now", () => {
  const s = ready();
  ok(hit(s));
  no(answer(s, "divine-smite", 3), /level 1, 2 slot/);
  assert.equal(dice(ok(answer(s, "divine-smite", 2)).events), 3, "3d8 with a level 2 slot");
  assert.equal(s.entities.hero.slots[2], s.entities.hero.slotsMax[2] - 1);

  const t = ready();
  ok(hit(t));
  const free = ok(answer(t, "divine-smite@paladins-smite"));
  assert.equal(dice(free.events), 2);
  assert.equal(t.entities.hero.uses["paladins-smite"], 0);
  assert.deepEqual(t.entities.hero.slots, t.entities.hero.slotsMax, "no slot");
  assert.equal(t.encounter.budget.bonus, 0);

  const u = ready();
  ok(hit(u));
  const none = ok(answer(u, null));
  assert.equal(u.pending, undefined);
  assert.equal(none.events.some((e) => e.type === "cast"), false);
  assert.ok(none.events.some((e) => e.type === "damage" && e.target === "m1"), "the hit itself lands");
  assert.deepEqual(u.entities.hero.slots, u.entities.hero.slotsMax);
  assert.equal(u.encounter.budget.bonus, 1);
  // Declined, with the Bonus Action still there: the next hit asks again.
  ok(hit(u));
  assert.equal(u.pending.ask.trigger, "ownHit");
  assert.ok(u.pending.n < 0 && u.pending.n !== -1, "a new number");
});

test("a critical hit says so in the question, and the smite's dice are doubled", () => {
  const s = ready({ crit: true });
  ok(hit(s));
  assert.equal(s.pending.ask.crit, true);
  assert.equal(dice(ok(answer(s, "divine-smite", 1)).events), 4);
});

test("only the DM answers; players are told the table waits, and nothing of the question", () => {
  const s = ready();
  const r = ok(hit(s));
  for (const who of [PAT, KIM]) {
    assert.deepEqual(viewPrompt(s, who), { waiting: true });
    assert.deepEqual(viewEvents(r.events, s, who), [], "the question is sent to no player");
    assert.equal(playerView(s, who).pending, undefined);
    no(answer(s, "divine-smite", 1, who), /isn't yours/);
    no(answer(s, null, undefined, who), /isn't yours/);
  }
  assert.ok(s.pending, "still waiting");
  ok(answer(s, null));
});

test("what was set holds: never asks nothing, always and crit cast without asking, and a set `ask` asks as the default does", () => {
  const s = ready();
  ok(apply(s, { type: "hitChoices", actor: "hero", set: { "divine-smite": "never" } }, DM));
  const r = ok(hit(s));
  assert.equal(s.pending, undefined);
  assert.equal(r.events.some((e) => e.type === "cast" || e.type === "manual"), false);

  const t = ready();
  ok(apply(t, { type: "hitChoices", actor: "hero", set: { "divine-smite": "always" } }, DM));
  const q = ok(hit(t));
  assert.equal(t.pending, undefined);
  assert.equal(dice(q.events), 2);
  assert.equal(t.entities.hero.uses["paladins-smite"], 0, "the free use first, as for any creature");

  const u = ready();
  ok(apply(u, { type: "hitChoices", actor: "hero", set: { "divine-smite": "crit" } }, DM));
  assert.equal(dice(ok(hit(u)).events), 0);
  assert.equal(u.pending, undefined);

  const v = ready();
  ok(apply(v, { type: "hitChoices", actor: "hero", set: { "divine-smite": "ask" } }, DM));
  const w = ok(hit(v));
  assert.deepEqual(w.events.map((e) => e.type), ["reactionAsked"]);
  assert.ok(v.pending.n < 0);
});

test("a hero a player claims later keeps what was set, and with nothing set its player is asked from then on", () => {
  const s = ready();
  ok(apply(s, { type: "hitChoices", actor: "hero", set: { "divine-smite": "never" } }, DM));
  ok(apply(s, { type: "claim", entity: "hero", user: "pat", name: "Pat" }, PAT));
  assert.equal(s.entities.hero.owner, "pat");
  assert.deepEqual(s.entities.hero.hitChoices, { "divine-smite": "never" });
  ok(hit(s, PAT));
  assert.equal(s.pending, undefined, "never, as the DM set it");

  const t = ready();
  ok(apply(t, { type: "claim", entity: "hero", user: "pat", name: "Pat" }, PAT));
  assert.equal(hitInstruction(t, t.entities.hero, SMITE), "ask");
  const r = ok(hit(t, PAT));
  assert.ok(t.pending.n > 0, "the player's own question now");
  assert.equal(r.events[0].to, "pat");
  assert.equal(viewPrompt(t, PAT).trigger, "ownHit");
  assert.deepEqual(viewPrompt(t, KIM), { waiting: true, who: "hero" });
  ok(answer(t, "divine-smite", 1, PAT));
});

test("nothing is asked where a claimed hero is not asked either: with no Bonus Action, with a ranged weapon, out of a fight", () => {
  const s = ready();
  s.encounter.budget.bonus = 0;
  const r = ok(hit(s));
  assert.equal(s.pending, undefined);
  assert.equal(r.events.some((e) => e.type === "manual"), false);

  const t = ready();
  ok(apply(t, { type: "place", actor: "m1", to: { q: 4, r: 0 } }, DM));
  ok(hit(t, DM, { attack: "longbow" }));
  assert.equal(t.pending, undefined);

  const u = field();
  ok(hit(u));
  assert.equal(u.pending, undefined, "out of a fight there is no Bonus Action to spend");
});

test("a waiting question survives a save and reload, and the answer replays the same dice", () => {
  const s = ready();
  ok(hit(s));
  const copy = JSON.parse(JSON.stringify(s));
  const a = ok(answer(s, "divine-smite", 1)), b = ok(answer(copy, "divine-smite", 1));
  assert.deepEqual(b.events, a.events);
  assert.deepEqual(copy.entities, s.entities);
});

// The hidden-information rule (the issue: "a question at a hit on a creature the party does not know of follows the existing rules for a claimed hero"; then the review of #1527).
// A claimed hero's question names its target only where the party knows of it, and every other player is told only that the table waits (view-events.js `viewPrompt`). The
// unclaimed hero's question goes to no player at all. At a target the party knows of each is sent what a bystander of a claimed hero is sent. At one the party does not know
// of, nobody at the table but the DM is asked, so a table that waits could only be about something they are sent nothing of: the question is the DM's alone (`hush`) and
// players are sent nothing, as in the world where the creature is not there (packages/server/test/twin-smite-unclaimed.test.js).
test("a hit on a creature the party does not know of: the DM's question is the DM's alone, and no player is told the table waits", () => {
  const sent = (owner, hidden) => {
    const s = ready();
    if (owner) s.entities.hero.owner = owner;
    if (hidden) s.entities.m1.hidden = true;
    const r = ok(hit(s));
    assert.ok(s.pending, "the question came");
    return { s, kim: JSON.stringify([viewPrompt(s, KIM), viewEvents(r.events, s, KIM)]), pat: JSON.stringify([viewPrompt(s, PAT), viewEvents(r.events, s, PAT)]) };
  };
  // A target the party knows of: as a claimed hero's bystanders.
  const mine = sent(null, false), claimed = sent("pat", false);
  assert.equal(mine.s.pending.ask.hush, undefined);
  assert.equal(mine.kim, claimed.kim.replace(',"who":"hero"', ''));      // #2338: a claimed hero is named as choosing; one nobody has claimed is the DM's, and the words are plain
  assert.equal(mine.kim, JSON.stringify([{ waiting: true }, []]));
  assert.equal(mine.pat, mine.kim, "no player is the asked one");
  assert.equal(JSON.parse(claimed.pat)[0].target, "m1");
  // A target the DM hid: hushed. No player is sent a prompt, an event, or the creature's id; the DM is sent the whole question and answers it as any other.
  const dark = sent(null, true);
  assert.equal(dark.s.pending.ask.hush, true);
  assert.equal(dark.kim, JSON.stringify([null, []]));
  assert.equal(dark.pat, dark.kim);
  assert.equal(viewPrompt(dark.s, DM).target, "m1");
  assert.equal(viewPrompt(dark.s, DM).trigger, "ownHit");
  assert.equal(dice(ok(answer(dark.s, "divine-smite", 1)).events), 2);
  assert.equal(dark.s.pending, undefined);
  // A claimed hero's question is as it was: its player is asked without the target, and the others are told the table waits.
  const theirs = sent("pat", true);
  assert.equal(theirs.s.pending.ask.hush, undefined);
  assert.equal(JSON.parse(theirs.pat)[0].target, undefined);
  assert.equal(theirs.kim, JSON.stringify([{ waiting: true, who: "hero" }, []]));
});
