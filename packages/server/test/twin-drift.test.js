// A zone that drifts (#1101, docs/specs/rules-expansion.md, "Build notes: #1101, a zone that drifts"): twin worlds for a Cloudkill whose caster the party does not know of.
// Both worlds have the cloud (a zone is sent as its shape to anyone who sees the cells, whoever cast it) and a hidden caster; they differ in the caster itself: which creature it is, its id and
// where it stands (east of the cloud on the same row in both, since the way the cloud goes is what anyone looking can see, so a caster on the other side is a difference the players may see, and the
// control below shows it). The cloud drifts away from its caster at the start of each of the caster's turns, in a fight; every player must be sent the same bytes in both worlds.
// The zone is put in as a cast leaves it (a hidden creature cannot cast in a fight without being told of).
import assert from "node:assert/strict";
import { test } from "node:test";
import * as H from "../../rules/src/hex.js";
import { apply, current } from "../../rules/src/engine.js";
import { startEffect } from "../../rules/src/durations.js";
import { twin, twinRun } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const DM = { role: "dm", userId: "dm" };
// What the hidden caster costs the world that has none: the ids come from one counter, so the plain world's caster has another id (a leaked `by` would then differ in the bytes).
const burn = (w) => { const r = apply(w.state, { type: "spawn", monster: "goblin-warrior", at: { q: 8, r: -6 }, name: "Burnt" }, DM); assert.ok(r.ok, r.error); delete w.state.entities[byName(w, "Burnt").id]; };
const STEPS = [{ save: "con", dc: 14, half: true, onFail: [{ damage: "5d8", type: "poison" }] }];

// The hidden caster `name` (a `monster`) at `at`, with a Cloudkill centred on (6, 0) as a cast leaves it: zone, and the Heavy Obscurement of the same effect.
const cloudOf = (w, name, monster, at) => {
  // An Invisible creature (sight: "light"): the fight puts it in the order, and the party still does not know of it. Put in through the rules, not the table (the harness syncs everyone after).
  for (const a of [{ type: "spawn", monster, at, name }]) { const r = apply(w.state, a, DM); assert.ok(r.ok, r.error); }
  const g = byName(w, name);
  Object.assign(g, { hp: 500, maxHp: 500 });
  { const c = apply(w.state, { type: "condition", actor: g.id, condition: "invisible" }, DM); assert.ok(c.ok, c.error); }
  const fx = startEffect(w.state, { name: "Cloudkill", spell: "cloudkill", source: g.id, conc: true, duration: "10 minutes", level: 5 });
  const hexes = H.range({ q: 6, r: 0 }, 4).map(H.col), origin = { q: 6, r: 0, z: 0 };
  fx.zone = { area: { shape: "sphere", size: 20 }, on: ["enter", "turnEnd"], once: "turn", drift: { feet: 10 }, spare: [], hexes, origin: { ...origin }, steps: structuredClone(STEPS), src: { name: "Cloudkill", dc: 14, range: 120 }, last: {} };
  fx.terrain = { area: { shape: "sphere", size: 20 }, hexes: [...hexes], origin: { ...origin }, obscured: "heavy" };
  return g;
};
const toCaster = (w) => { const g = byName(w, "Ghost") ?? byName(w, "Other"); w.must({ type: "endTurn", actor: current(w.state) }); for (let i = 0; i < 30 && current(w.state) !== g.id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), g.id); };
const scenario = () => ({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    w.must({ type: "setting", key: "sight", value: "light" });
    for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -8, 2], ["wizard", -8, 3]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
    w.putIn();                       // the unseen caster is in the fight's order
    w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 });
  },
  steps: [toCaster, { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -7, r: 0 } }, allowError: true }, toCaster, { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -6, r: 0 } }, allowError: true }, toCaster],
});
const cloudAt = (w) => { const fx = w.state.effects.find((x) => x.name === "Cloudkill"); return fx && [fx.zone.origin.q, fx.zone.origin.r, fx.terrain.origin.q, fx.terrain.origin.r]; };

test("cloudkill drift: a hidden caster's cloud drifting away from it, over its turns, is sent the same whichever hidden caster it is", () => {
  const r = twin(scenario(), {
    hide: (w) => { cloudOf(w, "Ghost", "goblin-warrior", { q: 12, r: 0 }); },
    plain: (w) => { burn(w); cloudOf(w, "Other", "owl", { q: 11, r: 0 }); },       // another creature, another id and place: the same side of the cloud
  });
  for (const world of [r.hidden, r.plain]) {
    const at = cloudAt(world.w);
    assert.deepEqual([at[0], at[1]], [at[2], at[3]], "the Heavy Obscurement went with the zone");
    assert.ok(at[0] <= 0 && at[1] === 0, `the cloud drifted west, away from its caster, 10 feet at each of its turns (it is at ${at})`);
  }
  const moved = r.hidden.raw.Pat.flatMap((m) => (m.events ?? []).filter((e) => e.type === "zoneMoved"));
  assert.ok(moved.length >= 2, "the players were told the cloud moved");
  for (const m of moved) assert.ok(m.by === undefined && m.met === undefined, `the caster is not named: ${JSON.stringify(m)}`);
  const text = JSON.stringify(r.hidden.raw.Pat);
  for (const k of ["Ghost", "Other", "\"owl\""]) assert.ok(!text.includes(k), `nothing of whose it is: ${k}`);
});

test("cloudkill drift, control: a caster on the other side of the cloud sends it the other way, which players who see the cells are sent (so the twin above is not empty)", () => {
  const r = twinRun(scenario(), {
    hide: (w) => { cloudOf(w, "Ghost", "goblin-warrior", { q: 12, r: 0 }); },
    plain: (w) => { burn(w); cloudOf(w, "Other", "owl", { q: -1, r: 0 }); },
  });
  assert.ok(r.diffs.length > 0, "the worlds differ in where the cloud went");
});
