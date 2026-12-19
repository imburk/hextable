// Stage O3 of docs/specs/on-hit.md (#1951): a feature's question at a hit (Stunning Strike). The player asked is told what a smite's question tells (the choice, never a hidden creature), and the
// answer's save and condition go out as any feature's do. Three twins: (1) a monk the player has claimed hits a goblin the party sees and answers, with and without a hidden creature in the
// fight; (2) the same monk tries to strike a hidden creature: told no such creature, whatever the instruction; (3) a monk nobody has claimed hits a hidden creature that is in the fight (by hand):
// the question is the DM's alone, and no player is told that the table waits (`hush`, engine/resolve.js `hitStage`; view-events.js `viewPrompt`). With `hush` left out, (3) fails: Pat is sent
// `{ waiting: true }` in the hidden world only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { current, makeEntity } from "../../rules/src/engine.js";
import { derive } from "../../rules/src/derive.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const turnOf = (w, id) => { for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id, "the turn"); };
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -9, r: 0 }, name: "Burnt", hidden: true }); delete w.state.entities[byName(w, "Burnt").id]; };      // an id spent in both worlds (DEBT T11)
const LO = { name: "Lo", class: "monk", level: 5, subclass: "open-hand", abilities: { str: 10, dex: 16, con: 14, int: 10, wis: 16, cha: 8 }, skills: ["acrobatics", "insight"], weapons: ["quarterstaff"] };

function field(w, { owner = true, put = true } = {}) {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2], ["fighter", -8, 3]]) w.must({ type: "place", actor: id, to: { q, r } });
  s.entities.lo = makeEntity(derive(LO).record, { id: "lo", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, ...(owner ? { owner: w.ids.Pat, ownerName: "Pat" } : {}) });
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 }, name: "Seen" });
  Object.assign(byName(w, "Seen"), { hp: 500, maxHp: 500, ac: 1 });
  if (put) w.putIn();      // where the hidden creature goes in; a twin that puts it in by hand once the fight is on leaves this out
  w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 4 });
  turnOf(w, "lo");
}
const lurker = (w, at) => { w.must({ type: "spawn", monster: "goblin-warrior", at, name: "Lurker", hidden: true }); Object.assign(byName(w, "Lurker"), { hp: 500, maxHp: 500, ac: 23 }); w.lurkId = byName(w, "Lurker").id; };

test("on-hit: a player's Stunning Strike, asked at the hit and answered, sends the same with and without a hidden creature beside the fight", () => {
  const { plain, hidden } = twin({
    players: ["Pat", "Sam"],
    setup: (w) => field(w),
    steps: [
      { by: "Pat", act: { type: "hitChoices", actor: "lo", set: { "stunning-strike": "ask" } } },
      { by: "Pat", act: (w) => ({ type: "attack", actor: "lo", attack: "unarmed-strike", target: byName(w, "Seen").id }) },
      { by: "Sam", act: { type: "endTurn", actor: "rogue" }, allowError: true },
      { by: "Sam", act: { type: "hitChoices", actor: "lo", set: { "stunning-strike": "always" } }, allowError: true },
      { by: "Pat", act: (w) => ({ type: "react", prompt: w.state.pending.n, take: "stunning-strike" }) },
      { by: "Pat", act: { type: "endTurn", actor: "lo" } },
    ],
  }, { hide: (w) => lurker(w, { q: -5, r: 4 }), plain: (w) => { lurker(w, { q: -5, r: 4 }); delete w.state.entities[w.lurkId]; } });
  assert.equal(hidden.w.state.entities[hidden.w.lurkId].hidden, true, "the creature the party does not know of is there");
  const text = JSON.stringify(plain.raw.Pat);
  assert.ok(text.includes("ownHit") && text.includes("Stunning Strike"), "Pat was asked");
  assert.ok(text.includes('"abil":"con"'), "and the save was made");
  assert.ok(!JSON.stringify(plain.raw.Sam).includes("ownHit"), "Sam was not told what the question was");
  assert.ok(!JSON.stringify(plain.raw.Sam).includes("stunning-strike\":\"ask"), "nor the instruction");
  for (const who of ["Pat", "Sam"]) for (const world of [plain, hidden]) assert.ok(!/Lurker|"ac":23/.test(JSON.stringify(world.raw[who])), `${who} was told of the hidden creature`);
});

