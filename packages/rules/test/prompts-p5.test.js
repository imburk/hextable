// Another creature's roll (docs/specs/prompts.md, stage P5; #2347): the `rolled` reaction trigger and Cutting Words at a foe's attack roll that hits.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { mayAsk, reactionsOf } from "../src/reactions.js";
import { viewPrompt } from "../src/view-events.js";
import { newGame } from "../src/scenario.js";
import { migrate, VERSION } from "../src/migrate.js";
import { lintEntry } from "../src/content/schema.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" }, KIM = { role: "player", userId: "kim" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const bard = { name: "Zaa", class: "bard", level: 5, subclass: "lore", abilities: { str: 10, dex: 14, con: 12, int: 10, wis: 10, cha: 18 },
  skills: ["performance", "persuasion", "insight", "history", "arcana", "deception"], expertise: ["performance", "persuasion"], weapons: ["dagger"], spells: ["vicious-mockery"] };

// The valley's goblin beside Kim's fighter, with Pat's Lore bard 10 feet off. `bonus`: the goblin's to hit.
function field({ seed = 7, bonus = 40, owner = "pat", at = { q: 0, r: 2 }, second = false } = {}) {
  const s = newGame(seed);
  s.settings.autoEngage = false;
  s.entities.zaa = makeEntity(derive(bard).record, { id: "zaa", kind: "pc", side: "party", pos: { q: 0, r: 2, z: 0 } });
  if (owner) ok(apply(s, { type: "claim", entity: "zaa", user: owner, userName: "Pat" }, PAT));
  ok(apply(s, { type: "claim", entity: "fighter", user: "kim", userName: "Kim" }, KIM));
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "zaa", to: at }, DM));
  if (second) {
    s.entities.yo = makeEntity(derive({ ...bard, name: "Yo" }).record, { id: "yo", kind: "pc", side: "party", pos: { q: 1, r: 1, z: 0 } });
    s.entities.yo.owner = "sam"; s.entities.yo.ownerName = "Sam";
    ok(apply(s, { type: "place", actor: "yo", to: { q: 1, r: 1 } }, DM));
  }
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 500;
  s.entities.m1.actions.find((a) => a.id === "scimitar").effects[0].bonus = bonus;
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 20 && current(s) !== "m1"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), "m1");
  return s;
}
const swing = (s, target = "fighter") => { s.encounter.budget.action = 1; return apply(s, { type: "act", actor: "m1", action: "scimitar", target }, DM); };
const answer = (s, take, ctx = PAT) => apply(s, { type: "react", prompt: s.pending.n, take }, ctx);
const attackOf = (r) => r.events.find((x) => x.type === "attack" && x.actor === "m1");

test("Cutting Words is a row of the bard's reactions: never or ask (askDamage for damage rolls too); a player's bard is asked by default", () => {
  const s = field(), row = reactionsOf(s.entities.zaa, s).find((r) => r.id === "cutting-words");
  assert.deepEqual(row.options, ["never", "ask", "askDamage"]);
  assert.equal(row.on, "rolled"); assert.equal(row.dflt, "never"); assert.equal(row.dfltPlayer, "ask");
  assert.ok(mayAsk(s));
  ok(apply(s, { type: "reactions", actor: "zaa", set: { "cutting-words": "askDamage" } }, PAT));
  assert.ok(mayAsk(s), "`askDamage` may stop an action too");
});

