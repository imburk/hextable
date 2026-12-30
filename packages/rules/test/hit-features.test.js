// Stage O3 of docs/specs/on-hit.md: feature and item riders at a hit (Decision 4), `react`'s `n` and `mode` (Decision 6). hitchoices.js; engine/hitspells.js `riderWays`
// and `hitNamed`; engine/resolve.js `hitStage`, `useOnHit`.
//
// Stunning Strike and Staff of Striking are the pack's own entries (monk.js, magic-items.js): a choice right after a hit, offered by `hitStage` and paid at the hit, never used by
// hand. Open Hand Technique is still `manual` in the pack (see the build notes of docs/specs/on-hit.md): its tests give the monk's own copy the action the notes give it, which the engine
// reads exactly as it reads the others.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { newGame } from "../src/scenario.js";
import { viewPrompt } from "../src/view.js";
import { ACTION_HIT_WITH } from "../src/content/schema.js";
import { CONTENT } from "../src/content/index.js";
import { fitsHit, hitChoicesOf } from "../src/hitchoices.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" }, KIM = { role: "player", userId: "kim" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false, "should have been refused"); if (re) assert.match(r.error, re); };
const monk = (level = 5) => ({ name: "Lo", class: "monk", level, ...(level >= 3 ? { subclass: "open-hand" } : {}), abilities: { str: 10, dex: 16, con: 14, int: 10, wis: 16, cha: 8 }, skills: ["acrobatics", "insight"], weapons: ["quarterstaff", "longbow"] });
const STAFF = [{ id: "st", item: "staff-of-striking", equipped: true, attuned: true }];
const paladin = (items = STAFF) => ({ name: "Ka", class: "paladin", level: 5, subclass: "devotion", abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 16 }, skills: ["athletics", "religion"],
  choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["quarterstaff"], items });
const fighter = (items = STAFF) => ({ name: "Bo", class: "fighter", level: 5, subclass: "champion", abilities: { str: 16, dex: 12, con: 14, int: 8, wis: 12, cha: 10 }, skills: ["athletics", "perception"],
  choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["quarterstaff"], items });

// Open Hand Technique as the build notes enter it, baked as derive.js bakes a level 5 monk's with Wisdom 16 (the Focus save DC: 8 + 3 + 3).
const OPEN_HAND = { time: "free", hit: { with: "flurry" }, target: { creature: {} }, modes: [
  { id: "addle", name: "Addle", effects: [{ manual: "Open Hand Technique, Addle: the target can't make Opportunity Attacks until the start of its next turn. The DM applies this." }] },
  { id: "push", name: "Push", effects: [{ save: "str", dc: 14, onFail: [{ move: 15, dir: "away" }] }] },
  { id: "topple", name: "Topple", effects: [{ save: "dex", dc: 14, onFail: [{ condition: "prone" }] }] }] };
const STAFF_DEF = CONTENT.items["staff-of-striking"], DAGGER_DEF = CONTENT.items["dagger-of-venom"];

