// G6 (docs/specs/guided-scenario.md, #1778): `npm run adventure -- guide` replays a module's guide on its own seed and reports
// the dice each scripted turn rolled, so an author can see that the scripted fight plays as written. The module is the worked
// example's mill from the test fixture, with two starter heroes as pregens and its rats out in the open.
import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { lintAdventure, readAdventureJson, refusal } from "../src/adventure.js";
import { PREGEN_SHEETS } from "../src/content/index.js";
import { toJsonForm } from "../../client/modulezip.js";
import { replayGuide } from "../../../scripts/adventure.mjs";

const SCRIPT = fileURLToPath(new URL("../../../scripts/adventure.mjs", import.meta.url));
const FIXTURE = readFileSync(new URL("./fixtures/adventure-flooded-mill.json", import.meta.url), "utf8");
const RATS = { encounter: "cellar-rats", creature: 2 };

function mill(change) {
  const r = readAdventureJson(FIXTURE);
  assert.ok(r.ok, r.problems?.join("; "));
  const u = r.unpacked;
  u.data.pregens = [{ id: "bran", sheet: { ...structuredClone(PREGEN_SHEETS.fighter), name: "Bran" } }, { id: "isolt", sheet: { ...structuredClone(PREGEN_SHEETS.wizard), name: "Isolt" } }];
  u.data.encounters[0].creatures[0].hidden = false;
  u.data.start.seed = 7;
  u.data.guide = {
    scripted: 2, opening: [{ type: "startEncounter", center: { q: 0, r: 0 }, radius: 40 }],
    turns: [
      { id: "r1-rats", round: 1, dm: true, encounter: "cellar-rats", cue: "The rats hold back.", expect: [{ type: "dodge", creature: 1 }] },
      { id: "r1-isolt", round: 1, actor: "isolt", do: "Look over the cellar.", expect: [{ type: "check", skill: "perception" }] },
      { id: "r1-bran", round: 1, actor: "bran", do: "Push the door.", expect: [{ type: "check", skill: "athletics" }] },
      { id: "r2-bran", round: 2, actor: "bran", do: "Get ready.", expect: [{ type: "dodge" }] },
    ],
  };
  change?.(u.data.guide, u);
  return u;
}
const problems = (u) => replayGuide(u).problems.join("\n");

let root;
before(() => { root = mkdtempSync(join(tmpdir(), "adventure-guide-")); });
after(() => rmSync(root, { recursive: true, force: true }));

test("the guide's module lints clean, a target written as { encounter, creature } included", () => {
  const u = mill((g) => { g.turns[1].expect = [{ type: "cast", spell: "fire-bolt", target: RATS }]; });
  const r = lintAdventure(u);
  assert.ok(r.ok, refusal(r, 50).join("\n"));
});

test("the replay reports initiative and each scripted turn's dice, and the same seed gives the same dice", () => {
  const a = replayGuide(mill()), b = replayGuide(mill());
  assert.deepEqual(a.problems, []);
  assert.equal(a.lines[0], "Seed 7.");
  assert.match(a.lines[1], /^Initiative: .*isolt \d+.*bran \d+\.$|^Initiative: .*bran \d+.*isolt \d+\.$/);
  assert.deepEqual(a.turns.map((t) => t.id), ["r1-rats", "r1-isolt", "r1-bran", "r2-bran"], "the turns in the order the engine gave them");
  for (const id of ["r1-isolt", "r1-bran"]) assert.match(a.turns.find((t) => t.id === id).dice.join(" "), /^d20 \d+/, `${id} rolled a d20`);
  assert.deepEqual(a.turns, b.turns, "the replay is repeatable");
  const other = replayGuide(mill((g, u) => { u.data.start.seed = 8; }));
  assert.notDeepEqual(other.turns.map((t) => t.dice), a.turns.map((t) => t.dice), "another seed rolls other dice");
});

test("a DM cue's actions go on the turns of the creatures they name, since an encounter's creatures act on their own counts", () => {
  const r = replayGuide(mill((g) => { g.turns[0].expect = [{ type: "dodge", creature: 2 }, { type: "dodge", creature: 1 }]; }));
  assert.deepEqual(r.problems, []);
  const rats = r.turns.find((t) => t.id === "r1-rats");
  assert.equal(rats.by.length, 2, "sent on two turns");
  assert.deepEqual(new Set(rats.by), new Set(["Giant Rat 1", "Giant Rat 2"]));
  assert.equal(r.lines.filter((l) => l.startsWith("  r1-rats ")).length, 2);
});

test("the replay names what goes wrong: no guide, no seed, a refused action, a turn that never comes, a missing creature", () => {
  assert.match(problems(mill((g, u) => { delete u.data.guide; })), /This module has no guide/);
  assert.match(problems(mill((g, u) => { delete u.data.start.seed; })), /start\/seed: the module names no seed/);
  assert.match(problems(mill((g) => { g.turns[1].expect = [{ type: "check", skill: "juggling" }]; })), /guide\/turns\/r1-isolt\/expect\/0: the engine refused .*Unknown skill/);
  assert.match(problems(mill((g) => { g.turns.push({ id: "r2-rats-2", round: 2, dm: true, encounter: "loft-goblins", cue: "x" }); })), /guide\/turns\/r2-rats-2: no creature of the encounter "loft-goblins" had a turn in round 2/);
  assert.match(problems(mill((g) => { g.turns[0].expect[0].creature = 40; })), /r1-rats\/expect\/0: the encounter "cellar-rats" has no creature 40/);
  assert.match(problems(mill((g) => { g.turns[1].expect = [{ type: "cast", spell: "fire-bolt", target: { encounter: "cellar-rats", creature: 40 } }]; })), /r1-isolt\/expect\/0\/target: the encounter "cellar-rats" has no creature 40/);
});

test("the linter refuses a target the module cannot know", () => {
  const refused = (change, words) => { const r = lintAdventure(mill(change)); assert.equal(r.ok, false); assert.match(refusal(r, 50).join("\n"), words); };
  refused((g) => { g.turns[1].expect = [{ type: "cast", spell: "fire-bolt", target: "m2" }]; }, /expect\/0\/target: names who the action is aimed at/);
  refused((g) => { g.turns[1].expect = [{ type: "cast", spell: "fire-bolt", target: { encounter: "no-such", creature: 1 } }]; }, /target\/encounter: the encounter "no-such" is not in this module/);
  refused((g) => { g.turns[1].expect = [{ type: "cast", spell: "cure-wounds", target: { hero: "nobody" } }]; }, /target\/hero: the hero "nobody" is not one of this module's pregens/);
});

test("npm run adventure -- guide prints the replay, and fails with the problem", () => {
  const write = (u, name) => { const f = join(root, name); writeFileSync(f, JSON.stringify(toJsonForm({ manifest: u.manifest, data: u.data, pictures: {} }), null, 2)); return f; };
  const ok = spawnSync(process.execPath, [SCRIPT, "guide", write(mill(), "ok.json")], { encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /^Seed 7\.\nInitiative: .*\nRound 1:\n  r1-rats /);
  const bad = spawnSync(process.execPath, [SCRIPT, "guide", write(mill((g, u) => { delete u.data.start.seed; }), "bad.json")], { encoding: "utf8" });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /start\/seed: the module names no seed/);
});
