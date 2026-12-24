// #2132 (docs/specs/travel.md, Decision 14): the light of the hour decides what players are sent as a torch does. Under the `light` sight rule, on a level with `daylight`:
// a creature that stands in the night where nobody can make it out is told of to no player, alive, dead or gone, nor is one that dusk has hidden, wherever it goes then; and that a room the
// party has not found is outdoors is not told by the line that says the night fell.
import assert from "node:assert/strict";
import { test } from "node:test";
import { bandAt } from "../../rules/src/daylight.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const HOUR = 60;

// An open field of grass, the party (no Darkvision, no light) in the middle of it, the clock at `time`.
const field = (time, { daylight = true, foe = false } = {}) => (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  s.map.regions = [{ id: "far", name: "Far", level: lv.id, hexes: ["-8,8"], revealed: true }];      // the players' map is rebuilt for the edits above
  delete lv.light; if (daylight) lv.daylight = true;
  s.clock = time;
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -1, 0], ["cleric", -1, 1], ["wizard", 0, -1]]) { s.entities[id].senses = {}; w.must({ type: "place", actor: id, to: { q, r } }); }
  Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
  if (foe) w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Grik" });
  w.must({ type: "setting", key: "sight", value: "light" });
};
const wait = (minutes) => ({ by: "dm", act: { type: "advanceTime", minutes } });
const walk = (q, r) => ({ by: "Pat", act: { type: "move", actor: "fighter", to: { q, r } }, allowError: true });
const says = (res, band) => JSON.stringify(res.hidden.raw.Pat).includes(`"band":"${band}"`);

for (const state of ["alive", "dead", "gone"]) {
  test(`night: a creature standing in the dark (${state}) is told of to no player while the hours pass (twin)`, () => {
    let was = false;
    const put = (w, name) => w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name });
    const res = twin({ setup: field(19 * HOUR), steps: [wait(90), walk(1, 0), wait(300), walk(0, 0)] }, {
      at: 1,
      hide: (w) => { put(w, "Lurker"); const e = byName(w, "Lurker"); was = unknown(w.state, e) && bandAt(w.state.clock) === "night"; if (state === "dead") { e.hp = 0; e.dead = true; } if (state === "gone") delete w.state.entities[e.id]; },
      plain: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Burnt", hidden: true }); delete w.state.entities[byName(w, "Burnt").id]; },
    });
    assert.ok(was, "the hidden case happened: it is night and the party does not know of it");
    assert.ok(says(res, "night"), "the players were told that night fell");
  });

  test(`dusk hides a creature the party saw by day: what becomes of it in the dark (${state}) is told to no player (twin)`, () => {
    let sawIt = null, was = false;
    const res = twin({ setup: (w) => { field(17 * HOUR, { foe: true })(w); sawIt = !unknown(w.state, byName(w, "Grik")); }, steps: [wait(240), wait(5), walk(1, 0), wait(60)] }, {
      at: 1,
      hide: (w) => { const e = byName(w, "Grik"); was = unknown(w.state, e); if (state === "alive") w.must({ type: "place", actor: e.id, to: { q: 7, r: 1 } }); if (state === "dead") { e.hp = 0; e.dead = true; } if (state === "gone") delete w.state.entities[e.id]; },
      plain: (w) => { if (state === "alive") w.must({ type: "place", actor: byName(w, "Grik").id, to: { q: 6, r: 1 } }); },
    });
    assert.ok(sawIt, "seen by day"); assert.ok(was, "and not known of once night fell");
    assert.ok(says(res, "night"));
  });
}

test("dawn shows a creature that stood in the dark, and not before", () => {
  let night = null;
  const res = twin({ setup: (w) => { field(2 * HOUR, { foe: true })(w); night = unknown(w.state, byName(w, "Grik")); }, steps: [wait(200)] }, () => {});
  assert.ok(night, "unknown by night");
  assert.ok(says(res, "dawn")); assert.ok(!unknown(res.hidden.w.state, byName(res.hidden.w, "Grik")), "known at first light");
  assert.ok(JSON.stringify(res.hidden.raw.Pat).includes("Grik") || JSON.stringify(res.hidden.raw.Pat).includes("Goblin"));
});

test("a room the party has not found that is outdoors: the line that night fell goes to the DM alone (twin)", () => {
  const yard = (daylight) => (w) => { const m = w.state.map, lv = m.levels[0].id; m.regions.push({ id: "yard", name: "Yard", level: lv, hexes: ["6,0", "7,0"], revealed: false, ...(daylight ? { daylight: true } : { light: "bright" }) }); };
  const setup = (w) => { field(17 * HOUR, { daylight: false })(w); w.must({ type: "setting", key: "sight", value: "rooms" }); };
  const res = twin({ setup, steps: [wait(240), walk(1, 0)] }, { hide: yard(true), plain: yard(false) });
  assert.ok(!says(res, "night")); assert.ok(JSON.stringify(res.hidden.raw.dm).includes('"band":"night"'), "the DM is told");
});
