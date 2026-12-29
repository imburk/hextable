// Fixes from the independent review of the class features at levels 7 to 15 (#166, #169), each
// pinned by a test against the SRD 5.2.1 text (reference/srd52/srd52-flow.txt).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";
import { describeStep, mark } from "../src/history.js";
import { aurasOn } from "../src/modifiers.js";
import { CONTENT } from "../src/content/index.js";
import { diff, snapshot } from "../src/patch.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" }, KIM = { role: "player", userId: "kim" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false); if (re) assert.match(r.error, re); };

// A field with the sheet's character as "hero" (Pat's), the rogue and one monster.
function field(sheet, more = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["rogue", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(sheet).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, ...more });
  ok(apply(s, { type: "claim", entity: "hero", user: "pat", userName: "Pat" }, PAT));
  s.entities.hero.hitChoices = { "divine-smite": "never" };       // a paladin its player runs is asked at every hit by default (docs/specs/on-hit.md, Q2): these tests are not about the smite
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -3, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 2, r: 0 } }, DM));
  s.entities.m1.hp = s.entities.m1.maxHp = 300;
  return s;
}
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
const turnOf = (s, id) => { for (let i = 0; i < 20 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };

const druid = (level, land = "polar") => ({ name: "Ven", class: "druid", level, subclass: "land", abilities: { str: 10, dex: 14, con: 14, int: 12, wis: 16, cha: 10 },
  skills: ["nature", "perception"], choices: { "primal-order": "warden", "elemental-fury": "primal-strike", "natures-ward": land },
  armour: "leather-armor", shield: true, weapons: ["quarterstaff"], spells: ["produce-flame", "cure-wounds"] });

// H1. "Your game statistics are replaced by the Beast's stat block, but you retain ... class features
// ... and feats" (Wild Shape, Rules While Shape-Shifted). Nature's Ward is a class feature.
test("Wild Shape keeps Nature's Ward: the form adds the Beast's defences to the druid's own", () => {
  const s = field(druid(10)), e = s.entities.hero;
  ok(apply(s, { type: "feature", actor: "hero", feature: "wild-shape", form: "wolf" }, DM));
  assert.equal(e.form.block, "wolf");
  assert.deepEqual(e.conditionImmune, ["poisoned"]);
  assert.deepEqual(e.resist, ["cold"]);
  no(apply(s, { type: "condition", actor: "hero", condition: "poisoned" }, DM), /immune to Poisoned/);
  // Leaving the form puts the record back as it was.
  ok(apply(s, { type: "feature", actor: "hero", feature: "wild-shape" }, DM));
  assert.deepEqual(e.conditionImmune, ["poisoned"]);
  assert.deepEqual(e.resist, ["cold"]);
});

const sorc = (level, mm = ["careful", "quickened"]) => ({ name: "Jed", class: "sorcerer", level, subclass: "draconic", abilities: { str: 8, dex: 14, con: 14, int: 10, wis: 12, cha: 18 },
  skills: ["arcana", "insight"], choices: { metamagic: mm, "elemental-affinity": "fire", "metamagic-10": ["heightened", "twinned"] },
  spells: ["fire-bolt", "shocking-grasp", "fireball", "hold-person", "haste", "scorching-ray", "burning-hands"] });
const caster = (sheet) => { const s = field(sheet); for (const e of Object.values(s.entities)) e.hp = e.maxHp = 300; fight(s); turnOf(s, "hero"); return s; };

// M1. Careful Spell: "When you cast a spell that forces other creatures to make a saving throw, you
// can protect some of those creatures" (Metamagic Options). The caster is not one of them.
test("Careful Spell protects other creatures, not the caster, and a refusal changes nothing", () => {
  const s = caster(sorc(15)), snap = JSON.stringify(s);
  no(apply(s, { type: "cast", actor: "hero", spell: "fireball", hex: { q: 0, r: 0 }, slot: 3, metamagic: ["careful"], careful: ["hero"] }, DM), /other creatures/);
  assert.equal(JSON.stringify(s), snap);
  ok(apply(s, { type: "cast", actor: "hero", spell: "fireball", hex: { q: 1, r: 0 }, slot: 3, metamagic: ["careful"], careful: ["m1"] }, DM));
});

// L2. Malformed input is a clean refusal, never a throw.
test("junk Metamagic input is refused cleanly and changes nothing", () => {
  const s = caster(sorc(15)), snap = JSON.stringify(s);
  const junk = [{ metamagic: 5, careful: ["m1"] }, { metamagic: {}, heightened: "m1" }, { metamagic: "careful", careful: ["m1"] }, { metamagic: { length: 1 }, transmute: "cold" },
    { metamagic: [5] }, { metamagic: [null] }, { metamagic: ["careful"], careful: "m1" }, { metamagic: ["careful"], careful: [{}] }, { metamagic: ["heightened"], heightened: ["m1"] }];
  for (const x of junk) {
    let r;
    assert.doesNotThrow(() => { r = apply(s, { type: "cast", actor: "hero", spell: "fireball", hex: { q: 1, r: 0 }, slot: 3, ...x }, DM); }, JSON.stringify(x));
    assert.equal(r.ok, false, JSON.stringify(x));
    assert.equal(JSON.stringify(s), snap);
  }
});

// M2. A foe who changed shape where the party could not see it is, to them, a wolf: nothing sent to
// a player (views, patches, events, the record's labels) names the druid while it is in the form.
test("a foe in a Wild Shape form is only the Beast to players: views, patches, events and labels", () => {
  const s = field(druid(10));
  s.entities.foe = makeEntity({ ...derive({ ...druid(10), name: "Archdruid Maelis" }).record, look: { color: "#123456" } }, { id: "foe", kind: "npc", side: "foe", pos: { q: 1, r: 1, z: 0 } });
  const said = [];
  const step = (action) => {
    const before = mark(s), v0 = snapshot(view(s, PAT));
    const r = ok(apply(s, action, DM));
    said.push(viewEvents(r.events, s, PAT), describeStep(action, r.events, before, s).shown, view(s, PAT), diff(v0, snapshot(view(s, PAT)), view(s, PAT)));
    return r;
  };
  ok(apply(s, { type: "reveal", actor: "foe", hidden: true }, DM));
  step({ type: "feature", actor: "foe", feature: "wild-shape", form: "wolf" });
  ok(apply(s, { type: "reveal", actor: "foe", hidden: false }, DM));
  const v = view(s, PAT).entities.foe;
  assert.equal(v.name, "Wolf"); assert.equal(v.tpl, "wolf"); assert.equal(v.kind, "npc"); assert.equal(v.size, "medium");
  assert.equal(v.form, undefined); assert.equal(v.look, undefined);
  step({ type: "move", actor: "foe", to: { q: -2, r: 0 } });
  step({ type: "harm", actor: "foe", amount: 3, dtype: "slashing" });
  step({ type: "condition", actor: "foe", condition: "prone" });
  fight(s); turnOf(s, "foe");
  s.encounter.budget.action = 1;
  step({ type: "act", actor: "foe", action: "bite", target: "rogue" });
  step({ type: "endTurn", actor: "foe" });
  for (const x of [...said, s.timeline.map((t) => viewEvents([t], s, PAT))]) assert.doesNotMatch(JSON.stringify(x) ?? "", /Maelis|#123456/);
  assert.ok(said.some((x) => typeof x === "string" && /Wolf/.test(x)), "the labels name the Wolf");
  // The DM sees who it is, and the party's own druid in a form is open to its players.
  assert.equal(view(s, DM).entities.foe.name, "Archdruid Maelis");
  ok(apply(s, { type: "endEncounter" }, DM));
  ok(apply(s, { type: "feature", actor: "hero", feature: "wild-shape", form: "wolf" }, DM));
  assert.equal(view(s, KIM).entities.hero.name, "Ven");
  assert.equal(view(s, KIM).entities.hero.form.block, "wolf");
});

const cleric = (level) => ({ name: "San", class: "cleric", level, subclass: "life", abilities: { str: 14, dex: 10, con: 14, int: 10, wis: 16, cha: 10 },
  skills: ["insight", "medicine"], choices: { "divine-order": "protector", "blessed-strikes": "divine-strike" }, armour: "chain-mail", shield: true,
  weapons: ["warhammer"], spells: ["sacred-flame"] });

// M3. Divine Intervention casts a spell; the `feature` action cannot, so it is refused and spends nothing.
test("Divine Intervention through `feature` is refused and keeps its use; `cast` with `via` casts", () => {
  const s = field(cleric(10)), snap = JSON.stringify(s);
  no(apply(s, { type: "feature", actor: "hero", feature: "divine-intervention" }, DM), /cast/i);
  assert.equal(JSON.stringify(s), snap);
  assert.equal(s.entities.hero.uses["divine-intervention"], 1);
  ok(apply(s, { type: "cast", actor: "hero", spell: "healing-word", target: "hero", via: "divine-intervention" }, DM));
  assert.equal(s.entities.hero.uses["divine-intervention"], 0);
});

const paladin = (level, more = {}) => ({ name: "Ka", class: "paladin", level, subclass: "devotion", abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 16 },
  skills: ["athletics", "religion"], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword", "light-crossbow", "unarmed-strike"], ...more });

// M4. Radiant Strikes: "When you hit a target with an attack roll using a Melee weapon or an Unarmed
// Strike, the target takes an extra 1d8 Radiant damage" (Paladin, level 11).
test("Radiant Strikes through apply(): a melee weapon or Unarmed Strike hit adds 1d8 Radiant; a ranged one, a miss or level 10 does not", () => {
  const strike = (level, attack, ac) => {
    const s = field(paladin(level));
    ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
    s.entities.m1.ac = ac;
    fight(s); turnOf(s, "hero");
    return ok(apply(s, { type: "attack", actor: "hero", target: "m1", attack }, DM)).events.filter((x) => x.type === "damage");
  };
  for (const w of ["longsword", "unarmed-strike"]) {
    const d = strike(11, w, -30), rad = d.filter((x) => x.dtype === "radiant");
    assert.equal(rad.length, 1, w);
    assert.ok(rad[0].dice.length >= 1 && rad[0].dice.every((x) => x.sides === 8) && rad[0].bonus === 0, w);
    assert.equal(rad[0].by, "hero");
  }
  assert.equal(strike(11, "light-crossbow", -30).filter((x) => x.dtype === "radiant").length, 0, "a ranged weapon");
  assert.equal(strike(11, "longsword", 99).length, 0, "a miss");
  assert.equal(strike(10, "longsword", -30).filter((x) => x.dtype === "radiant").length, 0, "before level 11");
});

// L1. `restore` naming one creature twice would spend one use twice.
test("a Short Rest's restore names each creature once; a duplicate is refused and changes nothing", () => {
  const s = field(sorc(10));
  s.entities.hero.uses["font-of-magic"] = 0;
  const snap = JSON.stringify(s);
  no(apply(s, { type: "shortRest", restore: ["hero", "hero"] }, DM), /once/);
  assert.equal(JSON.stringify(s), snap);
  ok(apply(s, { type: "shortRest", restore: ["hero"] }, DM));
  assert.equal(s.entities.hero.uses["sorcerous-restoration"], 0);
  assert.equal(s.entities.hero.uses["font-of-magic"], 5);
});

// L3. Subtle Spell casts "without any Verbal, Somatic, or Material components, except Material
// components that are consumed by the spell or that have a cost specified in the spell"; Counterspell
// answers a spell "with Verbal, Somatic, or Material components". Chromatic Orb's diamond has a cost.
test("Subtle Spell with a costly Material component can still be Counterspelled; without one it cannot", () => {
  const tryCast = (spell, extra) => {
    const s = caster({ ...sorc(15, ["subtle", "quickened"]), spells: ["fire-bolt", "chromatic-orb", "counterspell"] });
    const foe = s.entities.foe = makeEntity(derive({ ...sorc(15), name: "Foe", spells: ["counterspell"] }).record, { id: "foe", kind: "npc", side: "foe", pos: { q: -2, r: 0, z: 0 } });
    foe.reactions = { counterspell: "always" };
    let r = ok(apply(s, { type: "cast", actor: "hero", spell, target: "m1", metamagic: ["subtle"], ...extra }, DM));
    if (s.pending) r = ok(apply(s, { type: "react", prompt: s.pending.n, take: null }, DM));      // the orb may stop to ask where it leaps (#2295); the answered run has every event
    return r.events.some((x) => x.type === "reaction" && x.id === "foe" && x.reaction === "counterspell");
  };
  assert.equal(tryCast("chromatic-orb", { slot: 1, choice: "fire" }), true, "the diamond is still there to see");
  assert.equal(tryCast("fire-bolt", {}), false, "nothing to see");
});

// L4 and what the review did not cover: auras. Aura Expansion: "Your Aura of Protection is now a
// 30-foot Emanation"; Courage and Devotion work "while in your Aura of Protection". An Emanation
// "extends in straight lines from a creature" (Rules Glossary): from the edge of its space, so a
// Large paladin's aura reaches 10 feet from any hex it fills.
test("paladin auras: 30 feet from level 18 (Aura Expansion), measured from a Large holder's edge", () => {
  const range = (level, id) => derive(paladin(level)).record.feats.find((f) => f.id === id)?.aura.range;
  assert.deepEqual([6, 17, 18].map((l) => range(l, "aura-of-protection")), [10, 10, 30]);
  assert.deepEqual([10, 18].map((l) => range(l, "aura-of-courage")), [10, 30]);
  assert.deepEqual([7, 18].map((l) => range(l, "aura-of-devotion")), [10, 30]);
  assert.equal(derive(paladin(18)).record.feats.find((f) => f.id === "aura-expansion").tier, "auto");
  const inAura = (level, size, at) => {
    const s = field(paladin(level));
    s.entities.hero.size = size;
    ok(apply(s, { type: "place", actor: "rogue", to: at }, DM));
    return aurasOn(s, s.entities.rogue).some((a) => a.name === "Aura of Protection");
  };
  assert.equal(inAura(17, "medium", { q: -6, r: 0 }), false);
  assert.equal(inAura(18, "medium", { q: -6, r: 0 }), true, "30 feet at 18");
  assert.equal(inAura(18, "medium", { q: -7, r: 0 }), false);
  // A Large creature fills four hexes; 10 feet from the far edge of them is in reach.
  const s = field(paladin(6)), big = s.entities.hero;
  const far = [{ q: 3, r: 0 }, { q: 0, r: 3 }, { q: -3, r: 0 }, { q: 0, r: -3 }, { q: 3, r: -3 }, { q: -3, r: 3 }];
  const reach = (size) => { big.size = size; return far.filter((h) => { ok(apply(s, { type: "place", actor: "rogue", to: h }, DM)); return aurasOn(s, s.entities.rogue).length > 0; }).length; };
  assert.equal(reach("medium"), 0, "15 feet from a Medium paladin is out");
  assert.ok(reach("large") > 0, "but 10 feet from the edge of a Large one's space is in");
});

// Not covered by the review: Aura of Protection is "a bonus to saving throws". A Death Saving Throw
// and the Constitution save to keep Concentration are saving throws, so both get it.
test("Aura of Protection adds to an ally's Death Saving Throws and Concentration saves", () => {
  const s = field({ ...paladin(6), spells: ["bless"] });
  ok(apply(s, { type: "place", actor: "rogue", to: { q: 1, r: 0 } }, DM));
  const rogue = s.entities.rogue;
  rogue.hp = 0; rogue.cond.unconscious = {}; rogue.death = { s: 0, f: 0 };
  fight(s);
  const r = ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  let ds = r.events.find((x) => x.type === "deathSave" && x.id === "rogue");
  for (let i = 0; !ds && i < 6; i++) ds = ok(apply(s, { type: "endTurn", actor: current(s) }, DM)).events.find((x) => x.type === "deathSave" && x.id === "rogue");
  assert.ok(ds, "the rogue made a death save");
  assert.equal(ds.bonus, 3, "Charisma +3 from the aura");
  // Concentration: the paladin's own Bless, and a hit on it.
  const t = field({ ...paladin(6), spells: ["bless"] });
  fight(t); turnOf(t, "hero");
  ok(apply(t, { type: "cast", actor: "hero", spell: "bless", targets: ["hero"] }, DM));
  const c = ok(apply(t, { type: "harm", actor: "hero", amount: 4, dtype: "slashing" }, DM)).events.find((x) => x.type === "concentration");
  assert.ok(c, "a Concentration save");
  // Constitution +2, no proficiency at 6 (Paladin saves: Wisdom, Charisma), Aura +3.
  assert.equal(c.bonus, 5, "Constitution +2 and the aura +3 (Bless rolls its d4 apart)");
});

// Not covered by the review: Twinned Spell "increase[s] the spell's effective level by 1", for a spell
// that "can be cast with a higher-level spell slot to target an additional creature". The engine
// counts targets at the effective level; no such spell in the pack scales anything else by slot, so
// that is all the effective level changes here. (Dispel Magic, which reads a spell's level, is the DM's.)
test("Twinned Spell: targets at the effective level, one above the slot; nothing else scales on those spells", () => {
  for (const sp of Object.values(CONTENT.spells)) if (sp.higher?.slot?.targets !== undefined) assert.deepEqual(Object.keys(sp.higher.slot), ["targets"], sp.id);
  const s = caster({ ...sorc(15, ["twinned", "quickened"]), choices: { metamagic: ["twinned", "quickened"], "elemental-affinity": "fire", "metamagic-10": ["heightened", "careful"] } });
  ok(apply(s, { type: "place", actor: "rogue", to: { q: 3, r: 0 } }, DM));
  s.entities.rogue.side = "foe"; s.entities.hero.side = "party";
  no(apply(s, { type: "cast", actor: "hero", spell: "hold-person", targets: ["m1", "rogue"], slot: 2 }, DM), /one target/);
  const before = s.entities.hero.slots[2];
  const r = ok(apply(s, { type: "cast", actor: "hero", spell: "hold-person", targets: ["m1", "rogue"], slot: 2, metamagic: ["twinned"] }, DM));
  assert.deepEqual(r.events.find((x) => x.type === "cast").targets.sort(), ["m1", "rogue"]);
  assert.equal(s.entities.hero.slots[2], before - 1, "the slot spent is a level 2 slot");
});

// Not covered by the review: "A creature can have only one Bardic Inspiration die at a time."
test("one Bardic Inspiration die at a time, from any bard; a refusal changes nothing", () => {
  const bard = (name) => ({ name, class: "bard", level: 8, subclass: "lore", abilities: { str: 10, dex: 14, con: 12, int: 10, wis: 10, cha: 18 },
    skills: ["performance", "persuasion", "insight", "history", "arcana", "deception"], expertise: ["performance", "persuasion"], weapons: ["dagger"], spells: ["vicious-mockery"] });
  const s = field(bard("Zaa"));
  s.entities.bard2 = makeEntity(derive(bard("Lio")).record, { id: "bard2", kind: "pc", side: "party", pos: { q: 0, r: 1, z: 0 } });
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -1, r: 0 } }, DM));
  ok(apply(s, { type: "feature", actor: "hero", feature: "bardic-inspiration", target: "rogue" }, DM));
  const snap = JSON.stringify(s);
  no(apply(s, { type: "feature", actor: "hero", feature: "bardic-inspiration", target: "rogue" }, DM), /already has a Bardic Inspiration die/);
  no(apply(s, { type: "feature", actor: "bard2", feature: "bardic-inspiration", target: "rogue" }, DM), /already has a Bardic Inspiration die/);
  assert.equal(JSON.stringify(s), snap);
  ok(apply(s, { type: "feature", actor: "bard2", feature: "bardic-inspiration", target: "hero" }, DM));
  // Spent, it may be given again.
  const fx = s.effects.find((x) => x.feature === "bardic-inspiration" && x.parts.some((p) => p.target === "rogue"));
  ok(apply(s, { type: "endEffect", effect: fx.id }, DM));
  ok(apply(s, { type: "feature", actor: "hero", feature: "bardic-inspiration", target: "rogue" }, DM));
});

