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
// T366 (3): a spell whose save step's DC its entry fixes (14, as Contact Other Plane's 15), aimed at a creature, and one that lays a zone whose step's DC is fixed (it goes off on a creature that enters it).
const CALL = { id: "hb-dcowner-call", name: "Fixed Call", source: "homebrew:dcowner", level: 2, school: "enchantment", classes: ["wizard"], time: "action", range: 60, components: ["v", "s"],
  duration: "instant", concentration: false, ritual: false, target: { creature: { count: 1 } },
  effects: [{ save: "int", dc: 14, onFail: [{ damage: "1d4", type: "psychic" }] }], tier: "auto", checked: false, text: "A call of fixed strength." };
const MIRE = { id: "hb-dcowner-mire", name: "Fixed Mire", source: "homebrew:dcowner", level: 2, school: "conjuration", classes: ["wizard"], time: "action", range: 60, components: ["v", "s"],
  duration: "1 minute", concentration: false, ritual: false, target: { area: { shape: "sphere", size: 5 } }, zone: { on: ["enter"] },
  effects: [{ save: "wis", dc: 14, onFail: [{ damage: "1d4", type: "psychic" }] }], tier: "auto", checked: false, text: "A mire of fixed strength that troubles whoever walks into it." };
// T366 (4): a zone whose step lays a condition ended by a save at a DC its entry fixes (13); the zone goes off on a creature that walks in (the zone's frame, which names no spell).
const BOG = { id: "hb-dcowner-bog", name: "Fixed Bog", source: "homebrew:dcowner", level: 2, school: "conjuration", classes: ["wizard"], time: "action", range: 60, components: ["v", "s"],
  duration: "1 minute", concentration: false, ritual: false, target: { area: { shape: "sphere", size: 5 } }, zone: { on: ["enter"] },
  effects: [{ save: "wis", onFail: [{ condition: "restrained", ends: { on: "save", save: "str", at: "turnEnd", dc: 13 } }] }], tier: "auto", checked: false, text: "A bog that holds whoever walks into it, as strongly whoever laid it." };
const DC_PACK = { format: "hextable-pack", v: 1, pack: { id: "dcowner", name: "DC owner", version: 1, license: "CC0, by the author", attribution: "Written for a test." }, spells: [SNARE, CALL, MIRE, BOG] };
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

// ---- T366 (3): the first save of a step whose DC its spell's data fixes (effects.js `saveBy`) ----
// In a fight, at its turn, a caster (Intelligence 20) on a dark level the party does not see (`hidden`) or in the open; Pat's wizard fails every save.
function lurker(hidden) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  placed(s);
  if (hidden) dark(s);
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Mage" }, DM));
  const mage = Object.values(s.entities).find((e) => e.name === "Mage");
  Object.assign(mage, { spells: [SNARE.id, CALL.id, MIRE.id, BOG.id], level: 17, castAbil: "int", slots: { 2: 4 }, slotsMax: { 2: 4 }, abil: { ...mage.abil, int: 20 }, hp: 500, maxHp: 500 });
  Object.assign(s.entities.wizard, { owner: "pat", ownerName: "Pat", hp: 500, maxHp: 500, saveBonus: { wis: -100, int: -100, str: -100, con: -100 } });
  ok(apply(s, { type: "startEncounter", center: { q: 1, r: 0 }, radius: 8 }, DM));
  turnOf(s, mage.id);
  assert.equal(classify(s, mage.id), hidden ? "hidden" : "seen");
  return { s, mage };
}
const saveOf = (events, abil) => events.find((e) => e.type === "save" && e.id === "wizard" && e.abil === abil);

test("T366 (3): a spell's save at a DC its data fixes names its caster and is marked as no creature's; a player is sent the DC, and never the caster or the mark", () => {
  for (const hidden of [true, false]) {
    const { s, mage } = lurker(hidden);
    const r = withPack(() => ok(apply(s, { type: "cast", actor: mage.id, spell: CALL.id, target: "wizard", slot: 2 }, DM)));
    const sv = saveOf(r.events, "int");
    assert.ok(sv, "the save was made");
    assert.equal(sv.dc, 14);
    assert.equal(sv.by, mage.id, "the DM is told who made the wizard save");
    assert.equal(sv.dcBy, null, "the DC is no creature's");
    const sent = saveOf(viewEvents(r.events, s, PAT), "int");
    assert.equal(sent.dc, 14, "the fixed DC is sent");
    assert.ok(!("dcBy" in sent), "the mark is the DM's");
    if (hidden) assert.ok(!("by" in sent), "a caster the party does not know of is not named");
    else assert.equal(sent.by, mage.id, "a caster it knows of is, as before");
  }
});

test("T366 (3): a save at the caster's own DC is not marked, and a hidden caster's is still withheld", () => {
  const { s, mage } = lurker(true);
  const r = withPack(() => ok(apply(s, { type: "cast", actor: mage.id, spell: SNARE.id, target: "wizard", slot: 2 }, DM)));
  const sv = saveOf(r.events, "wis");
  assert.equal(sv.dc, 15, "the caster's spell save DC (8, +2, its Intelligence)");
  assert.ok(!("dcBy" in sv));
  const sent = saveOf(viewEvents(r.events, s, PAT), "wis");
  assert.ok(!("dc" in sent) && !("by" in sent), JSON.stringify(sent));
});

