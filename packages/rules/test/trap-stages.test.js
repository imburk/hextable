// A second find on the same object (#1665, DEBT T307 (2), (3), T272 (1), (2); docs/specs/maps-and-objects.md, "Build notes: a second find (#1665)"): the Fire-Casting Statue's glyph and Poisoned Darts' holes, played through `apply()`.
//   - `find.then` in the object kind's data: from the state the first find leads to (`found`), a further find with its own action, DC, distance and note leads to a state of its own (`traced`), from which the uses that disarm the
//     trap (`deface`, `plug`) lead to `safe`. `use.tells` is what reading the glyph tells the reader: a line for that player and the DM, nobody else.
//   - Hidden: until a party creature has found it, nothing of the second stage is sent (no state, no use, no DC, no count of uses), and a creature the party does not know of that looks, reads or defaces changes nothing players are
//     sent. The twin for it is packages/server/test/twin-traps-turn.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT, PACKS } from "../src/content/index.js";
import { readEntry } from "../src/content/reader.js";
import { lintPack } from "../src/content/schema.js";
import { apply } from "../src/engine.js";
import { usesFor } from "../src/engine/features.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const SAM = { role: "player", userId: "sam" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const obj = (s, id) => s.map.objects.find((o) => o.id === id);
const thing = (id, def, q, r, more = {}) => ({ id, def, level: "ground", at: { q, r }, state: CONTENT.objects[def].initial, ...more });
const of = (res, type) => res.events.filter((e) => e.type === type);
const EASY = { dc: { find: 1 } };

// An open stone floor with the given objects on it. Pat's fighter stands at -1,0 (one hex from a plate at 0,0); the rest of the party is out of the way. Nothing can end the test.
function floor(objects = [], at = { q: -1, r: 0 }) {
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: "stone" }]));
  const s = newGame(8);
  ok(apply(s, { type: "loadMap", map: newMap({ id: "floor", name: "A floor", starts: [{ q: -4, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }], objects }) }, DM));
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT);
  ok(apply(s, { type: "place", actor: "fighter", to: at }, DM));
  [["wizard", 5, -5], ["cleric", 5, -4], ["rogue", 5, -3]].forEach(([id, q, r]) => ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM)));
  for (const e of Object.values(s.entities)) if (e.side === "party") e.hp = e.maxHp = 400;
  return s;
}
const search = (s) => ok(apply(s, { type: "search", actor: "fighter" }, PAT));
const study = (s) => ok(apply(s, { type: "search", mode: "study", actor: "fighter" }, PAT));
const useOn = (s, object, verb) => apply(s, { type: "use", actor: "fighter", object, verb }, PAT);
const walkTo = (s, q, r) => ok(apply(s, { type: "move", actor: "fighter", to: { q, r } }, PAT));
const manuals = (r) => of(r, "manual").map((e) => e.text);
const verbs = (s) => usesFor(s, s.entities.fighter).filter((u) => u.object === "st" || u.object === "d").map((u) => u.verb);
// A seed on which the wanted thing happens: the dice are the engine's own.
const withDice = (s, act, want) => {
  for (let seed = 1; seed < 400; seed++) { const c = structuredClone(s); c.rng = seed; const r = act(c); if (want(r, c)) return { s: c, r }; }
  throw new Error("no seed gave the wanted outcome");
};
const statue = (more = {}) => floor([thing("st", "fire-casting-statue", 0, 0, { ...EASY, aim: { q: 3, r: 0 }, ...more })]);
const darts = (at) => floor([thing("d", "poisoned-darts", 0, 0, EASY)], at);
// The statue with its plate found (the first find, which is by dc.find 1 here), and the party creature next to it.
const plateFound = (make = statue) => { const s = make(); assert.equal(of(search(s), "check")[0].found, 1); assert.equal(obj(s, s.map.objects[0].id).state, "found"); return s; };

test("the kinds lint, and say the second find in data: find.then and a use that tells", () => {
  assert.deepEqual(lintPack(PACKS[0]), []);
  const st = CONTENT.objects["fire-casting-statue"], dr = CONTENT.objects["poisoned-darts"];
  assert.deepEqual(st.find.then, { to: "traced", action: "search", skill: "perception", feet: 5, dc: 10, note: st.find.then.note });
  assert.deepEqual([dr.find.then.to, dr.find.then.action, dr.find.then.dc, dr.find.then.feet], ["traced", "search", 15, undefined]);
  assert.equal(st.use.find((u) => u.id === "read").check.skill, "arcana");
  assert.equal(st.use.find((u) => u.id === "read").check.dc, 15);
  assert.equal(st.use.find((u) => u.id === "read").to, undefined, "reading changes nothing about the trap");
  assert.deepEqual(st.use.find((u) => u.id === "deface").from, ["traced"]);
  assert.deepEqual(dr.use.find((u) => u.id === "plug").from, ["traced"]);
  assert.equal(st.tier, "assist");
  assert.equal(dr.tier, "assist");
});