// L6 (suspected; dismissed). Countercharm: "If you or a creature within 30 feet of you fails a saving
// throw against an effect that applies the Charmed or Frightened condition, you can take a Reaction".
// "Can": under the standing instruction the engine takes it for its own side only, as a bard would.
test("Countercharm is not spent on a foe's failed save against the bard's own charm", () => {
  const bard = { name: "Zaa", class: "bard", level: 8, subclass: "lore", abilities: { str: 10, dex: 14, con: 12, int: 10, wis: 10, cha: 18 },
    skills: ["performance", "persuasion", "insight", "history", "arcana", "deception"], expertise: ["performance", "persuasion"], weapons: ["dagger"], spells: ["vicious-mockery", "charm-person"] };
  let failed = 0;
  for (let seed = 1; seed <= 20 && !failed; seed++) {
    const s = field(bard);
    s.entities.m1.type = "humanoid";              // Charm Person works on Humanoids only (#727); the valley's first foe is none
    fight(s); turnOf(s, "hero");
    s.rng = seed * 7919;
    const r = ok(apply(s, { type: "cast", actor: "hero", spell: "charm-person", target: "m1" }, DM));
    if (r.events.some((x) => x.type === "save" && x.id === "m1" && !x.success)) {
      failed++;
      assert.ok(!r.events.some((x) => x.type === "reaction" && x.reaction === "countercharm"));
      assert.ok(!s.entities.hero.reactionUsed);
    }
  }
  assert.ok(failed, "a failed save was seen");
});

