// The `guide` section of an adventure module: a guided first game's words for each scripted turn (docs/specs/guided-scenario.md, G2, #1774).
// The module is the worked example's mill from the test fixture, with two of the starter heroes as its pregens.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { lintAdventure, readAdventureJson, refusal, rewriteAssets, startAdventure } from "../src/adventure.js";
import { PREGEN_SHEETS } from "../src/content/index.js";

const FIXTURE = readFileSync(new URL("./fixtures/adventure-flooded-mill.json", import.meta.url), "utf8");
const HASH = "sha256:" + "4".repeat(64);
const GUIDE = () => ({
  scripted: 2, skip: true, opening: [{ type: "startEncounter", center: { q: 0, r: 0 }, radius: 20 }],
  turns: [
    { id: "r1-bran", round: 1, actor: "bran", sees: "Rats pour out of the cellar.", do: "Attack the nearest rat with your longsword.", why: "It is next to you.", rule: "An attack roll is a d20 plus your bonus against the target's Armour Class.",
      control: { action: "attack", pick: "longsword" }, expect: [{ type: "attack", attack: "longsword" }], video: "vid-r1-bran" },
    { id: "r1-rats", round: 1, dm: true, encounter: "cellar-rats", cue: "The rats swarm the nearest hero.", expect: [{ type: "dodge", creature: 1 }] },
    { id: "r2-isolt", round: 2, actor: "isolt", do: "Cast a cantrip at a rat." },
  ],
  hints: [{ from: 3, text: "The rats flee when half of them are down." }],
  videos: [{ id: "vid-r1-bran", title: "Bran, round 1: an attack roll", seconds: 30, picture: "a-gate", link: null }, { id: "vid-sheet-bran", title: "Meet Bran", sheet: "bran", link: "https://example.org/v/bran" }],
});
function mill(change) {
  const r = readAdventureJson(FIXTURE);
  assert.ok(r.ok, r.problems?.join("; "));
  const u = r.unpacked;
  u.data.pregens = [{ id: "bran", sheet: { ...structuredClone(PREGEN_SHEETS.fighter), name: "Bran" } }, { id: "isolt", sheet: { ...structuredClone(PREGEN_SHEETS.wizard), name: "Isolt" } }];
  u.data.guide = GUIDE();
  change?.(u.data.guide, u);
  return u;
}
const problems = (u) => refusal(lintAdventure(u), 50).join("\n");
const refused = (change, words) => { const r = lintAdventure(mill(change)); assert.equal(r.ok, false, "refused"); assert.match(refusal(r, 50).join("\n"), words); };

test("a module with a guide lints clean, and starts and plays as one without", () => {
  const r = lintAdventure(mill());
  assert.ok(r.ok, problems(mill()));
  const a = startAdventure(mill(), 5, { hash: HASH, party: "pregens" }), b = startAdventure(mill((g, u) => { delete u.data.guide; }), 5, { hash: HASH, party: "pregens" });
  assert.equal(JSON.stringify(a), JSON.stringify(b), "the guide changes nothing in the game state");
});

test("a guide's references must resolve: heroes, encounters, videos, actions, pictures", () => {
  refused((g) => { g.turns[0].actor = "nobody"; }, /guide\/turns\/r1-bran\/actor: the hero "nobody" is not one of this module's pregens/);
  refused((g) => { g.turns[1].encounter = "no-such"; }, /guide\/turns\/r1-rats\/encounter: the encounter "no-such" is not in this module/);
  refused((g) => { g.turns[0].video = "vid-nope"; }, /guide\/turns\/r1-bran\/video: the video "vid-nope" is not in the guide's videos/);
  refused((g) => { g.turns[0].control.action = "teleportEverywhere"; }, /control\/action: "teleportEverywhere" is not an action of this game/);
  refused((g) => { g.turns[0].expect[0].type = "win"; }, /expect\/0\/type: "win" is not an action of this game/);
  refused((g) => { g.turns[0].expect[0].actor = "pc1"; }, /expect\/0\/actor: is left out/);
  refused((g) => { g.turns[1].expect[0].actor = "m1"; }, /r1-rats\/expect\/0\/actor: is left out: a cue to the DM names its creature by "creature"/);
  refused((g) => { g.turns[1].expect[0].creature = 0; }, /r1-rats\/expect\/0\/creature: must be the creature's place in the encounter/);
  refused((g) => { g.turns[0].expect[0].creature = 1; }, /r1-bran\/expect\/0\/creature: is for a cue to the DM/);
  refused((g) => { g.opening[0].type = "nope"; }, /guide\/opening\/0: "nope" is not an action of this game/);
  refused((g) => { g.videos[0].picture = "a-none"; }, /guide\/videos\/vid-r1-bran\/picture: no picture "a-none"/);
  refused((g) => { g.videos[1].sheet = "nobody"; }, /guide\/videos\/vid-sheet-bran\/sheet: the hero "nobody"/);
});

test("a guide's shape is checked: rounds, one turn per hero a round, player and DM fields kept apart", () => {
  refused((g) => { g.scripted = 0; }, /guide\/scripted: must be the number of rounds on rails, 1 to 10/);
  refused((g) => { g.scripted = 11; }, /guide\/scripted: must be the number of rounds on rails/);
  refused((g) => { g.turns[2].round = 3; }, /guide\/turns\/r2-isolt\/round: must be a scripted round, 1 to 2/);
  refused((g) => { g.turns.push({ id: "r1-bran-2", round: 1, actor: "bran", do: "Again." }); }, /guide\/turns\/r1-bran-2: a second turn for the same hero in round 1/);
  refused((g) => { g.turns.push({ ...g.turns[0] }); }, /guide\/turns\/r1-bran: its id is used twice/);
  refused((g) => { delete g.turns[2].do; }, /guide\/turns\/r2-isolt\/do: needs the one thing the player is asked to do/);
  refused((g) => { g.turns[1].do = "Swarm."; }, /guide\/turns\/r1-rats\/do: is for a player's turn/);
  refused((g) => { g.turns[0].cue = "x"; }, /guide\/turns\/r1-bran\/cue: is for a cue to the DM/);
  refused((g) => { g.turns[0].colour = "red"; }, /guide\/turns\/r1-bran: "colour" is not a field a module has here/);
  refused((g) => { g.skip = "yes"; }, /guide\/skip: must be true or false/);
  refused((g) => { g.hints[0].from = 0; }, /guide\/hints\/0\/from: must be the round the hint starts/);
  refused((g) => { g.turns[0].do = "x".repeat(2001); }, /guide\/turns\/r1-bran\/do: is 2,001 letters long; the most is 2,000/);
});

test("a video link is an https address the DM typed, or null while the video is not made", () => {
  for (const bad of ["http://example.org/v", "javascript:alert(1)", "https://", "example.org/v", 7]) refused((g) => { g.videos[1].link = bad; }, /guide\/videos\/vid-sheet-bran\/link: (must be an https:\/\/ address|needs an address)/);
  assert.ok(lintAdventure(mill((g) => { g.videos[1].link = null; })).ok);
});

test("the table's picture ids replace a guide video's, and a picture the table lacks is left out", () => {
  const u = mill();
  const { data } = rewriteAssets(u.data, { "a-gate": "asset-0123456789abcdef" });
  assert.equal(data.guide.videos[0].picture, "asset-0123456789abcdef");
  const none = rewriteAssets(u.data, {}).data;
  assert.equal(none.guide.videos[0].picture, undefined);
});
