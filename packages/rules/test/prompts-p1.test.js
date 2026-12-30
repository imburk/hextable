// The one question at a roll (docs/specs/prompts.md, "Choices after a roll", stage P1; #2314): Heroic Inspiration, a `reroll` feature (Indomitable) and the Bardic die on one card,
// `ask` for them and the `bardic-die` instruction, what each costs and when it is paid, and who is not asked.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { BARDIC_DIE, INSPIRATION, mayAsk, reactionsOf } from "../src/reactions.js";
import { viewPrompt } from "../src/view-events.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" }, SAM = { role: "player", userId: "sam" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (s, action, ctx, re) => { const was = JSON.stringify(s), r = apply(s, action, ctx); assert.equal(r.ok, false, "refused"); if (re) assert.match(r.error, re); assert.equal(JSON.stringify(s), was, "a refused action changes nothing"); };
const fighter = { name: "Fi", class: "fighter", level: 9, subclass: "champion", abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 8, cha: 8 }, skills: ["athletics", "perception"],
  choices: { "fighting-style": "defense", "additional-fighting-style": "archery" }, armour: "chain-mail", weapons: ["longsword", "longbow"] };
const bard = { name: "Zaa", class: "bard", level: 8, subclass: "lore", abilities: { str: 10, dex: 14, con: 12, int: 10, wis: 10, cha: 18 },
  skills: ["performance", "persuasion", "insight", "history", "arcana", "deception"], expertise: ["performance", "persuasion"], weapons: ["dagger"], spells: ["vicious-mockery"] };

// A fighter with Indomitable, a bard to give a die, and a foe nothing hits (Armor Class 40). `owner`: who runs the fighter (null: the DM's creature, built as a foe).
function field({ owner = "pat", die = false, inspired = false, seed = 7 } = {}) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(fighter).record, { id: "hero", kind: owner ? "pc" : "npc", side: owner ? "party" : "foe", pos: { q: 0, r: 0, z: 0 } });
  s.entities.zaa = makeEntity(derive(bard).record, { id: "zaa", kind: "npc", side: owner ? "party" : "foe", pos: { q: 0, r: 1, z: 0 } });
  if (owner) s.entities.hero.owner = owner;
  s.foe = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 } }, DM)).events[0].id;
  s.entities[s.foe].hp = s.entities[s.foe].maxHp = 500; s.entities[s.foe].ac = 40;
  if (die) ok(apply(s, { type: "feature", actor: "zaa", feature: "bardic-inspiration", target: "hero" }, DM));
  if (inspired) ok(apply(s, { type: "inspire", actor: "hero", on: true }, DM));
  return s;
}
const hasDie = (s) => s.effects.some((x) => x.name === "Bardic Inspiration" && x.parts.some((p) => !p.ended && p.target === "hero"));
const call = (s, dc = 30) => apply(s, { type: "save", who: "hero", ability: "wis", dc }, DM);
const answer = (s, take, ctx = PAT) => apply(s, { type: "react", prompt: s.pending.n, take }, ctx);
const ids = (s) => s.pending.ask.options.map((o) => o.reaction);
const saveOf = (r) => r.events.find((x) => x.type === "save" && x.id === "hero");

