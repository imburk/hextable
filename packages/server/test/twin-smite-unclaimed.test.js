// #1527 (DEBT T270), its review: a party character nobody has claimed is asked about Divine Smite through the DM, and the question stops the action as a claimed hero's does. Where
// the hero hit a creature the party does not know of, a table that waits would tell every player of the hit: nobody at the table but the DM is asked, so `{ waiting: true }` could
// only be about something they are sent nothing of. The question is then the DM's alone (`hush`, engine/resolve.js `hitStage`; view-events.js `viewPrompt` sends no player a word).
//
// The twin: a fight is on with a goblin the party sees, and it is the turn of Ka, a paladin nobody has claimed. In the hidden world the DM has put a goblin the party does not know
// of beside Ka (hidden, and in the fight's order, put there by hand; the plain world burns its id, DEBT T11). The DM plays Ka's Longsword at it and the action stops to ask the DM; in the plain world there is
// nothing there to strike, and the DM instead sets Ka's instruction for Divine Smite to what it already is (`ask`), which no player is told of: one accepted
// action in each world, as every accepted action sends each player its number. While the question waits Pat is sent the same bytes in both, full views included.
// The twin stops there: what the strike itself tells once it is answered (the hero's action spent on a creature nobody is sent) is the older gap of a strike at such a creature, whoever makes it (DEBT T259).
// With the guard out (`hush` not set) it fails: Pat is sent `prompt: { waiting: true }` in the hidden world only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { current, makeEntity } from "../../rules/src/engine.js";
import { derive } from "../../rules/src/derive.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -9, r: 0 };      // outside the arena: a creature spawned here does not join the fight (joining would reveal it)
const KA = { name: "Ka", class: "paladin", level: 5, subclass: "devotion", abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 16 }, skills: ["athletics", "religion"],
  choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"] };
const turnOf = (w, id) => { for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id, "the turn"); };

// #1819: the question is spared where the hit alone puts a foe the party KNOWS of down (hitchoices.js `previewable`); a creature the party does not know of is asked whatever its Hit Points, so that
// a missing question cannot tell a player that the hidden creature went down (or would have). Run with the creature at 500 Hit Points and at 1.
for (const lurkerHp of [500, 1]) {
  test(`the DM's question at an unclaimed hero's hit on a creature the party does not know of tells no player that the table waits (the creature has ${lurkerHp} Hit Points)`, () => {
    const { plain, hidden } = twin({
      players: ["Pat"],
      setup(w) {
        const s = w.state;
        for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
        w.must({ type: "setting", key: "autoEngage", value: false });
        ["wizard", "fighter", "rogue", "cleric"].forEach((id, i) => { w.must({ type: "place", actor: id, to: { q: -4, r: i } }); });
        Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat" });
        s.entities.ka = makeEntity(derive(KA).record, { id: "ka", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
        assert.equal(s.entities.ka.owner ?? null, null, "nobody has claimed Ka");
        w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 0 }, name: "Seen" });
        Object.assign(byName(w, "Seen"), { hp: 500, maxHp: 500 });
        w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 });
        turnOf(w, byName(w, "Ka").id);
      },
      steps: [
        { by: "dm", act: (w) => (byName(w, "Lurker")
          ? { type: "attack", actor: byName(w, "Ka").id, target: byName(w, "Lurker").id, attack: "longsword" }
          : { type: "hitChoices", actor: "ka", set: { "divine-smite": "ask" } }) },
      ],
    }, {
      hide(w) {
        w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
        // A creature that joins a fight is revealed (world.js `joinEncounter`) and the DM cannot hide one in a fight, so it is put beside Ka and at the end of the order by hand, still hidden:
        // what a creature the DM hid before the fight and that the fight's start did not find would be (as twin-worlds.test.js sets the mark directly once a fight has begun).
        const o = byName(w, "Lurker"), enc = w.state.encounter;
        Object.assign(o, { pos: { q: 1, r: 0, z: 0 }, hp: lurkerHp, maxHp: 500, ac: 1 });
        enc.order.push({ id: o.id, init: -5, dex: o.abil.dex });
        assert.ok(unknown(w.state, o) && w.state.encounter.order.some((x) => x.id === o.id), "the party does not know of it, and it is in the fight");
        assert.equal(current(w.state), "ka", "still Ka's turn");
      },
      plain(w) { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; },      // its id is spent in both worlds (DEBT T11)
    });
    // The hidden case happened: the action stopped on the DM's question about the hit on the creature, and waits.
    const p = hidden.w.state.pending;
    assert.ok(p, "the DM is asked");
    assert.ok(p.n < 0 && p.ask.trigger === "ownHit" && p.ask.reactor === byName(hidden.w, "Ka").id && p.ask.target === byName(hidden.w, "Lurker").id);
    assert.equal(p.ask.hush, true);
    assert.equal(plain.w.state.pending, undefined);
    const said = JSON.stringify(hidden.raw.Pat);
    for (const bad of ["reactionAsked", "ownHit", "\"waiting\":true", "Lurker"]) assert.ok(!said.includes(bad), `Pat was sent ${bad}`);
  });
}
