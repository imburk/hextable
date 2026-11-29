// Sigils on the atlas (docs/specs/rules-expansion.md, C4 Engine 1; #961): a pack's circle entries carry one, the DM gives a creature
// its knowledge of them, a new pack keeps it, and players are sent the party's own in the ids they were given.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { loadWorld, indexOf, storedWorld } from "../src/worldpack.js";
import { mapWarnings, lintMap } from "../src/map.js";
import { view } from "../src/view.js";
import { CONTENT } from "../src/content/index.js";
import { effectFate } from "../src/places.js";
import { riverPack } from "./fixtures/world-pack.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
// The river pack with a circle in the tavern and one in the keep: an object, an entry of kind circle with a sigil, and a start beside it.
function packWith(sigils = { tavern: "Sun over wave", keep: "Three owls" }, version = 1) {
  const p = riverPack();
  p.world.version = version;
  for (const [node, sigil] of Object.entries(sigils)) {
    const m = p.maps[p.nodes.find((n) => n.id === node).map];
    const at = m.starts[0];
    m.objects.push({ id: "ring", def: "teleportation-circle", at: { q: at.q, r: at.r }, level: "ground", state: "inscribed" });
    m.entries.push({ id: "circle", name: "The circle", kind: "circle", object: "ring", sigil });
    m.starts.push({ q: at.q, r: at.r, level: "ground", entry: "circle" });
  }
  return p;
}
const indexFor = (pack) => { const r = loadWorld(pack); assert.ok(r.ok, r.problems?.join(" | ")); return indexOf(storedWorld(r.pack, {}), r.hash); };
function game(pack = packWith()) {
  const s = newGame({ seed: 3 });
  const out = apply(s, { type: "worldIndex", index: indexFor(pack) }, DM);
  assert.ok(out.ok, out.error);
  s.entities.wizard.owner = "pat";
  return s;
}

