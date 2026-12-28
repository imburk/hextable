// #372: what E23 and the move fixes must not change. Scripts recorded on main before #372 (fixtures/e23-main-replay.json,
// made by fixtures/e23-record.mjs from main 727d590) replayed on this branch: every action's events and result, and the
// state at the end, byte for byte (by sha256). With `autoEngage` off every E23 cast; with it on, a player's cast at a foe,
// the DM casting a party member's spell at a foe, and a foe's attack (none of them E23's); and moves with nothing hidden
// (a leader and two followers, peace and the fight a walk starts). On hexes and on the square room.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as E from "../src/engine.js";
import { derive } from "../src/derive.js";
import { typedGame as newGame } from "./fixtures/typed.js";        // recorded when the starters were hand-typed: the game is made that way here (#672)
import { squareRoom } from "./fixtures/square-room.js";
import { kit } from "./e23-kit.js";
import { scenarios, run } from "./e23-scenarios.js";

// #440: a built character now also has an Unarmed Strike, last of its attacks; main's recording has none. `derive` here takes exactly
// that one entry off a record that did not have it on main (no Martial Arts, not listed on the sheet), so the recorded hashes are
// compared as they were, byte for byte: a punch given to anything else (a monster, a starter, a second or wrong one) still fails.
const derive1 = (sheet) => {
  const d = derive(sheet), at = d.record.attacks, last = at.at(-1);
  delete d.record.acBase;      // #674: the base of its Armor Class (for Mage Armor), which main's recording has not
  for (const a of at) if (a.weapon) { delete a.die; delete a.plus; delete a.magic; delete a.trained; }      // #666: what a weapon record now carries for `imbue` (imbue.js), which main's recording has not
  if (last?.id === "unarmed-strike" && !sheet.weapons?.includes("unarmed-strike") && !at.some((a) => a.id === "unarmed-strike-bonus")) at.pop();
  return d;
};
// #630: a fight is numbered by `fightSeq` and no longer by the creature counter `seq`, which main's recording has it take from. So that the recording still
// checks everything else byte for byte, the fight counter is made to read as main's counter did (it is set to `seq` before an action, so a fight begun is numbered
// `seq + 1`) and `seq` is moved on by the one it used to take; the counter itself is then taken out of the state (below).
// #1385: a walk that starts the fight now closes up the followers already inside the arena before Initiative (world.js `catchUp`), where main left them where the column stopped. So that the recording still
// checks everything else byte for byte, that closing up is put back as main had it: a `caughtUp` move of a creature that stood inside the fight's arena (main's own catch-up moves only those outside it) is
// taken out of the events and the creature is set back on the cell its last move before it, or its place before the action, left it on. Anything else of such a walk is main's.
const unclose = (s, was, r) => {
  if (!r.ok || !s.encounter || !Array.isArray(r.events)) return;
  const at = { ...was };
  r.events = r.events.filter((e) => {
    if (e.type !== "moved") return true;
    if (!e.caughtUp) { at[e.id] = e.path.at(-1); return true; }
    if (!at[e.id] || !s.encounter.arena[`${at[e.id].q},${at[e.id].r}`]) return true;
    s.entities[e.id].pos = { ...at[e.id] };
    return false;
  });
};
// #2057: a cast that starts the fight and is not made now says so (a `note` for a party caster; for a monster a `manual` for the DM alone, and its card on the DM's to-do tray). So that the recording still checks everything
// else byte for byte, those words are taken out (of the results, and of the record the state keeps), and the to-do tray is put back as it was before that action.
const unsaid = (s, r, todo) => {
  const said = (e) => /was not cast: Initiative comes first/.test(e.text ?? "");
  if (!r.ok || !Array.isArray(r.events) || !r.events.some(said)) return;
  r.events = r.events.filter((e) => !said(e));
  if (todo) s.todo = todo; else delete s.todo;
};
// #1890: a column keeps to the cells the column has stood on (`march`, movement.js; follow-trail.test.js), so in two of these scripts a follower's way is not the one main took. Main's is put back before hashing, so that
// every other event and the state at the end, the last result included, are still compared byte for byte: `STEPS` is, for each script, what to put back and where it is wanted (the first time it is, and no other).
//   hex: the wizard, a follower already within KEEP_UP of the rogue, main stepped onto a cell nobody had stood on, (-6,2), beside the rogue's place; it now stays where it stood. Main's step is made again, as the last of the walk's moves.
//   square: the rogue's way to the same place began on a cell nobody had stood on, (3,12); it now goes by (3,11), where the leader had walked. The cell is put back in the event.
// And `trail` (the leader's last cells, a new field of the state, version 35) is taken out of the state, as `packs` is.
const STEPS = {
  "hex moves autoEngage false": (s, r) => {
    const w = s.entities.wizard;
    if (!(w.pos.q === -7 && w.pos.r === 2 && r.events.some((e) => e.type === "moved" && e.id === "fighter" && e.path[0].q === -3 && e.path[0].r === 2))) return false;
    w.pos = { q: -6, r: 2, z: 0 };
    const at = r.events.map((e) => e.type).lastIndexOf("moved");
    r.events.splice(at + 1, 0, { type: "moved", id: "wizard", path: [{ q: -6, r: 2, z: 0 }] });
    return true;
  },
  "square moves autoEngage false": (s, r) => {
    const e = r.events.find((x) => x.type === "moved" && x.id === "rogue" && x.path[0].q === 3 && x.path[0].r === 11);
    if (!e) return false;
    e.path[0] = { q: 3, r: 12, z: 0 };
    return true;
  },
};
let putBack = null;
const apply = (s, a, ctx) => {
  s.fightSeq = s.seq;
  const todo = structuredClone(s.todo);
  const was = Object.fromEntries(Object.values(s.entities).map((e) => [e.id, { ...e.pos }]));
  const r = E.apply(s, a, ctx);
  if (putBack && r.ok && putBack(s, r)) putBack = null;
  unclose(s, was, r);
  unsaid(s, r, todo);
  if (r.ok && s.fightSeq === s.seq + 1) s.seq++;
  return r;
};
// #1262: outside a fight the party walks in lockstep, so a walk is told as the leader's cells and the followers' cells in turn (`moved` events of one cell, each with the `tick` of the leader's cell
// it was taken with) where main told the leader's whole way and then each follower's. A walk told so is put back as main told it before hashing: from the first lockstep `moved` on, the run of `moved`
// events is joined by creature (paths in order, in the order the creatures first moved), and `tick` is taken out. Nothing else is changed: every other event, the order of the rest, and the state at the end are
// still byte for byte main's, so the final places of everyone (the state) and what a walk found, sprang or began are pinned as before.
const unlockstep = (x) => {
  const r = JSON.parse(x);
  if (!Array.isArray(r) || !Array.isArray(r[2]) || !r[2].some((e) => e.type === "moved" && "tick" in e)) return x;
  const ev = r[2], from = ev.findIndex((e) => e.type === "moved" && "tick" in e);
  let to = from;
  while (to < ev.length && ev[to].type === "moved") to++;
  const by = new Map();
  for (const e of ev.slice(from, to)) { const { tick, ...rest } = e; if (by.has(e.id)) by.get(e.id).path.push(...rest.path); else by.set(e.id, rest); }
  r[2] = [...ev.slice(0, from), ...by.values(), ...ev.slice(to)];
  return JSON.stringify(r);
};
const M = { apply, current: E.current, makeEntity: E.makeEntity, derive: derive1, newGame, squareRoom };
const REC = JSON.parse(readFileSync(new URL("./fixtures/e23-main-replay.json", import.meta.url), "utf8")).scenarios;
const sha = (x) => createHash("sha256").update(x).digest("hex");
// #1297 (W82 6): Ritual Adept's feature text is reworded (it now says what #980 built); main's text is put back before hashing, as the record of a walk is.
const RITUAL_NOW = "\"text\":\"Cast a Ritual spell from your spellbook as a Ritual without preparing it. The engine builds Ritual casts (10 minutes longer, no slot) but holds no spellbook, so it casts only the spells the Wizard has prepared; the DM checks the spellbook and makes the cast.\"";
const RITUAL_MAIN = "\"text\":\"Cast any Ritual spell in your spellbook as a Ritual without preparing it. Ritual casting is not built.\"";

