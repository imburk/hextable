// A zone whose caster is gone from the game (#1642, DEBT T368). SRD 5.2.1, Rules Glossary, "Concentration": a spell that needs it lasts only while its caster keeps it, and Concentration ends when the
// caster is Incapacitated or dead; a creature taken out of play is no caster any more, so what it concentrates on ends with it (the ruling is the engine's; the SRD says nothing of a creature removed by the DM). Any other lasting zone stays
// where it is laid when its caster is somewhere else, and goes off with the numbers it kept; what needs the caster is the DM's, told in a `manual`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { newGame } from "../src/scenario.js";
import { loadPack, overlayOf, using } from "../src/content/registry.js";
import { effectsOf, concentrating } from "../src/durations.js";
import { vanish, pocket } from "../src/engine/resolve.js";
import { effectFate } from "../src/places.js";
import { view, viewEvents } from "../src/view.js";
import cave from "../src/content/maps/cave.js";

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
// A step that depends on what its caster can see, which nothing the zone kept answers; and zones that only work on foes of their caster, or on those it sees.
const NEEDY = { ...BITE, id: "hb-zonegone-needy", name: "Gone Needy", effects: [{ save: "wis", dc: 14, when: ["target.seesSource"], onFail: [{ damage: "1d4", type: "psychic" }] }] };
const FOES = { ...BITE, id: "hb-zonegone-foes", name: "Gone Foes", zone: { on: ["enter"], foes: true }, effects: [{ save: "wis", dc: 14, onFail: [{ damage: "1d4", type: "psychic" }] }] };
const SEEN = { ...BITE, id: "hb-zonegone-seen", name: "Gone Seen", zone: { on: ["enter"], foes: true, seen: true }, effects: [{ save: "wis", dc: 14, onFail: [{ damage: "1d4", type: "psychic" }] }] };
const LOOSE = { ...BITE, id: "hb-zonegone-loose", name: "Gone Loose", effects: [{ save: "wis", dc: 14, onFail: [{ damage: "1d4", type: "psychic" }, { heal: { drain: 0.5 } }] }] };
// The same as Moonbeam, a Concentration zone, in a pack so that the test names its own numbers.
const GLARE = { ...BITE, id: "hb-zonegone-glare", name: "Gone Glare", duration: "1 minute", concentration: true, effects: [{ save: "wis", dc: 14, onFail: [{ damage: "1d4", type: "psychic" }] }] };
const PACK = { format: "hextable-pack", v: 1, pack: { id: "zonegone", name: "Zone gone", version: 1, license: "CC0, by the author", attribution: "Written for a test." }, spells: [BITE, FIXED, SIDED, LOOSE, GLARE, NEEDY, FOES, SEEN] };
const withPack = (fn) => { const loaded = loadPack(PACK); assert.ok(loaded.ok, JSON.stringify(loaded.problems)); return using(overlayOf([loaded.pack]), fn); };

// A grass field with the four heroes; "wizard" casts (Intelligence 20 at level 17: its own spell save DC is 8 + 6 + 5 = 19); a zone is laid where "fighter" is not.
function field() {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -6, 0], ["rogue", -6, 1], ["cleric", -6, 2]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { level: 17, castAbil: "int", slots: { 2: 4, 3: 4, 4: 4 }, slotsMax: { 2: 4, 3: 4, 4: 4 }, spells: [BITE.id, FIXED.id, SIDED.id, LOOSE.id, GLARE.id, NEEDY.id, FOES.id, SEEN.id, "moonbeam", "guardian-of-faith", "grease"], hp: 500, maxHp: 500 });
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
// DEBT T369 (1): the zone keeps the side its caster had when it was cast (`zone.src.casterSide`), so the two tags of the caster's side are judged with the caster gone.
test("a step judged on its caster's side is run from the side the zone kept: an ally is left alone, a foe takes it, and nothing is told", () => {
  const s = field();
  const fx = lay(s, SIDED.id);
  assert.equal(fx.zone.src.casterSide, "party", "the caster's side is kept in the zone");
  delete s.entities.wizard;
  const r = walkIn(s);
  assert.equal(saves(r, "wis").length, 0, "the Wisdom save is for the caster's enemies: the fighter is on its side");
  assert.equal(saves(r, "con").length, 1, "the save that depends on nobody is");
  assert.equal(saves(r, "con")[0].dc, 13);
  assert.deepEqual(manuals(r), [], "judged, so nothing is left to the DM");
  const t = field();
  lay(t, SIDED.id);
  delete t.entities.wizard;
  t.entities.fighter.side = "foe";                                   // an enemy of the party's caster walks in
  const q = walkIn(t);
  assert.equal(saves(q, "wis").length, 1, "an enemy of the caster makes the Wisdom save");
  assert.equal(saves(q, "wis")[0].dc, 14);
  assert.equal(saves(q, "con").length, 1);
  assert.deepEqual(manuals(q), []);
  // A caster of the other side judges it the other way round.
  const u = field();
  u.entities.wizard.side = "foe";
  const fu = lay(u, SIDED.id);
  assert.equal(fu.zone.src.casterSide, "foe");
  delete u.entities.wizard;
  assert.equal(saves(walkIn(u), "wis").length, 1, "the party's fighter is an enemy of a foe's zone");
});