// L8 (suspected; dismissed). A creature an unseen paladin's Aura of Courage makes immune shows
// "Immune to Frightened", as any immune creature does: what anyone sees (it is not frightened), and
// nothing of the hidden paladin.
test("an aura's condition immunity tells players what they see, never whose aura it is", () => {
  const s = field(paladin(10));
  // The hidden paladin stands outside the fight (a hidden creature is never in one), 10 feet from the goblin at its edge.
  ok(apply(s, { type: "place", actor: "m1", to: { q: 8, r: 0 } }, DM));
  s.entities.evil = makeEntity(derive({ ...paladin(10), name: "Sir Hidden" }).record, { id: "evil", kind: "npc", side: "foe", pos: { q: 10, r: 0, z: 0 } });
  ok(apply(s, { type: "reveal", actor: "evil", hidden: true }, DM));
  fight(s); turnOf(s, "hero");
  assert.equal(view(s, PAT).entities.evil, undefined, "hidden from the players");
  const before = mark(s);
  let r = null;
  for (let seed = 1; seed <= 20; seed++) {
    const t = structuredClone(s); t.rng = seed * 7919;
    const x = ok(apply(t, { type: "feature", actor: "hero", feature: "abjure-foes", target: "m1" }, DM));
    if (x.events.some((e) => e.type === "note" && e.id === "m1")) { r = { x, t }; break; }
  }
  assert.ok(r, "m1 failed its save and was found immune");
  const seen = viewEvents(r.x.events, r.t, PAT);
  assert.ok(seen.some((e) => e.type === "note" && e.id === "m1" && e.text === "Immune to Frightened"));
  assert.doesNotMatch(JSON.stringify([seen, view(r.t, PAT), describeStep({ type: "feature", actor: "hero", feature: "abjure-foes", target: "m1" }, r.x.events, before, r.t).shown]), /"evil"|Sir Hidden/);
});

// #2198: the refusals of a form with no room name it with "a" or "an" as it is said.
test("a form there is no room for is named with its article: an Elk, a Brown Bear", () => {
  const taken = field(druid(10));
  ok(apply(taken, { type: "place", actor: "rogue", to: { q: 1, r: 0 } }, DM));
  no(apply(taken, { type: "feature", actor: "hero", feature: "wild-shape", form: "elk" }, DM), /^Someone is in the way of Ven becoming an Elk\.$/);
  no(apply(taken, { type: "feature", actor: "hero", feature: "wild-shape", form: "brown-bear" }, DM), /becoming a Brown Bear\.$/);
  const tight = field(druid(10));
  for (const [k, t] of Object.entries(tight.map.levels[0].tiles)) if (k !== "0,0") t.t = "rock";
  no(apply(tight, { type: "feature", actor: "hero", feature: "wild-shape", form: "elk" }, DM), /^There isn't room for an Elk there\.$/);
});