test("a foe's attack that hits an ally asks the bard: taken, the Reaction and a use are spent and the die comes off the roll", () => {
  const s = field();
  ok(swing(s));
  const q = s.pending.ask;
  assert.equal(q.trigger, "rolled"); assert.equal(q.reactor, "zaa"); assert.equal(q.by, "m1"); assert.equal(q.roll, "attack");
  assert.deepEqual(q.options.map((o) => o.reaction), ["cutting-words"]);
  assert.match(q.options[0].name, /1d8.*Cutting Words.*your Reaction and 1 of 4 uses/);
  const seen = viewPrompt(s, PAT);
  assert.equal(seen.trigger, "rolled"); assert.equal(seen.roll, "attack"); assert.equal(seen.by, "m1");
  assert.equal(seen.total, undefined, "the total of an attack on another player's creature is not sent"); assert.equal(seen.ac, undefined);
  assert.deepEqual(viewPrompt(s, KIM), { waiting: true, who: "zaa" });
  const r = ok(answer(s, "cutting-words")), a = attackOf(r), cut = r.events.find((x) => x.type === "reaction" && x.reaction === "cutting-words");
  assert.equal(cut.trigger, "rolled"); assert.equal(cut.against, "m1"); assert.ok(cut.amount >= 1 && cut.amount <= 8);
  assert.equal(a.total, a.nat + 40 - cut.amount);
  assert.equal(s.entities.zaa.reactionUsed, true); assert.equal(s.entities.zaa.uses["bardic-inspiration"], 3);
  assert.equal(s.pending ?? null, null);
});

test("let it stand spends nothing; an attack on the bard's own player's creature sends the total and its Armor Class", () => {
  const s = field({ at: { q: 1, r: 1 } });
  ok(swing(s, "zaa"));
  const seen = viewPrompt(s, PAT), ac = s.pending.ask.ac;
  assert.equal(seen.trigger, "rolled"); assert.equal(seen.ac, ac); assert.ok(Number.isInteger(seen.total));
  const r = ok(answer(s, null));
  assert.equal(attackOf(r).hit, true); assert.equal(attackOf(r).total, seen.total);
  assert.equal(s.entities.zaa.reactionUsed, false); assert.equal(s.entities.zaa.uses["bardic-inspiration"], 4);
});

test("the outcome is worked out again from the new total: a hit the die turns is a miss, with no damage", () => {
  let turned = 0, stood = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const s = field({ seed }), ac = s.entities.fighter.ac;
    s.entities.m1.actions.find((a) => a.id === "scimitar").effects[0].bonus = ac - 3;       // hits on a 3 or more: the d8 turns it or does not
    const r0 = ok(swing(s));
    if (!s.pending) { assert.ok(!attackOf(r0).hit || attackOf(r0).crit, "nobody is asked about a miss or a Critical Hit"); continue; }
    const r = ok(answer(s, "cutting-words")), a = attackOf(r);
    assert.equal(a.hit, a.total >= a.ac);
    if (a.hit) stood++; else { turned++; assert.ok(!r.events.some((x) => x.type === "damage" && x.target === "fighter")); }
  }
  assert.ok(turned > 0 && stood > 0, `${turned} turned, ${stood} stood`);
});

test("two Lore bards: once the first die turns the hit into a miss, the second is not asked and keeps its Reaction and use", () => {
  let turned = 0, stood = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const s = field({ seed, second: true }), ac = s.entities.fighter.ac;
    s.entities.m1.actions.find((a) => a.id === "scimitar").effects[0].bonus = ac - 3;
    ok(swing(s));
    if (!s.pending) continue;
    const first = s.pending.ask.reactor, other = first === "zaa" ? "yo" : "zaa";
    const r = ok(answer(s, "cutting-words", first === "zaa" ? PAT : { role: "player", userId: "sam" }));
    if (s.pending) {
      assert.equal(s.pending.ask.reactor, other, "the roll still hits: the other bard is asked");
      stood++;
    } else {
      assert.equal(attackOf(r).hit, false);
      assert.equal(s.entities[other].reactionUsed, false);
      assert.equal(s.entities[other].uses["bardic-inspiration"], 4);
      turned++;
    }
  }
  assert.ok(turned > 0 && stood > 0, `${turned} turned, ${stood} stood`);
});

test("nobody is asked under `never`, with no use left, with the Reaction spent, beyond 60 feet, or about an ally's roll", () => {
  const cases = [
    (s) => ok(apply(s, { type: "reactions", actor: "zaa", set: { "cutting-words": "never" } }, PAT)),
    (s) => { s.entities.zaa.uses["bardic-inspiration"] = 0; },
    (s) => { s.entities.zaa.reactionUsed = true; },
    (s) => { s.entities.zaa.pos = { q: 0, r: 14, z: 0 }; },
    (s) => { s.entities.m1.side = "party"; },
  ];
  for (const [i, c] of cases.entries()) {
    const s = field(); c(s);
    const r = ok(swing(s));
    assert.equal(s.pending ?? null, null, `case ${i}`);
    assert.ok(attackOf(r), `case ${i}`);
  }
});

