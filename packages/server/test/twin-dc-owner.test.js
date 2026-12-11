// #1631 (DEBT T344 (1)): whose number a part's DC is. A creature the party does not know of casts a homebrew snare on Pat's wizard: one part of its lasting effect repeats a save at a DC its entry fixes (13, no
// creature's), the other at the caster's own spell save DC. The two worlds differ in the caster only: in the hidden one its Intelligence is 20, in the plain one 8 (the same name, place and spell), so its DC differs.
// Every player must be sent the same bytes (the caster's DC is left out of the part and of its repeated save in both), and the fixed DC must be sent: of the part in the state and with its repeated save. Before
// #1631 `view-zones.js` dropped every DC of a hidden caster's effect, the fixed one too, and its repeat named the caster (the twin passed; the check of the fixed DC did not).
import assert from "node:assert/strict";
import { test } from "node:test";
import { current } from "../../rules/src/engine.js";
import { unknown } from "../../rules/src/vision.js";
import { playerView } from "../../rules/src/view.js";
import { twin } from "./twin.js";
import { CONTENT } from "../../rules/src/content/index.js";

const SNARE = { id: "hb-dcowner-snare", name: "Twin Snare", source: "homebrew:dcowner", level: 2, school: "enchantment", classes: ["wizard"], time: "action", range: 60, components: ["v", "s"],
  duration: "1 minute", concentration: false, ritual: false, target: { creature: { count: 1 } },
  effects: [{ save: "wis", onFail: [{ condition: "restrained", ends: { on: "save", save: "str", at: "turnEnd", dc: 13 } }, { condition: "poisoned", ends: { on: "save", save: "con", at: "turnEnd" } }] }],
  tier: "auto", checked: false, text: "Two snares: one of fixed strength, one as strong as its caster." };
const PACK = { format: "hextable-pack", v: 1, pack: { id: "dcowner", name: "DC owner", version: 1, license: "CC0, by the author", attribution: "Written for a test." }, spells: [SNARE] };

const ghostOf = (w) => Object.values(w.state.entities).find((e) => e.name === "Ghost");
const turnOf = (w, id) => { for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id); };
const snareOf = (effects) => effects.find((x) => x.spell === SNARE.id);
const part = (fx, cond) => fx.parts.find((p) => p.target === "wizard" && p.cond === cond);

