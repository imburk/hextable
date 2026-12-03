// #1205: a party member takes the Escape action naming a creature the party does not know of (`of`, Ensnaring Strike's helpers: "reach"). The creature is hidden, adjacent and held by a spell
// that welcomes a helper, so only the helper's own sight guard stands between the player and the success. The same script runs in two worlds, one with that hidden creature and one with nothing
// there; the refusal and everything else the player is sent must be the same bytes. Docs: docs/specs/on-hit.md, O2 build notes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { twin } from "./twin.js";

const GHOST = "m77";
const held = (w) => w.state.effects.find((fx) => fx.id === "fxGhost");

const scenario = {
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 2], ["cleric", 0, 0], ["wizard", -8, 4]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat" });
    s.entities.cleric.abil.str = 30;
  },
  steps: [
    { by: "Pat", act: { type: "escape", actor: "cleric", of: GHOST }, allowError: true },                   // the hidden creature, or nothing: the same refusal
    { by: "Pat", act: { type: "escape", actor: "cleric", of: GHOST }, allowError: true },
  ],
  final: true,
};

const spawn = (w) => { const before = new Set(Object.keys(w.state.entities)); w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 }, name: "Ghost", hidden: true }); return Object.keys(w.state.entities).find((k) => !before.has(k)); };
// The ghost takes an id from the same counter in both worlds; the hidden world keeps it, under a fixed id, held by Ensnaring Strike with a certain success if it were allowed.
const hide = (w) => {
  const id = spawn(w);
  const g = w.state.entities[id];
  delete w.state.entities[id];
  Object.assign(g, { id: GHOST, hidden: true, cond: { restrained: { source: GHOST, effect: "fxGhost" } } });
  w.state.entities[GHOST] = g;
  w.state.effects.push({ id: "fxGhost", name: "Ensnaring Strike", spell: "ensnaring-strike", source: GHOST, conc: false, lasts: "1 minute", escapeDc: 1, parts: [{ target: GHOST, cond: "restrained", escape: { skill: "athletics", ends: "spell", helpers: "reach" } }] });
};
const plain = (w) => {
  const id = spawn(w);
  delete w.state.entities[id];
};

const dead = (w) => { hide(w); Object.assign(w.state.entities[GHOST], { dead: true, hp: 0 }); };
// Was there, held, then removed (its effect is gone with it, as a cure or a death ends it).
const gone = (w) => { hide(w); delete w.state.entities[GHOST]; w.state.effects = w.state.effects.filter((fx) => fx.id !== "fxGhost"); };
const errors = (w) => w.raw.Pat.filter((m) => m.t === "error").map((m) => m.error ?? m.message ?? m.text);

for (const [name, h] of [["hidden and held", hide], ["hidden and dead", dead], ["gone", gone]]) {
  test(`a helper naming a creature the party does not know of (${name}) is refused as if it were not there`, () => {
    const { hidden, plain: bare } = twin(scenario, { hide: h, plain });
    if (name === "hidden and held") { assert.ok(hidden.w.state.entities[GHOST]?.hidden); assert.ok(held(hidden.w), "its hold was never ended by the helper"); }
    if (name === "hidden and dead") assert.equal(hidden.w.state.entities[GHOST].dead, true);
    if (name === "gone") assert.equal(hidden.w.state.entities[GHOST], undefined);
    const a = errors(hidden), b = errors(bare);
    assert.equal(a.length, 2, "both attempts were refused");
    assert.deepEqual(a, b, "the same refusal strings");
    assert.match(String(a[0]), /can't free that creature/);
    const sent = JSON.stringify(hidden.raw.Pat);
    assert.ok(!sent.includes("Ghost") && !sent.includes("fxGhost"), "nothing about it was sent");
  });
}
