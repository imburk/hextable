// A zone whose caster is gone from the game (#1642, DEBT T368). SRD 5.2.1, Rules Glossary, "Concentration": a spell that needs it lasts only while its caster keeps it, and Concentration ends when the
// caster is Incapacitated or dead; a creature taken out of play is no caster any more, so what it concentrates on ends with it (the ruling is the engine's; the SRD says nothing of a creature removed by the DM). Any other lasting zone stays
// where it is laid when its caster is somewhere else, and goes off with the numbers it kept; what needs the caster is the DM's, told in a `manual`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { loadPack, overlayOf, using } from "../src/content/registry.js";
import { effectsOf, concentrating } from "../src/durations.js";
import { vanish, pocket } from "../src/engine/resolve.js";
import { effectFate } from "../src/places.js";
import { viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// A zone that is no Concentration, with a save at the caster's own DC and a part that needs the caster (a move it chose is the stand-in for any step the engine cannot run with nobody to act).
const BITE = { id: "hb-zonegone-bite", name: "Gone Bite", source: "homebrew:zonegone", level: 2, school: "conjuration", classes: ["wizard"], time: "action", range: 60, components: ["v", "s"],
  duration: "1 minute", concentration: false, ritual: false, target: { area: { shape: "sphere", size: 5 } }, zone: { on: ["enter"] },
  effects: [{ save: "wis", onFail: [{ damage: "1d4", type: "psychic" }, { condition: "restrained", ends: { on: "save", save: "str", at: "turnEnd" } }] }], tier: "auto", checked: false, text: "A bite of ground that stays after whoever laid it." };
// The same, with a fixed DC, and a step that has to be judged on its caster's side.
const FIXED = { ...BITE, id: "hb-zonegone-fixed", name: "Gone Fixed", effects: [{ save: "wis", dc: 14, onFail: [{ damage: "1d4", type: "psychic" }] }] };
const SIDED = { ...BITE, id: "hb-zonegone-sided", name: "Gone Sided", effects: [{ save: "wis", dc: 14, when: ["target.enemy"], onFail: [{ damage: "1d4", type: "psychic" }] }, { save: "con", dc: 13, onFail: [{ damage: "1d4", type: "poison" }] }] };
const LOOSE = { ...BITE, id: "hb-zonegone-loose", name: "Gone Loose", effects: [{ save: "wis", dc: 14, onFail: [{ damage: "1d4", type: "psychic" }, { heal: { drain: 0.5 } }] }] };
// The same as Moonbeam, a Concentration zone, in a pack so that the test names its own numbers.
const GLARE = { ...BITE, id: "hb-zonegone-glare", name: "Gone Glare", duration: "1 minute", concentration: true, effects: [{ save: "wis", dc: 14, onFail: [{ damage: "1d4", type: "psychic" }] }] };
const PACK = { format: "hextable-pack", v: 1, pack: { id: "zonegone", name: "Zone gone", version: 1, license: "CC0, by the author", attribution: "Written for a test." }, spells: [BITE, FIXED, SIDED, LOOSE, GLARE] };
const withPack = (fn) => { const loaded = loadPack(PACK); assert.ok(loaded.ok, JSON.stringify(loaded.problems)); return using(overlayOf([loaded.pack]), fn); };

// A grass field with the four heroes; "wizard" casts (Intelligence 20 at level 17: its own spell save DC is 8 + 6 + 5 = 19); a zone is laid where "fighter" is not.
function field() {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -6, 0], ["rogue", -6, 1], ["cleric", -6, 2]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { level: 17, castAbil: "int", slots: { 2: 4, 3: 4, 4: 4 }, slotsMax: { 2: 4, 3: 4, 4: 4 }, spells: [BITE.id, FIXED.id, SIDED.id, LOOSE.id, GLARE.id, "moonbeam", "guardian-of-faith"], hp: 500, maxHp: 500 });
  s.entities.wizard.abil = { ...s.entities.wizard.abil, int: 20 };
  Object.assign(s.entities.fighter, { owner: "pat", ownerName: "Pat", hp: 500, maxHp: 500, saveBonus: { wis: -100, con: -100, str: -100 } });
  return s;
}
// The cast is made in a fight (a bystander foe far off keeps it going), and the DM ends the fight after: the zone stays, and the table is as it is between fights.
const turnOf = (s, id) => { for (let i = 0; i < 40 && s.encounter.order[s.encounter.turn].id !== id; i++) ok(apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }, DM)); };
const lay = (s, spell, at = { q: -3, r: 0 }, slot = 2, caster = "wizard") => {
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 5, r: -3 }, name: "Bystander" }, DM));
  ok(apply(s, { type: "startEncounter", center: { q: 1, r: 0 }, radius: 12 }, DM));
  turnOf(s, caster);
  withPack(() => ok(apply(s, { type: "cast", actor: caster, spell, hex: at, slot }, DM)));
  ok(apply(s, { type: "endEncounter" }, DM));
  for (const [id, e] of Object.entries(s.entities)) if (e.name === "Bystander") delete s.entities[id];
  assert.ok(!s.encounter, "no fight is on");
  return effectsOf(s).find((x) => x.spell === spell);
};
const walkIn = (s) => withPack(() => ok(apply(s, { type: "move", actor: "fighter", to: { q: -3, r: 0 } }, PAT)));
const saves = (r, abil) => r.events.filter((e) => e.type === "save" && e.id === "fighter" && e.abil === abil);
const manuals = (r) => r.events.filter((e) => e.type === "manual" && e.partial);