test("a hidden caster's effect with a fixed-DC part and a caster-DC part on a party creature: the fixed DC is sent, the caster's is not, the same bytes whoever the caster is", () => {
  const seen = { cast: 0 };
  const caster = (int) => (w) => {
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost" });
    const g = ghostOf(w);
    Object.assign(g, { spells: [SNARE.id], level: 17, castAbil: "int", slots: { 2: 2 }, slotsMax: { 2: 2 }, abil: { ...g.abil, int }, hp: 500, maxHp: 500 });
  };
  const res = twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.say("dm", { t: "pack", op: "add", pack: PACK });
      assert.equal(w.last("dm", "error"), undefined);
      w.must({ type: "setting", key: "autoEngage", value: false });
      w.must({ type: "setting", key: "sight", value: "light" }); s.map.levels[0].light = "dark";
      for (const [id, q, r] of [["wizard", -2, 0], ["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -8, 2]]) { w.must({ type: "place", actor: id, to: { q, r } }); Object.assign(s.entities[id], { owner: w.ids.Pat, ownerName: "Pat" }); }
      Object.assign(s.entities.wizard, { hp: 500, maxHp: 500, saveBonus: { wis: -100, str: -100, con: -100 } });
    },
    steps: [
      { by: "dm", act: { type: "startEncounter", center: { q: 1, r: 0 }, radius: 8 } },
      (w) => turnOf(w, ghostOf(w).id),
      { by: "dm", act: (w) => ({ type: "cast", actor: ghostOf(w).id, spell: SNARE.id, target: "wizard", slot: 2 }) },
      (w) => {
        const s = w.state, fx = snareOf(s.effects);
        assert.ok(unknown(s, ghostOf(w)), "the party does not know of the caster");
        assert.ok(fx && part(fx, "restrained") && part(fx, "poisoned"), "both parts are on the wizard");
        assert.equal(part(fx, "restrained").dc, 13);
        assert.equal(part(fx, "poisoned").dc, ghostOf(w).abil.int >= 20 ? 15 : 9, "the caster's own spell save DC (8, +2, its Intelligence), which differs between the worlds");
        const sent = snareOf(playerView(s, { role: "player", userId: w.ids.Pat }).effects);
        assert.equal(part(sent, "restrained").dc, 13, "the fixed DC is sent");
        assert.equal(part(sent, "restrained").ends.dc, 13);
        assert.ok(!("dc" in part(sent, "poisoned")) && !("dc" in part(sent, "poisoned").ends), "the caster's is not");
        assert.ok(!("dcBy" in part(sent, "restrained")), "nor the mark");
        seen.cast++;
      },
      (w) => turnOf(w, "wizard"),
      { by: "dm", act: { type: "endTurn", actor: "wizard" } },
    ],
  }, { hide: caster(20), plain: caster(8), at: 0 });
  assert.equal(seen.cast, 2, "the cast went in both worlds");
  // The repeated saves at the wizard's turn's end: the fixed one is sent with its DC, the caster's without.
  const repeats = (raw) => raw.flatMap((m) => m.events ?? []).filter((e) => e.type === "save" && e.id === "wizard" && (e.abil === "str" || e.abil === "con"));
  const dm = repeats(res.hidden.raw.dm), pat = repeats(res.hidden.raw.Pat);
  assert.equal(dm.length, 2, "both repeats were rolled");
  assert.equal(pat.length, 2, "Pat is told of both");
  assert.equal(pat.find((e) => e.abil === "str").dc, 13, "the fixed DC is sent with its repeat");
  assert.ok(!("by" in pat.find((e) => e.abil === "str")));
  assert.ok(!("dc" in pat.find((e) => e.abil === "con")) && !("by" in pat.find((e) => e.abil === "con")), "the caster's is not");
});

// #1637 (DEBT T366 (3)): the first save of a step whose DC its spell's data fixes. A creature the party does not know of lays a homebrew mire on Pat's wizard: a zone whose step is a Wisdom save at DC 14, fixed in
// its entry, which goes off as it is laid (the spell's own frame) and again at the end of the wizard's turn (the zone's frame, zones.js `fire`, which names no spell, only the effect). The caster is then alive,
// dead or gone (removed from the game) before the wizard's turn ends. The two worlds differ in the caster: its Intelligence is 20 in the hidden one and 8 in the plain one (its own spell save DC 15 or 9), in
// the same state. Every player must be sent the same bytes, and the fixed DC must be sent with each save, with no caster and no mark. Before #1637 the save named the hidden caster (effects.js `byOf`), so
// `view-events.js` left the fixed DC out (the twin passed; the check that the DC is sent did not). A zone whose caster is gone goes off at the numbers it kept (#1642, DEBT T368): the gone case has both saves.
const MIRE = { id: "hb-dcowner-mire", name: "Fixed Mire", source: "homebrew:dcowner", level: 2, school: "conjuration", classes: ["wizard"], time: "action", range: 60, components: ["v", "s"],
  duration: "1 minute", concentration: false, ritual: false, target: { area: { shape: "sphere", size: 5 } }, zone: { on: ["turnEnd"], atCast: true },
  effects: [{ save: "wis", dc: 14, onFail: [{ damage: "1d4", type: "psychic" }] }], tier: "auto", checked: false, text: "A mire of fixed strength that troubles whoever stays in it." };
