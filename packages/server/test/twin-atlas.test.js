// Travel W5b (docs/specs/travel.md, Decisions 12 and 13; #2152): the DM draws in the atlas in twin worlds. A pin, a route and a navigation map the players do not know of are in nothing they are sent, and change
// none of it: not the views, the time their own moves take, the ids they are given later, nor what they are told of the DM's undo. Through the table server.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { riverPack } from "../../rules/test/fixtures/world-pack.js";
import { playerPin, showPlace } from "../../rules/src/known.js";
import { worldFile } from "../../rules/src/worldpack.js";
import { createAssets } from "../src/assets.js";
import { worldAssets } from "../src/tables.js";
import { twin } from "./twin.js";

const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const base = {
  tables: () => { const dir = mkdtempSync(join(tmpdir(), "hextable-twin-atlas-")); dirs.push(dir); const kept = createAssets({ dir }); return { ...worldAssets(() => kept), exportAssets: (code, state, first) => kept.pack(code, { first }) }; },
  mask: (w) => Object.values(w.t.world?.assets ?? {}).map((a) => a.id),
  setup(w) {
    const p = riverPack();
    p.nodes.find((n) => n.id === "port").pins.push({ id: "p-gate", at: [100, 900], name: "The gate" }, { id: "p-quay", at: [1100, 1800], name: "The quay" });
    w.dm.say({ t: "world", pack: p });
    assert.equal(w.last("dm", "error")?.error, undefined);
    for (const id of ["fighter", "rogue"]) w.state.entities[id].owner = w.ids.Pat;
    for (const id of ["cleric", "wizard"]) w.state.entities[id].owner = w.ids.Sam;
    w.must({ type: "loadMap", node: "port" });
    w.must({ type: "place", who: ["fighter", "rogue", "cleric", "wizard"], node: "port", pin: "p-gate" });
    for (const pin of ["p-tavern", "p-quay"]) assert.equal(showPlace(w.state, { node: "port", pin }), null);
  },
};
const events = (r, who, type) => r.raw[who].flatMap((m) => (m.events ?? []).filter((e) => e.type === type));
const jump = (by, pin) => ({ by, act: (w) => ({ type: "jump", pin: playerPin(w.state, "port", pin) }), allowError: true });
const edit = (more) => ({ type: "atlasEdit", ...more }), same = edit({ op: "scale", node: "port", feet: 120 });      // the scale it has: an edit that draws nothing
const drawn = (image) => [
  edit({ op: "node", do: "add", name: "CANARY vale", image, size: [900, 900], scale: "region", parent: "port", miles: 3 }),
  edit({ op: "pin", do: "add", node: "port", at: [600, 900], name: "CANARY door", to: "canary-vale" }),
  edit({ op: "pin", do: "add", node: "port", at: [700, 900], name: "CANARY pass", to: "continent" }),      // to a place they know
  edit({ op: "pin", do: "add", node: "canary-vale", at: [6, 9], name: "CANARY ford" }),
  edit({ op: "route", do: "add", name: "CANARY tunnel", from: { node: "port", pin: "p-gate" }, to: { node: "port", pin: "p-tavern" }, mode: "foot", minutes: 1 }),
  edit({ op: "route", do: "add", name: "CANARY road", from: { node: "port", pin: "p-gate" }, to: { node: "canary-vale", pin: "canary-ford" }, back: "port", mode: "foot", miles: 5 }),
];
const removed = [edit({ op: "route", do: "remove", route: "canary-tunnel" }), edit({ op: "pin", do: "remove", node: "port", pin: "canary-door" }), edit({ op: "pin", do: "remove", node: "port", pin: "canary-pass" }), edit({ op: "node", do: "remove", node: "canary-vale" })];
const steps = [
  jump("Pat", "p-tavern"), { by: "Pat", act: edit({ op: "pin", do: "add", node: "port", at: [1, 1], name: "Mine" }), allowError: true }, { by: "Pat", act: edit({ op: "pin", do: "remove", node: "port", pin: "canary-door" }), allowError: true },
  { by: "Sam", act: { type: "jump", pin: "canary-door" }, allowError: true }, { by: "Sam", act: { type: "jump", pin: "pin4" }, allowError: true },
  // A pin made later, and shown: its number says nothing of those drawn before it.
  { by: "dm", act: edit({ op: "pin", do: "add", node: "port", at: [50, 50], name: "The well" }) }, { by: "dm", act: edit({ op: "pin", do: "show", node: "port", pin: "the-well" }) },
  jump("Sam", "the-well"), { by: "dm", act: same }, { by: "dm", send: { t: "undo" } }, { by: "dm", send: { t: "redo" } },
  { by: "Sam", send: { t: "history", types: ["jumped", "atlasEdited", "time"] } },
];

for (const state of ["there", "taken away again"]) {
  test(`a pin, a route and a map the DM has drawn (${state}) change nothing a player is sent (twin)`, () => {
    let left = null;
    const image = (w) => Object.values(w.t.world.assets)[0].id, all = (w) => [...drawn(image(w)), ...(state === "there" ? [] : removed)];
    const res = twin({ ...base, steps }, { hide: (w) => { for (const a of all(w)) w.must(a); left = JSON.stringify(w.state.world); }, plain: (w) => { for (const _ of all(w)) w.must(same); } });
    assert.equal(left.includes("CANARY"), state === "there", "the hidden case happened");
    for (const r of [res.plain, res.hidden]) for (const who of ["Pat", "Sam"]) {
      const said = JSON.stringify(r.raw[who]);
      assert.ok(!/CANARY|canary-(?!door)|"scaled":|"edited":|"held":|"added":/.test(said)); assert.equal(events(r, who, "atlasEdited").length, 0); assert.ok(events(r, who, "jumped").length >= 2);
    }
    assert.ok(JSON.stringify(res.hidden.raw.Sam).includes("The well"), "what the DM shows is sent");
    assert.ok(events(res.hidden, "dm", "atlasEdited").some((e) => /CANARY/.test(e.text)));
  });
}

test("the world file is written from what a table export holds", () => {
  let table = null;
  twin({ ...base, final: false, steps: [{ by: "dm", act: edit({ op: "pin", do: "add", node: "port", at: [50, 50], name: "The well" }) }, { by: "dm", send: { t: "export" } }, (w) => { table = structuredClone(w.last("dm", "export").table); }] }, () => {});
  const r = worldFile(table.state, table.world, Object.fromEntries(table.assets.map((a) => [a.record.id, { data: a.data, name: a.record.name }])));
  assert.ok(r.ok, r.problems?.join(" ")); assert.deepEqual(r.left, []); assert.ok(r.pack.nodes.find((n) => n.id === "port").pins.some((p) => p.id === "the-well")); assert.deepEqual(Object.keys(r.pack.assets).sort(), ["a1", "a2"]);
});