// A hero (Pat's) beside a goblin it cannot miss: Armor Class 1, and a Critical Hit on any roll but a 1 when `crit`.
function field({ sheet, seed = 7, crit = false, hp = 500, open = false } = {}) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (!["rogue", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(sheet).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, owner: "pat" });
  s.entities.hero.sheet = structuredClone(sheet);      // as `addCharacter` keeps it: the items a creature holds are on its sheet
  if (crit) s.entities.hero.critOn = 2;
  if (open) { s.entities.hero.feats.find((x) => x.id === "open-hand-technique").action = structuredClone(OPEN_HAND); s.entities.hero.hitChoices = { "stunning-strike": "never" }; }      // these tests are about Open Hand Technique alone
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -3, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  Object.assign(s.entities.m1, { hp, maxHp: 500, ac: 1 });
  return s;
}
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
const turnOf = (s, id) => { for (let i = 0; i < 20 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const ready = (o) => { const s = field(o); fight(s); turnOf(s, "hero"); return s; };
const hit = (s, attack, more = {}, ctx = PAT) => apply(s, { type: "attack", actor: "hero", target: "m1", attack, ...more }, ctx);
const answer = (s, take, more = {}, ctx = PAT) => apply(s, { type: "react", prompt: s.pending.n, take, ...more }, ctx);
const force = (ev) => ev.filter((e) => e.type === "damage" && e.dtype === "force");
const focus = (s) => s.entities.hero.uses["monks-focus"];
const staffLeft = (s) => s.entities.hero.sheet.items.find((x) => x.id === "st").charges ?? 10;

// ---------- Stunning Strike (the pack's entry) ----------

test("Stunning Strike is asked after the damage, spends a Focus Point, and is once a turn", () => {
  const s = ready({ sheet: monk() });
  const before = focus(s);
  ok(hit(s, "quarterstaff"));
  assert.equal(s.pending.ask.trigger, "ownHit");
  assert.equal(s.pending.ask.moment, "damaged", "it has no damage of the hit's, so it is the second moment");
  assert.deepEqual(s.pending.ask.options, [{ reaction: "stunning-strike", name: "Stunning Strike", kind: "feature" }]);
  assert.equal(s.entities.m1.hp, 500, "nothing changed while it waits");
  const r = ok(answer(s, "stunning-strike"));
  assert.equal(focus(s), before - 1);
  assert.ok(s.entities.m1.hp < 500, "the hit's damage was dealt");
  const save = r.events.find((e) => e.type === "save" && e.id === "m1");
  assert.equal(save.abil, "con");
  assert.equal(save.dc, 8 + 3 + 3, "the Focus save DC: 8 + Wisdom + Proficiency");
  assert.equal(!!s.entities.m1.cond.stunned, !save.success);
  assert.ok(r.events.findIndex((e) => e.type === "damage") < r.events.findIndex((e) => e.type === "save"), "the save follows the damage");
  assert.equal(s.encounter.flags["struck:stunning-strike:hero"], true);
  // The second attack of the Attack action hits too: once a turn, so nothing is asked.
  ok(hit(s, "quarterstaff"));
  assert.equal(s.pending, undefined);
  assert.equal(focus(s), before - 1);
  // Named ahead on that turn: refused before anything is spent.
  const t = ready({ sheet: monk() });
  ok(hit(t, "quarterstaff", { onHit: [{ feature: "stunning-strike" }] }));
  assert.equal(t.pending, undefined, "named ahead: nothing is asked");
  assert.equal(focus(t), before - 1);
  no(hit(t, "quarterstaff", { onHit: [{ feature: "stunning-strike" }] }), /already used Stunning Strike this turn/);
  // The next turn it is offered again.
  ok(apply(t, { type: "endTurn", actor: "hero" }, PAT));
  turnOf(t, "hero");
  ok(hit(t, "quarterstaff"));
  assert.equal(t.pending?.ask.options[0].reaction, "stunning-strike");
});

test("Stunning Strike goes with a Monk weapon or an Unarmed Strike, not a longbow; declining spends nothing; by hand it is refused", () => {
  const s = ready({ sheet: monk() });
  const e = s.entities.hero, atk = (id) => e.attacks.find((a) => a.id === id);
  assert.equal(fitsHit("monk", atk("quarterstaff"), e), true);
  assert.equal(fitsHit("monk", atk("unarmed-strike"), e), true);
  assert.equal(fitsHit("monk", atk("longbow"), e), false);
  no(apply(s, { type: "feature", actor: "hero", feature: "stunning-strike", target: "m1" }, PAT), /right after a hit/);
  no(hit(s, "longbow", { onHit: [{ feature: "stunning-strike" }] }), /Monk weapon or an Unarmed Strike/);
  const before = focus(s);
  ok(hit(s, "unarmed-strike"));
  assert.equal(s.pending.ask.moment, "damaged");
  ok(answer(s, null));
  assert.equal(focus(s), before);
  assert.equal(s.encounter.flags["struck:stunning-strike:hero"], undefined, "a hit it was not used on does not use up the turn's one");
});

test("Stunning Strike is offered on an Opportunity Attack's hit too", () => {
  const s = ready({ sheet: monk() });
  s.entities.hero.reactions = { "opportunity-attack": "always" };
  ok(apply(s, { type: "endTurn", actor: "hero" }, PAT));
  turnOf(s, "m1");
  Object.assign(s.entities.m1, { actions: undefined });
  const before = focus(s);
  ok(apply(s, { type: "move", actor: "m1", to: { q: 3, r: 0 } }, DM));
  assert.equal(s.pending?.ask.trigger, "ownHit", "the monk's player is asked on the goblin's turn");
  assert.equal(s.pending.ask.reactor, "hero");
  const r = ok(answer(s, "stunning-strike"));
  assert.equal(focus(s), before - 1);
  assert.ok(r.events.some((e) => e.type === "save" && e.id === "m1" && e.abil === "con"));
});

test("Stunning Strike is not asked when the hit dropped the target", () => {
  const s = ready({ sheet: monk(), hp: 1 });
  const before = focus(s);
  ok(hit(s, "quarterstaff"));
  assert.equal(s.pending, undefined);
  assert.equal(focus(s), before);
  // Named ahead, it is not paid for either.
  const t = ready({ sheet: monk(), hp: 1 });
  ok(hit(t, "quarterstaff", { onHit: [{ feature: "stunning-strike" }] }));
  assert.equal(focus(t), before);
  assert.ok(!t.encounter?.flags["struck:stunning-strike:hero"]);
});

// ---------- Open Hand Technique (the build notes' action on the monk's own copy) ----------

test("Open Hand Technique with modes is asked or never, and a monk whose copy has no `hit` is asked nothing", () => {
  const s = ready({ sheet: monk(), open: true });
  assert.deepEqual(hitChoicesOf(s.entities.hero).filter((c) => c.id !== "stunning-strike").map((c) => [c.id, c.kind, c.options]), [["open-hand-technique", "feature", ["ask", "never"]]]);
  const t = ready({ sheet: monk() });
  assert.deepEqual(hitChoicesOf(t.entities.hero).map((c) => c.id), ["stunning-strike"], "the pack's Open Hand Technique has no `hit`");
  ok(apply(t, { type: "feature", actor: "hero", feature: "flurry-of-blows" }, PAT));
  ok(hit(t, "unarmed-strike"));
  assert.deepEqual(t.pending.ask.options.map((o) => o.reaction), ["stunning-strike"], "only Stunning Strike is asked on a Flurry hit");
});

test("Open Hand Topple only on a Flurry attack: a mode is chosen with the answer", () => {
  const s = ready({ sheet: monk(), open: true });
  // An Unarmed Strike of the Attack action: nothing is offered.
  ok(hit(s, "unarmed-strike"));
  assert.equal(s.pending, undefined);
  no(hit(s, "unarmed-strike", { onHit: [{ feature: "open-hand-technique", mode: "topple" }] }), /attack of Flurry of Blows/);
  ok(apply(s, { type: "feature", actor: "hero", feature: "flurry-of-blows" }, PAT));
  ok(hit(s, "unarmed-strike"));
  assert.equal(s.pending.ask.moment, "damaged");
  assert.deepEqual(s.pending.ask.options, [{ reaction: "open-hand-technique", name: "Open Hand Technique", kind: "feature", modes: [{ id: "addle", name: "Addle" }, { id: "push", name: "Push" }, { id: "topple", name: "Topple" }] }]);
  // The asked player is sent the modes; another player only that the table waits.
  assert.deepEqual(viewPrompt(s, PAT).options[0].modes.map((m) => m.id), ["addle", "push", "topple"]);
  assert.deepEqual(viewPrompt(s, KIM), { waiting: true, who: "hero" });
  no(answer(s, "open-hand-technique"), /Choose what Open Hand Technique does/);
  no(answer(s, "open-hand-technique", { mode: "trip" }), /Choose what Open Hand Technique does/);
  no(answer(s, "open-hand-technique", { mode: "topple", n: 2 }), /taken once/);
  no(answer(s, null, { mode: "topple" }), /only with something to take/);
  assert.ok(s.pending, "a refused answer leaves the question waiting");
  const r = ok(answer(s, "open-hand-technique", { mode: "topple" }));
  const save = r.events.find((e) => e.type === "save" && e.id === "m1");
  assert.equal(save.abil, "dex");
  assert.equal(!!s.entities.m1.cond.prone, !save.success);
  assert.ok(r.events.some((e) => e.type === "std" && e.action === "Open Hand Technique: Topple"));
  // The second Flurry attack: named ahead with its mode, so nothing is asked; Addle is the DM's.
  const r2 = ok(hit(s, "unarmed-strike", { onHit: [{ feature: "open-hand-technique", mode: "addle" }] }));
  assert.equal(s.pending, undefined);
  assert.ok(r2.events.some((e) => e.type === "manual" && /Addle/.test(e.text)));
  // It cannot be set to be taken without asking (nobody would have said which mode), and is never used by hand.
  no(apply(s, { type: "hitChoices", actor: "hero", set: { "open-hand-technique": "always" } }, PAT), /ask, never/);
  ok(apply(s, { type: "hitChoices", actor: "hero", set: { "open-hand-technique": "never" } }, PAT));
  no(apply(s, { type: "feature", actor: "hero", feature: "open-hand-technique", mode: "topple", target: "m1" }, PAT), /right after a hit/);
});

// ---------- Staff of Striking (the pack's entry) ----------

test("the vocabulary: a feature's action with `hit` goes with one of five attacks; the pack's staff, Stunning Strike and Dagger of Venom carry it", () => {
  assert.deepEqual(ACTION_HIT_WITH, ["melee", "weapon", "monk", "flurry", "pact"]);
  assert.deepEqual(STAFF_DEF.activate[0].hit, { with: "this", melee: true });
  assert.equal(STAFF_DEF.activate[0].upTo, 3);
  assert.equal(STAFF_DEF.tier, "assist", "the last charge's d20 is the DM's");
  assert.deepEqual(derive(monk()).record.feats.find((x) => x.id === "stunning-strike").action.hit, { with: "monk", once: "turn" });
  assert.equal(derive(monk()).record.feats.find((x) => x.id === "open-hand-technique").action, undefined, "Open Hand Technique is still the DM's (build notes)");
  assert.equal(DAGGER_DEF.tier, "auto");
  const e = { attacks: [{ id: "unarmed-strike-bonus" }] }, staff = { id: "item-st-two-handed", weapon: "quarterstaff", type: "melee" };
  assert.equal(fitsHit("this", staff, e, { item: "st", melee: true }), true, "two hands on the staff is still the staff");
  assert.equal(fitsHit("this", { ...staff, id: "quarterstaff" }, e, { item: "st" }), false);
  assert.equal(fitsHit("flurry", staff, e, {}), false);
  assert.equal(fitsHit("pact", staff, e, {}), false, "nothing fits the pact weapon until it is built");
});

test("Staff of Striking: 3 charges for 3d6 Force with the hit's damage, and not with another quarterstaff", () => {
  const s = ready({ sheet: fighter() });
  ok(hit(s, "item-st"));
  assert.equal(s.pending.ask.moment, "hit", "its damage joins the hit's: asked before the damage");
  assert.deepEqual(s.pending.ask.options, [{ reaction: "item:st", name: "Staff of Striking", kind: "item", counts: [1, 2, 3] }]);
  assert.deepEqual(viewPrompt(s, PAT).options[0].counts, [1, 2, 3]);
  no(answer(s, "item:st", { n: 4 }), /takes 1, 2, 3/);
  no(answer(s, "item:st", { n: "3" }), /takes 1, 2, 3/);
  const r = ok(answer(s, "item:st", { n: 3 }));
  assert.equal(s.pending, undefined, "taken once a hit: it is not offered again");
  assert.equal(force(r.events).length, 1);
  assert.equal(force(r.events)[0].dice.length, 3);
  assert.equal(force(r.events)[0].from, "Staff of Striking");
  assert.equal(staffLeft(s), 7);
  const used = r.events.find((e) => e.type === "item");
  assert.deepEqual([used.key, used.use, used.charges, used.max], ["st", "Force strike (3 charges)", 7, 10]);
  // The second attack, with the plain quarterstaff also carried: nothing is offered, and naming the staff is refused.
  ok(hit(s, "quarterstaff"));
  assert.equal(s.pending, undefined);
  const t = ready({ sheet: fighter() });
  no(hit(t, "quarterstaff", { onHit: [{ item: "st", n: 1 }] }), /attack with the item itself/);
  no(hit(t, "item-st", { onHit: [{ item: "st", n: 4 }] }), /takes 1, 2, 3/);
  // Named ahead: two charges, no question. With no `n`, one.
  const r2 = ok(hit(t, "item-st", { onHit: [{ item: "st", n: 2 }] }));
  assert.equal(t.pending, undefined);
  assert.equal(force(r2.events)[0].dice.length, 2);
  assert.equal(staffLeft(t), 8);
  // By hand it is refused, and the charges that are left bound the count.
  no(apply(t, { type: "use", actor: "hero", item: "st" }, PAT), /right after a hit/);
  t.entities.hero.sheet.items[0].charges = 2;
  ok(hit(t, "item-st"));
  assert.deepEqual(t.pending.ask.options[0].counts, [1, 2]);
  const r3 = ok(answer(t, "item:st", { n: 2 }));
  assert.equal(staffLeft(t), 0);
  assert.ok(r3.events.some((e) => e.type === "manual" && /no charges left/.test(e.text)), "the last charge's d20 is the DM's");
});

test("Staff of Striking's dice are doubled on a Critical Hit; `always` takes one charge without asking", () => {
  let seen = false;
  for (let seed = 1; seed < 40 && !seen; seed++) {
    const s = ready({ sheet: fighter(), crit: true, seed });
    ok(hit(s, "item-st"));
    if (!s.pending?.ask.crit) continue;
    seen = true;
    const r = ok(answer(s, "item:st", { n: 3 }));
    assert.equal(force(r.events)[0].dice.length, 6, "3d6 rolled twice");
  }
  assert.ok(seen);
  const s = ready({ sheet: fighter() });
  ok(apply(s, { type: "hitChoices", actor: "hero", set: { "item:st": "always" } }, PAT));
  const r = ok(hit(s, "item-st"));
  assert.equal(s.pending, undefined);
  assert.equal(force(r.events)[0].dice.length, 1);
  assert.equal(staffLeft(s), 9);
});

test("a smite and the staff on one hit: asked again with what is left", () => {
  const s = ready({ sheet: paladin() });
  ok(hit(s, "item-st"));
  assert.deepEqual(s.pending.ask.options.map((o) => o.reaction), ["divine-smite", "divine-smite@paladins-smite", "item:st"]);
  ok(answer(s, "divine-smite", { slot: 1 }));
  assert.deepEqual(s.pending.ask.options.map((o) => o.reaction), ["item:st"], "the Bonus Action is spent: only the staff is left");
  const r = ok(answer(s, "item:st", { n: 2 }));
  assert.equal(s.pending, undefined);
  const smite = r.events.filter((e) => e.type === "damage" && e.from === "Divine Smite");
  assert.equal(smite.reduce((n, e) => n + e.dice.length, 0), 2);
  assert.equal(force(r.events)[0].dice.length, 2);
  assert.equal(s.entities.hero.slots[1], 3);
  assert.equal(staffLeft(s), 8);
  // Both named ahead on one attack.
  const t = ready({ sheet: paladin() });
  const r2 = ok(hit(t, "item-st", { onHit: [{ spell: "divine-smite" }, { item: "st", n: 1 }] }));
  assert.equal(t.pending, undefined);
  assert.ok(r2.events.some((e) => e.type === "damage" && e.from === "Divine Smite"));
  assert.equal(force(r2.events)[0].dice.length, 1);
});

test("replaying the answer gives the same dice", () => {
  const run = () => { const s = ready({ sheet: fighter() }); ok(hit(s, "item-st")); const r = ok(answer(s, "item:st", { n: 3 })); return JSON.stringify([r.events, s.entities.m1.hp, s.rng]); };
  assert.equal(run(), run());
});

// ---------- Dagger of Venom: `nextHit` (Decision 7) ----------

const DAGGER = [{ id: "dg", item: "dagger-of-venom", equipped: true }];
const rogue = (items = DAGGER) => ({ name: "Ro", class: "rogue", level: 5, subclass: "thief", abilities: { str: 10, dex: 16, con: 14, int: 10, wis: 12, cha: 10 }, skills: ["stealth", "acrobatics", "perception", "sleight-of-hand"], weapons: ["dagger"], items });
const coat = (s, more = {}) => apply(s, { type: "use", actor: "hero", item: "dg", ...more }, PAT);
const armed = (s) => s.effects.filter((x) => x.parts.some((p) => p.nextHit));
const poison = (ev) => ev.filter((e) => e.type === "damage" && e.dtype === "poison");

test("Dagger of Venom: the coat arms the next hit with the dagger: a DC 15 Constitution save or 2d10 Poison and Poisoned, once", () => {
  let failed = false, saved = false;
  for (let seed = 1; seed < 60 && !(failed && saved); seed++) {
    const s = ready({ sheet: rogue(), seed });
    const r0 = ok(coat(s));
    assert.equal(s.entities.hero.sheet.items[0].charges, 0, "the one use is spent");
    assert.ok(r0.events.some((e) => e.type === "effectStart" && e.name === "Dagger of Venom" && e.lasts === "1 minute"));
    assert.equal(s.effects.length, 1);
    assert.equal(s.encounter.budget.bonus, 0, "a Bonus Action");
    no(coat(s), /charge|Bonus Action/);
    const r = ok(hit(s, "item-dg"));
    const sv = r.events.find((e) => e.type === "save" && e.id === "m1");
    if (!sv) { assert.equal(s.effects.length, 1, "a miss leaves it armed"); continue; }
    assert.equal(s.pending, undefined, "nothing is asked");
    assert.deepEqual([sv.abil, sv.dc], ["con", 15]);
    assert.equal(armed(s).length, 0, "the effect ended with the hit");
    assert.ok(r.events.some((e) => e.type === "effectEnd" && e.name === "Dagger of Venom"));
    if (!sv.success) {
      failed = true;
      const p = poison(r.events);
      assert.equal(p.length, 1); assert.equal(p[0].dice.length, 2);
      assert.ok(s.entities.m1.cond.poisoned, "Poisoned");
    } else { saved = true; assert.equal(poison(r.events).length, 0); assert.ok(!s.entities.m1.cond.poisoned); }
    // The next hit carries nothing.
    assert.equal(armed(s).length, 0, "it fires once: nothing is left armed for another hit");
  }
  assert.ok(failed && saved, "both outcomes seen");
});

test("Dagger of Venom fires on a hit with the dagger only, and not after a minute", () => {
  const s = ready({ sheet: rogue([...DAGGER, { id: "st", item: "staff-of-striking", equipped: true, attuned: true }]) });
  ok(coat(s));
  // A hit with another weapon (the unarmed strike) does not fire it.
  ok(hit(s, "unarmed-strike"));
  assert.equal(armed(s).length, 1);
  // A minute later it has gone.
  const t = ready({ sheet: rogue() });
  ok(coat(t));
  ok(apply(t, { type: "endTurn", actor: "hero" }, PAT));
  for (let i = 0; i < 12; i++) { turnOf(t, "hero"); if (!armed(t).length) break; ok(apply(t, { type: "endTurn", actor: "hero" }, PAT)); }
  assert.equal(armed(t).length, 0, "a minute of rounds is gone");
  turnOf(t, "hero");
  const r = ok(hit(t, "item-dg"));
  assert.equal(r.events.some((e) => e.type === "save"), false, "nothing to fire");
});

test("Dagger of Venom: a coat outside a fight runs out with the clock", () => {
  const s = field({ sheet: rogue() });
  ok(coat(s));
  assert.equal(armed(s).length, 1);
  ok(apply(s, { type: "advanceTime", minutes: 2 }, DM));
  assert.equal(armed(s).length, 0, "it went with the minute");
});