// ---- 1. Concentration ends with a creature that leaves the state, by every path that takes one out ----
test("the DM's `remove` ends what its caster concentrated on, a zone with it", () => {
  const s = field();
  const fx = lay(s, GLARE.id);
  assert.ok(fx.conc && fx.zone && fx.source === "wizard");
  const r = withPack(() => ok(apply(s, { type: "remove", actor: "wizard" }, DM)));
  assert.ok(!effectsOf(s).includes(fx), "the zone ended");
  assert.ok(r.events.some((e) => e.type === "effectEnd" && e.fx === fx.id));
  assert.equal(s.entities.wizard, undefined);
  // and nothing of it goes off: the fighter walks in
  const w = walkIn(s);
  assert.ok(!w.events.some((e) => e.type === "zone" || e.type === "save"), JSON.stringify(w.events.map((e) => e.type)));
});

test("a companion that vanishes where the party saw it, a creature sent to a pocket dimension and a corpse that rises: each ends the Concentration it held (settleSeen)", () => {
  for (const path of ["vanish", "pocket", "unseen"]) {
    const s = field();
    const fx = lay(s, GLARE.id);
    const ev = [];
    if (path === "vanish") vanish(s, s.entities.wizard, "dismissed", ev);
    // Sent to a pocket dimension: the master is any creature with room (a familiar's master); the record leaves `entities`, its effects end as a vanish ends them.
    if (path === "pocket") pocket(s, s.entities.cleric, s.entities.wizard, ev);
    // A creature the party could not see go: its record stays, dead and hidden, and its Concentration is lost with it (`concentrationLost`).
    if (path === "unseen") { s.entities.wizard.hidden = true; vanish(s, s.entities.wizard, "dismissed", ev); }
    assert.ok(!effectsOf(s).includes(fx), `${path}: the zone ended`);
    assert.deepEqual(concentrating(s, "wizard"), [], path);
    if (path !== "unseen") assert.equal(s.entities.wizard, undefined, path);
  }
});

test("`loadMap` takes a foe's Concentration off the table with the foe, and a place left behind does not keep the Concentration of one who goes", () => {
  const s = field();
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Mage" }, DM));
  const mage = Object.values(s.entities).find((e) => e.name === "Mage");
  Object.assign(mage, { spells: [GLARE.id], level: 17, castAbil: "int", slots: { 2: 2 }, slotsMax: { 2: 2 } });
  const fx = lay(s, GLARE.id, { q: 5, r: 2 }, 2, mage.id);
  assert.ok(fx?.conc && fx.source === mage.id);
  ok(apply(s, { type: "loadMap", map: structuredClone(s.map) }, DM));
  assert.ok(!effectsOf(s).some((x) => x.id === fx.id), "ended with the foe");
  assert.equal(s.entities[mage.id], undefined);
  // The travel rule (places.js `effectFate`): a laid zone whose source concentrates ends if the source goes; one that does not stays, and its source is elsewhere.
  const here = { wizard: {}, fighter: {} };
  const laid = (conc) => ({ source: "wizard", conc, zone: { hexes: [] }, parts: [] });
  assert.equal(effectFate(laid(true), new Set(["wizard"]), here), "end");
  assert.equal(effectFate(laid(false), new Set(["wizard"]), here), "stay");
  assert.equal(effectFate({ source: "wizard", conc: true, parts: [{ target: "fighter" }] }, new Set(["wizard"]), here), "end", "a Concentration effect with a part left behind ends");
});

// ---- 2. A zone that is no Concentration stays and goes off at the numbers it kept ----
test("a zone whose caster is not in the game goes off at the DC it kept, with no one to make it", () => {
  const s = field();
  const fx = lay(s, BITE.id);
  const kept = fx.zone.src.dc;
  assert.ok(Number.isFinite(kept) && kept !== 14, "the caster's spell save DC, kept in the zone");
  delete s.entities.wizard;                                          // the caster is in another place of the world (parked), or an old save lost it: no creature of this place
  assert.ok(effectsOf(s).includes(fx), "a zone that is no Concentration stays");
  const r = walkIn(s);
  const sv = saves(r, "wis");
  assert.equal(sv.length, 1, JSON.stringify(r.events.map((e) => e.type)));
  assert.equal(sv[0].dc, kept);
  assert.equal(sv[0].by, "wizard", "the save still names whose DC it is: a creature gone, whose own number a player is not sent");
  const sent = viewEvents(r.events, s, PAT).find((e) => e.type === "save" && e.id === "fighter");
  assert.ok(sent && !("dc" in sent) && !("by" in sent), JSON.stringify(sent));
  assert.ok(r.events.some((e) => e.type === "damage" && e.target === "fighter"), "the damage was done");
  assert.ok(s.entities.fighter.cond.restrained, "and the condition laid");
  assert.deepEqual(manuals(r), [], "nothing was left out, so nothing is told");
});

