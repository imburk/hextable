// Teleportation Circle left-overs (#1321; DEBT W77 (5), W78 (7)): sigil lists of creatures gone for good are pruned, and a monster that
// steps onto a portal crosses into a place nobody has visited with the map the transport lends.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { loadWorld, indexOf, nodeMapOf, storedWorld } from "../src/worldpack.js";
import { riverPack } from "./fixtures/world-pack.js";
import { sigilsOf } from "../src/known.js";

function pack() {
  const p = riverPack();
  for (const [node, sigil] of [["tavern", "Sun over wave"], ["keep", "Three owls"]]) {
    const m = p.maps[p.nodes.find((n) => n.id === node).map];
    const at = m.starts[0];
    m.objects.push({ id: "ring", def: "teleportation-circle", at: { q: at.q, r: at.r }, level: "ground", state: "inscribed" });
    m.entries.push({ id: "circle", name: "The circle", kind: "circle", object: "ring", sigil });
    m.starts.push({ q: at.q, r: at.r, level: "ground", entry: "circle" });
  }
  return p;
}
function game() {
  const p = pack(), r = loadWorld(p);
  assert.ok(r.ok, r.problems?.join(" | "));
  const s = newGame({ seed: 3 });
  ok(apply(s, { type: "worldIndex", index: indexOf(storedWorld(r.pack, {}), r.hash) }, DM));
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  ok(apply(s, { type: "loadMap", node: "tavern", entry: "door", map: structuredClone(p.maps["tavern-map"]) }, DM));
  ok(apply(s, { type: "loadMap", node: "keep", entry: "gate", map: structuredClone(p.maps["keep-map"]) }, DM));
  const w = s.entities.wizard;
  Object.assign(w, { owner: "pat", level: 9, spells: [...w.spells, "teleportation-circle"], slots: { ...w.slots, 5: 2 }, slotsMax: { ...w.slotsMax, 5: 2 } });
  ok(apply(s, { type: "sigil", who: "wizard", node: "tavern", entry: "circle" }, DM));
  ok(apply(s, { type: "place", actor: "wizard", to: { q: -8, r: 3 } }, DM));
  return s;
}
const cast = (s) => apply(s, { type: "cast", actor: "wizard", spell: "teleportation-circle", slot: 5, node: "tavern", entry: "circle", at: { q: s.entities.wizard.pos.q - 1, r: s.entities.wizard.pos.r } }, DM);
const portals = (s) => s.map.objects.filter((o) => o.def === "portal");

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

test("remove takes a creature's sigil list with it; another's stays; a dead creature keeps its own", () => {
  const s = game();
  ok(apply(s, { type: "sigil", who: "fighter", node: "tavern", entry: "circle" }, DM));
  assert.equal(sigilsOf(s, "fighter").length, 1);
  s.entities.fighter.dead = true;
  ok(apply(s, { type: "sigil", who: "wizard", node: "keep", entry: "circle" }, DM));
  ok(apply(s, { type: "remove", actor: "wizard" }, DM));
  assert.equal(s.world.sigils.wizard, undefined);
  assert.equal(sigilsOf(s, "fighter").length, 1);
  ok(apply(s, { type: "remove", actor: "fighter" }, DM));
  assert.equal(s.world.sigils, undefined);
});

test("a creature parked in another place keeps its list; a list of a creature that is nowhere is swept at the next removal", () => {
  const s = game();
  ok(apply(s, { type: "sigil", who: "fighter", node: "tavern", entry: "circle" }, DM));
  ok(apply(s, { type: "place", actor: "fighter", node: "tavern" }, DM));
  assert.equal(s.entities.fighter, undefined);
  s.world.sigils.ghost = [{ node: "tavern", entry: "circle" }];       // a stray list, as an old save may hold
  ok(apply(s, { type: "remove", actor: "rogue" }, DM));
  assert.equal(sigilsOf(s, "fighter").length, 1);
  assert.equal(s.world.sigils.ghost, undefined);
});

test("a familiar in its master's pocket dimension keeps its list when another creature is removed", () => {
  const s = game();
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -9, r: 4 }, name: "Imp" }, DM));
  const id = Object.values(s.entities).find((e) => e.name === "Imp").id;
  ok(apply(s, { type: "bond", actor: id, to: "wizard", kind: "familiar" }, DM));
  s.entities[id].bond.source ??= "find-familiar";
  ok(apply(s, { type: "sigil", who: id, node: "tavern", entry: "circle" }, DM));
  ok(apply(s, { type: "dismiss", actor: "wizard", id }, DM));
  assert.equal(s.entities[id], undefined);
  assert.ok(s.entities.wizard.pocket?.[id], "it is in the pocket dimension");
  ok(apply(s, { type: "remove", actor: "rogue" }, DM));
  assert.equal(sigilsOf(s, id).length, 1);
  ok(apply(s, { type: "recall", actor: "wizard", id, at: { q: -9, r: 4 } }, DM));
  assert.equal(sigilsOf(s, id).length, 1);
});

test("a map the party moves on from (loadMap with a map, and a loadMap to a node from a map that is no place) takes the left creatures' lists with it", () => {
  const p = pack();
  const s = game();
  const monster = (name) => { ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -9, r: 4 }, name }, DM)); const id = Object.values(s.entities).find((e) => e.name === name).id; ok(apply(s, { type: "sigil", who: id, node: "tavern", entry: "circle" }, DM)); return id; };
  const a = monster("One");
  ok(apply(s, { type: "loadMap", map: structuredClone(p.maps["keep-map"]) }, DM));
  assert.equal(s.place, null);
  assert.equal(s.entities[a], undefined);
  assert.equal(s.world.sigils?.[a], undefined);
  const b = monster("Two");
  ok(apply(s, { type: "loadMap", node: "tavern", entry: "door" }, DM));
  assert.equal(s.entities[b], undefined);
  assert.equal(s.world.sigils?.[b], undefined);
});

test("a monster stepping onto a portal crosses into a place nobody has visited with ctx.nodeMap; without it the DM is told and it stays", () => {
  const stored = storedWorld(loadWorld(pack()).pack, {});
  for (const lend of [true, false]) {
    const s = game();
    ok(cast(s));
    delete s.parked.tavern;
    const o = portals(s)[0];
    ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: o.at.q - 1, r: o.at.r } }, DM));
    const id = Object.values(s.entities).find((e) => e.side !== "party").id;
    // A monster does not walk onto a portal by itself (its paths avoid it); a push or a pull sets it off by the same queue, which `trip` fills.
    s.crossing = [{ id, fx: s.effects.find((x) => x.portal).id }];
    const r = ok(apply(s, { type: "place", actor: "rogue", to: { q: -9, r: 5 } }, lend ? { ...DM, nodeMap: (n) => nodeMapOf(s, n, stored) } : DM));
    assert.equal(s.place, "keep");                       // the table stays
    if (lend) {
      assert.ok(!r.events.some((e) => e.type === "manual" && e.partial));
      assert.ok(s.parked.tavern.entities[id], "the goblin stands in the tavern, now parked");
      assert.equal(s.entities[id], undefined);
    } else {
      assert.ok(r.events.some((e) => e.type === "manual" && e.partial));
      assert.ok(s.entities[id]);
      assert.equal(s.parked.tavern, undefined);
    }
  }
});
