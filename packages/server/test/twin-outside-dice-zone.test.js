// Outside dice, stage O1a, the review of #2233 (findings 1 and 2): a zone walked onto a creature the DM hid, through the table server, in two worlds.
//
// Pat's cleric has Spirit Guardians up (a 15-foot Emanation that moves with her) and rolls her own damage. A creature the DM hid stands where her walk will bring the Emanation:
// alive, dead, or not there. Two twins for each:
//   `alone`   the walk catches the hidden creature and nobody else. No question for dice may be put to Pat (before the fix one was: the damage of the hidden creature), and Pat is
//             sent the bytes she is sent with nothing there.
//   `beside`  the walk catches a goblin the party sees and the hidden creature with it. Pat is asked for the seen goblin's damage, once, in the same words, at the same moment, in
//             every world, and answers the same; what she is sent after is the same.
// A hidden creature's own save and damage are drawn from the table's seed (DEBT T238, not this stage's to close): each world sets the seed to the same value once the walk is done,
// so that what is compared after it is what the question told, not that known debt. In `beside` the seen goblin is made first, so its save is rolled before the hidden one's dice.
// Each twin asserts its hidden case: alive, the DM's own events hold the hidden creature's save in the walk. Tried without the guard: with `asks` always true in effects.js (`amount`),
// the `alone` twin fails for the creature alive (Pat is sent a question).
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../../rules/src/ai.js";
import { current } from "../../rules/src/engine.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -11, r: 6 };       // outside the arena: a creature spawned here and put in by hand does not join the fight
const WHO = ["alive", "dead", "nobody"];
const SPOT = { alone: { q: -5, r: 0 }, beside: { q: 5, r: -1 } }, WALK = { alone: { q: -2, r: 0 }, beside: { q: 2, r: 0 } };
const setup = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  s.map = structuredClone(s.map);                 // the map was changed by hand: a new object, so the views' memo of it is made again in both worlds
  w.must({ type: "setting", key: "autoEngage", value: false });
  w.must({ type: "setting", key: "outsideDice", value: "players" });
  const at = { wizard: { q: -6, r: 5 }, fighter: { q: -4, r: 5 }, rogue: { q: -2, r: 5 }, cleric: { q: 0, r: 0 } };
  for (const [id, to] of Object.entries(at)) { w.must({ type: "place", actor: id, to }); s.entities[id].owner = w.ids.Pat; s.entities[id].ownerName = "Pat"; s.entities[id].hp = s.entities[id].maxHp = 300; }
  Object.assign(s.entities.cleric, { slots: { 1: 4, 3: 3 }, slotsMax: { 1: 4, 3: 3 } });
  s.entities.cleric.spells.push("spirit-guardians");
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Seen" });
  Object.assign(byName(w, "Seen"), { hp: 500, maxHp: 500 });
};
const lurker = (who, where) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  Object.assign(o, { pos: { ...SPOT[where], z: 0 }, side: "wild", hp: 500, maxHp: 500 });
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete s.entities[o.id];
  else assert.ok(unknown(s, o) && !s.encounter?.order.some((x) => x.id === o.id), "the party does not know of it, and it is not in the fight");
  w.lurker = o.id;
};
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true }); const o = byName(w, "Lurker"); w.lurker = o.id; delete w.state.entities[o.id]; };
const check = { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } };
const brain = {
  by: "dm", allowError: true,
  act: (w) => {
    const s = w.state, id = s.encounter ? current(s) : null;
    if (!id) return { type: "check", actor: "wizard", skill: "athletics" };
    return (s.entities[id].side === "party" ? null : aiStep(s, id)) ?? { type: "endTurn", actor: id };
  },
};
const turnOf = (id) => (w) => { for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id, "the turn"); };
const events = (world, who) => world.raw[who].flatMap((m) => m.events ?? []);

for (const where of ["alone", "beside"]) for (const who of WHO) test(`Pat's cleric walks Spirit Guardians onto a creature the DM hid, ${where === "alone" ? "and nobody else" : "beside a goblin the party sees"} (${who}): the questions and the bytes Pat is sent are those with none there`, () => {
  const res = twin({
    players: ["Pat"],
    setup,
    steps: [
      { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 } },
      turnOf("cleric"),
      { by: "Pat", act: { type: "cast", actor: "cleric", spell: "spirit-guardians", slot: 3, choice: "radiant" } },
      { by: "Pat", act: { type: "diceFrom", actor: "cleric", kinds: ["damage"] } },
      { by: "dm", act: { type: "endTurn", actor: "cleric" } },
      turnOf("cleric"),
      // The hidden creature is put in here (`at`), where the walk will bring the Emanation.
      (w) => { w.sentBefore = events(w, "Pat").length; w.dmBefore = events(w, "dm").length; },
      { by: "Pat", act: { type: "move", actor: "cleric", to: WALK[where] } },
      (w) => { w.q = w.state.pending ? structuredClone(w.state.pending.ask) : null; w.prompt = w.raw.Pat.findLast((m) => m.patch?.prompt !== undefined || m.state)?.patch?.prompt ?? null; },
      { by: "Pat", send: { t: "sync" } },
      { by: "Pat", allowError: true, act: (w) => ({ type: "roll", prompt: w.state.pending?.n ?? 99, faces: [2, 3, 4], from: "typed" }) },
      (w) => {
        assert.equal(w.state.pending, undefined, "nothing waits");
        w.asked = events(w, "Pat").slice(w.sentBefore).filter((e) => e.type === "diceAsked");
        w.hurt = events(w, "Pat").slice(w.sentBefore).filter((e) => e.type === "damage");
        w.caught = events(w, "dm").slice(w.dmBefore).some((e) => e.type === "save" && e.id === w.lurker) || (w.q?.sofar ?? []).some((e) => e.type === "save" && e.id === w.lurker);
        w.state.rng = 20262233;        // DEBT T238 (above): the same seed from here on in every world
      },
      check,
      ...Array.from({ length: 6 }, () => brain),
      check,
    ],
  }, { hide: lurker(who, where), plain: burn, at: 6 });
  const hidden = res.hidden, s = hidden.w.state, o = byName(hidden.w, "Lurker");
  if (who === "nobody") assert.equal(o, undefined);
  else assert.ok(o && o.hidden === true && unknown(s, o), "the creature is still hidden, and the party does not know of it");
  assert.ok(!JSON.stringify(hidden.raw.Pat).includes("Lurker") && !JSON.stringify(hidden.raw.Pat).includes(`"${hidden.w.lurker}"`), "Pat is told nothing of the creature, by name or by id");
  // The hidden case happened: alive, the Emanation caught the creature and it saved, unseen.
  assert.equal(hidden.w.caught, who === "alive", "the hidden creature was caught by the walk");
  assert.equal(res.plain.w.caught, false);
  for (const w of [hidden.w, res.plain.w]) {
    if (where === "alone") { assert.equal(w.q, null, "no question for dice"); assert.deepEqual(w.asked, []); assert.deepEqual(w.hurt, []); } else {
      assert.equal(w.asked.length, 1, "one question, for the goblin the party sees");
      assert.deepEqual(w.q.parts, [{ n: 3, sides: 8 }]); assert.equal(w.q.label, "Spirit Guardians damage");
      assert.equal(w.hurt.length, 1); assert.deepEqual(w.hurt[0].dice.map((d) => d.value), [2, 3, 4]);
    }
  }
  assert.deepEqual(hidden.w.asked, res.plain.w.asked);
});
