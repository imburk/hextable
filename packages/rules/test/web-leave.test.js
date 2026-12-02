// Three leftovers about lasting areas (#1194; DEBT W69 (4), T158 (3)): Black Tentacles' Difficult Terrain, Web freeing a creature that leaves the webs (`whileIn` on a condition step), and
// `zone.seen` applied as a zone appears (Conjure Celestial). Every cast goes through apply(). docs/specs/rules-expansion.md, "Build notes: Web frees a creature that leaves the webs (#1194)".
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { effectsOf } from "../src/durations.js";
import { apply, current, moveOptions } from "../src/engine.js";
import { KIT } from "../src/engine/resolve.js";
import { newGame } from "../src/scenario.js";
import { shiftZone } from "../src/zones.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const at = { q: 2, r: 0 };

function field(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, [q, r]] of Object.entries({ wizard: [-2, 0], fighter: [-4, 0], rogue: [-6, -3], cleric: [-3, 1] })) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 400;
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 7: 1 };
  for (const id of ["wizard", "cleric"]) Object.assign(s.entities[id], { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.wizard.abil.int = 30; s.entities.wizard.spells.push("web", "black-tentacles");
  s.entities.cleric.abil.wis = 30; s.entities.cleric.spells.push("entangle", "conjure-celestial");
  return s;
}
function withGoblin(s, where = at, hidden = false) {
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: where, ...(hidden ? { hidden: true } : {}) }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[g], { hp: 900, maxHp: 900 }); Object.assign(s.entities[g].abil, { str: 1, con: 1, dex: 1 });
  return g;
}
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: -3, r: 0 }, radius: 14 }, DM));
const cast = (s, who, spell, extra = {}) => { turnOf(s, who); return ok(apply(s, { type: "cast", actor: who, spell, hex: at, ...extra }, DM)); };
const fxOf = (s, spell) => effectsOf(s).find((x) => x.spell === spell);
const webbed = (s, g) => { cast(s, "wizard", "web", { slot: 2 }); turnOf(s, g); assert.ok(s.entities[g].cond.restrained, "Web holds it"); };
const lint = (def) => lintEntry("spells", def, { strict: false });

test("the entries: Black Tentacles has Difficult Terrain, Web's Restrained is `whileIn`, both lint and read", () => {
  assert.deepEqual(SPELLS["black-tentacles"].def.terrain, { difficult: true });
  const step = SPELLS.web.def.effects[0].onFail[0];
  assert.equal(step.whileIn, true);
  for (const id of ["web", "black-tentacles", "conjure-celestial"]) assert.deepEqual(lint(SPELLS[id].def), [], id);
  assert.match(readEntry("spells", SPELLS.web.def, { pack: "t" }).lines.join(" "), /only while it is in the area/);
  assert.doesNotMatch(SPELLS.web.def.text, /freeing one that leaves/);
  assert.match(SPELLS["black-tentacles"].def.text, /charges for/);
});

test("`whileIn` lint: true only, on a spell that lasts and has a zone, never Grappled, never with whileHeld", () => {
  const base = () => structuredClone(SPELLS.web.def);
  const with_ = (f) => { const d = base(); f(d); return lint(d).join("|"); };
  assert.equal(with_(() => {}), "");
  assert.equal(lintEntry("spells", { ...base(), id: "hb-t-web", name: "Sticky Mesh", source: "homebrew:t", checked: false }, { strict: true, pack: "t" }).join("|"), "", "a homebrew pack may say it");
  assert.match(with_((d) => { d.effects[0].onFail[0].whileIn = false; }), /whileIn/);
  assert.match(with_((d) => { delete d.zone; }), /whileIn/);
  assert.match(with_((d) => { d.duration = "instant"; d.concentration = false; delete d.zone; }), /whileIn/);
  assert.match(with_((d) => { d.effects[0].onFail[0].condition = "grappled"; }), /whileIn/);
  assert.match(with_((d) => { d.effects[0].onFail[0].whileHeld = true; }), /whileIn/);
});

test("Black Tentacles: its area costs double movement", () => {
  const s = field(); const g = withGoblin(s, { q: -1, r: 3 }); fight(s);
  const cost = (q, r) => [...moveOptions(s, s.entities[g]).values()].find((v) => v.h.q === q && v.h.r === r)?.cost;
  turnOf(s, g);
  const before = { inside: cost(2, 2), outside: cost(0, 3) };
  assert.ok(Number.isFinite(before.inside) && Number.isFinite(before.outside), "reachable");
  cast(s, "wizard", "black-tentacles", { slot: 4 });
  assert.ok(fxOf(s, "black-tentacles").terrain.difficult === true && fxOf(s, "black-tentacles").zone.hexes.includes("2,2"));
  assert.ok(!fxOf(s, "black-tentacles").zone.hexes.includes("0,3"));
  s.entities[g].cond = {}; turnOf(s, g);
  assert.equal(cost(2, 2), before.inside + 5, "the one hex of the area on the way costs 10 feet, not 5");
  assert.equal(cost(0, 3), before.outside, "outside it nothing changes");
});

