// A hero set aside under `standIn` (played by the DM's auto-play, which must not wait on itself) whose choice after a hit is set to `ask` (Divine Smite): nothing waits and the choice is not made, as
// docs/specs/on-hit.md (Decision 10) has it; and the DM is told which choice it did not make, in a partial `manual`, as the Reaction questions of such a hero are told in a note (engine/shared.js `ask`,
// `tellDM`). DEBT T367 (1), left by #1635. engine/resolve.js `hitStage`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../src/ai.js";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const turnOf = (s, id) => { for (let i = 0; i < 20 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };

// A paladin of level 5 (Divine Smite, a slot, a Bonus Action) beside a goblin it cannot miss. `claimed`: Pat has the paladin.
function field({ claimed = false, hit = "ask" } = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["rogue", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive({ name: "Ka", class: "paladin", level: 5, subclass: "devotion", abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 16 },
    skills: ["athletics", "religion"], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"] }).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
  if (claimed) ok(apply(s, { type: "claim", entity: "hero", user: "pat", userName: "Pat" }, PAT));
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -3, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  Object.assign(s.entities.m1, { hp: 500, maxHp: 500, ac: 1 });
  if (hit !== "ask") ok(apply(s, { type: "hitChoices", actor: "hero", set: { "divine-smite": hit } }, DM));
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  turnOf(s, "hero");
  return s;
}
// The stand-in's turn played by the brain; every event.
function play(s) {
  const out = [];
  for (let i = 0; i < 12 && current(s) === "hero"; i++) {
    const a = aiStep(s, "hero");
    assert.ok(a, "the brain has something to do");
    const r = ok(apply(s, a, DM));
    out.push(...r.events);
    assert.equal(s.pending, undefined, "nothing waits on a question nobody answers");
  }
  assert.notEqual(current(s), "hero", "its turn ended");
  return out;
}
const smiteNotes = (events) => events.filter((e) => e.type === "manual" && e.partial && e.actor === "hero" && e.name === "Divine Smite");

test("a stand-in hero's hit with Divine Smite set to ask: nothing waits, nothing is cast, and the DM is told which choice was not made", () => {
  for (const claimed of [false, true]) {
    const s = field({ claimed });
    ok(apply(s, { type: "stepAway", actor: "hero", how: "standIn" }, DM));
    const ev = play(s);
    assert.ok(ev.some((e) => e.type === "attack" && e.hit), `it attacked (claimed: ${claimed})`);
    const notes = smiteNotes(ev);
    assert.ok(notes.length >= 1, `the DM is told (claimed: ${claimed}): ${JSON.stringify(ev.map((e) => e.type))}`);
    assert.match(notes[0].text, /Divine Smite/);
    assert.match(notes[0].text, /ask/);
    assert.match(notes[0].text, /not cast/);
    assert.ok(!ev.some((e) => e.type === "cast" && e.actor === "hero"), "Divine Smite was not cast");
    assert.deepEqual(viewEvents(ev, s, PAT).filter((e) => e.type === "manual"), [], "a partial `manual` is the DM's alone");
  }
});

test("no note where the choice is not `ask`: `never` says nothing, `always` casts it", () => {
  const s = field({ hit: "never" });
  ok(apply(s, { type: "stepAway", actor: "hero", how: "standIn" }, DM));
  assert.deepEqual(smiteNotes(play(s)), []);
  const t = field({ hit: "always" });
  ok(apply(t, { type: "stepAway", actor: "hero", how: "standIn" }, DM));
  const ev = play(t);
  assert.deepEqual(smiteNotes(ev), [], "nothing is left to the DM");
  assert.ok(ev.some((e) => e.type === "damage" && /Smite|Divine/.test(JSON.stringify(e)) || e.type === "cast"), "it was cast");
});

test("a hero that is not set aside is asked as before: the DM's question waits, and there is no note", () => {
  const s = field();
  s.encounter.budget.action = 1;
  const r = ok(apply(s, { type: "attack", actor: "hero", target: "m1", attack: "longsword" }, DM));
  assert.equal(s.pending?.ask?.trigger, "ownHit", JSON.stringify(r.events.map((e) => e.type)));
  assert.deepEqual(smiteNotes(r.events), []);
});

// ---- Said once a fight (DEBT T370 (4), #1654) ----
const hits = (events) => events.filter((e) => e.type === "attack" && e.actor === "hero" && e.hit).length;

test("the note for a stand-in's unmade choice is said at the first hit of a fight only, and says it will not be offered again", () => {
  for (const claimed of [false, true]) {
    const s = field({ claimed });
    ok(apply(s, { type: "stepAway", actor: "hero", how: "standIn" }, DM));
    const first = play(s);
    assert.ok(hits(first) >= 2, `Extra Attack: it hit more than once in its turn (${hits(first)})`);
    assert.equal(smiteNotes(first).length, 1, `one note for the whole turn (claimed: ${claimed})`);
    assert.match(smiteNotes(first)[0].text, /will not be offered again this fight/);
    // the next turns of the same fight: more hits, no note
    let later = 0;
    for (let i = 0; i < 2; i++) {
      turnOf(s, "hero");
      const ev = play(s);
      later += hits(ev);
      assert.deepEqual(smiteNotes(ev), [], `no note at a later hit (claimed: ${claimed})`);
    }
    assert.ok(later >= 2, "it did hit again");
    assert.ok(s.encounter.told && Object.keys(s.encounter.told).length === 1, JSON.stringify(s.encounter.told));
  }
});

test("the mark goes with the fight: the next fight says it again at its first hit", () => {
  const s = field();
  ok(apply(s, { type: "stepAway", actor: "hero", how: "standIn" }, DM));
  assert.equal(smiteNotes(play(s)).length, 1);
  ok(apply(s, { type: "endEncounter" }, DM));
  assert.equal(s.encounter, null);
  assert.equal(s.entities.hero.away, undefined, "stepping away ended with the fight");
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  turnOf(s, "hero");
  ok(apply(s, { type: "stepAway", actor: "hero", how: "standIn" }, DM));
  assert.equal(s.encounter.told, undefined, "a fresh fight has no mark");
  assert.equal(smiteNotes(play(s)).length, 1, "said again in the new fight");
});

test("the mark is the DM's alone: no player is sent it, in the view", () => {
  const s = field({ claimed: true });
  ok(apply(s, { type: "stepAway", actor: "hero", how: "standIn" }, DM));
  play(s);
  assert.ok(s.encounter.told, "the DM's state has it");
  const v = view(s, PAT);
  assert.ok(!("told" in v.encounter), JSON.stringify(Object.keys(v.encounter)));
  assert.ok(!JSON.stringify(v).includes("told"), "nowhere in what Pat is sent");
  assert.ok(!Object.keys(v.encounter.flags).some((k) => /divine|told/.test(k)), "not in the fight's flags, which players are sent");
});
