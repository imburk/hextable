// Engine safety, DEBT T183 (#1411). (1) `record()` looked an event's `id` up among the creatures with `s.entities[x]`, so an
// event whose id is a name every object has (a world's id `constructor`, which the world linter allows) reached `unknown()`
// with the Object function and threw. The table server refuses such a world id (#1401), the solo transport does not: the
// engine itself records the event cleanly now. (2) `Array.prototype` is frozen at server start; the tests that force an
// engine throw patch one array, never the prototype.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { playerView } from "../src/view.js";
import { indexOf, loadWorld, storedWorld } from "../src/worldpack.js";
import { riverPack } from "./fixtures/world-pack.js";

const DM = { role: "dm", userId: "dm" };
const IDS = { a1: "store-continent-0001", a2: "store-port-00000002" };
function indexAs(id, version = 1) {
  const pack = riverPack();
  pack.world.id = id;
  pack.world.version = version;
  const r = loadWorld(pack);
  assert.ok(r.ok, r.problems?.join("; "));
  return indexOf(storedWorld(r.pack, IDS), r.hash);
}

test("a world whose id is `constructor` loads through the engine alone (the solo path) without a throw, and its event is recorded cleanly", () => {
  const s = newGame(5);
  let r;
  assert.doesNotThrow(() => { r = apply(s, { type: "worldIndex", index: indexAs("constructor") }, DM); });
  assert.equal(r.ok, true, r.error);
  assert.equal(s.world.id, "constructor");
  const last = s.timeline.at(-1);
  assert.equal(last.type, "worldLoaded");
  assert.equal(last.id, "constructor");
  assert.equal(last.unseen, undefined, "a name every object has is no creature the party has not seen");
  assert.doesNotThrow(() => playerView(s, "pat"));
});

test("a world `constructor` refused (an older version over a newer one) leaves the state byte for byte as it was", () => {
  const s = newGame(5);
  assert.equal(apply(s, { type: "worldIndex", index: indexAs("constructor", 2) }, DM).ok, true);
  const before = JSON.stringify(s);
  let r;
  assert.doesNotThrow(() => { r = apply(s, { type: "worldIndex", index: indexAs("constructor", 1) }, DM); });
  assert.equal(r.ok, false);
  assert.match(r.error, /version 2/);
  assert.equal(JSON.stringify(s), before);
});