test("Fire-Casting Statue: find the plate, find the glyph (Search, DC 10, within 5 feet), deface it, and the trap no longer fires", () => {
  const s = statue();
  assert.deepEqual(verbs(s), [], "a hidden plate offers nothing");
  const first = search(s);
  assert.equal(of(first, "check")[0].found, 1);
  assert.equal(obj(s, "st").state, "found");
  assert.deepEqual(manuals(first), [], "nothing is left to tell the DM at the plate");
  assert.deepEqual(verbs(s), ["wedge"], "the glyph is not offered, nor read, nor defaced, before it is found");
  assert.equal(useOn(s, "st", "deface").ok, false);
  assert.match(useOn(s, "st", "deface").error, /spotted/);
  const { s: w, r } = withDice(s, search, (x) => x.ok && of(x, "check")[0].found === 1);
  assert.equal(obj(w, "st").state, "traced");
  assert.equal(of(r, "check")[0].skill, "perception");
  assert.ok(of(r, "object").some((e) => e.object === "st" && e.state === "traced"));
  assert.match(manuals(r).join(" "), /Glyph found\. The engine asks for no tool/, "the DM alone is told of the tool the SRD asks for and the engine does not");
  assert.deepEqual(verbs(w), ["wedge", "read", "deface"]);
  // Defaced without being read: reading is not needed.
  const done = ok(useOn(w, "st", "deface"));
  assert.equal(obj(w, "st").state, "safe");
  assert.equal(of(done, "check").length, 0, "no check: defacing asks for none");
  assert.equal(of(walkTo(w, 0, 0), "triggered").length, 0, "the plate no longer fires");
  assert.equal(of(done, "gear").length, 0, "nothing is spent");
  // The other way round: the trap not disarmed fires, from the state the glyph was found in.
  const hit = walkTo(withDice(s, search, (x) => x.ok && of(x, "check")[0].found === 1).s, 0, 0);
  assert.equal(of(hit, "triggered").length, 1);
  assert.equal(of(hit, "save")[0].dc, 15);
});

test("Fire-Casting Statue: a failed second find changes nothing, and a Search from too far finds no glyph (the plate is found at 15 feet, the glyph only within 5)", () => {
  const s = plateFound();
  const { s: failed, r } = withDice(s, search, (x) => x.ok && of(x, "check")[0].found === 0 && of(x, "check")[0].total < 10);
  assert.equal(obj(failed, "st").state, "found");
  assert.deepEqual(manuals(r), [], "nothing is told");
  assert.equal(of(r, "object").length, 0);
  assert.deepEqual(verbs(failed), ["wedge"]);
  // From 10 feet (two hexes) the glyph is out of reach whatever is rolled; the same seeds that find it from one hex find nothing from there.
  const far = plateFound(() => statue());
  ok(apply(far, { type: "place", actor: "fighter", to: { q: -2, r: 0 } }, DM));
  for (let seed = 1; seed < 80; seed++) {
    const c = structuredClone(far); c.rng = seed;
    const x = search(c);
    assert.equal(of(x, "check")[0].found, 0, `seed ${seed}: out of reach`);
    assert.equal(obj(c, "st").state, "found");
  }
  // And the same seeds do find it from one hex, so it is the distance that stopped them.
  let near = 0;
  for (let seed = 1; seed < 80; seed++) { const c = structuredClone(s); c.rng = seed; if (of(search(c), "check")[0].found === 1) near++; }
  assert.ok(near > 20, `some seeds find it from one hex (${near})`);
  // A Study does not look for it (the glyph is a Search's), and a passing creature's passive score never finds it, whatever the table rule.
  assert.equal(of(study(s), "check")[0].found, 0);
  ok(apply(s, { type: "setting", key: "passiveFind", value: "all" }, DM));
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -3, r: 0 } }, DM));
  walkTo(s, -2, 0);
  walkTo(s, -1, 0);
  assert.equal(obj(s, "st").state, "found", "passive Perception 'all' finds a hidden thing, not the second stage");
});