test("the instructions: `ask` for a reroll feature and the Bardic die, a player's default; the DM's creatures keep what they had", () => {
  const s = field();
  const row = (t, id) => reactionsOf(t.entities.hero, t).find((r) => r.id === id);
  assert.deepEqual(row(s, "indomitable").options, ["never", "always", "ask"]);
  assert.equal(row(s, "indomitable").dflt, "never"); assert.equal(row(s, "indomitable").dfltPlayer, "ask");
  assert.equal(row(s, BARDIC_DIE), undefined, "no die held: no row");
  no(s, { type: "reactions", actor: "hero", set: { [BARDIC_DIE]: "never" } }, PAT, /no reaction/);
  const t = field({ die: true });
  assert.equal(row(t, BARDIC_DIE).dflt, "always"); assert.equal(row(t, BARDIC_DIE).dfltPlayer, "ask");
  assert.ok(mayAsk(t), "a copy is taken: the die's holder could be asked");
  ok(apply(t, { type: "reactions", actor: "hero", set: { [BARDIC_DIE]: "never", indomitable: "always" } }, PAT));
  assert.deepEqual(t.entities.hero.reactions, { [BARDIC_DIE]: "never", indomitable: "always" });
  no(t, { type: "reactions", actor: "hero", set: { [BARDIC_DIE]: "miss" } }, PAT, /never, always, ask/);
  // The DM's fighter: nothing set, nothing asked, Indomitable never and the die rolled where it could turn the failure, as before.
  const u = field({ owner: null, die: true });
  assert.equal(mayAsk(u), false);
  const r = ok(call(u));
  assert.equal(u.pending, undefined); assert.equal(saveOf(r).reroll, undefined); assert.equal(u.entities.hero.uses.indomitable, 1);
  assert.ok(hasDie(u), "DC 30 is beyond the die: it waits, as before");
});

test("a failed save asks its player once, with what the creature has; the answer pays, a refusal or a decline spends nothing", () => {
  const s = field();
  const r = ok(call(s));
  assert.deepEqual(r.events.map((x) => x.type), ["reactionAsked"]);
  const q = s.pending.ask;
  assert.equal(q.trigger, "reroll"); assert.equal(q.roll, "save"); assert.equal(q.failed, true); assert.equal(q.reactor, "hero");
  assert.equal(q.dc, undefined, "no DC in the question");
  assert.deepEqual(ids(s), ["indomitable"]);
  assert.match(q.options[0].name, /Reroll with Indomitable \(\+9\): spends 1 of 1/);
  assert.equal(s.entities.hero.uses.indomitable, 1, "nothing is paid while the question waits");
  // The asked player is sent the roll, its total, that it failed and the options by name; another player only that the table waits.
  const mine = viewPrompt(s, PAT);
  assert.deepEqual(Object.keys(mine).sort(), ["failed", "n", "options", "reactor", "roll", "rolled", "total", "trigger"]);
  assert.deepEqual(viewPrompt(s, SAM), { waiting: true, who: "hero" });
  // Refused: someone else's answer, an option the card does not have, a stale number.
  no(s, { type: "react", prompt: s.pending.n, take: "indomitable" }, SAM);
  no(s, { type: "react", prompt: s.pending.n, take: BARDIC_DIE }, PAT);
  no(s, { type: "react", prompt: s.pending.n + 1, take: "indomitable" }, PAT);
  const t = structuredClone(s);
  // Taken: the save is rolled again with the Fighter level, the use is spent, and at DC 30 nothing is left to ask.
  const a = ok(answer(s, "indomitable")), sv = saveOf(a);
  assert.equal(s.pending, undefined);
  assert.equal(sv.reroll.name, "Indomitable"); assert.equal(sv.total, sv.roll + sv.bonus + 9); assert.equal(s.entities.hero.uses.indomitable, 0);
  // Let it stand: the first roll, nothing spent.
  const b = ok(answer(t, null)), sw = saveOf(b);
  assert.equal(t.pending, undefined); assert.equal(sw.reroll, undefined); assert.equal(sw.success, false); assert.equal(t.entities.hero.uses.indomitable, 1);
  assert.equal(sw.roll, mine.rolled, "the roll the card showed is the roll that stands");
  // The same seed and the same answers give the same game.
  const again = field(); ok(call(again)); ok(answer(again, "indomitable"));
  assert.equal(JSON.stringify(again.entities), JSON.stringify(s.entities));
});