test("a step that needs what the caster can see is still the DM's with the caster gone, whatever side the zone kept", () => {
  const s = field();
  lay(s, NEEDY.id);
  delete s.entities.wizard;
  const r = walkIn(s);
  assert.equal(saves(r, "wis").length, 0);
  const m = manuals(r);
  assert.equal(m.length, 1, JSON.stringify(m));
  assert.match(m[0].text, /target\.seesSource/);
});

test("an old zone that kept no side is told to the DM for a side tag as before (a game saved before T369)", () => {
  const s = field();
  const fx = lay(s, SIDED.id);
  delete fx.zone.src.casterSide;
  delete s.entities.wizard;
  const r = walkIn(s);
  assert.equal(saves(r, "wis").length, 0);
  assert.match(manuals(r).map((e) => e.text).join("\n"), /target\.enemy/);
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

test("Guardian of Faith, whose caster is gone, judges whose enemy the creature is from the side kept: a friend is left alone, a foe takes the damage and the 60 is counted", () => {
  const s = field();
  const fx = lay(s, "guardian-of-faith", { q: -3, r: 0 }, 4);
  assert.ok(fx?.zone && !fx.conc);
  assert.equal(fx.zone.src.casterSide, "party");
  delete s.entities.wizard;
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 3, r: 0 } }, DM));      // outside its 15 feet: walking in is entering
  const hp = s.entities.fighter.hp;
  const r = walkIn(s);
  assert.equal(s.entities.fighter.hp, hp, "a friend of the caster: nothing was done to it");
  assert.equal(r.events.filter((e) => e.type === "save").length, 0);
  assert.deepEqual(manuals(r), [], "judged: nothing is told");
  // A foe of the party's caster walks in: the save is made at the kept DC, 20 radiant on a failure, and the damage is counted against the 60 as the caster's own was.
  const t = field();
  const gf = lay(t, "guardian-of-faith", { q: -3, r: 0 }, 4);
  const kept = gf.zone.src.dc;
  delete t.entities.wizard;
  t.entities.fighter.side = "foe";
  ok(apply(t, { type: "place", actor: "fighter", to: { q: 3, r: 0 } }, DM));
  const q = walkIn(t);
  const sv = saves(q, "dex");
  assert.equal(sv.length, 1, JSON.stringify(q.events.map((e) => e.type)));
  assert.equal(sv[0].dc, kept);
  assert.ok(q.events.some((e) => e.type === "damage" && e.target === "fighter" && e.amount > 0), "the damage was done");
  assert.ok(gf.zone.spent > 0, "and counted against its 60");
  assert.deepEqual(manuals(q), []);
});

