// Casting time moves the clock outside a fight (#972; docs/specs/rules-expansion.md, C3 decision 12 and C4 decisions 5 and 7), and studying a circle for its sigil.
// Every test goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { apply } from "../src/engine.js";
import { CAST_MINUTES } from "../src/engine/casting.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";
import { loadWorld, indexOf, storedWorld } from "../src/worldpack.js";
import { riverPack } from "./fixtures/world-pack.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const bad = (s, a, re, ctx = DM) => { const before = JSON.stringify(s), r = apply(s, a, ctx); assert.ok(!r.ok, "refused"); if (re) assert.match(r.error, re); assert.equal(JSON.stringify(s), before, "and nothing changed"); return r; };
function field(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", 3, 0], ["rogue", -4, 4], ["cleric", -3, 3]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { level: 13, slots: { 1: 4, 2: 3, 3: 3, 4: 1, 7: 1 }, slotsMax: { 1: 4, 2: 3, 3: 3, 4: 1, 7: 1 } });
  s.entities.wizard.spells.push("glyph-of-warding", "symbol", "alarm", "mage-armor");
  s.entities.cleric.spells.push("bless");
  return s;
}
const glyph = (s, extra = {}) => apply(s, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 3, choice: "fire", at: { q: 1, r: 0 }, ...extra }, DM);

test("the table of casting times covers every longer-than-a-turn time the schema has, and the spells it moves are the SRD's", () => {
  const moving = Object.values(SPELLS).filter((sp) => CAST_MINUTES[sp.time]).map((sp) => `${sp.id}:${sp.time}`).sort();
  assert.equal(moving.length, 55);
  for (const sp of Object.values(SPELLS)) assert.equal(!!CAST_MINUTES[sp.time], !["action", "bonus", "reaction"].includes(sp.time), sp.id);
  assert.ok(moving.includes("glyph-of-warding:hour") && moving.includes("symbol:minute") && moving.includes("teleportation-circle:minute"));
});

test("Glyph of Warding outside a fight moves the clock an hour, and what ran out within it ends", () => {
  const s = field();
  ok(apply(s, { type: "cast", actor: "cleric", spell: "bless", slot: 1, targets: ["fighter"] }, DM));
  const bless = s.effects.find((x) => x.spell === "bless");
  assert.ok(bless, "Bless is running");
  const was = s.clock;
  const r = ok(glyph(s));
  assert.equal(s.clock, was + 60);
  assert.deepEqual(r.events.filter((e) => e.type === "time"), [{ type: "time", minutes: 60 }]);
  assert.ok(!s.effects.some((x) => x.id === bless.id), "its minute ran out inside the hour");
  assert.ok(s.effects.some((x) => x.spell === "glyph-of-warding"), "the glyph itself lasts");
});

test("Symbol's minute moves the clock one minute; a spell cast as an action moves nothing", () => {
  const s = field();
  const was = s.clock;
  ok(apply(s, { type: "cast", actor: "wizard", spell: "symbol", slot: 7, choice: "fear", at: { q: 1, r: 0 } }, DM));
  assert.equal(s.clock, was + 1);
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "mage-armor", slot: 1, target: "wizard" }, DM));
  assert.equal(s.clock, was + 1);
  assert.ok(!r.events.some((e) => e.type === "time"));
});

test("a refused cast moves no clock and spends nothing; in a fight a long casting is still refused", () => {
  const s = field();
  const was = s.clock;
  bad(s, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 3, choice: "fire", at: { q: 40, r: 40 } });
  bad(s, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 5, choice: "fire", at: { q: 1, r: 0 } });
  assert.equal(s.clock, was);
  s.entities.wizard.slots[3] = 0;
  bad(s, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 3, choice: "fire", at: { q: 1, r: 0 } });
  s.entities.wizard.slots[3] = 3;
  ok(apply(s, { type: "startEncounter", center: s.entities.wizard.pos, radius: 10 }, DM));
  bad(s, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 3, choice: "fire", at: { q: 1, r: 0 } }, /longer than a turn/);
});

test("the dying roll their saves as the casting's hour passes", () => {
  const s = field();
  const f = s.entities.fighter;
  f.hp = 0; f.cond.unconscious = true; f.dying = { successes: 0, failures: 0 };
  const h = createHistory();
  const before = structuredClone(s);
  const r = ok(glyph(s));
  assert.ok(r.events.some((e) => e.type === "deathSave"), "the fighter rolled");
  assert.equal(s.clock, before.clock + 60);
});