test("a bard the DM runs set to ask: the DM alone is told, and nothing waits", () => {
  const s = field({ owner: null });
  s.entities.zaa.kind = "npc"; s.entities.zaa.reactions = { "cutting-words": "ask" };
  const r = ok(swing(s));
  assert.equal(s.pending ?? null, null);
  assert.ok(r.events.some((x) => x.type === "manual" && x.actor === "zaa" && /Cutting Words/.test(x.text)));
});

test("the vocabulary: a rolled reaction is linted", () => {
  const feat = (reaction) => ({ id: "hb-jeer", name: "Jeer", category: "general", tier: "assist", source: "Homebrew", checked: false, text: "Jeer.", grants: { reaction } });
  const why = (reaction) => lintEntry("feats", feat(reaction), { strict: false });
  assert.deepEqual(why({ on: "rolled", of: ["attack", "check"], when: "success", within: 60, sees: true, dice: "1d6" }), []);
  assert.ok(why({ on: "rolled", of: ["spell"], when: "success", within: 60, dice: "1d6" }).length);
  assert.ok(why({ on: "rolled", of: ["attack"], when: "maybe", within: 60, dice: "1d6" }).length);
  assert.ok(why({ on: "rolled", of: ["attack"], when: "success", within: 61, dice: "1d6" }).length);
  assert.ok(why({ on: "rolled", of: ["attack", "damage"], when: "either", within: 60, dice: "2d4" }).length);
  assert.ok(why({ on: "rolled", of: ["attack"], when: "success", within: 60, dice: "lots" }).length);
});

test("a Lore bard's sheet is taken by the table: `setSheet` accepts the feature's rolled reaction", () => {
  const s = newGame(3);
  const r = ok(apply(s, { type: "setSheet", sheet: bard }, DM));
  const e = Object.values(s.entities).find((x) => x.name === "Zaa");
  assert.ok(r.ok && e.feats.find((f) => f.id === "cutting-words").reaction.on === "rolled");
});

// A check (#2363). The goblin is held by Kim's fighter and tries to get out.
const held = (opts, dc) => { const s = field(opts); s.entities.m1.cond.grappled = { holds: [{ by: "fighter", escape: dc }] }; s.encounter.budget.action = 1; return s; };
const escapes = (s) => apply(s, { type: "escape", actor: "m1" }, DM);

test("a foe's check that succeeds asks the bard: taken, the die comes off the check, which may then fail; the view names no DC and no total", () => {
  const probe = ok(escapes(held({ owner: null }, 1))).events.find((x) => x.type === "check");
  const s = held({}, probe.total);                       // the same seed: the check meets its DC exactly, so any die taken off fails it
  ok(escapes(s));
  const q = s.pending.ask;
  assert.equal(q.trigger, "rolled"); assert.equal(q.roll, "check"); assert.equal(q.by, "m1"); assert.equal(q.reactor, "zaa");
  const seen = viewPrompt(s, PAT);
  assert.equal(seen.roll, "check"); assert.equal(seen.total, undefined); assert.equal(seen.dc, undefined); assert.equal(seen.ac, undefined);
  const r = ok(answer(s, "cutting-words")), c = r.events.find((x) => x.type === "check"), cut = r.events.find((x) => x.reaction === "cutting-words");
  assert.equal(c.total, probe.total - cut.amount); assert.equal(c.success, false);
  assert.ok(s.entities.m1.cond.grappled, "still held");
  assert.equal(s.entities.zaa.reactionUsed, true); assert.equal(s.entities.zaa.uses["bardic-inspiration"], 3);
});