test("a zone that works on foes only (`foes`) judges them from the side kept; one that also needs its caster's sight is still the DM's", () => {
  const s = field();
  const fx = lay(s, FOES.id);
  assert.equal(fx.zone.src.casterSide, "party");
  delete s.entities.wizard;
  const r = walkIn(s);
  assert.equal(saves(r, "wis").length, 0, "the fighter is on its caster's side: left alone");
  assert.deepEqual(r.events.filter((e) => e.type === "zone" || e.type === "manual"), [], "no go is used and nothing is said, as with the caster there");
  const t = field();
  lay(t, FOES.id);
  delete t.entities.wizard;
  t.entities.fighter.side = "foe";
  const q = walkIn(t);
  assert.equal(saves(q, "wis").length, 1, "a foe of the caster makes the save (a gone caster did nothing before the side was kept)");
  assert.deepEqual(manuals(q), []);
  // `seen` still has nothing kept to answer it: the DM is told, for a foe; a friend is left alone, as `foes` says, without a word.
  const u = field();
  lay(u, SEEN.id);
  delete u.entities.wizard;
  u.entities.fighter.side = "foe";
  const w = walkIn(u);
  assert.equal(saves(w, "wis").length, 0);
  assert.match(manuals(w).map((e) => e.text).join("\n"), /whether its caster can see it/);
  assert.doesNotMatch(manuals(w).map((e) => e.text).join("\n"), /on its caster's side/, "its side was judged");
  const v = field();
  lay(v, SEEN.id);
  delete v.entities.wizard;
  assert.deepEqual(manuals(walkIn(v)), [], "a friend is left alone whether its caster could see it or not");
  // An old zone with no side kept is the DM's, as it was.
  const o = field();
  const old = lay(o, FOES.id);
  delete old.zone.src.casterSide;
  delete o.entities.wizard;
  const x = walkIn(o);
  assert.equal(saves(x, "wis").length, 0);
  assert.match(manuals(x).map((e) => e.text).join("\n"), /whether it is on its caster's side/);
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

// ---- 5. Travel (DEBT T369 (2)): the caster is in another place, and the zone it laid goes off in the one that is played without it ----
// A place of the world with the valley in it; the zone is laid there, the wizard goes to the cave (`loadMap` with `who`), and the others are brought back to the valley with `goTo`: the valley was parked with them, and the
// wizard is parked in the cave. Nothing is changed in the zone's record by the leaving and the coming back (`effectFate`: a zone laid on the cells stays, its caster concentrating on it or not).
function atValley(spell, slot) {
  const s = field();
  s.world = { id: "w", version: 1, hash: null, root: "continent", routes: [], tables: [], nodes: {
    continent: { id: "continent", kind: "nav", scale: "world", name: "The continent", pins: [] },
    cave: { id: "cave", kind: "map", scale: "tactical", parent: "continent", name: "The cave" } } };
  s.place = null; s.parked = {}; s.journey = null;
  ok(apply(s, { type: "nodeAdd", node: { name: "The valley", kind: "map", parent: "continent" }, here: true }, DM));
  const fx = lay(s, spell, { q: -3, r: 0 }, slot);
  assert.ok(fx?.zone && !fx.conc, "a zone that is no Concentration");
  const kept = fx.zone.src.dc;
  ok(apply(s, { type: "loadMap", node: "cave", map: structuredClone(cave), who: ["wizard"] }, DM));
  assert.equal(s.place, "cave");
  assert.ok(s.parked["the-valley"].effects.some((x) => x.id === fx.id), "the zone stayed in the place it was laid, which is parked with the others");
  ok(apply(s, { type: "goTo", node: "the-valley" }, DM));
  assert.ok(!s.entities.wizard && s.entities.fighter, "back in the valley without its caster");
  const here = effectsOf(s).find((x) => x.id === fx.id);
  assert.ok(here, "and the zone is there");
  assert.equal(here.zone.src.dc, kept);
  return { s, fx: here, kept };
}
test("Grease laid in a place whose caster has gone to another: a creature that enters it when the place is played again makes the save at the DC the zone kept", () => {
  const { s, kept } = atValley("grease", 2);
  assert.ok(Number.isFinite(kept));
  const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: -3, r: 0 } }, PAT));
  const sv = saves(r, "dex");
  assert.equal(sv.length, 1, JSON.stringify(r.events.map((e) => e.type)));
  assert.equal(sv[0].dc, kept, "the caster's spell save DC, as it was when the spell was cast");
  assert.equal(sv[0].by, "wizard", "naming whose DC it is (withheld from a player)");
  assert.ok(!("dc" in viewEvents(r.events, s, PAT).find((e) => e.type === "save" && e.id === "fighter")), "a DC that is the caster's own is sent to no player");
  assert.ok(s.entities.fighter.cond.prone, "the Prone it lays");
  assert.deepEqual(manuals(r), []);
});
test("Guardian of Faith laid in a place whose caster has gone to another judges the side kept: a friend of the caster is left alone and a foe takes its damage", () => {
  const { s, kept } = atValley("guardian-of-faith", 4);
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 3, r: 0 } }, DM));
  const hp = s.entities.fighter.hp, r = walkIn(s);
  assert.equal(s.entities.fighter.hp, hp, "the caster's friend is left alone");
  assert.equal(r.events.filter((e) => e.type === "save").length, 0);
  assert.deepEqual(manuals(r), []);
  const t = atValley("guardian-of-faith", 4);
  t.s.entities.fighter.side = "foe";
  ok(apply(t.s, { type: "place", actor: "fighter", to: { q: 3, r: 0 } }, DM));
  const q = walkIn(t.s), sv = saves(q, "dex");
  assert.equal(sv.length, 1, JSON.stringify(q.events.map((e) => e.type)));
  assert.equal(sv[0].dc, t.kept);
  assert.ok(q.events.some((e) => e.type === "damage" && e.target === "fighter"), "radiant damage");
  assert.ok(t.fx.zone.spent > 0, "counted against its 60");
  assert.deepEqual(manuals(q), []);
});