test("Web: a creature pushed out of the webs is no longer Restrained", () => {
  const s = field(); s.entities.wizard.spells.push("thunderwave"); const g = withGoblin(s); fight(s); webbed(s, g);
  turnOf(s, "wizard");
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 3, r: 0 } }, DM));
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "thunderwave", slot: 1, hex: at }, DM));
  assert.deepEqual(s.entities[g].pos, { q: 0, r: 0, z: 0 }, "thrown clear of the webs");
  assert.equal(s.entities[g].cond.restrained, undefined);
  assert.ok(r.events.some((e) => e.type === "condEnd" && e.id === g && e.cond === "restrained"));
  assert.ok(fxOf(s, "web").parts.every((p) => p.ended || p.target !== g), "its part is over");
  assert.ok(fxOf(s, "web"), "the webs stay");
});

test("Web: a DM's move out frees it; a move within the webs does not; placing it back in is not a new catch", () => {
  const s = field(); const g = withGoblin(s); fight(s); webbed(s, g);
  turnOf(s, g);
  ok(apply(s, { type: "place", actor: g, to: { q: 4, r: 0 } }, DM));
  assert.ok(s.entities[g].cond.restrained, "still in the webs");
  ok(apply(s, { type: "place", actor: g, to: { q: 0, r: 0 } }, DM));
  assert.equal(s.entities[g].cond.restrained, undefined);
  ok(apply(s, { type: "place", actor: g, to: { q: 4, r: 0 } }, DM));
  assert.equal(s.entities[g].cond.restrained, undefined, "placing it back is not its entering");
});

test("Web and a second effect: leaving the webs keeps the condition while the other holds, pointed at it", () => {
  const s = field(); const g = withGoblin(s); fight(s);
  cast(s, "cleric", "entangle"); turnOf(s, g); assert.ok(s.entities[g].cond.restrained);
  cast(s, "wizard", "web", { slot: 2 }); turnOf(s, g);
  const web = fxOf(s, "web"), ent = fxOf(s, "entangle");
  assert.ok(web.parts.some((p) => p.target === g && p.whileIn && !p.ended), "Web holds it too");
  ok(apply(s, { type: "place", actor: g, to: { q: 0, r: 0 } }, DM));
  assert.ok(s.entities[g].cond.restrained, "Entangle still holds it");
  assert.equal(s.entities[g].cond.restrained.effect, ent.id);
  assert.ok(web.parts.every((p) => p.target !== g || p.ended));
});

test("Web: the other order too (Web first, then Entangle): Web's part ends, Entangle's holds", () => {
  const s = field(); const g = withGoblin(s); fight(s); webbed(s, g);
  cast(s, "cleric", "entangle"); turnOf(s, g);
  assert.ok(fxOf(s, "entangle").parts.some((p) => p.target === g && !p.ended));
  ok(apply(s, { type: "place", actor: g, to: { q: 0, r: 0 } }, DM));
  assert.ok(s.entities[g].cond.restrained);
  assert.equal(s.entities[g].cond.restrained.effect, fxOf(s, "entangle").id);
});

test("a zone that moves away from a creature frees it (shiftZone)", () => {
  const s = field(); const g = withGoblin(s); fight(s); webbed(s, g);
  const fx = fxOf(s, "web"), ev = [];
  shiftZone(s, ev, KIT, fx, { hexes: [{ q: 10, r: 6 }, { q: 11, r: 6 }], origin: { q: 10, r: 6, z: 0 } });
  assert.equal(s.entities[g].cond.restrained, undefined);
  assert.ok(ev.some((e) => e.type === "condEnd" && e.id === g));
});

test("Web: the spell's end and an escape still end it as before", () => {
  const s = field(); const g = withGoblin(s); fight(s); webbed(s, g);
  fxOf(s, "web").escapeDc = 1; s.entities[g].abil.str = 30; ok(apply(s, { type: "endEncounter" }, DM));
  ok(apply(s, { type: "escape", actor: g }, DM));
  assert.equal(s.entities[g].cond.restrained, undefined);
});

test("Conjure Celestial over a creature the caster cannot see: it is not caught, revealed or named; a seen one is", () => {
  const s = field(); const seen = withGoblin(s, { q: 2, r: 0 }); const ghost = withGoblin(s, { q: 2, r: 1 }, true);
  assert.equal(s.entities[ghost].hidden, true);
  ok(apply(s, { type: "startEncounter", center: { q: -4, r: 0 }, radius: 3 }, DM));     // both goblins stand outside the arena
  assert.equal(s.entities[ghost].hidden, true);
  const r = cast(s, "cleric", "conjure-celestial", { slot: 7 });
  const saves = r.events.filter((e) => e.type === "save").map((e) => e.id);
  assert.deepEqual(saves, [seen], "only the seen one saves");
  assert.ok(!r.events.some((e) => e.id === ghost || e.targets?.includes?.(ghost)), "the cast names nobody it cannot see");
  assert.equal(s.entities[ghost].hidden, true, "still hidden");
  assert.equal(fxOf(s, "conjure-celestial").zone.last[ghost], undefined, "its turn's one go is not used");
  // Later triggers behave as before: once it is seen, the end of its turn goes off on it.
  ok(apply(s, { type: "reveal", actor: ghost, hidden: false }, DM));
  if (s.encounter) ok(apply(s, { type: "endEncounter" }, DM));
  fight(s);
  turnOf(s, ghost);
  const end = ok(apply(s, { type: "endTurn", actor: ghost }, DM));
  assert.ok(end.events.some((e) => e.type === "zone" && e.id === ghost), "the zone goes off at the end of its turn");
});