test("a pack gives a circle a sigil, and the index carries it", () => {
  const s = game();
  assert.equal(s.world.nodes.tavern.entries.find((e) => e.id === "circle").sigil, "Sun over wave");
  assert.equal(s.world.nodes.tavern.entries.find((e) => e.id === "door").sigil, undefined);
});
test("a pack with two circles of one sigil is refused, however it is spelt", () => {
  const r = loadWorld(packWith({ tavern: "Sun over wave", keep: "  sun OVER   wave " }));
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((p) => /used twice/.test(p)), r.problems.join(" | "));
});
test("a sigil is 1 to 40 letters and belongs to a circle", () => {
  assert.equal(loadWorld(packWith({ tavern: "x".repeat(41) })).ok, false);
  assert.equal(loadWorld(packWith({ tavern: "   " })).ok, false);
  const p = packWith();
  p.maps[p.nodes.find((n) => n.id === "tavern").map].entries.find((e) => e.id === "door").sigil = "nope";
  assert.equal(loadWorld(p).ok, false, "a door has no sigil");
  assert.equal(loadWorld(packWith()).ok, true);
});
test("a circle whose starts are away from its object loads, with a warning", () => {
  const p = packWith();
  const m = p.maps[p.nodes.find((n) => n.id === "tavern").map];
  m.starts.find((x) => x.entry === "circle").q += 5;
  const r = loadWorld(p);
  assert.equal(r.ok, true);
  assert.ok(r.warnings?.length === 1 && /within 5 feet/.test(r.warnings[0]), JSON.stringify(r.warnings));
  assert.equal(loadWorld(packWith()).warnings, undefined);
  assert.equal(mapWarnings(m).length, 1);
  assert.deepEqual(lintMap(m), []);
});
test("the circle and the portal are objects of the pack", () => {
  assert.ok(CONTENT.objects["teleportation-circle"] && CONTENT.objects.portal);
  assert.equal(CONTENT.objects.portal.magic, true);
});
test("a DM gives a party creature a sigil, and the table knows it; taking it away", () => {
  const s = game();
  const bad = (a, ctx = DM) => { const before = JSON.stringify(s); const r = apply(s, a, ctx); assert.equal(r.ok, false); assert.equal(JSON.stringify(s), before, "a refusal changes nothing"); };
  bad({ type: "sigil", who: "wizard", node: "tavern", entry: "door" });             // not a circle
  bad({ type: "sigil", who: "nobody", node: "tavern", entry: "circle" });
  bad({ type: "sigil", who: "wizard", node: "nowhere", entry: "circle" });
  bad({ type: "sigil", who: "wizard", node: "tavern", entry: "circle", take: true });   // does not know it
  bad({ type: "sigil", who: "wizard", node: "tavern", entry: "circle" }, PAT);          // a player cannot
  bad({ type: "sigil", who: "wizard", node: "tavern", entry: { toString: 1 } });
  const r = apply(s, { type: "sigil", who: "wizard", node: "tavern", entry: "circle" }, DM);
  assert.ok(r.ok, r.error);
  assert.deepEqual(s.world.sigils, { wizard: [{ node: "tavern", entry: "circle" }] });
  bad({ type: "sigil", who: "wizard", node: "tavern", entry: "circle" });          // twice
  assert.ok(s.known.nodes.includes("tavern") && s.known.entries.tavern.includes("circle"));
  assert.ok(apply(s, { type: "sigil", who: "wizard", node: "tavern", entry: "circle", take: true }, DM).ok);
  assert.equal(s.world.sigils, undefined);
});
test("a sigil given is carried through a worldIndex replace; one the new pack lacks is dropped, the DM told", () => {
  const s = game();
  apply(s, { type: "sigil", who: "wizard", node: "tavern", entry: "circle" }, DM);
  apply(s, { type: "sigil", who: "wizard", node: "keep", entry: "circle" }, DM);
  const out = apply(s, { type: "worldIndex", index: indexFor(packWith({ tavern: "Sun over wave", keep: "A new sigil" }, 2)) }, DM);
  assert.ok(out.ok, out.error);
  assert.equal(s.world.sigils.wizard.length, 2, "both circles are still in the pack");
  assert.ok(s.known.entries.keep.includes("circle"), "a new pack starts what is known again, and the sigils make it known");
  const out3 = apply(s, { type: "worldIndex", index: indexFor(packWith({ tavern: "Sun over wave" }, 3)) }, DM);
  assert.ok(out3.ok, out3.error);
  assert.deepEqual(s.world.sigils.wizard, [{ node: "tavern", entry: "circle" }]);
  assert.match(out3.events.find((e) => e.type === "worldLoaded").text, /dropped/);
});
test("players are sent the party's sigils in the ids they were given, and no monster's", () => {
  const s = game();
  apply(s, { type: "sigil", who: "wizard", node: "tavern", entry: "circle" }, DM);
  const mon = Object.values(s.entities).find((e) => e.side !== "party");
  assert.ok(mon, "the valley has a monster");
  assert.ok(apply(s, { type: "sigil", who: mon.id, node: "keep", entry: "circle" }, DM).ok);
  assert.deepEqual(s.known.nodes.includes("keep"), false, "a monster's sigil tells the table nothing");
  const sent = view(s, PAT).atlas.sigils;
  assert.deepEqual(Object.keys(sent), ["wizard"]);
  assert.match(sent.wizard[0].node, /^pl\d+$/);
  assert.match(sent.wizard[0].entry, /^ent\d+$/);
  assert.equal(sent.wizard[0].sigil, "Sun over wave");
  const text = JSON.stringify(view(s, PAT));
  for (const raw of ["Three owls", '"tavern"', '"keep"']) assert.ok(!text.includes(raw), `${raw} must not be sent`);
  assert.ok(JSON.stringify(view(s, DM)).includes("Three owls"), "the DM is sent the whole world");
});
test("a portal stays with its place, though its one part names the caster who steps through", () => {
  const here = { c: { id: "c" }, f: { id: "f" } };
  const fx = { source: "c", parts: [{ target: "c", portal: { map: "m", ids: ["o1"] } }], portal: { node: "tavern", entry: "circle", src: "c" } };
  assert.equal(effectFate(fx, new Set(["c"]), here), "stay");
  assert.equal(effectFate(fx, new Set(["c", "f"]), here), "stay");
  assert.equal(effectFate({ ...fx, portal: undefined }, new Set(["c"]), here), "go", "without the portal mark the effect goes with its only creature");
});
test("a monster's sigil to a place the party knows is still not sent: only party creatures' lists are", () => {
  const s = game();
  apply(s, { type: "sigil", who: "wizard", node: "tavern", entry: "circle" }, DM);
  const mon = Object.values(s.entities).find((e) => e.side !== "party");
  assert.ok(apply(s, { type: "sigil", who: mon.id, node: "tavern", entry: "circle" }, DM).ok);
  const sent = view(s, PAT).atlas.sigils;
  assert.deepEqual(Object.keys(sent), ["wizard"]);
  assert.ok(!JSON.stringify(view(s, PAT)).includes(mon.id + '":['), "the monster's id keys no list");
});
