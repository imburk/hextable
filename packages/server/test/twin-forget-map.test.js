// Forgetting how a left map was kept (#1330, DEBT T171 (2), docs/specs/adventure-module.md, "Build notes: A2"): twin worlds for the DM's `stage { forget }`.
// Both tables hold a module in the campaign. The hidden world kept how the party left its map (a delta); the plain world kept nothing, so the DM's forget is
// refused there. The forget is the DM's alone (its event and its step name no module, and the view has no field for a delta): every player must be sent the same
// bytes in both worlds. The guard is that `forgot` is not among the events a player is sent (view.js, `AS_IS`): listed there once, the test fails.
import assert from "node:assert/strict";
import { test } from "node:test";
import { twin, twinRun } from "./twin.js";

const record = (alias) => ({ alias, id: alias, version: 1, hash: `sha256:${"0".repeat(64)}`, title: "The Flooded Mill", by: "A. Author", licence: { name: "CC BY 4.0", attribution: "A. Author" },
  status: "begun", added: 0, begun: 0, retired: null, missing: false, staged: {}, entered: ["mill"], opened: [], delta: { maps: {}, prep: {} } });
const scenario = (steps) => ({
  players: ["Pat"],
  setup(w) { w.state.campaign = { order: ["flooded-mill"], current: "flooded-mill", modules: { "flooded-mill": record("flooded-mill") } }; },
  steps,
});
const keep = (w) => { w.state.campaign.modules["flooded-mill"].delta.maps.mill = { edition: 1, ops: [{ op: "set", path: ["name"], value: "The wet mill" }] }; };
const forget = { by: "dm", act: { type: "stage", forget: "flooded-mill/mill" }, allowError: true };
const walk = { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -7, r: 0 } }, allowError: true };

test("stage forget: a left map kept in one world and nothing kept in the other are sent the same to every player", () => {
  const r = twin(scenario([walk, forget, (w) => { assert.ok(!w.state.campaign.modules["flooded-mill"].delta.maps.mill, "nothing is kept after the forget, in either world"); }, walk]), { hide: keep, plain: () => {} });
  assert.ok(r);
});

test("stage forget: the hidden world's forget happened (the delta was there to forget)", () => {
  let was = null;
  twin(scenario([(w) => { was = !!w.state.campaign.modules["flooded-mill"].delta.maps.mill; }, forget]), { hide: keep, plain: () => {} });
  assert.equal(was, true);
});