test("nobody is asked about a foe's check that fails, or one with a secret DC or none", () => {
  const s = held({}, 40);
  ok(escapes(s));
  assert.equal(s.pending ?? null, null);
  ok(apply(s, { type: "check", actor: "m1", skill: "athletics", dc: 1 }, DM));
  assert.equal(s.pending ?? null, null);
  ok(apply(s, { type: "check", actor: "m1", skill: "athletics" }, DM));
  assert.equal(s.pending ?? null, null);
  assert.equal(s.entities.zaa.uses["bardic-inspiration"], 4);
});

// Boon of Fate (#2363): a level 19 fighter's feat, `when: 'either'`.
const fated = (seed = 7) => {
  const s = field({ seed, owner: null, bonus: 0 }), k = s.entities.fighter;
  k.feats = [...(k.feats ?? []), { id: "boon-of-fate", name: "Boon of Fate", reaction: { on: "rolled", of: ["attack", "check", "save"], when: "either", within: 60, dice: "2d4", free: true, once: true, cost: "boon-of-fate" }, uses: { max: 1, recharge: "short", initiative: true } }];
  k.uses["boon-of-fate"] = 1;
  return s;
};

test("Boon of Fate asks its holder about a roll whether or not it succeeded, adds or takes off 2d4, and is once until it comes back", () => {
  for (const mode of ["bonus", "penalty"]) {
    const s = fated(), miss = (s.entities.m1.actions.find((a) => a.id === "scimitar").effects[0].bonus = -40);
    ok(swing(s));
    const q = s.pending.ask;
    assert.equal(q.reactor, "fighter"); assert.deepEqual(q.options[0].modes.map((m) => m.id), ["bonus", "penalty"]);
    assert.equal(apply(s, { type: "react", prompt: s.pending.n, take: "boon-of-fate" }, KIM).ok, false, "a mode must be named");
    const r = ok(apply(s, { type: "react", prompt: s.pending.n, take: "boon-of-fate", mode }, KIM)), a = attackOf(r), used = r.events.find((x) => x.reaction === "boon-of-fate");
    assert.ok(used.amount >= 2 && used.amount <= 8);
    assert.equal(a.total, a.nat + miss + (mode === "bonus" ? used.amount : -used.amount));
    assert.equal(s.entities.fighter.reactionUsed, false);
    assert.equal(s.entities.fighter.uses["boon-of-fate"], 0);
    ok(swing(s));
    assert.equal(s.pending ?? null, null, "no use left");
  }
});

test("Boon of Fate: the derived feature has its one use, and a saved character gets it on load", () => {
  const sheet = { name: "Old", class: "fighter", level: 19, abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, weapons: ["longsword"], feats: [{ id: "boon-of-fate", at: "epic-boon", abilities: { str: 1 } }] }, made = derive(sheet);
  const f = made.record.feats.find((x) => /boon-of-fate$/.test(x.id));
  assert.ok(f, JSON.stringify(made.errors ?? made.record.feats.map((x) => x.id)));
  assert.equal(f.reaction.cost, f.id); assert.deepEqual(f.uses, { max: 1, recharge: "short", initiative: true });
  const s = newGame(1);
  s.entities.old = makeEntity(made.record, { id: "old", kind: "pc", side: "party", pos: null });
  s.entities.old.sheet = structuredClone(sheet);
  const mine = () => s.entities.old.feats.find((x) => x.id === f.id);
  delete mine().reaction; delete mine().uses; delete s.entities.old.uses[f.id];
  const after = migrate(s);
  assert.deepEqual(after.entities.old.feats.find((x) => x.id === f.id).reaction, f.reaction);
  assert.equal(after.entities.old.uses[f.id], 1); assert.equal(after.version, VERSION);
});

