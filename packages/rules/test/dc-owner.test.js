// Whose number a part's DC is (#1631, DEBT T344 (1), T343 (2); the ruling of lead V091: a party creature is not sent a DC that is the own number of a creature the party does not know of, or of one gone; an object's, a
// glyph's and a fixed DC are sent). A part of a lasting effect keeps `dcBy: null` where its DC is no creature's (a number fixed in a spell's data, or a map object set the step off: engine/rolls.js `ending`), so
// `view-zones.js` leaves out only the hidden caster's DC and the repeated save names no creature, as the first save did (durations.js `savedBy`). The bar's owner (`noCast.by`) and its migration are in migrate.test.js;
// the twin is packages/server/test/twin-dc-owner.test.js. Every game step goes through apply(), bar the glyph's frame, which no action makes (see the last test).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { begin, run } from "../src/effects.js";
import { startEffect } from "../src/durations.js";
import { KIT } from "../src/engine/resolve.js";
import { loadPack, overlayOf, using } from "../src/content/registry.js";
import { SPELLS } from "../src/content/index.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";
import { classify } from "../src/view-seen.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };

// A homebrew spell with one ending whose DC its entry fixes (13, the Restrained's Strength save) and one that takes the caster's spell save DC (the Poisoned's Constitution save).
const SNARE = { id: "hb-dcowner-snare", name: "Twin Snare", source: "homebrew:dcowner", level: 2, school: "enchantment", classes: ["wizard"], time: "action", range: 60, components: ["v", "s"],
  duration: "1 minute", concentration: false, ritual: false, target: { creature: { count: 1 } },
  effects: [{ save: "wis", onFail: [{ condition: "restrained", ends: { on: "save", save: "str", at: "turnEnd", dc: 13 } }, { condition: "poisoned", ends: { on: "save", save: "con", at: "turnEnd" } }] }],
  tier: "auto", checked: false, text: "Two snares: one of fixed strength, one as strong as its caster." };
const DC_PACK = { format: "hextable-pack", v: 1, pack: { id: "dcowner", name: "DC owner", version: 1, license: "CC0, by the author", attribution: "Written for a test." }, spells: [SNARE] };
const withPack = (fn) => { const loaded = loadPack(DC_PACK); assert.ok(loaded.ok, JSON.stringify(loaded.problems)); return using(overlayOf([loaded.pack]), fn); };

