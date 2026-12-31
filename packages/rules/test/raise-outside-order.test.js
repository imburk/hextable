// #2391 (second play test of 31 Dec, finding 2): a creature that died before Initiative is not in the order. A spell aimed at the dead takes its body where it lies inside the arena, and the revived creature joins
// the fight as one that arrives in it does.
import assert from "node:assert/strict";
import { test } from "node:test";
import { derive } from "../src/derive.js";
import { apply, current, makeEntity } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { view } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const cleric = { name: "Pia", class: "cleric", level: 5, subclass: "life", abilities: { str: 10, dex: 10, con: 14, int: 10, wis: 18, cha: 10 }, skills: ["insight", "medicine"], spells: ["revivify", "cure-wounds"] };

// Pia (Pat's) beside the dead fighter on open grass, a bandit too far to matter; the fight is called after the fighter died.
function table(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (id !== "fighter") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  s.entities.pia = makeEntity(derive(cleric).record, { id: "pia", kind: "pc", side: "party", owner: "pat", ownerName: "Pat", pos: { q: 0, r: 0, z: 0 } });
  s.entities.pia.sheet = structuredClone(cleric);
  s.entities.fighter.pos = { q: 1, r: 0, z: 0 };
  const foe = ok(apply(s, { type: "spawn", monster: "bandit", at: { q: 4, r: 0 } }, DM)).events[0].id;
  Object.assign(s.entities[foe], { hp: 500, maxHp: 500 });
  ok(apply(s, { type: "harm", actor: "fighter", amount: 9999, dtype: "necrotic" }, DM));
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 6 }, DM));
  toTurn(s, "pia");
  return { s, foe };
}
function toTurn(s, id) {
  for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), id);
}
const revivify = (s, ctx = PAT) => apply(s, { type: "cast", actor: "pia", spell: "revivify", target: "fighter" }, ctx);
const inOrder = (s, id) => s.encounter.order.some((o) => o.id === id);

test("a body that died before Initiative is revived, joins the order, takes its turn and shares the end of the fight", () => {
  const { s, foe } = table();
  assert.equal(inOrder(s, "fighter"), false, "the dead are not in the order");
  const r = ok(revivify(s));
  assert.deepEqual([s.entities.fighter.dead, s.entities.fighter.hp], [false, 1]);
  assert.ok(inOrder(s, "fighter"));
  assert.equal(current(s), "pia", "the turn in play is not moved");
  assert.ok(r.events.some((e) => e.type === "joined" && e.id === "fighter"));
  assert.ok(view(s, PAT).encounter.order.some((o) => o.id === "fighter"), "the player is sent the new place");
  ok(apply(s, { type: "endTurn", actor: "pia" }, PAT));
  toTurn(s, "fighter");
  assert.deepEqual(s.encounter.budget.action, 1);
  ok(apply(s, { type: "endTurn", actor: "fighter" }, DM));
  const end = ok(apply(s, { type: "harm", actor: foe, amount: 9999, dtype: "slashing" }, DM));
  assert.equal(s.encounter, null, "the fight is won");
  assert.ok(end.events.some((e) => e.type === "encounterEnd" && e.result === "victory"));
  assert.deepEqual([...s.conclusion.party].sort(), ["fighter", "pia"]);
});

test("what is still refused, with nothing changed: a body outside the arena, one someone stands on, out of reach, and the living outside the battle", () => {
  const { s } = table();
  const refuse = (state, action, re) => {
    const before = JSON.stringify(state), r = apply(state, action, DM);
    assert.equal(r.ok, false);
    assert.match(r.error, re);
    assert.equal(JSON.stringify(state), before, "nothing changed");
  };
  const cast = { type: "cast", actor: "pia", spell: "revivify", target: "fighter" };
  const out = structuredClone(s); delete out.encounter.arena["1,0"];
  refuse(out, cast, /Brenna is outside the battle/);
  const far = structuredClone(s); far.entities.fighter.pos = { q: 3, r: 0, z: 0 };
  refuse(far, cast, /reaches touch/);
  const over = structuredClone(s);
  Object.values(over.entities).find((e) => e.side === "foe").pos = { ...over.entities.fighter.pos };
  refuse(over, cast, /stands where/);
  const up = structuredClone(s);
  Object.assign(up.entities.fighter, { dead: false, hp: 5 });
  refuse(up, { type: "cast", actor: "pia", spell: "cure-wounds", target: "fighter" }, /Brenna is outside the battle/);
});

// #2391, finding 4: one revival, one by-hand note.
const cards = (r) => r.events.filter((e) => e.type === "manual");
test("one revival, one note for the DM: what was not taken and what to judge, nothing said twice", () => {
  const { s } = table();
  const m = cards(ok(revivify(s)));
  assert.equal(m.length, 1);
  assert.equal(m[0].text, "Revivify brought Brenna back. It took nothing for the spell (it uses up a diamond worth 300 GP or more): a table that tracks materials takes it from the party's gear. The DM judges what the engine cannot see: if Brenna died of old age the spell should not have worked, so undo this cast. Missing body parts stay missing.");
});

test("on a table that tracks materials the note says what was taken, once", () => {
  const { s } = table();
  ok(apply(s, { type: "setting", key: "spell-materials", value: "track" }, DM));
  s.entities.pia.gear = ["Diamond (300 GP)"];
  const m = cards(ok(revivify(s)));
  assert.equal(m.length, 1);
  assert.match(m[0].text, /^Revivify brought Brenna back\. The engine took Diamond \(300 GP\) from Pia: the DM does not take it again\. The DM judges .* stay missing\.$/i);
});

test("Raise Dead and Resurrection keep their own judgements in the one note", () => {
  for (const [spell, own] of [["raise-dead", /must not have been Undead/], ["resurrection", /restores missing body parts, which the DM applies/]]) {
    const { s } = table();
    s.entities.pia.spells.push(spell);
    s.entities.pia.slots[7] = s.entities.pia.slotsMax[7] = 1; s.entities.pia.slots[5] = s.entities.pia.slotsMax[5] = 1;
    ok(apply(s, { type: "endEncounter" }, DM));
    const r = ok(apply(s, { type: "cast", actor: "pia", spell, target: "fighter" }, DM));
    const m = cards(r).filter((e) => e.name.toLowerCase().replace(" ", "-") === spell);
    assert.equal(m.length, 1, spell);
    assert.match(m[0].text, own);
    assert.match(m[0].text, /brought Brenna back\. It took nothing/);
    assert.doesNotMatch(m[0].text, /old age the spell|stays missing|\w: the DM checks/);
    assert.ok(s.todo.cards.filter((c) => c.name === m[0].name).every((c) => c.waits), "it waits for the DM as the step did");
  }
});