// ---- 6. A feature's zone and its holder (DEBT T370 (3), #1654) ----
// A zone a feature lays keeps its holder's side (`zone.src.casterSide`, engine/features.js), as a spell's does. No SRD feature lays one (the only zones of a feature are those of a homebrew subclass, docs/specs/homebrew-subclasses.md,
// addition D), so the feature here is the test's own, in a pack, and the question is whether such a zone can be left in a place without its holder, to judge a creature that enters by the side it kept. It cannot be left by any
// path of the game: it is an Emanation that follows its holder (`zone.follows`), which `effectFate` takes with them where they go, and which ends with them where they are removed. Only a state edited by hand leaves one, and it
// reaches nobody (an Emanation's point is where its holder stands). The kept side is then read by nothing; these tests pin each of the three.
const EMBER = "hb-zonegone-ember-oath", AURA_ID = "hb-zonegone-ember-aura";
const EMBER_PACK = { format: "hextable-pack", v: 1, pack: { id: "zonegone-ember", name: "Zone gone ember", version: 1, license: "CC0, by the author", attribution: "Written for a test." }, subclasses: [{ id: EMBER, name: "Oath of the Ember", class: "paladin", source: "homebrew:zonegone-ember", checked: false,
  text: "Paladins sworn to keep a hearth-fire burning.", features: [{ id: AURA_ID, name: "Smoulder aura", level: 7, tier: "auto", checked: false, text: "A ring of heat round the holder that burns a foe that comes in.",
    grants: { action: { time: "bonus", cost: { resource: "channel-divinity" }, duration: "1 minute", target: { area: { shape: "emanation", size: 10 } }, zone: { on: ["enter"] }, effects: [{ save: "wis", dc: 14, when: ["target.enemy"], onFail: [{ damage: "2d6", type: "fire" }] }] } } }] }] };
