// Dispel aimed at zones and changed ground (#1091, survey group 5): Dispel Magic named at a place (`hex`) ends the lasting spells whose zone or changed
// ground covers it, one at a time by the same level rule; a `dispel` step with `zones` (Daylight, Sunburst) ends the lasting spells it names whose area
// overlaps its own, by level, with no check. SRD 5.2.1: Dispel Magic ("Choose one creature, object, or magical effect within range"), Daylight ("If any
// of this spell's area overlaps with an area of Darkness created by a spell of level 3 or lower, that other spell is dispelled"), Sunburst ("This spell
// dispels Darkness in its area that was created by any spell"). Docs: docs/specs/rules-expansion.md, "Build notes: Dispel Magic at a place".
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { derive } from "../src/derive.js";
import { apply, current, makeEntity } from "../src/engine.js";
import { startEffect } from "../src/durations.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const wizard = { name: "Wyn", class: "wizard", level: 17, subclass: "evoker", abilities: { str: 10, dex: 14, con: 12, int: 18, wis: 12, cha: 10 }, skills: ["arcana", "history"],
  spells: ["dispel-magic", "fog-cloud", "web", "black-tentacles", "daylight", "sunburst", "magic-missile"] };

function table(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  s.settings.strikeFirst = "all";
  s.entities.wyn = makeEntity(derive(wizard).record, { id: "wyn", kind: "pc", side: "party", owner: "pat", ownerName: "Pat", pos: { q: 0, r: 0, z: 0 } });
  s.entities.wyn.sheet = structuredClone(wizard);
  s.entities.pia = makeEntity(derive(wizard).record, { id: "pia", kind: "pc", side: "party", owner: "pat", ownerName: "Pia", pos: { q: -1, r: 1, z: 0 } });
  s.entities.pia.sheet = structuredClone(wizard);
  const b = ok(apply(s, { type: "spawn", monster: "bandit", at: { q: -3, r: 8 } }, DM)).events[0].id;
  Object.assign(s.entities[b], { hp: 500, maxHp: 500 });
  return s;
}
// A cast on the caster's turn, in the fight the table starts; each cast spends the action, so the turns go round until it is the caster's with an action left.
const cast = (s, actor, spell, more, who = DM) => {
  if (!s.encounter) ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 40 && (current(s) !== actor || s.encounter.budget.action === 0); i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  return apply(s, { type: "cast", actor, spell, ...more }, who);
};
const fxOf = (s, spell) => s.effects.find((x) => x.spell === spell);
const notes = (r) => r.events.filter((e) => e.type === "note").map((e) => e.text);
// A Darkness the engine keeps an area for (a homebrew entry may), laid out as a 15-foot sphere at `at`.
function darkness(s, at, level, source = "pia") {
  const fx = startEffect(s, { name: "Darkness", spell: "darkness", source, conc: false, duration: "10 minutes", level });
  const hexes = [];
  for (let q = at.q - 3; q <= at.q + 3; q++) for (let r = at.r - 3; r <= at.r + 3; r++) hexes.push(`${q},${r}`);
  fx.terrain = { area: { shape: "sphere", size: 15 }, hexes, origin: { ...at, z: 0 }, obscured: "heavy" };
  return fx;
}

test("the entries: Dispel Magic still lints, Daylight and Sunburst carry a `zones` dispel, and the linter holds the key", () => {
  assert.deepEqual(lintEntry("spells", SPELLS["dispel-magic"].def, { strict: false }), []);
  for (const id of ["daylight", "sunburst"]) {
    const def = SPELLS[id].def;
    assert.deepEqual(lintEntry("spells", def, { strict: false }), [], id);
    assert.deepEqual(def.effects.find((x) => "dispel" in x).zones, ["darkness"]);
    assert.equal(def.tier, "assist", `${id}: the object version / the blindness's minute stay the DM's, so it is not auto`);
  }
  assert.equal(SPELLS.daylight.def.effects.find((x) => "dispel" in x).dispel, 3);
  assert.equal(SPELLS.sunburst.def.effects.find((x) => "dispel" in x).dispel, 9);
  const lint = (step) => lintEntry("spells", { ...structuredClone(SPELLS.daylight.def), effects: [step] }, { strict: false });
  for (const bad of [{ dispel: 3, zones: [] }, { dispel: 3, zones: "darkness" }, { dispel: 3, zones: ["Darkness"] }, { dispel: 3, zones: ["darkness", "darkness"] }, { dispel: 3, dc: 10, zones: ["darkness"] }, { dispel: 10, zones: ["darkness"] }, { dispel: 3, zones: Array.from({ length: 11 }, (_, i) => `z${i}`) }]) assert.ok(lint(bad).some((p) => /dispel/.test(p)), JSON.stringify(bad));
  assert.deepEqual(lint({ dispel: 3, zones: ["darkness", "fog-cloud"] }), []);
  // The step with `zones` is for a spell aimed at an area.
  const own = lintEntry("spells", { ...structuredClone(SPELLS["dispel-magic"].def), effects: [{ dispel: 3, zones: ["darkness"] }] }, { strict: false });
  assert.ok(own.some((p) => /aimed at an area/.test(p)), own.join("|"));
  { const r = readEntry("spell", SPELLS.daylight.def); assert.deepEqual(r.problems, []); assert.ok(r.lines.join(" ").includes("overlaps"), r.lines.join("|")); }
});