// A homebrew block for the caster (review of #1637): its saves name it as their `src` (homebrew.js `srcOf`), and a fixed DC must still be sent to every player, as an SRD caster's is.
const HB_GHOST = { ...structuredClone(CONTENT.monsters["goblin-warrior"]), id: "hb-dcowner-ghost", name: "Fen Ghost", source: "homebrew:dcowner", checked: false, text: "A goblin's shape that haunts a fen." };
// A zone with no DC of its own: its saves are at its caster's spell save DC (#1642: kept in the zone, and still the caster's number once the caster is gone).
const GREASE = { ...MIRE, id: "hb-dcowner-grease", name: "Own Grease", effects: [{ save: "wis", onFail: [{ damage: "1d4", type: "psychic" }] }], text: "A mire as strong as whoever laid it." };
const GREASE_PACK = { ...PACK, spells: [GREASE], monsters: [HB_GHOST] };
const MIRE_PACK = { ...PACK, spells: [MIRE], monsters: [HB_GHOST] };

// `by`: what the worlds differ in. "int": the caster's Intelligence (20 or 8). "homebrew": its block, the pack's homebrew ghost in the hidden world and the SRD goblin warrior in the plain one, both Intelligence 20.
const mired = (state, by = "int") => {
  const seen = { cast: 0, end: 0 };
  const caster = (int, monster = "goblin-warrior") => (w) => {
    w.must({ type: "spawn", monster, at: { q: 5, r: 0 }, name: "Ghost" });
    const g = ghostOf(w);
    if (monster !== "goblin-warrior") assert.equal(g.tpl, monster, "the homebrew block");
    Object.assign(g, { spells: [MIRE.id], level: 17, castAbil: "int", slots: { 2: 2 }, slotsMax: { 2: 2 }, abil: { ...g.abil, int }, hp: 500, maxHp: 500 });
  };
  const res = twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.say("dm", { t: "pack", op: "add", pack: MIRE_PACK });
      assert.equal(w.last("dm", "error"), undefined);
      w.must({ type: "setting", key: "autoEngage", value: false });
      w.must({ type: "setting", key: "sight", value: "light" }); s.map.levels[0].light = "dark";
      for (const [id, q, r] of [["wizard", -2, 0], ["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -8, 2]]) { w.must({ type: "place", actor: id, to: { q, r } }); Object.assign(s.entities[id], { owner: w.ids.Pat, ownerName: "Pat" }); }
      Object.assign(s.entities.wizard, { hp: 500, maxHp: 500, saveBonus: { wis: -100 } });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -6, r: 4 }, name: "Bystander" });      // a foe in both worlds, so that the fight goes on whatever becomes of the caster
    },
    steps: [
      { by: "dm", act: { type: "startEncounter", center: { q: 1, r: 0 }, radius: 8 } },
      (w) => turnOf(w, ghostOf(w).id),
      { by: "dm", act: (w) => ({ type: "cast", actor: ghostOf(w).id, spell: MIRE.id, hex: { q: -2, r: 0 }, slot: 2 }) },
      (w) => {
        const s = w.state;
        assert.ok(unknown(s, ghostOf(w)), "the party does not know of the caster");
        assert.ok(s.effects.some((x) => x.spell === MIRE.id && x.zone), "the mire is laid");
        seen.cast++;
      },
      { by: "dm", act: (w) => ({ type: "endTurn", actor: ghostOf(w).id }) },
      (w) => {
        const g = ghostOf(w);
        if (state === "dead") Object.assign(g, { hp: 0, dead: true });
        if (state === "gone") delete w.state.entities[g.id];
      },
      (w) => turnOf(w, "wizard"),
      { by: "dm", act: { type: "endTurn", actor: "wizard" } },
      (w) => { assert.ok(w.state.encounter, "the fight goes on"); seen.end++; },
    ],
  }, by === "homebrew" ? { hide: caster(20, HB_GHOST.id), plain: caster(20), at: 0 } : { hide: caster(20), plain: caster(8), at: 0 });
  assert.equal(seen.cast, 2, "the cast went in both worlds");
  assert.equal(seen.end, 2);
  const saves = (raw) => raw.flatMap((m) => m.events ?? []).filter((e) => e.type === "save" && e.id === "wizard" && e.abil === "wis");
  const dm = saves(res.hidden.raw.dm), pat = saves(res.hidden.raw.Pat), n = 2;
  assert.equal(dm.length, n, `the mire's saves were made (${state}): as it was laid, and at the end of the wizard's turn`);
  assert.ok(dm.every((e) => e.dc === 14 && e.dcBy === null), "the DM is told the DC is no creature's");
  assert.ok(dm[0].by !== undefined, "and who made the wizard save");
  assert.equal(pat.length, n, "Pat is told of each");
  assert.ok(pat.every((e) => e.dc === 14), `the fixed DC is sent with each save (${state})`);
  assert.ok(pat.every((e) => !("by" in e) && !("dcBy" in e)), "with no caster and no mark");
};
const grassed = (state) => {
  const seen = { cast: 0, end: 0 };
  const caster = (int) => (w) => {
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost" });
    const g = ghostOf(w);
    Object.assign(g, { spells: [GREASE.id], level: 17, castAbil: "int", slots: { 2: 2 }, slotsMax: { 2: 2 }, abil: { ...g.abil, int }, hp: 500, maxHp: 500 });
  };
  const res = twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.say("dm", { t: "pack", op: "add", pack: GREASE_PACK });
      assert.equal(w.last("dm", "error"), undefined);
      w.must({ type: "setting", key: "autoEngage", value: false });
      w.must({ type: "setting", key: "sight", value: "light" }); s.map.levels[0].light = "dark";
      for (const [id, q, r] of [["wizard", -2, 0], ["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -8, 2]]) { w.must({ type: "place", actor: id, to: { q, r } }); Object.assign(s.entities[id], { owner: w.ids.Pat, ownerName: "Pat" }); }
      Object.assign(s.entities.wizard, { hp: 500, maxHp: 500, saveBonus: { wis: -100 } });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -6, r: 4 }, name: "Bystander" });      // a foe in both worlds, so that the fight goes on whatever becomes of the caster
    },
    steps: [
      { by: "dm", act: { type: "startEncounter", center: { q: 1, r: 0 }, radius: 8 } },
      (w) => turnOf(w, ghostOf(w).id),
      { by: "dm", act: (w) => ({ type: "cast", actor: ghostOf(w).id, spell: GREASE.id, hex: { q: -2, r: 0 }, slot: 2 }) },
      (w) => {
        const s = w.state;
        assert.ok(unknown(s, ghostOf(w)), "the party does not know of the caster");
        assert.ok(s.effects.some((x) => x.spell === GREASE.id && x.zone), "the mire is laid");
        seen.cast++;
      },
      { by: "dm", act: (w) => ({ type: "endTurn", actor: ghostOf(w).id }) },
      (w) => {
        const g = ghostOf(w);
        if (state === "dead") Object.assign(g, { hp: 0, dead: true });
        if (state === "gone") delete w.state.entities[g.id];
      },
      (w) => turnOf(w, "wizard"),
      { by: "dm", act: { type: "endTurn", actor: "wizard" } },
      (w) => { assert.ok(w.state.encounter, "the fight goes on"); seen.end++; },
    ],
  }, { hide: caster(20), plain: caster(8), at: 0 });
  assert.equal(seen.cast, 2, "the cast went in both worlds");
  assert.equal(seen.end, 2);
  const saves = (raw) => raw.flatMap((m) => m.events ?? []).filter((e) => e.type === "save" && e.id === "wizard" && e.abil === "wis");
  const dm = saves(res.hidden.raw.dm), pat = saves(res.hidden.raw.Pat);
  assert.equal(dm.length, 2, `the grease's saves were made (${state}): as it was laid, and at the end of the wizard's turn`);
  assert.ok(dm.every((e) => typeof e.dc === "number" && e.dc !== 14 && e.dcBy === undefined), "the DC is the caster's own, not marked");
  assert.ok(dm.every((e) => e.by !== undefined), `each save names whose DC it is, the caster gone or not (${state})`);
  assert.equal(pat.length, 2, "Pat is told of each");
  assert.ok(pat.every((e) => !("dc" in e) && !("by" in e) && !("dcBy" in e)), `a hidden or gone caster's own DC is sent to no player (${state})`);
};
test("a hidden caster's zone at the caster's own DC: its saves are sent no DC and no caster with the caster alive, dead or gone, the same bytes whoever the caster is", () => {
  for (const state of ["alive", "dead", "gone"]) grassed(state);
});