const withEmber = (fn) => { const loaded = loadPack(EMBER_PACK); assert.ok(loaded.ok, JSON.stringify(loaded.problems)); return using(overlayOf([loaded.pack]), fn); };
// The wizard and the others stand where `field` puts them; a paladin of the oath stands at (-3, 0), in a place of the world, and lays the aura (out of a fight: no Bonus Action to spend).
function withHolder(side = "party") {
  const s = field();
  s.world = { id: "w", version: 1, hash: null, root: "continent", routes: [], tables: [], nodes: {
    continent: { id: "continent", kind: "nav", scale: "world", name: "The continent", pins: [] },
    cave: { id: "cave", kind: "map", scale: "tactical", parent: "continent", name: "The cave" } } };
  s.place = null; s.parked = {}; s.journey = null;
  ok(apply(s, { type: "nodeAdd", node: { name: "The valley", kind: "map", parent: "continent" }, here: true }, DM));
  const sheet = { name: "Sir Ember", class: "paladin", level: 9, subclass: EMBER, abilities: { str: 16, dex: 10, con: 14, int: 12, wis: 14, cha: 16 }, skills: ["athletics", "religion"], choices: { "fighting-style": "defense" },
    armour: "chain-mail", shield: true, weapons: ["longsword"], spells: ["bless", "cure-wounds", "aid"] };
  const fx = withEmber(() => {
    s.entities.holder = makeEntity(derive(sheet).record, { id: "holder", kind: "pc", side, pos: { q: -3, r: 0, z: 0 } });
    ok(apply(s, { type: "feature", actor: "holder", feature: AURA_ID }, DM));
    return effectsOf(s).find((x) => x.feature === AURA_ID);
  });
  assert.ok(fx?.zone && fx.source === "holder" && fx.zone.follows === "holder", "an Emanation that follows its holder");
  return { s, fx };
}
test("a feature's zone keeps the side its holder had when it was laid, a foe's as well as a party character's", () => {
  for (const side of ["party", "foe"]) assert.equal(withHolder(side).fx.zone.src.casterSide, side);
});
test("a feature's zone is not left behind by its holder: it goes with them where they travel, and ends with them where the DM removes them", () => {
  const { s, fx } = withHolder();
  ok(apply(s, { type: "loadMap", node: "cave", map: structuredClone(cave), who: ["holder"] }, DM));
  assert.equal(s.place, "cave");
  assert.ok(effectsOf(s).some((x) => x.id === fx.id), "it went with its holder to the cave");
  assert.ok(!(s.parked["the-valley"]?.effects ?? []).some((x) => x.id === fx.id), "and is not among what was parked in the valley");
  ok(apply(s, { type: "goTo", node: "the-valley" }, DM));
  assert.ok(!s.entities.holder && s.entities.fighter, "back in the valley without the holder");
  assert.ok(!effectsOf(s).some((x) => x.id === fx.id), "no zone of a holder who is not there");
  // The rule it comes from (places.js `effectFate`): an Emanation that follows its holder goes with them; one with a part left behind ends.
  const aura = (parts) => ({ source: "holder", conc: false, zone: { follows: "holder" }, parts });
  const here = { holder: {}, fighter: {} };
  assert.equal(effectFate(aura([]), new Set(["holder"]), here), "go");
  assert.equal(effectFate(aura([{ target: "fighter" }]), new Set(["holder"]), here), "end");
  const t = withHolder();
  const r = withEmber(() => ok(apply(t.s, { type: "remove", actor: "holder" }, DM)));
  assert.ok(!effectsOf(t.s).includes(t.fx), "removed with its holder");
  assert.ok(r.events.some((e) => e.type === "effectEnd" && e.fx === t.fx.id));
});
test("a feature's zone left in the state without its holder (a state edited by hand) reaches nobody: the side it kept judges no one, and nothing is told", () => {
  for (const [side, walker] of [["party", "foe"], ["foe", "party"]]) {
    const { s, fx } = withHolder(side);
    delete s.entities.holder;
    assert.ok(effectsOf(s).includes(fx), "the zone is still in the state");
    assert.equal(fx.zone.src.casterSide, side, "with its side");
    ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 3 }, name: "Walker" }, DM));
    const w = Object.values(s.entities).find((e) => e.name === "Walker");
    w.side = walker; Object.assign(w, { hp: 100, maxHp: 100 });
    const r = withEmber(() => ok(apply(s, { type: "move", actor: w.id, to: { q: -3, r: 0 } }, DM)));
    assert.ok(!r.events.some((e) => e.type === "save" || e.type === "zone"), `${side} holder gone: no save, no zone (${JSON.stringify(r.events.map((e) => e.type))})`);
    assert.deepEqual(manuals(r), [], "and nothing to tell the DM");
    assert.equal(w.hp, 100);
  }
});