test("one card for the roll: Heroic Inspiration on the first only, the card again after a reroll without the one taken, the die last", () => {
  const s = field({ die: true, inspired: true });
  ok(call(s));
  assert.deepEqual(ids(s), [INSPIRATION, "indomitable", BARDIC_DIE]);
  assert.match(s.pending.ask.options[0].name, /with Heroic Inspiration$/);
  const first = s.pending.n;
  ok(answer(s, INSPIRATION));
  assert.deepEqual(ids(s), ["indomitable", BARDIC_DIE], "the card again, without Heroic Inspiration");
  assert.equal(s.pending.n, first + 1);
  assert.equal(s.entities.hero.inspired, true, "the game is as it was while a question waits");
  ok(answer(s, "indomitable"));
  assert.deepEqual(ids(s), [BARDIC_DIE]);
  assert.equal(s.pending.ask.rolled !== undefined && s.pending.ask.total !== undefined, true);
  const r = ok(answer(s, BARDIC_DIE)), sv = saveOf(r);
  assert.equal(s.pending, undefined);
  assert.equal(sv.reroll.name, "Indomitable"); assert.equal(sv.rescued.name, "Bardic Inspiration");
  assert.equal(sv.total, sv.roll + sv.bonus + 9 + sv.rescued.add);
  assert.ok(r.events.some((x) => x.type === "inspired" && x.on === false));
  assert.equal(s.entities.hero.inspired, undefined); assert.equal(s.entities.hero.uses.indomitable, 0); assert.equal(hasDie(s), false, "all three are paid in the run that read the answers");
  // The die taken first closes the card: it is added once and nothing more is asked.
  const t = field({ die: true, inspired: true });
  ok(call(t));
  const d = ok(answer(t, BARDIC_DIE));
  assert.equal(t.pending, undefined); assert.ok(saveOf(d).rescued); assert.equal(saveOf(d).reroll, undefined);
  assert.equal(t.entities.hero.inspired, true); assert.equal(t.entities.hero.uses.indomitable, 1); assert.equal(hasDie(t), false);
  // Let it stand closes the card: nothing set to `ask` is used.
  const u = field({ die: true, inspired: true });
  ok(call(u));
  const k = ok(answer(u, null));
  assert.equal(u.pending, undefined); assert.equal(saveOf(k).rescued, undefined); assert.equal(saveOf(k).reroll, undefined);
  assert.equal(u.entities.hero.inspired, true); assert.equal(u.entities.hero.uses.indomitable, 1); assert.ok(hasDie(u));
  // A save that passes asks nothing.
  let passed = 0;
  for (let seed = 1; seed < 30; seed++) {
    const p = field({ die: true, inspired: true, seed }), w = structuredClone(p);
    const first = ok(call(w, 5));
    if (w.pending) { assert.equal(w.pending.ask.failed, true); continue; }
    passed++;
    assert.equal(saveOf(first).success, true);
  }
  assert.ok(passed > 5);
});