test("a hidden caster's zone at a DC its spell fixes: its saves are sent the DC with the caster alive, dead or gone, the same bytes whoever the caster is", () => {
  for (const state of ["alive", "dead", "gone"]) mired(state);
});

// #1637 (DEBT T366 (4)): a fixed `ends.dc` in a part a zone's frame lays. A creature the party does not know of lays a homebrew bog round Pat's wizard; it goes off at the start of the wizard's turn (the zone's frame,
// which names no spell) with a Wisdom save at DC 14 fixed in its entry, and a failure lays the Restrained, ended by a Strength save at DC 13, also fixed (`ends.dc`). The caster is then alive, dead or gone (removed
// from the game) before the wizard's turn ends and the Strength save is repeated. The worlds differ in the caster's Intelligence (20 or 8), in the same state. Every player must be sent the same bytes, and the
// fixed DC must be sent: of the part in the state and with its repeat, with no caster and no mark. Before #1637 `engine/rolls.js` `ending` marked such a part only in a frame that names its spell, so the repeat named
// the hidden caster and its DC was withheld (the twin passed; the check that the DC is sent did not).
const BOG = { id: "hb-dcowner-bog", name: "Fixed Bog", source: "homebrew:dcowner", level: 2, school: "conjuration", classes: ["wizard"], time: "action", range: 60, components: ["v", "s"],
  duration: "1 minute", concentration: false, ritual: false, target: { area: { shape: "sphere", size: 5 } }, zone: { on: ["turnStart"] },
  effects: [{ save: "wis", dc: 14, onFail: [{ condition: "restrained", ends: { on: "save", save: "str", at: "turnEnd", dc: 13 } }] }], tier: "auto", checked: false, text: "A bog that holds whoever starts a turn in it." };