test("Fire-Casting Statue: reading the glyph (Study, Arcana DC 15) tells the reader's player and the DM what it means, and no other player", () => {
  const s = plateFound();
  const traced = withDice(s, search, (x) => x.ok && of(x, "check")[0].found === 1).s;
  assert.deepEqual(verbs(traced), ["wedge", "read", "deface"]);
  const good = withDice(traced, (c) => useOn(c, "st", "read"), (x, c) => x.ok && of(x, "check")[0].success === true);
  const line = of(good.r, "say");
  assert.equal(line.length, 1);
  assert.equal(line[0].text, 'The glyph means "fire".');
  assert.equal(line[0].name, "Fire-Casting Statue");
  assert.deepEqual(line[0].to, ["pat"], "the player who runs the reader");
  assert.equal(of(good.r, "check")[0].dc, 15);
  assert.equal(of(good.r, "check")[0].skill, "arcana");
  assert.equal(obj(good.s, "st").state, "traced", "reading changes nothing about the trap");
  assert.ok(viewEvents(good.r.events, good.s, PAT).some((e) => e.type === "say" && e.text === line[0].text), "Pat is told");
  assert.ok(!viewEvents(good.r.events, good.s, SAM).some((e) => e.type === "say"), "another player is not");
  assert.ok(!viewEvents(good.r.events, good.s, { role: "player", userId: null }).some((e) => e.type === "say"), "nor is a viewer with no seat");
  assert.ok(viewEvents(good.r.events, good.s, DM).some((e) => e.type === "say"), "the DM is");
  // A failed reading tells nothing and may be tried again (each try is an action in a fight).
  const bad = withDice(traced, (c) => useOn(c, "st", "read"), (x) => x.ok && of(x, "check")[0].success === false);
  assert.equal(of(bad.r, "say").length, 0);
  assert.equal(obj(bad.s, "st").state, "traced");
  ok(useOn(bad.s, "st", "read"));
  // Reading is not needed to deface it, and a reader that no player runs tells the DM only.
  const nobody = withDice(traced, (c) => { c.entities.fighter.owner = null; return apply(c, { type: "use", actor: "fighter", object: "st", verb: "read" }, DM); }, (x) => x.ok && of(x, "check")[0].success === true);
  assert.deepEqual(of(nobody.r, "say")[0].to, []);
  assert.ok(!viewEvents(nobody.r.events, nobody.s, PAT).some((e) => e.type === "say"));
});

test("Poisoned Darts: find the plate, find the holes (a second Search, DC 15, from 15 feet), plug them, and the trap no longer fires", () => {
  const s = darts();
  const first = search(s);
  assert.equal(of(first, "check")[0].found, 1);
  assert.match(manuals(first).join(" "), /gives the darts no path/, "the darts' path stays the DM's");
  assert.deepEqual(manuals(first).filter((t) => /Holes/.test(t)), [], "nothing of the holes is told at the plate");
  assert.deepEqual(verbs(s), ["wedge"]);
  const found = withDice(s, search, (x) => x.ok && of(x, "check")[0].found === 1);
  assert.equal(obj(found.s, "d").state, "traced");
  assert.ok(of(found.r, "check")[0].total >= 15);
  assert.match(manuals(found.r).join(" "), /Holes found/);
  assert.deepEqual(verbs(found.s), ["wedge", "plug"]);
  ok(useOn(found.s, "d", "plug"));
  assert.equal(obj(found.s, "d").state, "safe");
  assert.equal(of(walkTo(found.s, 0, 0), "triggered").length, 0, "plugged: the darts do not fire");
  // The holes are a Search of the walls, DC 15: a total under it finds nothing.
  const missed = withDice(s, search, (x) => x.ok && of(x, "check")[0].found === 0 && of(x, "check")[0].total < 15);
  assert.equal(obj(missed.s, "d").state, "found");
  assert.deepEqual(verbs(missed.s), ["wedge"]);
  // Fifteen feet, a Search's own reach, is enough; twenty is not.
  const far = floor([thing("d", "poisoned-darts", 0, 0, { dc: { find: 1 } })], { q: -3, r: 0 });
  assert.equal(of(search(far), "check")[0].found, 1);
  const out = floor([thing("d", "poisoned-darts", 0, 0, { dc: { find: 1 } })], { q: -4, r: 0 });
  assert.equal(of(search(out), "check")[0].found, 0, "the plate is out of reach at 20 feet");
  for (let seed = 1; seed < 60; seed++) { const c = structuredClone(far); c.rng = seed; c.map.objects[0].state = "found"; const x = search(c); if (of(x, "check")[0].found === 1) assert.equal(obj(c, "d").state, "traced"); }
});

test("a plate found with its second find made can still be wedged with a spike, and a plate that goes off and resets is found again but its glyph is not", () => {
  const s = plateFound();
  const w = withDice(s, search, (x) => x.ok && of(x, "check")[0].found === 1).s;
  ok(apply(w, { type: "give", actor: "fighter", item: "Iron Spike" }, DM));
  ok(useOn(w, "st", "wedge"));
  assert.equal(obj(w, "st").state, "safe");
  // Not disarmed: it fires, then the creature steps off, and it is `found` again (the glyph is to be found again: spec, "what is left").
  const t = withDice(s, search, (x) => x.ok && of(x, "check")[0].found === 1).s;
  walkTo(t, 0, 0);
  assert.equal(obj(t, "st").state, "pressed");
  walkTo(t, 1, 0);
  assert.equal(obj(t, "st").state, "found");
});

