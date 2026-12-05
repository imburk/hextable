// Heroic Inspiration for a check with a secret DC (#1315): the DM's DC is 5 in one world and 30 in the other, so the same roll passes in one and fails in the other.
// The player is asked whether to reroll on every roll, and is sent the same bytes (the question, the check event, the patches) in both worlds.
import assert from "node:assert/strict";
import { test } from "node:test";
import { INSPIRATION } from "../../rules/src/reactions.js";
import { twin } from "./twin.js";

for (const answer of [null, INSPIRATION]) {
  test(`a secret check's DC is not told by the question or what follows it (the player ${answer ? "rerolls" : "keeps the roll"})`, () => {
    twin({
      players: ["Pat"],
      setup(w) {
        const s = w.state;
        for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
        w.must({ type: "setting", key: "autoEngage", value: false });
        Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat", inspired: true });
        w.putIn();
      },
      steps: [
        { by: "dm", act: (w) => ({ type: "check", actor: "cleric", skill: "athletics", dc: w.variant === "hidden" ? 30 : 5 }) },
        (w) => { assert.ok(w.state.pending, "the player is asked in both worlds"); assert.equal(w.state.pending.ask.roll, "check"); },
        { by: "Pat", act: (w) => ({ type: "react", prompt: w.state.pending.n, take: answer }) },
        (w) => assert.equal(w.state.pending, undefined),
      ],
    }, { hide: () => {}, plain: () => {} });
  });
}

// Heroic Inspiration on Initiative (#1319): a DM's creature that joins a fight is asked of the DM alone (`askDM`). The goblin "Ghost" is hidden and outside the fight in both worlds; only in the hidden one
// does it have Heroic Inspiration with the instruction `ask`. The DM places it into the arena: its Initiative question stops the action, the DM keeps the roll, and the creature joins in both worlds.
// The question must not tell a player the creature exists or that the table waits (it names a creature the party does not know of until the join reveals it); the join is sent the same.
const ghostOf = (w) => Object.values(w.state.entities).find((e) => e.name === "Ghost");
{
  const answer = null;      // a reroll changes the roll the party is told of in the join, as any new roll does, so only the DM keeping it is a twin
  test(`a hidden creature of the DM's with Heroic Inspiration joining a fight is asked of the DM alone (the DM keeps the roll)`, () => {
    const { plain, hidden } = twin({
      players: ["Pat"],
      setup(w) {
        const s = w.state;
        for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
        w.must({ type: "setting", key: "autoEngage", value: false });
        Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat" });
        w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 8, r: -6 }, name: "Ghost", hidden: true });
        w.putIn();
      },
      steps: [
        { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 } } },
        { by: "dm", act: (w) => ({ type: "place", actor: ghostOf(w).id, to: { q: 2, r: 2 } }) },
        { by: "dm", act: (w) => ({ type: "react", prompt: w.state.pending?.n ?? 0, take: answer }), allowError: true },
        (w) => assert.equal(w.state.pending, undefined),
      ],
    }, (w) => { const g = ghostOf(w); g.inspired = true; g.reactions = { [INSPIRATION]: "ask" }; });
    const asked = (r) => (JSON.stringify(r.raw.dm).match(/"type":"reactionAsked"/g) ?? []).length;
    assert.ok(asked(hidden) > asked(plain), "the hidden case happened: the DM was asked about the creature's Initiative");
    assert.equal(ghostOf(hidden.w).inspired, true);
    const said = JSON.stringify(hidden.raw.Pat);
    for (const bad of ["reactionAsked", "heroic-inspiration", "initiative\"", "\"waiting\":true"]) assert.ok(!said.includes(bad), `Pat was sent ${bad}`);
  });
}

// Heroic Inspiration on Search (#1324): the Perception roll is offered for a reroll on every Search, so the question never says whether anything was there. A goblin hides within sight (Stealth 30,
// which the roll cannot beat) in one world and is absent in the other; the same Search is asked the same, and the rerolled d20 stands in both, with the same bytes sent. (Search always takes a second d20 for Dim Light,
// whether or not anything hides, so the seed the two worlds keep is the same.)
for (const [light, answer] of [["bright", null], ["bright", INSPIRATION], ["dim", null], ["dim", INSPIRATION]]) {
  test(`Search with Heroic Inspiration in ${light} light: a hidden creature near the searcher and none are asked the same (the player ${answer ? "rerolls" : "keeps the roll"})`, () => {
    const { hidden } = twin({
      players: ["Pat"],
      setup(w) {
        const s = w.state;
        for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
        w.must({ type: "setting", key: "autoEngage", value: false });
        if (light === "dim") w.must({ type: "mapEdit", ops: [{ op: "level", level: { id: "ground", light: "dim" } }] });
        w.must({ type: "place", actor: "cleric", to: { q: 0, r: 0 } });
        Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat", inspired: true });
      },
      steps: [
        { by: "Pat", act: { type: "search", actor: "cleric" } },
        (w) => { assert.ok(w.state.pending, "the player is asked in both worlds"); assert.equal(w.state.pending.ask.roll, "check"); },
        { by: "Pat", act: (w) => ({ type: "react", prompt: w.state.pending.n, take: answer }) },
        (w) => assert.equal(w.state.pending, undefined),
      ],
    }, {
      hide(w) {
        w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 }, name: "Ghost", hidden: true });
        const g = Object.values(w.state.entities).find((e) => e.name === "Ghost");
        Object.assign(g, { hiding: { dc: 30 } });
      },
      plain(w) { w.state.seq += 1; },
    });
    assert.ok(Object.values(hidden.w.state.entities).some((e) => e.name === "Ghost" && e.hiding), "the creature stayed hidden");
  });
}
