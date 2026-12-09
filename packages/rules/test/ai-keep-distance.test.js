// A monster keeps its distance (issue #1545, DEBT T295 (1); docs/specs/ai-casting.md, "Build notes: keeping distance (#1545)"). Cliff Keep's Warden is the SRD
// Archmage: its Arcane Burst is melee or ranged, and its Misty Step is a Bonus Action teleport from a line of its stat block (3 a day). Beside a foe it casts the
// teleport first, to a place out of every foe's reach from which it still shoots, and then attacks at range without walking back in. With no use of Misty Step left,
// with a part of its attack that needs melee, or with no foe in reach, it plays as it always did.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../src/ai.js";
import { apply, current } from "../src/engine.js";
import { apart } from "../src/space.js";
import { unknown } from "../src/vision.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const GRIDS = ["hex", "square"];
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const PARTY = ["fighter", "rogue", "cleric", "wizard"];
const FAR = [{ q: -13, r: 0 }, { q: -13, r: 1 }, { q: -12, r: 0 }, { q: -12, r: 1 }];
const spawned = (r) => r.events.find((x) => x.type === "spawned").id;

// Open grass, the party where `at` says (the rest off the field), the Warden at 0,2 on its turn, everyone with Hit Points to last.
function field(grid, at) {
  const s = newGame(7, grid === "square" ? { grid: "square" } : {});
  for (const id of Object.keys(s.entities)) if (/^m\d+$/.test(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  PARTY.forEach((id, i) => ok(apply(s, { type: "place", actor: id, to: at[i] ?? FAR[i] }, DM)));
  const id = spawned(ok(apply(s, { type: "spawn", monster: "archmage", at: { q: 0, r: 2 }, name: "Warden" }, DM)));
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 500;
  ok(apply(s, { type: "startEncounter", center: { q: 3, r: 2 }, radius: 10 }, DM));
  for (let i = 0; i < 30 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), id);
  return { s, id };
}
// The monster's turn as the DM's auto-play plays it: every step accepted. Returns the steps and the events.
function turn(s, id) {
  const sent = [], events = [];
  for (let n = 0; n < 25 && s.encounter && current(s) === id; n++) {
    const a = aiStep(s, id);
    assert.ok(a, "the AI has a step");
    sent.push(a);
    const r = apply(s, a, DM);
    assert.ok(r.ok, `${JSON.stringify(a)} was refused: ${r.error}`);
    events.push(...r.events);
  }
  return { sent, events };
}
const foesOf = (s) => PARTY.map((p) => s.entities[p]);
const nearest = (s, id) => Math.min(...foesOf(s).filter((f) => f.pos.q > -5).map((f) => apart(s, s.entities[id], f)));
const attacks = (sent) => sent.filter((a) => a.type === "act" && a.action !== "multiattack").map((a) => a.action);

for (const grid of GRIDS) {
  test(`${grid}: beside a fighter the Warden casts Misty Step first, ends out of reach, and makes its four Arcane Bursts at range without walking in`, () => {
    const { s, id } = field(grid, [{ q: 1, r: 2 }]);
    assert.equal(nearest(s, id), 1);
    const first = aiStep(s, id);
    assert.equal(first.type, "cast");
    assert.deepEqual([first.spell, first.via], ["misty-step", "misty-step"]);
    const before = s.entities[id].uses["misty-step"];
    const { sent, events } = turn(s, id);
    assert.equal(sent[0].spell, "misty-step", "the teleport is the first thing it does");
    assert.equal(s.entities[id].uses["misty-step"], before - 1, "one use of the Misty Step line");
    assert.ok(nearest(s, id) > 1, "out of the fighter's reach");
    assert.deepEqual(sent.filter((a) => a.type === "move" || a.type === "dash" || a.type === "disengage"), [], "it never walks, so it is never walked back in");
    assert.deepEqual(attacks(sent), Array(4).fill("arcane-burst-ranged"), "four ranged bursts");
    assert.ok(!events.some((x) => x.type === "opportunity"), "no Opportunity Attack for a teleport");
    assert.ok(events.some((x) => x.type === "attack" || x.type === "hit" || x.type === "miss" || x.type === "damage"), "and they were made");
    assert.equal(sent.at(-1).type, "endTurn");
  });

  test(`${grid}: it teleports with the last use, and does not walk back in with the Bonus Action spent`, () => {
    const { s, id } = field(grid, [{ q: 1, r: 2 }]);
    s.entities[id].uses["misty-step"] = 1;
    const { sent } = turn(s, id);
    assert.equal(s.entities[id].uses["misty-step"], 0);
    assert.equal(sent[0].spell, "misty-step");
    assert.ok(nearest(s, id) > 1);
    assert.deepEqual(attacks(sent), Array(4).fill("arcane-burst-ranged"));
  });

  test(`${grid}: with no use of Misty Step left it plays as before: its melee bursts at the fighter beside it`, () => {
    const { s, id } = field(grid, [{ q: 1, r: 2 }]);
    s.entities[id].uses["misty-step"] = 0;
    const bare = structuredClone(s);
    bare.entities[id].feats = bare.entities[id].feats.filter((f) => f.id !== "misty-step");
    assert.deepEqual(aiStep(s, id), aiStep(bare, id));
    const { sent } = turn(s, id);
    assert.deepEqual(sent.filter((a) => a.type === "cast"), []);
    assert.deepEqual(attacks(sent), Array(4).fill("arcane-burst"));
    assert.equal(nearest(s, id), 1);
  });

  test(`${grid}: with a part of its attack that needs melee it plays as before`, () => {
    const { s, id } = field(grid, [{ q: 1, r: 2 }]);
    const e = s.entities[id];
    e.actions = e.actions.filter((a) => a.id !== "arcane-burst-ranged");
    const { sent } = turn(s, id);
    assert.deepEqual(sent.filter((a) => a.type === "cast"), []);
    assert.deepEqual(attacks(sent), Array(4).fill("arcane-burst"));
    assert.equal(nearest(s, id), 1);
  });

  test(`${grid}: a creature the party does not know of on the place it would pick: the cast it names is accepted, and it lands out of reach elsewhere`, () => {
    const { s, id } = field(grid, [{ q: 1, r: 2 }]);
    const first = aiStep(s, id);
    assert.equal(first.type, "cast");
    ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: first.hex.q, r: first.hex.r }, name: "Lurker" }, DM));
    const lurker = Object.values(s.entities).find((e) => e.name === "Lurker");
    lurker.hidden = true;
    assert.ok(unknown(s, lurker), "the party does not know of it");
    assert.deepEqual([lurker.pos.q, lurker.pos.r], [first.hex.q, first.hex.r], "it stands where the Warden would have landed");
    const again = aiStep(s, id);
    assert.equal(again.type, "cast", "it casts, it does not end its turn");
    assert.notDeepEqual(again.hex, first.hex, "and not onto the creature");
    ok(apply(s, again, DM));
    const { sent } = turn(s, id);
    assert.deepEqual(sent.filter((a) => a.type === "cast"), [], "nothing else refused or cast");
    assert.ok(nearest(s, id) > 1, "out of the fighter's reach");
  });

  test(`${grid}: a foe not in reach: no teleport for nothing (it plays as with no Misty Step at all)`, () => {
    const { s, id } = field(grid, [{ q: 4, r: 2 }]);
    const bare = structuredClone(s);
    bare.entities[id].feats = bare.entities[id].feats.filter((f) => f.id !== "misty-step");
    assert.deepEqual(aiStep(s, id), aiStep(bare, id));
    const before = s.entities[id].uses["misty-step"];
    const { sent } = turn(s, id);
    assert.deepEqual(sent.filter((a) => a.type === "cast"), []);
    assert.equal(s.entities[id].uses["misty-step"], before);
  });

  test(`${grid}: the choice is the seed's and the state's alone: the same on a copy, and the state it reads is unchanged`, () => {
    const { s, id } = field(grid, [{ q: 1, r: 2 }]);
    const copy = structuredClone(s), was = JSON.stringify(s);
    assert.deepEqual(aiStep(s, id), aiStep(copy, id));
    assert.equal(JSON.stringify(s), was);
  });

  test(`${grid}: a fight played out by the AI on every side, the Warden against the party: no step refused`, () => {
    const s = newGame(7, grid === "square" ? { grid: "square" } : {});
    for (const id of Object.keys(s.entities)) if (/^m\d+$/.test(id)) delete s.entities[id];
    for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
    s.settings.autoEngage = false;
    PARTY.forEach((id, i) => ok(apply(s, { type: "place", actor: id, to: { q: 1 + i, r: 2 } }, DM)));
    const w = spawned(ok(apply(s, { type: "spawn", monster: "archmage", at: { q: 0, r: 2 } }, DM)));
    ok(apply(s, { type: "startEncounter", center: { q: 3, r: 2 }, radius: 10 }, DM));
    let steps = 0, teleports = 0;
    for (let i = 0; i < 300 && s.encounter; i++) {
      const who = current(s);
      if (s.pending) { ok(apply(s, { type: "react", prompt: s.pending.n, take: null }, DM)); continue; }
      const a = aiStep(s, who) ?? { type: "endTurn", actor: who };
      const r = apply(s, a, DM);
      assert.ok(r.ok, `${JSON.stringify(a)} was refused: ${r.error}`);
      steps++;
      if (a.type === "cast" && a.spell === "misty-step") { assert.equal(a.actor, w); teleports++; }
    }
    assert.ok(teleports >= 1 && teleports <= 3, `it teleported ${teleports} times, with three uses a day`);
    assert.equal(s.entities[w].uses["misty-step"], 3 - teleports);
    assert.ok(steps > 3);
  });
}