test("a creature the party does not know of that searches, reads or defaces changes nothing: the DM alone is told, and the glyph stays unfound", () => {
  const s = plateFound();
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Lurker", hidden: true }, DM));
  const lurker = Object.values(s.entities).find((e) => e.name === "Lurker");
  ok(apply(s, { type: "place", actor: lurker.id, to: { q: 1, r: 0 } }, DM));
  const rng = s.rng, before = JSON.stringify(view(s, PAT));
  const r = ok(apply(s, { type: "search", actor: lurker.id }, DM));
  assert.equal(s.rng, rng, "no die is rolled for it");
  assert.equal(obj(s, "st").state, "found");
  assert.match(manuals(r).join(" "), /Fire-Casting Statue \(DC 10\)/, "the DM is told what lay within its reach, the glyph's DC with it");
  assert.deepEqual(viewEvents(r.events, s, PAT), [], "Pat is sent nothing");
  const x = apply(s, { type: "use", actor: lurker.id, object: "st", verb: "deface" }, DM);
  assert.equal(x.ok, false, "nothing to deface until it is found");
  assert.equal(obj(s, "st").state, "found");
  assert.equal(JSON.stringify(view(s, PAT)), before, "what Pat is sent of the world is as it was");
});

test("what a player is sent says nothing of a second find until a party creature has made it", () => {
  const s = plateFound();
  const mine = JSON.stringify(view(s, PAT)), theirs = JSON.stringify(view(s, SAM));
  for (const text of [mine, theirs]) {
    assert.ok(!/traced|glyph|"read"|"deface"|holes/i.test(text), "no state, no use, no word of it");
  }
  assert.equal(view(s, PAT).map.objects.find((o) => o.id === "st").state, "found");
  assert.deepEqual(usesFor(s, s.entities.fighter).filter((u) => u.object === "st").map((u) => u.verb), ["wedge"], "the offered uses are the same as for a plate with no glyph");
  const t = withDice(s, search, (x) => x.ok && of(x, "check")[0].found === 1).s;
  assert.equal(view(t, PAT).map.objects.find((o) => o.id === "st").state, "traced", "found: now it is sent");
});

test("the linter holds a second find to its shape, and a use that tells to its", () => {
  const base = () => structuredClone(CONTENT.objects["fire-casting-statue"]);
  const lint = (mutate) => { const e = base(); mutate(e); return lintPack({ ...PACKS[0], objects: [e] }).join(" | "); };
  assert.match(lint((e) => { e.find.then.to = "hidden"; }), /find\.then\.to/);
  assert.match(lint((e) => { e.find.then.to = "found"; }), /find\.then\.to/);
  assert.match(lint((e) => { e.find.then.to = "nowhere"; }), /find\.then\.to/);
  assert.match(lint((e) => { delete e.find.then.dc; }), /find\.then\.dc/);
  assert.match(lint((e) => { e.find.then.skill = "arcana"; }), /find\.then\.skill/);
  assert.match(lint((e) => { e.find.then.feet = 7; }), /find\.then\.feet/);
  assert.match(lint((e) => { e.find.then.note = "x".repeat(201); }), /find\.then\.note/);
  assert.match(lint((e) => { e.find.then.then = { to: "safe", dc: 5 }; }), /find\.then/);
  assert.match(lint((e) => { e.use.find((u) => u.id === "read").tells = "x".repeat(201); }), /tells/);
  assert.match(lint((e) => { delete e.use.find((u) => u.id === "read").tells; }), /needs effects, a state to go to or something to tell/);
  assert.equal(lint(() => {}), "");
});

test("the reader reads a second find and a use that tells in plain words", () => {
  const st = readEntry("object", CONTENT.objects["fire-casting-statue"]);
  assert.deepEqual(st.problems, []);
  const text = st.lines.join("\n");
  assert.match(text, /A second find: once it is in "found" \(called "spotted"\)/);
  assert.match(text, /DC 10, from within 5 feet/);
  assert.match(text, /the user's own player \(and the DM\) is told: "The glyph means 'fire'\."/)
  assert.match(text, /No other player is sent the line/);
  assert.ok(st.doesNot.some((x) => /sharp tool/.test(x)), "the DM's part is listed");
  const dr = readEntry("object", CONTENT.objects["poisoned-darts"]);
  assert.deepEqual(dr.problems, []);
  assert.match(dr.lines.join("\n"), /DC 15, from within 15 feet/);
});
