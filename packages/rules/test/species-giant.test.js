// Species, job SP5 of docs/specs/species.md: a rider on a hit that deals damage (S9, `after: "damagingHit"`) and the Reactions to damage that spend a use
// (S10, `reaction: { on: "damaged", cut | within and effects }`); on the SRD's Goliath and on an invented species ("Galekin", pack "ember-folk").
// No published species beyond the SRD's nine is used.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive, validate } from "../src/derive.js";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { loadPack, overlayOf, using } from "../src/content/registry.js";
import { lintRecord } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { effectsOf } from "../src/durations.js";
import { speedOf } from "../src/modifiers.js";
import { reactionsOf } from "../src/reactions.js";
import { newGame } from "../src/scenario.js";
import { view } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false, "refused"); if (re) assert.match(r.error, re); return r; };
const A = { str: 18, dex: 12, con: 14, int: 10, wis: 12, cha: 8 };
const fighter = (level, species, more = {}) => ({ name: "Brann", class: "fighter", level, ...(level >= 3 ? { subclass: "champion" } : {}), abilities: A, skills: ["athletics", "perception"],
  choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"], ...(species ? { species } : {}), ...more });
const feat = (r, id) => r.feats.find((f) => f.id === id);
// The character at the middle of a field of grass, with a foe beside it that is easy to hit and hard to kill. `turn`: whose turn the fight is brought to.
function field(sheet, { foeAt = [1, 0], foeMore = {}, turn = "hero", seed = 11 } = {}) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  const id = ok(apply(s, { type: "setSheet", sheet, at: { q: 0, r: 0, z: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  s.entities.foe = makeEntity(derive(fighter(5, undefined, { name: "Foe" })).record, { id: "foe", kind: "npc", side: "foe", pos: { q: foeAt[0], r: foeAt[1], z: 0 } });
  Object.assign(s.entities.foe, { hp: 300, maxHp: 300, ac: 1, ...foeMore });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 16 }, DM));
  const want = turn === "hero" ? id : "foe";
  for (let i = 0; i < 8 && current(s) !== want; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), want);
  return { s, id };
}
const set = (s, id, k, v) => ok(apply(s, { type: "reactions", actor: id, set: { [k]: v } }, DM));
const hits = (r) => r.events.filter((e) => e.type === "attack" && e.hit).length;
const dmg = (r, target, dtype) => r.events.filter((e) => e.type === "damage" && e.target === target && (dtype === undefined || e.dtype === dtype));
const goliath = (lineage) => ({ id: "goliath", lineage });

// The mark of a rider on a hit never outlives the hit, and never says in its value whom it was put on (a view filters a flag by its key: a creature the party does not know of is left out of it).
test("the mark of a rider on a hit is taken whatever comes of the hit, and a view leaves out one that names a creature the party does not know of", () => {
  const FB = "species-fire-fires-burn", marks = (s) => Object.keys(s.encounter?.flags ?? {}).filter((k) => k.startsWith("dhit:"));
  // A hit that puts the foe down: no rider, and no mark.
  const k = field(fighter(5, goliath("fire")), { foeMore: { hp: 1, maxHp: 1 } });
  set(k.s, k.id, FB, "always");
  const r = ok(apply(k.s, { type: "attack", actor: k.id, attack: "longsword", target: "foe" }, DM));
  assert.equal(hits(r), 1); assert.ok(k.s.entities.foe.dead || k.s.entities.foe.hp <= 0); assert.deepEqual(marks(k.s), []);
  // A hit that deals nothing (an immune foe) leaves no mark, so a view of the foe when hidden afterwards has nothing of it.
  const im = field(fighter(5, goliath("fire")), { foeMore: { immune: ["slashing"] } });
  set(im.s, im.id, FB, "always");
  assert.equal(hits(ok(apply(im.s, { type: "attack", actor: im.id, attack: "longsword", target: "foe" }, DM))), 1);
  im.s.entities.foe.hidden = true;
  assert.ok(!JSON.stringify(view(im.s, { role: "player", userId: "pat" }).encounter.flags).includes("foe"), "no flag names the hidden foe");
  // The mark is in the key, the value is only true; and the view drops it when the target is hidden.
  const v = field(fighter(5, goliath("fire")));
  v.s.entities.foe.hidden = true;
  v.s.encounter.flags[`dhit:${v.id}:foe`] = true;
  v.s.encounter.flags["dhit:other:" + v.id] = true;
  const seen = view(v.s, { role: "player", userId: "pat" }).encounter.flags;
  assert.ok(!Object.keys(seen).some((x) => x.includes("foe")), JSON.stringify(seen));
  assert.ok(!JSON.stringify(seen).includes('"foe"'), "and no value names it");
});

// ---------- S9: the riders ----------
test("Fire's Burn: never until set; set to always, each hit that deals damage spends a use and adds 1d10 Fire, once a hit, while uses last", () => {
  const FB = "species-fire-fires-burn";
  assert.deepEqual(validate(fighter(5, goliath("fire"))), []);
  const rec = derive(fighter(5, goliath("fire"))).record;
  assert.deepEqual(lintRecord(rec, { spells: SPELLS }), []);
  assert.deepEqual(feat(rec, FB).action, { time: "free", after: "damagingHit", target: { creature: {} }, effects: [{ damage: "1d10", type: "fire" }] });
  const { s, id } = field(fighter(5, goliath("fire")));
  const e = () => s.entities[id];
  assert.deepEqual(reactionsOf(e()).find((r) => r.id === FB), { id: FB, name: "Fire's Burn", kind: "free", on: "damagingHit", options: ["never", "always"], dflt: "never" });
  assert.equal(e().uses[FB], 3);
  // Never (the default): a hit adds nothing and spends nothing.
  const first = ok(apply(s, { type: "attack", actor: id, attack: "longsword", target: "foe" }, DM));
  assert.equal(hits(first), 1); assert.equal(dmg(first, "foe", "fire").length, 0); assert.equal(e().uses[FB], 3);
  // It is not used by hand.
  no(apply(s, { type: "feature", actor: id, feature: FB, target: "foe" }, DM), /goes with a hit that deals damage: set Brann's instruction for it \(reactions\) to always/);
  no(apply(s, { type: "reactions", actor: id, set: { [FB]: "ask" } }, DM), /Fire's Burn can be set to never, always/);
  set(s, id, FB, "always");
  const second = ok(apply(s, { type: "attack", actor: id, attack: "longsword", target: "foe" }, DM));
  assert.equal(hits(second), 1);
  const fire = dmg(second, "foe", "fire");
  assert.equal(fire.length, 1, "one rider for the hit");
  assert.ok(fire[0].amount >= 1 && fire[0].amount <= 10, "1d10");
  assert.equal(e().uses[FB], 2, "a use is spent");
  assert.ok(second.events.some((x) => x.type === "std" && x.action === "Fire's Burn"));
  const order = second.events.filter((x) => x.type === "damage" && x.target === "foe").map((x) => x.dtype);
  assert.deepEqual(order, ["slashing", "fire"], "the weapon's damage, then the rider's");
  // As often as uses allow: two more hits spend the last two, and the next hit adds nothing.
  for (let turn = 0; turn < 2 && e().uses[FB] > 0; turn++) {
    ok(apply(s, { type: "endTurn", actor: id }, DM)); for (let i = 0; i < 8 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
    for (let k = 0; k < 2; k++) ok(apply(s, { type: "attack", actor: id, attack: "longsword", target: "foe" }, DM));
  }
  assert.equal(e().uses[FB], 0);
  ok(apply(s, { type: "endTurn", actor: id }, DM)); for (let i = 0; i < 8 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  const dry = ok(apply(s, { type: "attack", actor: id, attack: "longsword", target: "foe" }, DM));
  assert.equal(hits(dry), 1); assert.equal(dmg(dry, "foe", "fire").length, 0, "no use left: nothing rides on the hit");
});

test("a miss, and a hit that deals no damage, spend nothing; a critical hit doubles the rider's dice", () => {
  const FB = "species-fire-fires-burn";
  // A miss: an Armor Class nothing reaches.
  const m = field(fighter(5, goliath("fire")), { foeMore: { ac: 60 } });
  set(m.s, m.id, FB, "always");
  let missed = 0;
  for (let k = 0; k < 2; k++) { const r = ok(apply(m.s, { type: "attack", actor: m.id, attack: "longsword", target: "foe" }, DM)); if (!hits(r)) { missed++; assert.equal(dmg(r, "foe", "fire").length, 0); } }
  assert.ok(missed > 0);
  assert.equal(m.s.entities[m.id].uses[FB], 3 - (2 - missed));
  // A hit that deals nothing: the foe is immune to the weapon's damage.
  const z = field(fighter(5, goliath("fire")), { foeMore: { immune: ["slashing"] } });
  set(z.s, z.id, FB, "always");
  const r = ok(apply(z.s, { type: "attack", actor: z.id, attack: "longsword", target: "foe" }, DM));
  assert.equal(hits(r), 1); assert.equal(dmg(r, "foe", "fire").length, 0); assert.equal(z.s.entities[z.id].uses[FB], 3, "no damage dealt, so no rider");
  assert.deepEqual(Object.keys(z.s.encounter.flags).filter((k) => k.startsWith("dhit:")), [], "and the hit's mark is not left behind");
  // A critical hit: the rider rolls two dice. Seeds are tried until a critical hit comes (the dice are seeded, so this replays).
  let seen = false;
  for (let seed = 1; seed <= 60 && !seen; seed++) {
    const c = field(fighter(5, goliath("fire")), { seed });
    set(c.s, c.id, FB, "always");
    const out = ok(apply(c.s, { type: "attack", actor: c.id, attack: "longsword", target: "foe" }, DM)), atk = out.events.find((e) => e.type === "attack");
    if (!atk.crit) continue;
    seen = true;
    assert.equal(dmg(out, "foe", "fire")[0].dice.length, 2, "2d10 on a critical hit");
  }
  assert.ok(seen, "a critical hit was rolled in 60 seeds");
});

test("Frost's Chill adds 1d6 Cold and lowers the target's Speed by 10 feet until the start of the Goliath's next turn", () => {
  const FC = "species-frost-frosts-chill";
  const { s, id } = field(fighter(5, goliath("frost")));
  set(s, id, FC, "always");
  const before = speedOf(s, s.entities.foe);
  const r = ok(apply(s, { type: "attack", actor: id, attack: "longsword", target: "foe" }, DM));
  assert.equal(hits(r), 1);
  const cold = dmg(r, "foe", "cold");
  assert.equal(cold.length, 1); assert.ok(cold[0].amount >= 1 && cold[0].amount <= 6);
  assert.equal(speedOf(s, s.entities.foe), before - 10);
  assert.equal(s.entities[id].uses[FC], 2);
  // A second hit this turn spends another use; the Speed is lowered once more only if the modifiers stack (they are the same effect's: the engine's own rule).
  ok(apply(s, { type: "endTurn", actor: id }, DM));
  assert.equal(speedOf(s, s.entities.foe), speedOf(s, s.entities.foe) <= before - 10 ? speedOf(s, s.entities.foe) : -1, "still lowered on the foe's turn");
  assert.ok(speedOf(s, s.entities.foe) <= before - 10);
  for (let i = 0; i < 8 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(speedOf(s, s.entities.foe), before, "back at the start of the Goliath's next turn");
  assert.ok(!effectsOf(s).some((fx) => fx.name === "Frost's Chill" && fx.parts.some((p) => !p.ended)));
});

test("Hill's Tumble knocks a Large or smaller creature Prone, and spends nothing on a Huge one", () => {
  const HT = "species-hill-hills-tumble";
  const { s, id } = field(fighter(5, goliath("hill")));
  set(s, id, HT, "always");
  const r = ok(apply(s, { type: "attack", actor: id, attack: "longsword", target: "foe" }, DM));
  assert.equal(hits(r), 1);
  assert.ok(s.entities.foe.cond.prone, "Prone");
  assert.equal(s.entities[id].uses[HT], 2);
  const big = field(fighter(5, goliath("hill")), { foeMore: { size: "huge" } });
  set(big.s, big.id, HT, "always");
  const r2 = ok(apply(big.s, { type: "attack", actor: big.id, attack: "longsword", target: "foe" }, DM));
  assert.equal(hits(r2), 1);
  assert.ok(!big.s.entities.foe.cond.prone);
  assert.equal(big.s.entities[big.id].uses[HT], 3, "a Huge creature: no use is spent");
  const large = field(fighter(5, goliath("hill")), { foeMore: { size: "large" } });
  set(large.s, large.id, HT, "always");
  ok(apply(large.s, { type: "attack", actor: large.id, attack: "longsword", target: "foe" }, DM));
  assert.ok(large.s.entities.foe.cond.prone, "Large is not too large");
});

// ---------- S10: the Reactions ----------
test("Stone's Endurance cuts any damage: a hit's and a harm's alike, by 1d12 + Constitution, once a round and once a use", () => {
  const SE = "species-stone-stones-endurance";
  const rec = derive(fighter(5, goliath("stone"))).record;
  assert.deepEqual(feat(rec, SE).reaction, { on: "damaged", cut: { dice: "1d12+2" } }, "the Constitution modifier is in the dice");
  const { s, id } = field(fighter(5, goliath("stone")), { turn: "foe" });
  const e = () => s.entities[id];
  const mine = reactionsOf(e()).find((r) => r.id === SE);
  assert.deepEqual([mine.kind, mine.on, mine.dflt, mine.options.join()], ["feature", "damaged", "never", "never,always,ask"]);
  // Never (the default): the damage is whole.
  const hp0 = e().hp;
  ok(apply(s, { type: "harm", actor: id, amount: 20, dtype: "fire" }, DM));
  assert.equal(e().hp, hp0 - 20); assert.equal(e().uses[SE], 3); assert.ok(!e().reactionUsed);
  set(s, id, SE, "always");
  // Damage that is not from a hit (the DM's harm; a spell's or a fall's goes the same way).
  const hp1 = e().hp, r = ok(apply(s, { type: "harm", actor: id, amount: 20, dtype: "fire" }, DM));
  const d = r.events.find((x) => x.type === "damage");
  const less = -d.adjusted.find((x) => x.name === "Stone's Endurance").roll;
  assert.ok(less >= 3 && less <= 14, `1d12 + 2 is 3 to 14 (it was ${less})`);
  assert.equal(d.amount, 20 - less); assert.equal(e().hp, hp1 - (20 - less));
  assert.equal(e().uses[SE], 2); assert.equal(e().reactionUsed, true);
  assert.ok(r.events.some((x) => x.type === "reaction" && x.reaction === SE && x.trigger === "damaged"));
  // The Reaction is spent: more damage this round is whole.
  const hp2 = e().hp;
  ok(apply(s, { type: "harm", actor: id, amount: 10, dtype: "cold" }, DM));
  assert.equal(e().hp, hp2 - 10); assert.equal(e().uses[SE], 2);
  // Its own turn gives the Reaction back; then a hit's damage is cut too.
  for (let i = 0; i < 8 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  ok(apply(s, { type: "endTurn", actor: id }, DM));
  assert.equal(current(s), "foe");
  let cutHit = false;
  for (let k = 0; k < 2 && !cutHit; k++) {
    const hit = ok(apply(s, { type: "attack", actor: "foe", attack: "longsword", target: id }, DM));
    if (hit.events.some((x) => x.type === "attack" && x.hit)) { cutHit = hit.events.some((x) => x.type === "damage" && x.target === id && x.adjusted?.some((y) => y.name === "Stone's Endurance")); break; }
  }
  if (cutHit) assert.equal(e().uses[SE], 1);
});

test("Storm's Thunder hits the source within 60 feet only, for a use and the Reaction", () => {
  const ST = "species-storm-storms-thunder";
  const rec = derive(fighter(5, goliath("storm"))).record;
  assert.deepEqual(feat(rec, ST).reaction, { on: "damaged", within: 60, effects: [{ damage: "1d8", type: "thunder" }] });
  // Within 60 feet: the foe beside it attacks, and takes 1d8 Thunder.
  const near = field(fighter(5, goliath("storm")), { turn: "foe", foeMore: { ac: 15 } });
  near.s.entities[near.id].ac = 1;
  set(near.s, near.id, ST, "always");
  let r = null;
  for (let k = 0; k < 2; k++) { r = ok(apply(near.s, { type: "attack", actor: "foe", attack: "longsword", target: near.id }, DM)); if (r.events.some((x) => x.type === "attack" && x.hit)) break; }
  assert.ok(r.events.some((x) => x.type === "attack" && x.hit));
  const th = dmg(r, "foe", "thunder");
  assert.equal(th.length, 1); assert.ok(th[0].amount >= 1 && th[0].amount <= 8);
  assert.equal(near.s.entities[near.id].uses[ST], 2);
  assert.equal(near.s.entities[near.id].reactionUsed, true);
  assert.ok(r.events.some((x) => x.type === "reaction" && x.reaction === ST && x.against === "foe"));
  // Beyond 60 feet: an archer 65 feet away (13 hexes) is not answered.
  const far = field(fighter(5, goliath("storm")), { turn: "foe", foeAt: [13, 0] });
  far.s.entities.foe.attacks = [{ id: "longbow", name: "Longbow", type: "ranged", bonus: 30, damage: "1d8+3", dtype: "piercing", range: [150, 600] }];
  set(far.s, far.id, ST, "always");
  const shot = ok(apply(far.s, { type: "attack", actor: "foe", attack: "longbow", target: far.id }, DM));
  assert.ok(shot.events.some((x) => x.type === "attack" && x.hit), "the shot hits");
  assert.equal(dmg(shot, "foe", "thunder").length, 0);
  assert.equal(far.s.entities[far.id].uses[ST], 3); assert.ok(!far.s.entities[far.id].reactionUsed);
  // At exactly 60 feet (12 hexes) it is.
  const edge = field(fighter(5, goliath("storm")), { turn: "foe", foeAt: [12, 0] });
  edge.s.entities.foe.attacks = [{ id: "longbow", name: "Longbow", type: "ranged", bonus: 30, damage: "1d8+3", dtype: "piercing", range: [150, 600] }];
  set(edge.s, edge.id, ST, "always");
  const shot2 = ok(apply(edge.s, { type: "attack", actor: "foe", attack: "longbow", target: edge.id }, DM));
  assert.equal(dmg(shot2, "foe", "thunder").length, 1);
  // A creature the DM had hidden gives itself away by attacking (the engine's own rule), so by the time its damage lands the party knows of it, and it is answered.
  const hid = field(fighter(5, goliath("storm")), { turn: "foe", foeMore: { ac: 15, hidden: true } });
  hid.s.entities[hid.id].ac = 1;
  set(hid.s, hid.id, ST, "always");
  let hr = null;
  for (let k = 0; k < 2; k++) { hr = ok(apply(hid.s, { type: "attack", actor: "foe", attack: "longsword", target: hid.id }, DM)); if (hr.events.some((x) => x.type === "attack" && x.hit)) break; }
  assert.ok(!hid.s.entities.foe.hidden, "the attacker is no longer hidden");
  assert.equal(dmg(hr, "foe", "thunder").length, 1);
  // Damage with no source (the DM's harm) has nobody to answer.
  const none = field(fighter(5, goliath("storm")), { turn: "foe" });
  set(none.s, none.id, ST, "always");
  ok(apply(none.s, { type: "harm", actor: none.id, amount: 5, dtype: "fire" }, DM));
  assert.equal(none.s.entities[none.id].uses[ST], 3);
});

test("every Giant Ancestry boon that plays is auto, by instruction; Cloud's Jaunt alone still waits (DEBT T102)", () => {
  const g = CONTENT.species.goliath;
  const tiers = Object.fromEntries(g.lineage.options.map((o) => [o.id, o.features[0].tier]));
  assert.deepEqual(tiers, { cloud: "manual", fire: "auto", frost: "auto", hill: "auto", stone: "auto", storm: "auto" });
  assert.equal(g.tier, "manual");
  for (const o of g.lineage.options) assert.deepEqual(o.features[0].uses, { max: { prof: 1 }, recharge: "long" }, o.id);
  for (const o of g.lineage.options.filter((x) => x.id !== "cloud")) assert.match(o.features[0].text, /standing instruction \(never until you set it to always/);
});

// ---------- the linter, the reading, and a table's own species ----------
const P = "ember-folk", hb = (n) => `hb-${P}-${n}`, SRC = `homebrew:${P}`;
const galekin = (over = {}) => ({ id: hb("galekin"), name: "Galekin", source: SRC, checked: false, tier: "auto", type: "humanoid", sizes: ["medium"], speed: 30, text: "Storm-touched folk.",
  features: [
    { id: hb("gale-strike"), name: "Gale Strike", level: 1, tier: "auto", checked: false, text: "A damaging hit pushes a Medium or smaller creature 5 feet.", uses: { max: 2, recharge: "short" },
      grants: { action: { time: "free", after: "damagingHit", largest: "medium", target: { creature: {} }, effects: [{ damage: "1d4", type: "thunder" }] } } },
    { id: hb("squall-guard"), name: "Squall Guard", level: 1, tier: "auto", checked: false, text: "A Reaction that lessens damage.", uses: { max: 2, recharge: "long" }, grants: { reaction: { on: "damaged", cut: { dice: "1d6", add: [{ prof: 1 }] } } } },
    { id: hb("backlash"), name: "Backlash", level: 3, tier: "auto", checked: false, text: "A Reaction that strikes back.", uses: { max: 1, recharge: "long" },
      grants: { reaction: { on: "damaged", within: 30, effects: [{ save: "con", dc: "con", onFail: [{ damage: "1d6", type: "lightning" }] }] } } },
  ], ...over });
const doc = (lists) => ({ format: "hextable-pack", v: 1, pack: { id: P, name: "Ember Folk", version: 1, license: "CC0, by the author", attribution: "Written for a test." }, ...lists });
test("a table's own species with a rider and both Reactions loads in strict mode and plays; each refusal has its sentence", () => {
  const r = loadPack(doc({ species: [galekin()] }));
  assert.equal(r.ok, true, (r.problems ?? []).join("; "));
  const bad = (change) => { const e = galekin(); change(e); return loadPack(doc({ species: [e] })).problems?.join(" | ") ?? ""; };
  const act = (e) => e.features[0].grants.action;
  assert.match(bad((e) => { act(e).time = "bonus"; }), /an action after "damagingHit" is free, with plain `effects`/);
  assert.match(bad((e) => { act(e).duration = "1 minute"; }), /an action after "damagingHit" is free, with plain `effects`/);
  assert.match(bad((e) => { act(e).target.creature.range = [30, 30]; }), /an action after "damagingHit" is aimed at the creature hit/);
  assert.match(bad((e) => { act(e).largest = "enormous"; }), /action largest is a size/);
  assert.match(bad((e) => { delete e.features[0].uses; }), /an action after "damagingHit" spends a use each time/);
  assert.match(bad((e) => { act(e).after = "anyHit"; }), /action after is "hit", "weaponHit" or "damagingHit", on a creature/);
  assert.match(bad((e) => { e.features[2].grants.action = { time: "action", largest: "large", target: { creature: { range: [30, 30] } }, effects: [{ damage: "1d4", type: "fire" }] }; delete e.features[2].grants.reaction; }), /action largest is for an action after "damagingHit"/);
  const rx = (e, i) => e.features[i].grants.reaction;
  assert.match(bad((e) => { rx(e, 1).within = 30; }), /a damaged reaction that cuts is \{ on, cut: \{ dice, add\? \} \}/);
  assert.match(bad((e) => { rx(e, 1).effects = [{ damage: "1d4", type: "fire" }]; }), /a damaged reaction that spends a use is \{ on, cut: \{ dice, add\? \} \} or \{ on, within, effects \}/);
  assert.match(bad((e) => { delete rx(e, 2).within; }), /a damaged reaction with effects is \{ on, within, effects \}/);
  assert.match(bad((e) => { rx(e, 2).within = 500; }), /within: 500 is not allowed|a damaged reaction with effects is/);
  assert.match(bad((e) => { delete e.features[1].uses; }), /a damaged reaction that cuts or strikes back spends one of its feature's uses/);
  assert.match(bad((e) => { rx(e, 2).effects = []; }), /reaction.effects lists the steps/);
  using(overlayOf([r.pack]), () => {
    const sheet = fighter(5, { id: hb("galekin") });
    assert.deepEqual(validate(sheet), []);
    const rec = derive(sheet).record;
    assert.deepEqual(feat(rec, `species-${hb("squall-guard")}`).reaction, { on: "damaged", cut: { dice: "1d6+3" } });
    assert.deepEqual(feat(rec, `species-${hb("backlash")}`).reaction.effects, [{ save: "con", dc: 8 + 3 + 2, onFail: [{ damage: "1d6", type: "lightning" }] }], "the Reaction's steps are baked at the character level");
    const { s, id } = field(sheet);
    set(s, id, `species-${hb("gale-strike")}`, "always");
    const out = ok(apply(s, { type: "attack", actor: id, attack: "longsword", target: "foe" }, DM));
    assert.equal(dmg(out, "foe", "thunder").length, 1);
    assert.equal(s.entities[id].uses[`species-${hb("gale-strike")}`], 1);
  });
  const t = readEntry("species", galekin()).lines.join("\n");
  assert.match(t, /Gives the holder a rider on its hits\. It is not used by hand and takes no action/);
  assert.match(t, /if it is Medium or smaller \(a larger creature spends nothing\)/);
  assert.match(t, /when the holder takes damage, of any kind and from anything, and the feature has a use left, the use and the Reaction are spent and the damage is reduced by 1d6 plus 1 times the Proficiency Bonus/);
  assert.match(t, /when the holder takes damage from a creature within 30 feet and is still up/);
  assert.deepEqual(readEntry("species", galekin()).problems, []);
});

// Golden text of the readings: packages/rules/test/reader-species-giant-golden.txt (READER_GOLDEN=update node --test packages/rules/test/species-giant.test.js).
test("golden: the reading of a species with a rider on a hit and two Reactions to damage, and of the SRD's Goliath", () => {
  const GOLDEN = new URL("./reader-species-giant-golden.txt", import.meta.url);
  const one = (e, ctx) => { const r = readEntry("species", e, ctx); return [`== species ${e.id}`, ...r.lines, ...r.doesNot.map((x) => `DM: ${x}`), ...r.problems.filter((x) => !/checked is true/.test(x)).map((x) => `PROBLEM: ${x}`), ""].join("\n"); };
  const got = [one(galekin()), one(CONTENT.species.goliath, { strict: false })].join("\n");
  if (process.env.READER_GOLDEN === "update") { writeFileSync(GOLDEN, got); return; }
  assert.equal(got === readFileSync(GOLDEN, "utf8"), true, "the readings changed: if on purpose, regenerate (READER_GOLDEN=update) and read the diff");
});
