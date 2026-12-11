// #1628 (DEBT T362): a repeated save against sleep magic reads its `sleep` key from the part, which the first save laid, not from the spell's entry. A homebrew spell's repeat (its entry is not in
// `CONTENT.spells` once the table's pack is not lent) and a creature's action's repeat (no entry at all) carry it, as the SRD's Sleep does; a part saved before the change has no key and falls back to the spell's entry.
// docs/specs/rules-expansion.md, "Build notes: the key of a sleep save is on the part".
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { loadPack, overlayOf, using } from "../src/content/registry.js";
import { effectsOf } from "../src/durations.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const parts = (s, id, c) => effectsOf(s).flatMap((x) => x.parts).filter((p) => p.target === id && p.cond === c && !p.ended);
const saves = (r, id) => r.events.filter((e) => e.type === "save" && e.id === id);
const endItsTurn = (s, g) => { turnOf(s, g.id); return ok(apply(s, { type: "endTurn", actor: g.id }, DM)); };
// The elf's Trance (data/species), lent to one creature as a feature of its own: "magic can't put you to sleep".
const TRANCE = { name: "Trance", modifiers: [{ on: "save", op: "autoSucceed", scope: { sleep: true } }] };

// ---------- a homebrew spell ----------
const MIST = {
  id: "hb-sleepkey-mist", name: "Drowsing Mist", source: "homebrew:sleepkey", level: 1, school: "enchantment", classes: ["wizard"], time: "action", range: 60,
  components: ["v", "s"], duration: "1 minute", concentration: true, ritual: false, target: { area: { shape: "sphere", size: 5, choose: 20 } },
  effects: [{ save: "wis", sleep: "magic", onFail: [{ condition: "incapacitated", ends: { on: "turnEnd", second: true, save: "wis", orDamaged: true, shake: true, onFails: [{ condition: "unconscious", ends: { on: "damaged", shake: true } }] } }] }],
  roll: "save:wis", tier: "auto", checked: false, text: "A mist that puts creatures to sleep: a Wisdom save, repeated at the end of the next turn.",
};
const PACK = { format: "hextable-pack", v: 1, pack: { id: "sleepkey", name: "sleepkey", version: 1, license: "CC0, by the author", attribution: "Written for a test." }, spells: [MIST] };
const lent = () => { const l = loadPack(PACK); assert.ok(l.ok, JSON.stringify(l.problems)); return overlayOf([l.pack]); };

function caster(spell) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (!["wizard", "rogue"].includes(id)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  s.settings.legendaryWindows = false;
  apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM);
  apply(s, { type: "place", actor: "rogue", to: { q: -4, r: 0 } }, DM);
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 3, 6: 3 };
  Object.assign(s.entities.wizard, { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.wizard.spells.push(spell);
  s.entities.wizard.abil.int = 30;
  return s;
}
const wolf = (s, at) => { const w = s.entities[ok(apply(s, { type: "spawn", monster: "dire-wolf", at }, DM)).events[0].id]; w.hp = w.maxHp = 400; w.abil.wis = -100; return w; };
// The wizard has cast `spell` on a wolf that failed the first save, in a fight; the wolf is Incapacitated and its turn has not come.
function slept(spell) {
  const s = caster(spell), g = wolf(s, { q: 3, r: 0 });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
  turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell, slot: 1, hex: { q: 3, r: 0 } }, DM));
  assert.ok(g.cond.incapacitated && !g.cond.unconscious, "the first save failed: Incapacitated only");
  return { s, g, p: parts(s, g.id, "incapacitated")[0] };
}

test("the homebrew mist lints clean, and the part its first save laid keeps the save's `sleep`", () => {
  assert.deepEqual(lintEntry("spells", MIST, { strict: true, pack: "sleepkey" }), []);
  using(lent(), () => {
    const { p } = slept(MIST.id);
    assert.equal(p.sleep, "magic", "the key is on the part");
    assert.equal(p.ends.save, "wis");
  });
});

