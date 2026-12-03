// The Explosive Rune names its inscriber as the dealer (#1247, engine/glyphs.js `goesOff`), so the inscriber's Invisibility ends when the rune hurts someone. Twin worlds for an inscriber the party does not know of:
// a hidden goblin (spawned `hidden`) has cast Invisibility on itself and inscribed a Glyph of Warding; the party's fighter walks onto the glyph. The effect's ending (`effectEnd`, its `why` worded with the dealer's
// name) is the thing that now fires and might name the hidden creature. Every player must be sent the same bytes as in a world where the glyph never existed (the hidden world's rune is not told of: view.js drops
// events of a creature the party does not know of). Varied: the inscriber alive and dead; the comparison world is the one where it is gone from the game (a rune of a gone inscriber goes off with no dealer).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../../rules/src/engine.js";
import { twin } from "./twin.js";

const DM = { role: "dm", userId: "dm" };
const direct = (w, a) => { const r = apply(w.state, a, DM); assert.ok(r.ok, r.error); };

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const scenario = (steps) => ({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -8, 2], ["wizard", -8, 3]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
    Object.assign(s.entities.fighter, { hp: 300, maxHp: 300 });
    w.putIn();
  },
  steps,
});
// The inscribing, as the table's own state makes it (nothing is sent: it goes straight to the state, as twin-invisibility's does). The casts run the engine's own upkeep (regions in sight, the clock), so the plain world runs them too and then
// takes the creature away: the glyph and the Invisibility are the same in both worlds, so what differs is only whether the rune's dealer is a creature the party does not know of.
const inscribe = (w) => {
  direct(w, { type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Hexer", hidden: true });
  const hexer = byName(w, "Hexer");
  Object.assign(hexer, { spells: ["invisibility", "glyph-of-warding"], slots: { 2: 2, 3: 1 }, slotsMax: { 2: 2, 3: 1 }, cast: { abil: "int" } });
  direct(w, { type: "cast", actor: hexer.id, spell: "glyph-of-warding", slot: 3, choice: "fire", at: { q: 5, r: 1 } });
  direct(w, { type: "cast", actor: hexer.id, spell: "invisibility", slot: 2, target: hexer.id });
  hexer.hidden = true;      // casting revealed it; the party has not been told of it
  hexer.pos = { q: 12, r: -6, z: hexer.pos.z };      // and it has gone off, so walking to the glyph does not find it
  return hexer;
};
const hidden = (variant) => ({
  hide: (w) => {
    const hexer = inscribe(w);
    if (variant === "dead") Object.assign(hexer, { dead: true, hp: 0 });
    if (variant === "gone") delete w.state.entities[hexer.id];
  },
  plain: (w) => {
    const hexer = inscribe(w);
    delete w.state.entities[hexer.id];
  },
});
// The hidden case happened: the rune went off, and with its inscriber alive in the game it ended the inscriber's Invisibility..
const happened = (w) => {
  assert.ok(w.state.map.objects.filter((o) => o.def === "glyph").every((o) => o.state === "spent"), "the rune went off");
  const hexer = byName(w, "Hexer"), up = w.state.effects.some((x) => x.spell === "invisibility");
  if (hexer && !hexer.dead) assert.equal(up, false, "the inscriber's rune ended its Invisibility");
};
const walkOn = (w) => { w.must({ type: "move", actor: "fighter", to: { q: 5, r: 1 } }); };
for (const variant of ["alive", "dead"]) {
  test(`rune dealer: a hidden inscriber's rune going off (${variant}) is sent the same as with no glyph`, () => {
    twin(scenario([walkOn, happened]), hidden(variant));
  });
}