test("a missed attack roll: the die alone is asked without weighing it; with Heroic Inspiration it is one card, and a decline is not asked twice", () => {
  const fight = (s) => { ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM)); for (let i = 0; i < 20 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); };
  const swing = (s) => apply(s, { type: "attack", actor: "hero", target: s.foe, attack: "longsword" }, PAT);
  // A seed whose d20 is not a natural 1 (a natural 1 is never turned).
  let done = 0;
  for (let seed = 1; seed < 40 && done < 2; seed++) {
    const s = field({ die: true }); fight(s); s.rng = seed * 7919;
    const before = JSON.stringify(s.entities);
    ok(swing(s));
    if (!s.pending) continue;
    done++;
    assert.equal(JSON.stringify(s.entities), before, "the game is put back while the question waits");
    const q = s.pending.ask;
    assert.equal(q.roll, "attack"); assert.equal(q.failed, true); assert.deepEqual(ids(s), [BARDIC_DIE]);
    assert.ok(Number.isInteger(q.rolled) && Number.isInteger(q.total) && q.rolled !== 1, "the roll and its total, the attacker's own numbers");
    assert.deepEqual(Object.keys(viewPrompt(s, PAT)).sort(), ["attack", "failed", "hit", "n", "options", "reactor", "roll", "rolled", "target", "total", "trigger"]);      // #2338: whom it is at, and that it misses; #2343: the weapon
    assert.deepEqual([viewPrompt(s, PAT).target, viewPrompt(s, PAT).hit], [s.foe, false]);
    assert.equal(q.ac, undefined, "never the foe's Armor Class");
    const t = structuredClone(s);
    const hit = ok(answer(s, BARDIC_DIE)).events.find((x) => x.type === "attack");
    assert.equal(hit.rescued.name, "Bardic Inspiration"); assert.equal(hit.hit, false, "asked though no d8 reaches Armor Class 40"); assert.equal(hasDie(s), false);
    const miss = ok(answer(t, null)).events.find((x) => x.type === "attack");
    assert.equal(miss.rescued, undefined); assert.ok(hasDie(t), "let stand: the die is kept");
  }
  assert.equal(done, 2);
  done = 0;
  for (let seed = 1; seed < 40 && !done; seed++) {
    const s = field({ die: true }); fight(s); ok(apply(s, { type: "inspire", actor: "hero", on: true }, DM)); s.rng = seed * 7919;      // (inspired before the fight, Initiative would ask)
    ok(swing(s));
    if (ids(s).length < 2) continue;
    done++;
    assert.deepEqual(ids(s), [INSPIRATION, BARDIC_DIE]);
    const t = structuredClone(s), u = structuredClone(s);
    const r = ok(answer(s, null));
    assert.equal(s.pending, undefined, "one card: the die is not asked about again"); assert.ok(hasDie(s)); assert.equal(s.entities.hero.inspired, true);
    assert.equal(r.events.find((x) => x.type === "attack").rescued, undefined);
    const d = ok(answer(t, BARDIC_DIE));
    assert.equal(t.pending, undefined); assert.ok(d.events.find((x) => x.type === "attack").rescued); assert.equal(t.entities.hero.inspired, true);
    ok(answer(u, INSPIRATION));
    if (u.pending) { assert.deepEqual(u.pending.ask.options.map((o) => o.reaction), [BARDIC_DIE], "the new roll missed too: the die is left"); ok(answer(u, null)); }
    assert.equal(u.entities.hero.inspired, undefined); assert.ok(hasDie(u));
  }
  assert.equal(done, 1);
});