// ---- 7. A caster that changes side, and then leaves (DEBT T370 (1)): the zone judges by the side the caster had last in the state ----
// The kept side was the side at the cast. A caster that changes sides later, in whatever place of the world it is in (the DM sets it; a bond lapses), is followed: `zones.js` `casterSideOf` reads its side from the record of the place it is in (`s.parked`), the side kept at the cast
// only where it is in no place. Nothing is written. Every other way out of the state (`remove`, a plain `loadMap`, a creature that vanishes, goes to a pocket dimension or rises) ends what it laid.
// `how`: 'loadMap' (`arrive`: the wizard goes to the cave alone) or 'place' (`placeIn`: the wizard is put there from the valley once the valley is parked). The creature that walks into the valley zone after is "fighter".
function valleyAfter(spell, slot, how, change, stage = "before") {
  const s = field();
  s.world = { id: "w", version: 1, hash: null, root: "continent", routes: [], tables: [], nodes: {
    continent: { id: "continent", kind: "nav", scale: "world", name: "The continent", pins: [] },
    cave: { id: "cave", kind: "map", scale: "tactical", parent: "continent", name: "The cave" } } };
  s.place = null; s.parked = {}; s.journey = null;
  ok(apply(s, { type: "nodeAdd", node: { name: "The valley", kind: "map", parent: "continent" }, here: true }, DM));
  const fx = lay(s, spell, { q: -3, r: 0 }, slot);
  assert.ok(fx?.zone && !fx.conc, "a zone that is no Concentration");
  assert.equal(fx.zone.src.casterSide, "party", "the side at the cast");
  if (stage === "before") change(s);                                          // the caster changes side with the zone laid and the caster still there
  if (how === "loadMap") ok(apply(s, { type: "loadMap", node: "cave", map: structuredClone(cave), who: ["wizard"] }, DM));
  else {
    ok(apply(s, { type: "loadMap", node: "cave", map: structuredClone(cave), who: ["rogue"] }, DM));                    // the party's rogue visits the cave: the valley, with the wizard and the zone, is parked
    ok(apply(s, { type: "place", actor: "wizard", node: "cave" }, DM));                                               // the wizard is put in the cave from the parked valley
  }
  if (stage === "after") change(s);                                           // the caster is in the cave now, still in the state, and the DM sets its side there
  ok(apply(s, { type: "goTo", node: "the-valley" }, DM));
  assert.ok(!s.entities.wizard, "back in the valley without its caster");
  const here = effectsOf(s).find((x) => x.id === fx.id);
  assert.ok(here, "and the zone is there");
  return { s, fx: here, who: "fighter" };
}
const GUARDIAN_WALK = (s, who) => { ok(apply(s, { type: "place", actor: who, to: { q: 3, r: 0 } }, DM)); return withPack(() => ok(apply(s, { type: "move", actor: who, to: { q: -3, r: 0 } }, DM))); };
for (const how of ["loadMap", "place"]) {
  test(`${how}: Guardian of Faith whose caster changed side and then went to another place judges by the new side (the party's caster turned foe: a friend of the party takes the damage)`, () => {
    const { s, fx, who } = valleyAfter("guardian-of-faith", 4, how, (t) => { t.entities.wizard.side = "foe"; });
    const hp = s.entities[who].hp, r = GUARDIAN_WALK(s, who);
    const sv = r.events.filter((e) => e.type === "save" && e.id === who && e.abil === "dex");
    assert.equal(sv.length, 1, JSON.stringify(r.events.map((e) => e.type)));
    assert.ok(s.entities[who].hp < hp, "the damage was done");
    assert.ok(fx.zone.spent > 0, "and counted against its 60");
    assert.deepEqual(manuals(r), [], "judged: nothing is told");
  });
  test(`${how}: a zone that works on foes only (\`foes\`) follows its caster's new side once the caster has gone: it stops sparing the creatures of the side the caster left`, () => {
    const { s, fx, who } = valleyAfter(FOES.id, 2, how, (t) => { t.entities.wizard.side = "foe"; });
    const hp = s.entities[who].hp, r = GUARDIAN_WALK(s, who);
    assert.equal(r.events.filter((e) => e.type === "save" && e.id === who).length, 1, JSON.stringify(r.events.map((e) => e.type)));
    assert.ok(s.entities[who].hp < hp);
    assert.deepEqual(manuals(r), []);
  });
  test(`${how}: a caster that did not change side leaves its zone as it was, and a creature of its side is still left alone`, () => {
    const { s, fx, who } = valleyAfter("guardian-of-faith", 4, how, () => {});
    assert.equal(fx.zone.src.casterSide, "party");
    const hp = s.entities[who].hp, r = GUARDIAN_WALK(s, who);
    assert.equal(s.entities[who].hp, hp);
    assert.equal(r.events.filter((e) => e.type === "save").length, 0);
    assert.deepEqual(manuals(r), []);
  });
}
test("with the caster still in the state, a zone judges by its live side after the side changed (unchanged by T370 (1)), and the kept side is brought up to date when it leaves", () => {
  const s = field();
  const fx = lay(s, "guardian-of-faith", { q: -3, r: 0 }, 4);
  s.entities.wizard.side = "foe";
  assert.equal(fx.zone.src.casterSide, "party", "nothing writes it until the caster leaves: the live side is read");
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 3, r: 0 } }, DM));
  const hp = s.entities.fighter.hp, r = walkIn(s);
  assert.ok(s.entities.fighter.hp < hp, "judged by the live side: the party's fighter is the foe's enemy now");
  assert.equal(r.events.filter((e) => e.type === "save" && e.abil === "dex").length, 1);
});
test("what a player is sent does not name a caster's side, whichever side it has: the zone's `src` stays withheld", () => {
  const { s, fx } = valleyAfter("guardian-of-faith", 4, "loadMap", (t) => { t.entities.wizard.side = "foe"; });
  assert.equal(fx.zone.src.casterSide, "party", "the zone keeps the side of the cast: the side read is the caster's own, where it is");
  const sent = JSON.stringify(view(s, PAT));
  assert.ok(!sent.includes("casterSide"), "no player is sent the kept side");
});