test("a fixed DC is the zone's own: its save is made and sent as it was while the caster was there", () => {
  const s = field();
  lay(s, FIXED.id);
  delete s.entities.wizard;
  const r = walkIn(s);
  assert.equal(saves(r, "wis")[0].dc, 14);
  assert.ok(r.events.some((e) => e.type === "damage" && e.target === "fighter"));
  const sent = viewEvents(r.events, s, PAT).filter((e) => e.type === "save" && e.id === "fighter");
  assert.equal(sent[0].dc, 14, "the DC no creature owns is sent");
});

test("a zone's repeated save of a condition it laid is made at the DC the part kept, at the end of the creature's turn", () => {
  const s = field();
  lay(s, BITE.id);
  delete s.entities.wizard;
  walkIn(s);
  const fx = effectsOf(s).find((x) => x.spell === BITE.id), p = fx.parts.find((x) => x.target === "fighter" && x.cond === "restrained");
  assert.ok(p && Number.isFinite(p.dc), "the part keeps its DC");
  assert.equal(p.dc, fx.zone.src.dc);
});

// ---- 3. What needs the caster is the DM's ----
test("a step that is judged on its caster's side is not run, and the DM is told what was left out", () => {
  const s = field();
  lay(s, SIDED.id);
  delete s.entities.wizard;
  const r = walkIn(s);
  assert.equal(saves(r, "wis").length, 0, "the Wisdom save is for the caster's enemies: not run");
  assert.equal(saves(r, "con").length, 1, "the save that depends on nobody is");
  assert.equal(saves(r, "con")[0].dc, 13);
  const m = manuals(r);
  assert.equal(m.length, 1, JSON.stringify(m));
  assert.equal(m[0].name, SIDED.name);
  assert.equal(m[0].actor, null);
  assert.match(m[0].text, /caster is gone/);
  assert.match(m[0].text, /target\.enemy/);
  assert.ok(!viewEvents(r.events, s, PAT).some((e) => e.type === "manual"), "a partial `manual` is the DM's alone");
});

test("a drain to the caster is told and not done; the rest of the step is", () => {
  const s = field();
  lay(s, LOOSE.id);
  delete s.entities.wizard;
  const r = walkIn(s);
  assert.ok(r.events.some((e) => e.type === "damage" && e.target === "fighter"));
  assert.ok(!r.events.some((e) => e.type === "heal"));
  assert.match(manuals(r).map((e) => e.text).join("\n"), /drain of Hit Points to its caster/);
});

test("Guardian of Faith, whose caster is gone, does not guess whose enemy the creature is: the DM is told", () => {
  const s = field();
  const fx = lay(s, "guardian-of-faith", { q: -3, r: 0 }, 4);
  assert.ok(fx?.zone && !fx.conc);
  delete s.entities.wizard;
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 3, r: 0 } }, DM));      // outside its 15 feet: walking in is entering
  const hp = s.entities.fighter.hp;
  const r = walkIn(s);

  assert.equal(s.entities.fighter.hp, hp, "nothing was done to it");
  assert.equal(r.events.filter((e) => e.type === "save").length, 0);
  assert.match(manuals(r).map((e) => e.text).join("\n"), /Guardian of Faith: its caster is gone/);
});

// ---- 4. A net for a Concentration zone whose caster is not in the state (a game saved before; a record cut some other way) ----
test("a Concentration zone whose caster is not in the state ends when it would go off, and nothing runs", () => {
  const s = field();
  const fx = lay(s, GLARE.id);
  delete s.entities.wizard;
  const r = walkIn(s);
  assert.ok(!effectsOf(s).includes(fx));
  assert.ok(r.events.some((e) => e.type === "effectEnd" && e.fx === fx.id), JSON.stringify(r.events.map((e) => e.type)));
  assert.ok(!r.events.some((e) => e.type === "save" || e.type === "damage" || e.type === "zone"));
  // an SRD one, Moonbeam
  const t = field();
  const m = lay(t, "moonbeam");
  assert.ok(m?.conc && m.zone);
  delete t.entities.wizard;
  const w = ok(apply(t, { type: "move", actor: "fighter", to: { q: -3, r: 0 } }, PAT));
  assert.ok(!effectsOf(t).includes(m));
  assert.ok(!w.events.some((e) => e.type === "save"));
});