test("a homebrew spell's repeated save carries the key: a creature with the Trance succeeds on it with no roll, though the pack is no longer lent", () => {
  let game;
  using(lent(), () => { game = slept(MIST.id); });
  assert.ok(!CONTENT.spells[MIST.id], "outside the overlay the spell's entry is not in the rules");
  const { s, g } = game;
  g.feats = [...(g.feats ?? []), TRANCE];                 // given it after the first save
  const r = endItsTurn(s, g);
  const [sv] = saves(r, g.id);
  assert.ok(sv, "the second save was made");
  assert.deepEqual([sv.success, sv.roll], [true, 0], "an automatic success, no d20");
  assert.ok(!g.cond.incapacitated && !g.cond.unconscious, "awake");
});

test("a homebrew spell's repeated save is still rolled for a creature with no such immunity", () => {
  let game;
  using(lent(), () => { game = slept(MIST.id); });
  const { s, g } = game;
  const [sv] = saves(endItsTurn(s, g), g.id);
  assert.equal(sv.success, false);
  assert.ok(sv.roll >= 1 && sv.roll <= 20, "rolled");
  assert.ok(g.cond.unconscious, "asleep");
});

// ---------- a creature's action ----------
// No SRD entry has a `sleep` on a creature's save, so the wyrmling's Sleep Breath is given one on this creature alone.
function breath(keyed = true) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  s.settings.legendaryWindows = false;
  apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM);
  apply(s, { type: "place", actor: "fighter", to: { q: -1, r: 0 } }, DM);
  Object.assign(s.entities.wizard, { hp: 900, maxHp: 900, ac: 0, saveBonus: { con: -100, wis: -100 } });
  const m = s.entities[ok(apply(s, { type: "spawn", monster: "brass-dragon-wyrmling", at: { q: 1, r: 0 } }, DM)).events[0].id];
  Object.assign(m, { hp: 900, maxHp: 900 });
  m.actions = structuredClone(m.actions);
  if (keyed) m.actions.find((a) => a.id === "sleep-breath").effects[0].sleep = "magic";
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  turnOf(s, m.id);
  ok(apply(s, { type: "act", actor: m.id, action: "sleep-breath", hex: { q: -3, r: 0 } }, DM));
  return { s, w: s.entities.wizard };
}

test("a creature's action whose save says `sleep`: the part keeps it, and the repeat is a save against sleep magic (the Trance succeeds)", () => {
  const { s, w } = breath();
  const [p] = parts(s, w.id, "incapacitated");
  assert.ok(w.cond.incapacitated && p, "failed the first save");
  assert.equal(p.sleep, "magic");
  w.feats = [...(w.feats ?? []), TRANCE];
  const [sv] = saves(endItsTurn(s, w), w.id);
  assert.deepEqual([sv.success, sv.roll], [true, 0], "an automatic success, no d20");
  assert.ok(!w.cond.incapacitated && !w.cond.unconscious);
});

test("the SRD's Sleep Breath has no `sleep` key: its part has none and its repeat is rolled", () => {
  assert.equal(CONTENT.monsters["brass-dragon-wyrmling"].actions.find((a) => a.id === "sleep-breath").effects[0].sleep, undefined);
  const { s, w } = breath(false);
  assert.equal(parts(s, w.id, "incapacitated")[0].sleep, undefined);
  w.feats = [...(w.feats ?? []), TRANCE];
  const [sv] = saves(endItsTurn(s, w), w.id);
  assert.equal(sv.success, false, "the Trance holds only against a save that says `sleep`");
  assert.ok(sv.roll >= 1 && sv.roll <= 20, "rolled");
});

// ---------- a part saved before the change ----------

test("the SRD's Sleep: its part keeps `spell`; a part with no key (saved before) reads the spell's entry, so Immunity to Exhaustion still succeeds on the repeat", () => {
  const { s, g, p } = slept("sleep");
  assert.equal(p.sleep, "spell");
  delete p.sleep;                                         // as an old game's part is: no key on it
  g.conditionImmune = [...(g.conditionImmune ?? []), "exhaustion"];
  const [sv] = saves(endItsTurn(s, g), g.id);
  assert.deepEqual([sv.success, sv.roll], [true, 0], "the fallback: the key of the spell's entry");
  assert.ok(!g.cond.incapacitated && !g.cond.unconscious);
});