// A damage roll (#2363): asked only under `askDamage`, after the attack's own question was let stand.
test("askDamage: a foe's damage roll asks the bard, and the die comes off the damage; under `ask` it does not", () => {
  const plain = field();
  ok(swing(plain));
  const full = ok(answer(plain, null)).events.find((x) => x.type === "damage");
  assert.equal(plain.pending ?? null, null, "`ask` is not asked at the damage");
  const s = field();
  ok(apply(s, { type: "reactions", actor: "zaa", set: { "cutting-words": "askDamage" } }, PAT));
  ok(swing(s));
  ok(answer(s, null));
  assert.equal(s.pending.ask.roll, "damage"); assert.equal(s.pending.ask.by, "m1");
  const r = ok(answer(s, "cutting-words")), hurt = r.events.find((x) => x.type === "damage"), cut = r.events.find((x) => x.reaction === "cutting-words");
  assert.equal(hurt.amount, Math.max(0, full.amount - cut.amount));
  assert.equal(s.entities.zaa.uses["bardic-inspiration"], 3);
});

test("askDamage: a spell's damage rolled once for an area is asked about once, and comes off for everyone", () => {
  const s = field();
  s.entities.m1.actions.push({ id: "blast", name: "Blast", target: { area: { shape: "sphere", size: 10, range: 30 } }, effects: [{ damage: "8d6", type: "fire" }] });
  ok(apply(s, { type: "reactions", actor: "zaa", set: { "cutting-words": "askDamage" } }, PAT));
  s.encounter.budget.action = 1;
  const first = ok(apply(s, { type: "act", actor: "m1", action: "blast", hex: { q: 0, r: 0 } }, DM));
  assert.equal(s.pending?.ask.roll, "damage", JSON.stringify(first.events));
  const r = ok(answer(s, "cutting-words")), hurt = r.events.filter((x) => x.type === "damage"), cut = r.events.find((x) => x.reaction === "cutting-words");
  assert.ok(hurt.length >= 2, JSON.stringify(r.events));
  assert.equal(new Set(hurt.map((x) => x.amount)).size, 1);
  assert.equal(s.pending ?? null, null);
});

// A roll the asked player is never sent (review of #2363).
const noted = (r) => r.events.some((x) => x.type === "manual" && x.actor === "fighter" && /Boon of Fate/.test(x.text));
test("nobody is asked about a secret save of another creature, or a foe's check by the DM; the DM is told; a creature's own secret save still asks it", () => {
  for (const action of [{ type: "save", who: "m1", ability: "dex", dc: 10, secret: true }, { type: "save", who: "zaa", ability: "dex", dc: 10, secret: true },
    { type: "check", actor: "m1", skill: "athletics" }, { type: "check", actor: "m1", skill: "athletics", dc: 1 }]) {
    const s = fated();
    ok(apply(s, { type: "reactions", actor: "zaa", set: { "cutting-words": "never" } }, DM));
    const r = ok(apply(s, action, DM));
    assert.equal(s.pending ?? null, null, JSON.stringify(action));
    assert.ok(noted(r), JSON.stringify(r.events));
  }
  const s = fated();
  ok(apply(s, { type: "save", who: "fighter", ability: "dex", dc: 10, secret: true }, DM));
  assert.equal(s.pending.ask.reactor, "fighter"); assert.equal(s.pending.ask.roll, "save");
});

test("nobody else is asked about a check at an object: its DC is not one players are told", () => {
  const s = fated(), y = s.entities.zaa;
  y.feats.push({ ...structuredClone(s.entities.fighter.feats.find((f) => f.id === "boon-of-fate")) });
  Object.assign(y, { owner: "pat", ownerName: "Pat" });
  y.uses["boon-of-fate"] = 1;
  s.entities.fighter.uses["boon-of-fate"] = 0;
  s.map.objects.push({ id: "box", def: "door-wooden", level: "ground", at: { q: 0, r: 0 }, edge: 3, state: "locked" });
  for (let i = 0; i < 20 && current(s) !== "fighter"; i++) { ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); if (s.pending) ok(apply(s, { type: "react", prompt: s.pending.n, take: null }, PAT)); }
  const r = ok(apply(s, { type: "use", actor: "fighter", object: "box", verb: "force" }, DM));
  assert.equal(s.pending ?? null, null, "the bard's player is not asked");
  assert.ok(r.events.some((x) => x.type === "check" && x.object === "box"), JSON.stringify(r.events));
  assert.ok(r.events.some((x) => x.type === "manual" && x.actor === "zaa" && /Boon of Fate/.test(x.text)));
});