const BOG_PACK = { ...PACK, spells: [BOG], monsters: [HB_GHOST] };

// `by`: what the worlds differ in. "int": the caster's Intelligence (20 or 8). "homebrew": its block, the pack's homebrew ghost in the hidden world and the SRD goblin warrior in the plain one, both Intelligence 20.
const bogged = (state, by = "int") => {
  const seen = { held: 0, end: 0 };
  const caster = (int, monster = "goblin-warrior") => (w) => {
    w.must({ type: "spawn", monster, at: { q: 5, r: 0 }, name: "Ghost" });
    const g = ghostOf(w);
    if (monster !== "goblin-warrior") assert.equal(g.tpl, monster, "the homebrew block");
    Object.assign(g, { spells: [BOG.id], level: 17, castAbil: "int", slots: { 2: 2 }, slotsMax: { 2: 2 }, abil: { ...g.abil, int }, hp: 500, maxHp: 500 });
  };
  const res = twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.say("dm", { t: "pack", op: "add", pack: BOG_PACK });
      assert.equal(w.last("dm", "error"), undefined);
      w.must({ type: "setting", key: "autoEngage", value: false });
      w.must({ type: "setting", key: "sight", value: "light" }); s.map.levels[0].light = "dark";
      for (const [id, q, r] of [["wizard", -2, 0], ["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -8, 2]]) { w.must({ type: "place", actor: id, to: { q, r } }); Object.assign(s.entities[id], { owner: w.ids.Pat, ownerName: "Pat" }); }
      Object.assign(s.entities.wizard, { hp: 500, maxHp: 500, saveBonus: { wis: -100, str: -100 } });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -6, r: 4 }, name: "Bystander" });      // a foe in both worlds, so that the fight goes on whatever becomes of the caster
    },
    steps: [
      { by: "dm", act: { type: "startEncounter", center: { q: 1, r: 0 }, radius: 8 } },
      (w) => turnOf(w, ghostOf(w).id),
      { by: "dm", act: (w) => ({ type: "cast", actor: ghostOf(w).id, spell: BOG.id, hex: { q: -2, r: 0 }, slot: 2 }) },
      { by: "dm", act: (w) => ({ type: "endTurn", actor: ghostOf(w).id }) },
      (w) => turnOf(w, "wizard"),
      (w) => {                                                   // the bog went off as the wizard's turn began: the part is the zone frame's, and the party does not know of its caster
        const s = w.state, fx = s.effects.find((x) => x.spell === BOG.id), p = fx?.parts.find((x) => x.target === "wizard" && x.cond === "restrained");
        assert.ok(unknown(s, ghostOf(w)), "the party does not know of the caster");
        assert.ok(p && p.dc === 13, "the bog holds the wizard, at its fixed DC");
        const sent = playerView(s, { role: "player", userId: w.ids.Pat }).effects.find((x) => x.spell === BOG.id);
        const q = sent?.parts.find((x) => x.target === "wizard" && x.cond === "restrained");
        assert.ok(q && q.dc === 13 && q.ends.dc === 13, "the part's fixed DC is sent");
        assert.ok(!("dcBy" in q), "never the mark");
        seen.held++;
        const g = ghostOf(w);
        if (state === "dead") Object.assign(g, { hp: 0, dead: true });
        if (state === "gone") delete s.entities[g.id];
      },
      { by: "dm", act: { type: "endTurn", actor: "wizard" } },
      (w) => { assert.ok(w.state.encounter, "the fight goes on"); seen.end++; },
    ],
  }, by === "homebrew" ? { hide: caster(20, HB_GHOST.id), plain: caster(20), at: 0 } : { hide: caster(20), plain: caster(8), at: 0 });
  assert.equal(seen.held, 2, "the bog held the wizard in both worlds");
  assert.equal(seen.end, 2);
  const repeats = (raw) => raw.flatMap((m) => m.events ?? []).filter((e) => e.type === "save" && e.id === "wizard" && e.abil === "str");
  const dm = repeats(res.hidden.raw.dm), pat = repeats(res.hidden.raw.Pat);
  assert.equal(dm.length, 1, `the Strength save was repeated (${state})`);
  assert.ok(!("by" in dm[0]), "it names no creature: the DC is the bog's");
  assert.equal(pat.length, 1, "Pat is told of it");
  assert.equal(pat[0].dc, 13, `the fixed DC is sent with the repeat (${state})`);
  assert.ok(!("by" in pat[0]) && !("dcBy" in pat[0]));
};
test("a hidden caster's zone lays a part with a fixed `ends.dc`: its DC and its repeat's are sent with the caster alive, dead or gone, the same bytes whoever the caster is", () => {
  for (const state of ["alive", "dead", "gone"]) bogged(state);
});