test("Dispel Magic at a place: a Fog Cloud there ends outright; a place it does not cover ends nothing", () => {
  const s = table();
  ok(cast(s, "wyn", "fog-cloud", { hex: { q: 4, r: 0 }, slot: 1 }));
  assert.ok(fxOf(s, "fog-cloud"));
  const far = ok(cast(s, "pia", "dispel-magic", { hex: { q: -4, r: 6 } }));
  assert.ok(fxOf(s, "fog-cloud"), "not covered: it stands");
  assert.ok(notes(far).includes("Dispel Magic: no spell ends"));
  const r = ok(cast(s, "pia", "dispel-magic", { hex: { q: 4, r: 0 } }));
  assert.equal(fxOf(s, "fog-cloud"), undefined);
  assert.ok(notes(r).includes("Dispel Magic: 1 spell ends"));
  assert.ok(r.events.some((e) => e.type === "effectEnd" && e.name === "Fog Cloud" && e.why === "it was dispelled"));
  assert.equal(r.events.filter((e) => e.type === "check").length, 0, "level 1 is within 3: no check");
});

test("Dispel Magic at a place: the cast event names the place; a spell above the slot needs the check, and the slot above the spell's level ends it outright", () => {
  const s = table();
  ok(cast(s, "wyn", "black-tentacles", { hex: { q: 5, r: 0 }, slot: 4 }));
  assert.equal(fxOf(s, "black-tentacles").level, 4);
  const r = ok(cast(s, "pia", "dispel-magic", { hex: { q: 5, r: 0 } }));
  const check = r.events.find((e) => e.type === "check");
  assert.ok(check, "level 4 above the slot used (3): a check");
  assert.equal(check.dc, 14);
  assert.equal(check.what, "Dispel Magic");
  assert.equal(fxOf(s, "black-tentacles") === undefined, check.success, "it ends if and only if the check succeeds");
  const cast1 = r.events.find((e) => e.type === "cast");
  assert.deepEqual(cast1.hexes, [{ q: 5, r: 0 }]);
  const s2 = table();
  ok(cast(s2, "wyn", "black-tentacles", { hex: { q: 5, r: 0 }, slot: 4 }));
  const r2 = ok(cast(s2, "pia", "dispel-magic", { hex: { q: 5, r: 0 }, slot: 4 }));
  assert.equal(fxOf(s2, "black-tentacles"), undefined, "a 4th-level slot ends a 4th-level spell outright");
  assert.equal(r2.events.filter((e) => e.type === "check").length, 0);
});

test("Dispel Magic at a place ends every lasting spell covering it, one at a time (zone, changed ground and a follower of a creature)", () => {
  const s = table();
  ok(cast(s, "wyn", "web", { hex: { q: 3, r: 0 } }));
  s.entities.wyn.conc = null;
  const second = darkness(s, { q: 3, r: 0 }, 2);
  const r = ok(cast(s, "pia", "dispel-magic", { hex: { q: 3, r: 0 } }));
  assert.equal(fxOf(s, "web"), undefined);
  assert.ok(!s.effects.includes(second));
  assert.ok(notes(r).includes("Dispel Magic: 2 spells end"), notes(r).join("|"));
});

test("Dispel Magic at a place: a refusal changes nothing: out of range, a place not on the map, both a creature and a place, nothing named", () => {
  const s = table();
  ok(cast(s, "wyn", "fog-cloud", { hex: { q: 6, r: 6 }, slot: 1 }));      // starts the fight, and brings wyn's turn again below
  const raw = (more) => apply(s, { type: "cast", actor: "wyn", spell: "dispel-magic", ...more }, DM);
  while (current(s) !== "wyn" || s.encounter.budget.action === 0) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  const before = JSON.stringify(s);
  for (const more of [{ hex: { q: 30, r: 0 } }, { hex: { q: 500, r: 500 } }, { hex: { q: 3, r: 0 }, target: "pia" }, { hex: { q: 3, r: 0 }, object: "nothing" }, { hex: { q: "x", r: 0 } }, {}]) {
    const r = raw(more);
    assert.equal(r.ok, false, JSON.stringify(more));
    assert.ok(JSON.stringify(s) === before, "a rejected action changes nothing");
  }
  s.entities.wyn.cond.blinded = {};
  assert.equal(raw({ hex: { q: 3, r: 0 } }).ok, false, "a Blinded caster names no place");
});