// The reviewer's scenario: the caster is in the other place (a parked record or the place in play), still in the state, and the DM changes its side THERE after it left the valley.
for (const how of ["loadMap", "place"]) {
  test(`${how}: a caster that changes side in the place it went to is followed by the zone it left behind (Guardian of Faith and \`foes\`)`, () => {
    for (const [spell, slot] of [["guardian-of-faith", 4], [FOES.id, 2]]) {
      const { s, who } = valleyAfter(spell, slot, how, (t) => { (t.entities.wizard ?? t.parked.cave.entities.wizard).side = "foe"; }, "after");
      assert.ok(!s.entities.wizard && s.parked.cave.entities.wizard, "the caster is parked in the cave, where its side was set");
      const hp = s.entities[who].hp, r = GUARDIAN_WALK(s, who);
      assert.equal(r.events.filter((e) => e.type === "save" && e.id === who).length, 1, spell + JSON.stringify(r.events.map((e) => e.type)));
      assert.ok(s.entities[who].hp < hp, "the party's fighter is the foe caster's enemy now");
      assert.deepEqual(manuals(r), []);
    }
    // and the other way: a foe caster that turned to the party's side spares the party's fighter
    const { s, who } = valleyAfter("guardian-of-faith", 4, how, (t) => { (t.entities.wizard ?? t.parked.cave.entities.wizard).side = "party"; }, "after");
    s.entities[who].side = "foe";
    const hp = s.entities[who].hp, r = GUARDIAN_WALK(s, who);
    assert.equal(r.events.filter((e) => e.type === "save").length, 1, "a foe of a party caster takes it");
    assert.ok(s.entities[who].hp < hp);
  });
}
test("a caster in no place of the state is judged by the side the zone kept at the cast", () => {
  const { s, who } = valleyAfter("guardian-of-faith", 4, "loadMap", () => {});
  delete s.parked.cave.entities.wizard;
  const hp = s.entities[who].hp, r = GUARDIAN_WALK(s, who);
  assert.equal(s.entities[who].hp, hp, "the party's own caster: its fighter is left alone");
  assert.equal(r.events.filter((e) => e.type === "save").length, 0);
});
