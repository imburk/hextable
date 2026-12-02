// #1173: a mark or curse (Hunter's Mark, Hex) on a creature the party does not know of, then a player's Bonus Action to move it (`again` with `moves`, engine/casting.js `againMoves`). The same script runs in two
// worlds that differ only in what became of the old target after the cast (alive and hidden, dead and hidden, or gone from play) through the table server; every player must be sent the same bytes, so the
// refusal ("it has not dropped to 0 Hit Points") must not tell a player whether a creature they do not know of is up, down or gone. Docs: docs/specs/rules-expansion.md, "Moving a mark (#1173)".
import assert from "node:assert/strict";
import { test } from "node:test";
import { current } from "../../rules/src/engine.js";
import { effectsOf } from "../../rules/src/durations.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const turnOf = (w, id) => { for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id); };

// The mark is put on Ghost in a fight that is then ended (in every world alike); the worlds differ in what is left of Ghost.
function marked(spell, state) {
  return (w) => {
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Ghost" });
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 2 }, name: "Seen" });
    const g = byName(w, "Ghost");
    Object.assign(g, { hp: 500, maxHp: 500 }); Object.assign(byName(w, "Seen"), { hp: 500, maxHp: 500 });
    w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 });
    turnOf(w, "wizard");
    w.must({ type: "cast", actor: "wizard", spell, target: g.id, ...(spell === "hex" ? { choice: "str" } : {}) });
    w.must({ type: "endEncounter" });
    g.hidden = true;                                                      // the DM hid it since the cast (the same in every world)
    const fx = effectsOf(w.state).find((x) => x.spell === spell);
    assert.deepEqual(fx.aimed, [g.id], "the mark is on the hidden creature");
    if (state === "dead") Object.assign(g, { dead: true, hp: 0 });
    if (state === "gone") delete w.state.entities[g.id];
  };
}
const scenario = (spell) => ({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -8, 0], ["rogue", -8, 2], ["cleric", -8, 4]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", slots: { 1: 4 }, slotsMax: { 1: 4 }, spells: [...s.entities.wizard.spells, spell] });
  },
  steps: [
    { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: effectsOf(w.state).find((x) => x.spell === spell).id, target: byName(w, "Seen").id }), allowError: true },     // refused, the same words
    { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: effectsOf(w.state).find((x) => x.spell === spell).id, target: byName(w, "Seen").id }), allowError: true },
    { by: "Pat", act: { type: "again", actor: "wizard", effect: "nothing", target: "nobody" }, allowError: true },
  ],
  final: true,
});

for (const spell of ["hunters-mark", "hex"]) for (const [name, hide, plain] of [["alive and hidden", "alive", "dead"], ["dead and hidden", "dead", "gone"], ["gone", "gone", "alive"]]) {
  test(`mark move: a player's Bonus Action to move ${spell} off a creature the party does not know of that is ${name} is refused and sent as it would be if it were ${plain}`, () => {
    const { hidden } = twin(scenario(spell), { hide: marked(spell, hide), plain: marked(spell, plain) });
    const errs = hidden.raw.Pat.filter((m) => m.t === "error").map((m) => m.error);
    assert.equal(errs.length, 3, "all three were refused");
    assert.equal(errs[0], errs[1]);
    const ghost = byName(hidden.w, "Ghost");
    assert.equal(ghost ? ghost.dead === true : "gone", hide === "alive" ? false : hide === "dead" ? true : "gone", "the hidden case happened");
  });
}