test("the recorded scenarios are all there", () => {
  assert.deepEqual(scenarios(kit(M)).map((x) => x.name), Object.keys(REC));
});
// #585: each script is played with the table rule `strikeFirst` 'off' (a new table) and 'casts' (a table saved before #585):
// both give main's events and states, the setting itself taken out of the state.
for (const sf of ["off", "casts"]) for (const sc of scenarios(kit(M), sf)) {
  test(`as on main (strikeFirst ${sf}): ${sc.name}`, () => {
    // Recorded at state version 23; the version has moved since (24, #390; 25, #557; 26, #579; 27, #585; 31, #726 job 5; 37, #2197; 38, #2207; 39, #2233; 40, #2256) and nothing else in the state: the version is read back as it was, and `packs: []` and `scoreRolls: {}` (also new) are left out (a new game holds none of the places of a world, #579).
    // #523 (addition F of homebrew-subclasses.md) adds `whit:<attacker>:<target>` to a fight's flags after a weapon hit: only those keys are taken out, so the pin still checks everything else is as on main.
    // #1325 (adventure modules, A2): a new game holds an empty campaign, `"campaign":{"order":[],"current":null,"modules":{}}`, taken out as `packs` is.
    // #2024: a fight's `encounter` carries `knew`, the ids of the foes the party knew of at the call (resolve.js); main's recording has none, so it is taken out as `trail` is: the events and every other byte of the state are still main's.
    // #2208: an `attack` event, in a result and in the state's timeline, says which weapon and how it was used (for the figure's move), which main's recording has not: the two fields are taken out.
    // #836 (swimming): the map is format 3 and each water tile has `"depth":10`; both are put back as they were (format 2, no depth) before hashing.
    const fix = STEPS[sc.name];
    const made = sc.make;
    sc.make = () => { const s = made(); putBack = fix ?? null; return s; };
    putBack = null;
    const got = run(M, sc).map((x) => sha(unlockstep(x).split(RITUAL_NOW).join(RITUAL_MAIN).replace(/^\{"version":40,/, '{"version":23,').replace(/,"depth":10/g, '').replace(/"format":3/g, '"format":2').replace(/("type":"attack","actor":"[^"]*","target":"[^"]*","name":"[^"]*"),"weapon":"[^"]*","use":"[^"]*"/g, '$1').replace(',"scoreRolls":{}', '').replace(/,"trail":\[[^\]]*\]/g, '').replace(/,"knew":\[[^\]]*\]/g, '').replace(',"packs":[]', '').replace(',"campaign":{"order":[],"current":null,"modules":{}}', '').replace(/"whit:[^"]*":true,?/g, '').replace(',"strikeFirst":"casts"', '').replace(/,"fightSeq":\d+/, '').replace(/,\{"t":\d+,[^{}]*was not cast: Initiative comes first[^{}]*\}/g, '').replace(/,\}/g, '}')));
    assert.equal(got.length, REC[sc.name].length, "as many results");
    got.forEach((h, i) => assert.equal(h, REC[sc.name][i], `result ${i} of ${got.length} (the last is the state)`));
  });
}