// Review of #1637: a hidden caster with a homebrew block names itself on its saves (`src`), which a player who does not run it is not told the DC of; a fixed DC is no number of its block and is sent all the same.
test("a hidden homebrew caster's fixed DC is sent as an SRD caster's is, its first save and its zone part's repeat, alive, dead or gone", () => {
  for (const state of ["alive", "dead", "gone"]) { mired(state, "homebrew"); bogged(state, "homebrew"); }
});

// #1644 (DEBT T369 (1)): the side a zone keeps for its caster. A creature the party does not know of lays a homebrew mire that works only on its caster's enemies (`when: target.enemy`) on Pat's wizard; the caster is then
// alive, dead or gone before the wizard's turn ends, and a gone caster is judged by the side the zone kept (`zone.src.casterSide`, rules/src/zones.js). The two worlds differ in that side alone: "foe" in the hidden world, "other" in
// the plain one (the same name, place and spell; both are the wizard's enemies, so the zone does the same in both). Every player must be sent the same bytes: the kept side is in `zone.src`, which view-fields.js withholds.
// The test fails if `src` is sent (ZONE_FIELDS), as the leak it guards would show in the zone's record of both worlds.
const SIDEMIRE = { ...MIRE, id: "hb-dcowner-sidemire", name: "Sided Mire", effects: [{ save: "wis", dc: 14, when: ["target.enemy"], onFail: [{ damage: "1d4", type: "psychic" }] }], text: "A mire that troubles only the enemies of whoever laid it." };
const SIDEMIRE_PACK = { ...PACK, spells: [SIDEMIRE], monsters: [HB_GHOST] };
const sided = (state) => {
  const seen = { cast: 0, end: 0, kept: [] };
  const caster = (side) => (w) => {
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost" });
    const g = ghostOf(w);
    Object.assign(g, { side, spells: [SIDEMIRE.id], level: 17, castAbil: "int", slots: { 2: 2 }, slotsMax: { 2: 2 }, hp: 500, maxHp: 500 });
  };
  const res = twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.say("dm", { t: "pack", op: "add", pack: SIDEMIRE_PACK });
      assert.equal(w.last("dm", "error"), undefined);
      w.must({ type: "setting", key: "autoEngage", value: false });
      w.must({ type: "setting", key: "sight", value: "light" }); s.map.levels[0].light = "dark";
      for (const [id, q, r] of [["wizard", -2, 0], ["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -8, 2]]) { w.must({ type: "place", actor: id, to: { q, r } }); Object.assign(s.entities[id], { owner: w.ids.Pat, ownerName: "Pat" }); }
      Object.assign(s.entities.wizard, { hp: 500, maxHp: 500, saveBonus: { wis: -100 } });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -6, r: 4 }, name: "Bystander" });      // a foe in both worlds, so that the fight goes on whatever becomes of the caster
    },
    steps: [
      { by: "dm", act: { type: "startEncounter", center: { q: 1, r: 0 }, radius: 8 } },
      (w) => turnOf(w, ghostOf(w).id),
      { by: "dm", act: (w) => ({ type: "cast", actor: ghostOf(w).id, spell: SIDEMIRE.id, hex: { q: -2, r: 0 }, slot: 2 }) },
      (w) => {
        const s = w.state, fx = s.effects.find((x) => x.spell === SIDEMIRE.id && x.zone);
        assert.ok(unknown(s, ghostOf(w)), "the party does not know of the caster");
        assert.ok(fx, "the mire is laid");
        seen.kept.push(fx.zone.src.casterSide);
        seen.cast++;
      },
      { by: "dm", act: (w) => ({ type: "endTurn", actor: ghostOf(w).id }) },
      (w) => {
        const g = ghostOf(w);
        if (state === "dead") Object.assign(g, { hp: 0, dead: true });
        if (state === "gone") delete w.state.entities[g.id];
      },
      (w) => turnOf(w, "wizard"),
      { by: "dm", act: { type: "endTurn", actor: "wizard" } },
      (w) => { assert.ok(w.state.encounter, "the fight goes on"); seen.end++; },
    ],
  }, { hide: caster("foe"), plain: caster("other"), at: 0 });
  assert.equal(seen.cast, 2, "the cast went in both worlds");
  assert.equal(seen.end, 2);
  assert.deepEqual(seen.kept.sort(), ["foe", "other"], "the two worlds kept different sides: the thing the twin varies");
  const saves = (raw) => raw.flatMap((m) => m.events ?? []).filter((e) => e.type === "save" && e.id === "wizard" && e.abil === "wis");
  const dm = saves(res.hidden.raw.dm), pat = saves(res.hidden.raw.Pat);
  assert.equal(dm.length, 2, `the mire's saves were made (${state}): as it was laid, and at the end of the wizard's turn, the second judged by the side the zone kept when the caster is gone`);
  assert.equal(pat.length, 2, "Pat is told of each");
  assert.ok(pat.every((e) => e.dc === 14 && !("by" in e)), `with the fixed DC and no caster (${state})`);
  const sent = JSON.stringify(res.hidden.raw.Pat);
  assert.ok(!sent.includes("casterSide"), "the kept side is sent to no player");
};
test("a hidden caster's zone keeps its side: the zone judges a creature by it with the caster alive, dead or gone, and no player is sent it, the same bytes whatever side it was", () => {
  for (const state of ["alive", "dead", "gone"]) sided(state);
});