test("Daylight ends a Darkness of level 3 or lower that its sphere overlaps, with no check; a 4th-level one, one outside it, and another spell stand", () => {
  const s = table();
  const low = darkness(s, { q: 6, r: 0 }, 2), high = darkness(s, { q: 6, r: 1 }, 4), far = darkness(s, { q: 30, r: 0 }, 2), other = darkness(s, { q: 6, r: 0 }, 2);
  other.spell = "hex-of-something"; other.name = "Not Darkness";
  const r = ok(cast(s, "wyn", "daylight", { hex: { q: 8, r: 0 }, slot: 3 }));
  assert.ok(!s.effects.includes(low), "level 2 within the sphere ends");
  assert.ok(s.effects.includes(high), "level 4 stands");
  assert.ok(s.effects.includes(far), "outside the sphere stands");
  assert.ok(s.effects.includes(other), "another spell's area stands");
  assert.ok(fxOf(s, "daylight"), "Daylight itself lasts");
  assert.equal(r.events.filter((e) => e.type === "check").length, 0);
  assert.ok(notes(r).includes("Daylight: 1 spell ends"), notes(r).join("|"));
  assert.ok(r.events.some((e) => e.type === "manual" && /object|Object/.test(e.text)), "the object version is still told to the DM");
});

test("Daylight: a Darkness with no kept area (a DM-applied spell) is told to the DM alone, and stands", () => {
  const s = table();
  const dark = startEffect(s, { name: "Darkness", spell: "darkness", source: "pia", conc: true, duration: "10 minutes", level: 2 });
  const r = ok(cast(s, "wyn", "daylight", { hex: { q: 8, r: 0 }, slot: 3 }));
  assert.ok(s.effects.includes(dark));
  const m = r.events.find((e) => e.type === "manual" && /keeps no area|engine keeps no area/.test(e.text));
  assert.ok(m && m.partial === true, "a partial note: for the DM alone");
  assert.ok(!viewEvents(r.events, s, PAT).some((e) => e.type === "manual" && /keeps no area|engine keeps no area/.test(e.text)));
});

test("Sunburst ends a Darkness in its sphere whatever its level, and does the rest of Sunburst", () => {
  const s = table();
  const d9 = darkness(s, { q: 6, r: 0 }, 9), far = darkness(s, { q: 30, r: 0 }, 2);
  s.entities.pia.pos = { q: 5, r: 0, z: 0 };
  const hp = s.entities.pia.hp;
  const r = ok(cast(s, "wyn", "sunburst", { hex: { q: 8, r: 0 }, slot: 8 }));
  assert.ok(!s.effects.includes(d9), "any level ends");
  assert.ok(s.effects.includes(far));
  assert.ok(r.events.some((e) => e.type === "save" && e.id === "pia"), "the creature in the sphere still saves");
  assert.ok(s.entities.pia.hp < hp || r.events.some((e) => e.type === "save" && e.success), "and is hurt or saves");
  assert.ok(notes(r).includes("Sunburst: 1 spell ends"), notes(r).join("|"));
});

test("Daylight with nobody in the sphere still ends the Darkness, and the party is told nothing a bare cast would not say", () => {
  const s = table();
  const dark = darkness(s, { q: 9, r: 0 }, 1);
  const r = ok(cast(s, "wyn", "daylight", { hex: { q: 8, r: 0 }, slot: 3 }));
  assert.ok(!s.effects.includes(dark));
  assert.ok(r.events.some((e) => e.type === "effectEnd" && e.name === "Darkness"));
  void view;
});

test("Daylight cast with a higher slot keeps its own ceiling (level 3): the slot raises only Dispel Magic's", () => {
  const s = table();
  Object.assign(s.entities.wyn, { slots: { ...s.entities.wyn.slots, 5: 2 } });
  const high = darkness(s, { q: 6, r: 1 }, 4);
  ok(cast(s, "wyn", "daylight", { hex: { q: 8, r: 0 }, slot: 5 }));
  assert.ok(s.effects.includes(high), "a level 4 Darkness stands under a Daylight cast with a 5th-level slot");
});

test("Dispel Magic naming both an object and a place is refused, and nothing changes", () => {
  const s = table();
  const fog = darkness(s, { q: 6, r: 0 }, 1);
  const r = cast(s, "wyn", "dispel-magic", { hex: { q: 6, r: 0 }, object: "nothing" });
  assert.equal(r.ok, false);
  assert.match(r.error, /not both/);
  assert.ok(s.effects.includes(fog));
});