test("on-hit: a Stunning Strike aimed at a hidden creature is answered as for a creature that is not there, whatever the instruction", () => {
  const { plain, hidden } = twin({
    players: ["Pat", "Sam"],
    setup: (w) => field(w),
    steps: [
      { by: "Pat", act: { type: "hitChoices", actor: "lo", set: { "stunning-strike": "ask" } } },
      { by: "Pat", act: (w) => ({ type: "attack", actor: "lo", attack: "unarmed-strike", target: w.lurkId, onHit: [{ feature: "stunning-strike" }] }), allowError: true },
      { by: "Pat", act: (w) => ({ type: "attack", actor: "lo", attack: "unarmed-strike", target: w.lurkId }), allowError: true },
      { by: "Pat", act: { type: "endTurn", actor: "lo" } },
    ],
  }, { hide: (w) => lurker(w, { q: 5, r: 0 }), plain: (w) => { lurker(w, { q: 5, r: 0 }); delete w.state.entities[w.lurkId]; } });
  assert.ok(JSON.stringify(hidden.raw.Pat).includes("No such creature"), "the attempt was answered the same as for a creature that is not there");
  assert.equal(hidden.w.state.entities[hidden.w.lurkId].hp, 500, "nothing was done to it");
  for (const who of ["Pat", "Sam"]) for (const world of [plain, hidden]) assert.ok(!/Lurker|"ac":23|ownHit/.test(JSON.stringify(world.raw[who])), `${who} was told of the hidden creature`);
});

test("on-hit: the DM's question at an unclaimed monk's hit on a creature the party does not know of tells no player that the table waits", () => {
  const { plain, hidden } = twin({
    players: ["Pat"],
    setup: (w) => field(w, { owner: false, put: false }),
    steps: [
      { by: "dm", act: (w) => (byName(w, "Lurker")
        ? { type: "attack", actor: "lo", target: byName(w, "Lurker").id, attack: "unarmed-strike" }
        : { type: "hitChoices", actor: "lo", set: { "stunning-strike": "ask" } }) },
    ],
  }, {
    hide(w) {
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -9, r: 0 }, name: "Lurker", hidden: true });
      // Put beside the monk and at the end of the order by hand, still hidden (a creature that joins a fight is revealed): what one the DM hid before the fight would be (twin-smite-unclaimed.test.js).
      const o = byName(w, "Lurker"), enc = w.state.encounter;
      Object.assign(o, { pos: { q: 0, r: 1, z: 0 }, hp: 500, maxHp: 500, ac: 1 });
      enc.order.push({ id: o.id, init: -5, dex: o.abil.dex });
      assert.ok(unknown(w.state, o) && enc.order.some((x) => x.id === o.id), "the party does not know of it, and it is in the fight");
      assert.equal(current(w.state), "lo", "still Lo's turn");
    },
    plain: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -9, r: 0 }, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; },
  });
  const p = hidden.w.state.pending;
  assert.ok(p, "the DM is asked");
  assert.ok(p.n < 0 && p.ask.trigger === "ownHit" && p.ask.reactor === "lo" && p.ask.target === byName(hidden.w, "Lurker").id && p.ask.options[0].reaction === "stunning-strike");
  assert.equal(p.ask.hush, true);
  assert.equal(plain.w.state.pending, undefined);
  const said = JSON.stringify(hidden.raw.Pat);
  for (const bad of ["reactionAsked", "ownHit", "\"waiting\":true", "Lurker"]) assert.ok(!said.includes(bad), `Pat was sent ${bad}`);
});
