// Travel W5 (docs/specs/travel.md, Decisions 1, 4 and 12; #2147): players going from pin to pin and into places, in twin worlds: what the DM alone knows of the way (a route nobody was shown, a creature hidden
// on the map, a pin, a place gone stale) is in nothing a player is sent, the time that passes included. Through the table server, so the pack's map is put into a player's own `enter` too.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { riverPack } from "../../rules/test/fixtures/world-pack.js";
import { playerPin, showPlace } from "../../rules/src/known.js";
import { unknown } from "../../rules/src/vision.js";
import { createAssets } from "../src/assets.js";
import { worldAssets } from "../src/tables.js";
import { twin } from "./twin.js";

const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const pinAs = (w, id) => playerPin(w.state, "port", id);
const base = (inPack = false) => ({
  tables: () => { const dir = mkdtempSync(join(tmpdir(), "hextable-twin-jump-")); dirs.push(dir); return worldAssets(() => createAssets({ dir })); },
  mask: (w) => Object.values(w.t.world?.assets ?? {}).map((a) => a.id),
  setup(w) {
    const p = w.pack = riverPack();
    p.nodes.find((n) => n.id === "port").pins.push({ id: "p-gate", at: [100, 900], name: "The gate" }, { id: "p-quay", at: [1100, 1800], name: "The quay" });
    p.routes.push({ id: "ferry", node: "port", name: "The ferry", from: "p-tavern", to: "p-quay", mode: "boat", minutes: 20 });
    if (inPack) w.putIn();                                         // a hidden thing of the pack goes in here
    w.dm.say({ t: "world", pack: p });
    assert.equal(w.last("dm", "error")?.error, undefined);
    for (const id of ["fighter", "rogue"]) w.state.entities[id].owner = w.ids.Pat;
    for (const id of ["cleric", "wizard"]) w.state.entities[id].owner = w.ids.Sam;
    w.must({ type: "loadMap", node: "port" });
    w.must({ type: "place", who: ["fighter", "rogue", "cleric", "wizard"], node: "port", pin: "p-gate" });
    for (const pin of ["p-tavern", "p-quay"]) assert.equal(showPlace(w.state, { node: "port", pin }), null);
  },
});
const jump = (by, pin, more = {}) => ({ by, act: (w) => ({ type: "jump", pin: pinAs(w, pin), ...more }), allowError: true });
const PARTY = ["fighter", "rogue", "cleric", "wizard"];
const owners = (sams) => (w) => { for (const id of PARTY) w.state.entities[id].owner = sams.includes(id) ? w.ids.Sam : w.ids.Pat; };
const steps = [
  jump("Pat", "p-tavern"), jump("Pat", "p-gate", { who: ["cleric"] }), jump("Sam", "p-quay"),
  { by: "Pat", act: (w) => ({ type: "enter", pin: pinAs(w, "p-tavern") }) },
  // That would leave Sam's behind. With every character Pat's, and all of them there, Pat takes the party in.
  owners([]), jump("Pat", "p-tavern", { who: ["cleric", "wizard"] }),
  { by: "Pat", act: (w) => ({ type: "enter", pin: pinAs(w, "p-tavern") }) },
  { by: "dm", act: { type: "leave" } }, owners(["cleric", "wizard"]),
  { by: "Sam", act: { type: "jump", pin: "p-secret" } }, { by: "Sam", act: { type: "jump", pin: "pin9" } },
  jump("Sam", "p-gate"),
  { by: "Sam", send: { t: "history", types: ["jumped", "time"] } },
];
const events = (r, who, type) => r.raw[who].flatMap((m) => (m.events ?? []).filter((e) => e.type === type));
function played(res) {
  for (const r of [res.plain, res.hidden]) {
    for (const who of ["Pat", "Sam"]) assert.ok(events(r, who, "jumped").length >= 3, `${who} is told of the jumps`);
    assert.ok(events(r, "Pat", "jumped").every((e) => /^pl[0-9]+$/.test(e.node) && /^pin[0-9]+$/.test(e.pin) && Object.keys(e).sort().join() === "ids,minutes,name,node,pin,type"));
    assert.ok(events(r, "Pat", "arrived").length >= 1, "Pat went into the tavern, whose map the server put in");
  }
}

for (const [what, more] of [["with a time of its own", { mode: "foot", minutes: 1 }], ["whose time nobody can say", { mode: "fly", miles: 3 }]]) {
  test(`a route between two pins nobody was shown (${what}) changes nothing a player is sent, the time included (twin)`, () => {
    const res = twin({ ...base(true), steps }, (w) => {
      for (const [i, to] of ["p-tavern", "p-quay"].entries()) w.pack.routes.push({ id: `tunnel-${i}`, node: "port", name: "CANARY tunnel", from: "p-gate", to, ...more });
      w.pack.nodes.find((n) => n.id === "port").pins.push({ id: "p-secret", at: [5, 5], name: "CANARY pin" });
    });
    played(res);
    assert.ok(events(res.hidden, "dm", "manual").some((e) => /CANARY tunnel/.test(e.text)), "the hidden case happened: the DM is told of the way not taken");
    for (const who of ["Pat", "Sam"]) assert.ok(!JSON.stringify(res.hidden.raw[who]).includes("CANARY"));
  });
}

for (const state of ["alive", "dead", "gone"]) {
  test(`a creature hidden on the navigation map (${state}) changes nothing a player is sent of the jumps (twin)`, () => {
    let was = false;
    const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
    const put = (w, name) => w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 1 }, name, hidden: true });
    const res = twin({ ...base(), steps }, {
      hide: (w) => { put(w, "Lurker"); const e = byName(w, "Lurker"); was = unknown(w.state, e); if (state === "dead") { e.hp = 0; e.dead = true; } if (state === "gone") delete w.state.entities[e.id]; },
      plain: (w) => { put(w, "Burnt"); delete w.state.entities[byName(w, "Burnt").id]; },
    });
    played(res); assert.ok(was, "the hidden case happened: the party did not know of it");
  });
}

test("a place gone stale: a player who goes in is told nothing of it, and the DM is (twin)", () => {
  const res = twin({ ...base(), steps: [
    { by: "dm", act: { type: "enter", pin: "p-tavern", who: ["fighter"] } }, { by: "dm", act: { type: "leave" } },
    (w) => { if (w.variant === "hidden") w.state.parked.tavern.stale = w.state.clock; },
    owners([]), jump("Pat", "p-tavern", { who: ["rogue", "cleric", "wizard"] }),
    { by: "Pat", act: (w) => ({ type: "enter", pin: pinAs(w, "p-tavern") }) },
  ] }, () => {});
  assert.ok(events(res.hidden, "dm", "placeKept").length === 1 && events(res.plain, "dm", "placeKept").length === 0, "the hidden case happened");
  assert.ok(events(res.hidden, "Pat", "arrived").length >= 2);
});