test("T366 (3): a zone's step at a DC its spell fixes, gone off on a creature that walks in, is sent its DC with its caster hidden alive or dead (gone, it runs no step)", () => {
  for (const state of ["alive", "dead", "gone"]) {
    const { s, mage } = lurker(true);
    withPack(() => ok(apply(s, { type: "cast", actor: mage.id, spell: MIRE.id, hex: { q: -4, r: 0 }, slot: 2 }, DM)));
    assert.ok(s.effects.some((x) => x.spell === MIRE.id && x.zone), "the zone is laid");
    ok(apply(s, { type: "endTurn", actor: mage.id }, DM));
    if (state === "dead") Object.assign(s.entities[mage.id], { hp: 0, dead: true });
    if (state === "gone") delete s.entities[mage.id];
    turnOf(s, "wizard");
    const r = withPack(() => ok(apply(s, { type: "move", actor: "wizard", to: { q: -4, r: 0 } }, PAT)));
    const sv = saveOf(r.events, "wis");
    // A zone whose caster is gone from the game runs no step (its frame has no actor: effects.js `run`), and says nothing of it (DEBT T368): no save to send.
    if (state === "gone") { assert.ok(r.events.some((e) => e.type === "zone") && !sv, JSON.stringify(r.events.map((e) => e.type))); continue; }
    assert.ok(sv, `the zone went off on the wizard (${state})`);
    assert.equal(sv.dc, 14);
    assert.equal(sv.dcBy, null, "a zone's frame is its spell's: the DC is no creature's");
    const sent = saveOf(viewEvents(r.events, s, PAT), "wis");
    assert.equal(sent.dc, 14, `the fixed DC is sent (${state})`);
    assert.ok(!("by" in sent) && !("dcBy" in sent), JSON.stringify(sent));
  }
});

test("T366 (3): a creature's action and a feature's frame keep their save's DC their own: not marked", () => {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const step = { save: "con", dc: 12, onFail: [{ damage: "1d4", type: "poison" }] };
  for (const src of [{ name: "Sting", action: "sting" }, { name: "Presence" }]) {
    const ev = [];
    begin(s, { steps: [structuredClone(step)], actor: "wizard", targets: ["fighter"], src });
    run(s, ev, KIT);
    const sv = ev.find((e) => e.type === "save" && e.id === "fighter");
    assert.ok(sv && sv.dc === 12 && sv.by === "wizard", JSON.stringify(sv));
    assert.ok(!("dcBy" in sv), `${src.name}: the DC is its creature's`);
  }
});

// ---- T366 (4): a fixed `ends.dc` in a part laid by a zone's frame or a feature's frame (engine/rolls.js `ending`) ----
test("T366 (4): a part a spell's zone lays as a creature walks in, with a fixed `ends.dc`, is marked as no creature's; its DC and its repeat's are sent with the caster hidden", () => {
  const { s, mage } = lurker(true);
  withPack(() => ok(apply(s, { type: "cast", actor: mage.id, spell: BOG.id, hex: { q: -4, r: 0 }, slot: 2 }, DM)));
  ok(apply(s, { type: "endTurn", actor: mage.id }, DM));
  turnOf(s, "wizard");
  withPack(() => ok(apply(s, { type: "move", actor: "wizard", to: { q: -4, r: 0 } }, PAT)));
  const fx = s.effects.find((x) => x.spell === BOG.id), p = fx.parts.find((x) => x.target === "wizard" && x.cond === "restrained");
  assert.ok(p, "the bog holds the wizard");
  assert.equal(p.dc, 13);
  assert.equal(p.dcBy, null, "laid by the zone's frame: the fixed DC is no creature's");
  const mine = withPack(() => view(s, PAT)).effects.find((x) => x.spell === BOG.id);
  assert.ok(mine, "the effect on Pat's wizard is sent (under an id of its own: the caster is not known)");
  const sent = partOf(mine, "restrained");
  assert.equal(sent.dc, 13, "the part's DC is sent");
  assert.ok(!("dcBy" in sent));
  const r = withPack(() => ok(apply(s, { type: "endTurn", actor: "wizard" }, DM)));
  const again = saveOf(r.events, "str");
  assert.ok(again && !("by" in again), "the repeat names no creature");
  assert.equal(saveOf(viewEvents(r.events, s, PAT), "str").dc, 13, "and is sent its DC");
});

test("T366 (4): a fixed `ends.dc` laid by a feature's frame, or by the zone of a feature's effect, is marked; a creature's action's and a frame of nothing known are not", () => {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const step = { condition: "frightened", ends: { on: "save", save: "wis", at: "turnEnd", dc: 12 } };
  const lay = (src, extra = {}) => {
    const fx = startEffect(s, { name: src.name, spell: null, source: "wizard", conc: false, duration: "1 minute" });
    Object.assign(fx, extra);
    begin(s, { steps: [structuredClone(step)], actor: "wizard", targets: ["fighter"], src: { ...src, fx: fx.id } });
    run(s, [], KIT);
    const p = fx.parts.find((x) => x.cond === "frightened");
    delete s.entities.fighter.cond.frightened;
    return p;
  };
  assert.equal(lay({ name: "Dread", feature: "dread" }).dcBy, null, "a feature's frame (engine/features.js `src.feature`)");
  assert.equal(lay({ name: "Dread Aura" }, { feature: "dread-aura" }).dcBy, null, "a zone's frame of a feature's effect");
  assert.equal(lay({ name: "Bog" }, { spell: BOG.id }).dcBy, null, "a zone's frame of a spell's effect");
  assert.ok(!("dcBy" in lay({ name: "Glare", action: "glare" }, { feature: "glare" })), "a creature's action: its block's number");
  assert.ok(!("dcBy" in lay({ name: "Glare" })), "a frame that says neither: its effect's caster's");
});