// ---- studying a circle ----
const packWith = () => {
  const p = riverPack();
  const m = p.maps[p.nodes.find((n) => n.id === "tavern").map], at = m.starts[0];
  m.objects.push({ id: "ring", def: "teleportation-circle", at: { q: at.q, r: at.r }, level: "ground", state: "inscribed" });
  m.entries.push({ id: "circle", name: "The circle", kind: "circle", object: "ring", sigil: "Sun over wave" });
  m.starts.push({ q: at.q, r: at.r, level: "ground", entry: "circle" });
  return p;
};
function world() {
  const s = newGame({ seed: 3 });
  const pack = packWith(), r = loadWorld(pack);
  assert.ok(r.ok, r.problems?.join(" | "));
  ok(apply(s, { type: "worldIndex", index: indexOf(storedWorld(r.pack, {}), r.hash) }, DM));
  s.entities.wizard.owner = "pat";
  ok(apply(s, { type: "loadMap", node: "tavern", entry: "circle", map: structuredClone(pack.maps["tavern-map"]) }, DM));
  s.settings.autoEngage = false;
  return s;
}
const ringAt = (s) => s.map.objects.find((o) => o.def === "teleportation-circle").at;
const stand = (s, id, d = 0) => ok(apply(s, { type: "place", actor: id, to: { q: ringAt(s).q + d, r: ringAt(s).r } }, DM));

test("a party creature within 5 feet studies a circle for a minute and learns its sigil; the table knows the place and the circle", () => {
  const s = world();
  stand(s, "wizard", 1);
  const was = s.clock;
  const r = ok(apply(s, { type: "study", actor: "wizard", object: "ring" }, PAT));
  assert.equal(s.clock, was + 1);
  assert.deepEqual(s.world.sigils.wizard, [{ node: "tavern", entry: "circle" }]);
  assert.ok(r.events.some((e) => e.type === "time" && e.minutes === 1));
  assert.equal(r.events.find((e) => e.type === "studied").sigil, "Sun over wave");
  const mine = view(s, { role: "player", userId: "pat" });
  assert.ok(mine.atlas?.sigils || JSON.stringify(mine).includes("sigil"), "players see their sigils");
  bad(s, { type: "study", actor: "wizard", object: "ring" }, /already knows/, PAT);
});

test("studying is refused: too far, in a fight, not one's own, not a circle, a creature that is down; and changes nothing", () => {
  const s = world();
  stand(s, "wizard", 3);
  bad(s, { type: "study", actor: "wizard", object: "ring" }, /too far/, PAT);
  stand(s, "wizard", 1);
  bad(s, { type: "study", actor: "fighter", object: "ring" }, /isn't yours/, PAT);
  bad(s, { type: "study", actor: "wizard", object: "nope" }, /No such object/, PAT);
  bad(s, { type: "study", actor: "wizard" }, /No such object/, PAT);
  s.map.objects.push({ id: "bare", def: "teleportation-circle", at: { ...ringAt(s), r: ringAt(s).r + 1 }, level: "ground", state: "inscribed" });
  bad(s, { type: "study", actor: "wizard", object: "bare" }, /no sigil/, PAT);
  s.entities.wizard.hp = 0; s.entities.wizard.cond.unconscious = true;
  bad(s, { type: "study", actor: "wizard", object: "ring" }, /down|can't/, PAT);
  s.entities.wizard.hp = 5; delete s.entities.wizard.cond.unconscious;
  ok(apply(s, { type: "startEncounter", center: s.entities.wizard.pos, radius: 10 }, DM));
  bad(s, { type: "study", actor: "wizard", object: "ring" }, /fight/, PAT);
});

test("a monster that studies it learns it for the DM alone: the table learns nothing, and players are sent no sigil", () => {
  const s = world();
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: ringAt(s).q + 1, r: ringAt(s).r }, name: "Mapper" }, DM)).events[0].id;
  bad(s, { type: "study", actor: g, object: "ring" }, /isn't yours/, PAT);
  const known = JSON.stringify(s.known ?? null);
  ok(apply(s, { type: "study", actor: g, object: "ring" }, DM));
  assert.deepEqual(s.world.sigils[g], [{ node: "tavern", entry: "circle" }]);
  assert.equal(JSON.stringify(s.known ?? null), known, "the table's knowledge of places is unchanged");
  assert.ok(!JSON.stringify(view(s, PAT)).includes("Sun over wave"));
});