test("who is not asked: a creature set aside, and the DM's creature set to `ask`; the DM is told and the roll stands", () => {
  const s = field({ die: true });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  ok(apply(s, { type: "stepAway", actor: "hero" }, DM));
  const r = ok(call(s));
  assert.equal(s.pending, undefined);
  const note = r.events.find((x) => x.type === "manual" && x.actor === "hero");
  assert.match(note.text, /Indomitable or its Bardic Inspiration die.*set aside, so nobody was asked/);
  assert.equal(note.partial, true);
  assert.equal(saveOf(r).reroll, undefined); assert.equal(saveOf(r).rescued, undefined); assert.equal(s.entities.hero.uses.indomitable, 1); assert.ok(hasDie(s));
  const t = field({ owner: null, die: true });
  ok(apply(t, { type: "reactions", actor: "hero", set: { [BARDIC_DIE]: "ask", indomitable: "ask" } }, DM));
  const d = ok(call(t));
  assert.equal(t.pending, undefined, "nothing waits for the DM's creature");
  assert.match(d.events.find((x) => x.type === "manual" && x.actor === "hero").text, /the DM's creature, which is not asked/);
  assert.equal(t.entities.hero.uses.indomitable, 1); assert.ok(hasDie(t));
});

test("`always` and `never` keep what they did: Indomitable where the new roll could succeed, the die where it could turn the failure", () => {
  let turned = 0;
  for (let seed = 1; seed < 120 && turned < 2; seed++) {
    const s = field({ die: true, seed });
    ok(apply(s, { type: "reactions", actor: "hero", set: { [BARDIC_DIE]: "always", indomitable: "always" } }, PAT));
    const r = ok(call(s, 14));
    assert.equal(s.pending, undefined, "nothing set to ask: nothing waits");
    const sv = saveOf(r);
    if (sv.rescued) { turned++; assert.equal(hasDie(s), false); }
    const t = field({ die: true, seed });
    ok(apply(t, { type: "reactions", actor: "hero", set: { [BARDIC_DIE]: "never", indomitable: "never" } }, PAT));
    const n = saveOf(ok(call(t, 14)));
    assert.equal(n.rescued, undefined); assert.equal(n.reroll, undefined); assert.ok(hasDie(t)); assert.equal(t.entities.hero.uses.indomitable, 1);
  }
  assert.equal(turned, 2);
});

test("a secret save (Q4): the same cards whether it passed or failed, none saying `failed`; what is taken on a roll that had passed is not spent", () => {
  // What a player can tell one card from another by, the numbers of the roll apart (its own dice, which it is sent): the keys, the options and their order.
  const shape = (s) => { const q = viewPrompt(s, PAT); return JSON.stringify([Object.keys(q).filter((k) => k !== "n").sort(), q.options.map((o) => o.reaction)]); };
  const seen = { passed: 0, failed: 0, stillFails: 0, turned: 0 }, shapes = new Set();
  for (let seed = 1; seed < 60; seed++) {
    const s = field({ die: true, seed });
    const r = ok(apply(s, { type: "save", who: "hero", ability: "wis", dc: 12, secret: true }, DM));
    assert.deepEqual(r.events.map((x) => x.type), ["reactionAsked"], "asked whatever the roll");
    const q = viewPrompt(s, PAT), cards = [shape(s)];
    assert.equal(q.failed, undefined); assert.equal(q.dc, undefined);
    assert.deepEqual(q.options.map((o) => o.reaction), ["indomitable", BARDIC_DIE]);
    const had = q.total >= 12;
    // Indomitable taken: the card comes again with the die alone, whether the save had passed, failed and now passes, or fails still.
    const a = ok(answer(s, "indomitable"));
    assert.deepEqual(a.events.map((x) => x.type), ["reactionAsked"], "the card again, whatever the roll was and is");
    assert.deepEqual(ids(s), [BARDIC_DIE]); assert.equal(s.pending.ask.failed, undefined);
    cards.push(shape(s));
    const now = s.pending.ask.total >= 12;
    const t = structuredClone(s);
    const end = ok(answer(s, BARDIC_DIE)), sv = saveOf(end);
    assert.equal(s.pending, undefined, "the die closes the card");
    shapes.add(JSON.stringify(cards));
    if (had) {
      seen.passed++;
      assert.equal(sv.success, true); assert.equal(sv.reroll, undefined); assert.equal(sv.rescued, undefined);
      assert.equal(s.entities.hero.uses.indomitable, 1, "it had passed: Indomitable is not spent"); assert.ok(hasDie(s), "nor the die");
    } else {
      seen.failed++;
      assert.equal(sv.reroll.name, "Indomitable"); assert.equal(s.entities.hero.uses.indomitable, 0);
      if (now) { seen.turned++; assert.equal(sv.rescued, undefined); assert.ok(hasDie(s), "the new roll passed: the die taken is not spent"); }
      else { seen.stillFails++; assert.equal(sv.rescued.name, "Bardic Inspiration"); assert.equal(hasDie(s), false); }
    }
    // Let stand at the second card: nothing more, in every case.
    ok(answer(t, null)); assert.equal(t.pending, undefined); assert.ok(hasDie(t));
    // Let stand at the first card closes it, in every case.
    const u = field({ die: true, seed });
    ok(apply(u, { type: "save", who: "hero", ability: "wis", dc: 12, secret: true }, DM));
    const k = ok(answer(u, null));
    assert.equal(u.pending, undefined); assert.equal(saveOf(k).reroll, undefined); assert.equal(saveOf(k).rescued, undefined); assert.equal(u.entities.hero.uses.indomitable, 1); assert.ok(hasDie(u));
  }
  assert.ok(seen.passed && seen.stillFails && seen.turned, `a save that had passed, one that failed and fails still, and one the reroll turned were all seen: ${JSON.stringify(seen)}`);
  assert.equal(shapes.size, 1, "one sequence of cards for every outcome");
});