// Under the light rule, on a dark level, the party (the wizard at 10 feet from the others' 40) sees nothing 35 feet off: a creature there is one it does not know of.
function dark(s) {
  ok(apply(s, { type: "setting", key: "sight", value: "light" }, DM)); s.map.levels[0].light = "dark";
}
function placed(s) {
  for (const [id, q, r] of [["wizard", -2, 0], ["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -8, 2]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
}
// A caster (Intelligence 20, spell save DC 18 at level 17) casts the snare on the party's wizard, who fails every save; `hidden`: the party does not know of it.
function snared(hidden) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  placed(s);
  if (hidden) dark(s);
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Mage" }, DM));
  const mage = Object.values(s.entities).find((e) => e.name === "Mage");
  Object.assign(mage, { spells: [SNARE.id], level: 17, castAbil: "int", slots: { 2: 2 }, slotsMax: { 2: 2 }, abil: { ...mage.abil, int: 20 }, hp: 500, maxHp: 500 });
  Object.assign(s.entities.wizard, { owner: "pat", ownerName: "Pat", hp: 500, maxHp: 500, saveBonus: { wis: -100, str: -100, con: -100 } });
  ok(apply(s, { type: "startEncounter", center: { q: 1, r: 0 }, radius: 8 }, DM));
  turnOf(s, mage.id);
  const cast = withPack(() => ok(apply(s, { type: "cast", actor: mage.id, spell: SNARE.id, target: "wizard", slot: 2 }, DM)));
  assert.equal(classify(s, mage.id), hidden ? "hidden" : "seen");
  return { s, mage, cast, fx: s.effects.find((x) => x.spell === SNARE.id) };
}
const partOf = (fx, cond) => fx.parts.find((p) => p.cond === cond);

test("T344 (1): the part whose DC its spell's entry fixes is marked as no creature's; the part with the caster's DC is not marked", () => {
  const { fx } = snared(true);
  assert.equal(partOf(fx, "restrained").dc, 13);
  assert.equal(partOf(fx, "restrained").dcBy, null, "a number in the data: nobody's");
  assert.equal(typeof partOf(fx, "poisoned").dc, "number");
  assert.notEqual(partOf(fx, "poisoned").dc, 13);
  assert.ok(!("dcBy" in partOf(fx, "poisoned")), "the caster's: the effect's source says whose");
});

test("T344 (1): of a hidden caster's effect a player is sent the fixed DC and not the caster's, and never the mark; the DM keeps both", () => {
  const { s, fx } = snared(true);
  const sent = withPack(() => view(s, PAT)).effects.find((x) => x.spell === SNARE.id);
  assert.ok(sent, "the effect on Pat's wizard is sent");
  const r = partOf(sent, "restrained"), p = partOf(sent, "poisoned");
  assert.equal(r.dc, 13, "the fixed DC is sent");
  assert.equal(r.ends.dc, 13);
  assert.ok(!("dc" in p) && !("dc" in p.ends), JSON.stringify(p));
  assert.ok(!("dcBy" in r) && !("dcBy" in p), "the mark is the DM's");
  const dm = withPack(() => view(s, DM)).effects.find((x) => x.id === fx.id);
  assert.equal(partOf(dm, "restrained").dc, 13);
  assert.equal(partOf(dm, "poisoned").dc, partOf(fx, "poisoned").dc);
});

test("T344 (1): a caster the party knows of: both DCs are sent", () => {
  const { s, fx } = snared(false);
  const sent = withPack(() => view(s, PAT)).effects.find((x) => x.id === fx.id);
  assert.equal(partOf(sent, "restrained").dc, 13);
  assert.equal(partOf(sent, "poisoned").dc, partOf(fx, "poisoned").dc);
});

test("T344 (1): the repeated save of the fixed part names no creature and is sent with its DC; the caster's names the caster and is not", () => {
  const { s, mage } = snared(true);
  turnOf(s, "wizard");
  const r = withPack(() => ok(apply(s, { type: "endTurn", actor: "wizard" }, DM)));
  const str = r.events.find((e) => e.type === "save" && e.id === "wizard" && e.abil === "str"), con = r.events.find((e) => e.type === "save" && e.id === "wizard" && e.abil === "con");
  assert.ok(str && con, JSON.stringify(r.events.map((e) => e.type)));
  assert.ok(!("by" in str), "the fixed DC is no creature's");
  assert.equal(con.by, mage.id);
  const sent = viewEvents(r.events, s, PAT).filter((e) => e.type === "save" && e.id === "wizard");
  assert.equal(sent.find((e) => e.abil === "str").dc, 13);
  assert.ok(!("dc" in sent.find((e) => e.abil === "con")), "the hidden caster's DC is withheld");
});

test("T344 (1): a creature's action keeps its DC its own: `ends.dc` filled from its block is not marked", () => {
  // An action whose condition repeats its save at the block's DC (resolve.js `runAction` writes it into `ends.dc`): the frame names `action`, so the mark is not set (rolls.js `ending`).
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const fx = startEffect(s, { name: "Claw", spell: null, source: "wizard", conc: false, duration: "1 minute" });
  begin(s, { steps: [{ condition: "paralyzed", ends: { on: "save", save: "con", at: "turnEnd", dc: 10 } }], actor: "wizard", targets: ["fighter"], src: { name: "Claw", action: "claw", fx: fx.id } });
  run(s, [], KIT);
  const p = fx.parts.find((x) => x.cond === "paralyzed");
  assert.equal(p.dc, 10);
  assert.ok(!("dcBy" in p));
});

// T343 (2). A glyph's step is run with the glyph's object as its source (`src.object`); its first save names no creature (effects.js `byOf`) and is sent with its DC. The effect such a frame lays its parts on may be
// one whose source is the inscriber, with no `byObject`. No action makes one today (a Spell Glyph's stored spell is the DM's to cast; a Symbol's lasting parts go on a child effect that keeps `byObject`), so the frame
// is run here as glyphs.js runs one: Hold Person's steps, the glyph's object and DC, on an effect of the inscriber's.
test("T343 (2): a glyph-stored Hold Person's repeated save is sent its DC as the first save was", () => {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  placed(s); dark(s);
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Scribe" }, DM));
  const scribe = Object.values(s.entities).find((e) => e.name === "Scribe");
  Object.assign(s.entities.wizard, { owner: "pat", ownerName: "Pat", saveBonus: { wis: -100 } });
  ok(apply(s, { type: "startEncounter", center: { q: 1, r: 0 }, radius: 8 }, DM));
  assert.equal(classify(s, scribe.id), "hidden");
  const fx = startEffect(s, { name: "Hold Person", spell: "hold-person", source: scribe.id, conc: false, duration: "1 minute" });
  const ev = [];
  begin(s, { steps: structuredClone(SPELLS["hold-person"].def.effects), actor: scribe.id, targets: ["wizard"], src: { name: "Hold Person", object: "gl1", dc: 15, range: 1000, magic: true, spell: "hold-person", fx: fx.id } });
  run(s, ev, KIT);
  const first = ev.find((e) => e.type === "save" && e.id === "wizard");
  assert.ok(first && !("by" in first), "the first save names no creature");
  const p = fx.parts.find((x) => x.cond === "paralyzed");
  assert.equal(p.dcBy, null, "the part keeps that its DC is the glyph's");
  assert.equal(partOf(view(s, PAT).effects.find((x) => x.id === fx.id), "paralyzed").dc, 15, "the part's DC is sent");
  turnOf(s, "wizard");
  const r = ok(apply(s, { type: "endTurn", actor: "wizard" }, DM));
  const again = r.events.find((e) => e.type === "save" && e.id === "wizard" && e.abil === "wis");
  assert.ok(again, "the repeat was rolled");
  assert.ok(!("by" in again), "it names no creature, as the first did");
  assert.equal(viewEvents(r.events, s, PAT).find((e) => e.type === "save" && e.id === "wizard").dc, 15, "and is sent its DC");
});