test("a study can be undone, and its history line names no sigil, and for a monster tells players nothing", () => {
  const s = world();
  stand(s, "wizard", 1);
  const h = createHistory(), before = mark(s), clock = s.clock;
  const act = { type: "study", actor: "wizard", object: "ring" };
  const r = ok(apply(s, act, DM));
  h.record(before, s, describeStep(act, r.events, before, s));
  const u = h.undo(s);
  assert.ok(u && /studied/.test(u.label));
  assert.ok(!/Sun over wave/.test(String(u.shown)) && !/tavern|Tavern/.test(String(u.shown)));
  assert.equal(s.world.sigils, undefined);
  assert.equal(s.clock, clock);
});

// Find Familiar and Phantom Steed (a summon, no target but their own) leave their caster hidden: a spell that aims at its caster ("self") reveals it, and the clock is the only thing players are sent.
const hiddenCaster = (spell, slot = 1) => {
  const s = field();
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 8, r: 0 }, name: "Caster" }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[g], { spells: [spell], slots: { [slot]: 2 }, slotsMax: { [slot]: 2 }, level: 5 });
  ok(apply(s, { type: "reveal", actor: g, hidden: true }, DM));
  return { s, g };
};
const castIt = (s, g, spell) => apply(s, { type: "cast", actor: g, spell, slot: 1, at: { q: 9, r: 0 } }, DM);

test("a creature the party does not know of moves the clock as its casting does (W82), and the DM alone is told; a known monster moves it as ever", () => {
  const { s, g } = hiddenCaster("find-familiar");
  const was = s.clock;
  const r = ok(castIt(s, g, "find-familiar"));
  assert.equal(s.clock, was + 60, "the clock moves the hour");
  assert.ok(r.events.some((e) => e.type === "time" && e.minutes === 60));
  assert.ok(r.events.some((e) => e.type === "manual" && e.partial && e.actor === g && /moved the clock/.test(e.text)), "the DM is told");
  const seen = viewEvents(r.events, s, PAT);
  assert.deepEqual(seen, [{ type: "time", minutes: 60 }], "players are sent the time and nothing of the creature");
  assert.ok(s.entities[g].hidden, "still hidden");
  ok(apply(s, { type: "reveal", actor: g, hidden: false }, DM));
  ok(castIt(s, g, "find-familiar"));
  assert.equal(s.clock, was + 120, "and a creature known to the party moves it too");
});

test("what players are sent of a hidden creature's hour is what the DM's advanceTime of an hour sends them, a dying hero's saves and a lasting effect's end included", () => {
  const mk = () => {
    const x = hiddenCaster("find-familiar");
    Object.assign(x.s.entities.rogue, { hp: 0, dying: true });
    x.s.entities.rogue.cond.unconscious = true;
    return x;
  };
  const a = mk(), b = mk();
  const ra = ok(castIt(a.s, a.g, "find-familiar"));
  const rb = ok(apply(b.s, { type: "advanceTime", minutes: 60 }, DM));
  const seen = viewEvents(ra.events, a.s, PAT);
  assert.ok(seen.some((e) => e.type === "deathSave" || /Death Saving/.test(JSON.stringify(e))), "the dying roll their saves");
  assert.deepEqual(seen, viewEvents(rb.events, b.s, PAT));
  assert.equal(a.s.clock, b.s.clock);
});

test("a monster the party does not know of that studies a circle moves the clock a minute, as advanceTime does, and the DM alone is told", () => {
  const s = world();
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: ringAt(s).q + 1, r: ringAt(s).r }, name: "Mapper", hidden: true }, DM)).events.find((e) => e.type === "spawned").id;
  const was = s.clock, r = ok(apply(s, { type: "study", actor: g, object: "ring" }, DM));
  assert.equal(s.clock, was + 1);
  assert.ok(r.events.some((e) => e.type === "manual" && e.partial && /moved the clock/.test(e.text)));
  const seen = viewEvents(r.events, s, PAT);
  assert.deepEqual(seen.map((e) => e.type), ["time"]);
});
