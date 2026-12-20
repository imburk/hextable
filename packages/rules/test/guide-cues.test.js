// G3 (docs/specs/guided-scenario.md, Decision 3; #1775): a guided game's cue is private, sent at the start of a scripted turn to the player of
// the hero whose turn it is and to the DM, worked out from the module's guide, the round and the turn and never stored; any player may
// turn the guide off for themselves (`guide { off: true }`, kept as `campaign.guideOff`); from round `scripted + 1` the cue is hints only.
// The module is the worked example's mill from the test fixture, with two pregens (Bran, Isolt) and its rats out in the open, as in G6's test.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { readAdventureJson, startAdventure } from "../src/adventure.js";
import { PREGEN_SHEETS } from "../src/content/index.js";
import { apply } from "../src/engine.js";
import { view, viewGuide, viewGuideVideos } from "../src/view.js";

const FIXTURE = readFileSync(new URL("./fixtures/adventure-flooded-mill.json", import.meta.url), "utf8");
const DM = { role: "dm", userId: "dana" }, PAT = { role: "player", userId: "pat" }, SAM = { role: "player", userId: "sam" };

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
      { id: "r1-rats", round: 1, dm: true, encounter: "cellar-rats", cue: "The rats hold back.", expect: [{ type: "dodge", creature: 1 }, { type: "dodge", creature: 3 }] },
      { id: "r1-isolt", round: 1, actor: "isolt", sees: "Rats in the dark.", do: "Stay behind Bran and shield him.", why: "He holds the door.", rule: "Shield is a Reaction.",
        control: { action: "follow", pick: "bran" }, expect: [{ type: "follow", target: { hero: "bran" } }], video: "vid-isolt" },
      { id: "r1-bran", round: 1, actor: "bran", do: "Push the door.", expect: [{ type: "check", skill: "athletics" }] },
      { id: "r2-bran", round: 2, actor: "bran", do: "Get ready.", expect: [{ type: "dodge" }] },
    ],
    hints: [{ from: 3, text: "Fight as you like now." }, { from: 9, text: "Not yet." }],
    videos: [{ id: "vid-isolt", title: "A first cantrip", seconds: 30, link: "https://example.com/fire-bolt" }, { id: "vid-bran", title: "Meet Bran", sheet: "bran", link: null },
      { id: "vid-spare", title: "Nobody's", link: null }],
  };
  change?.(u.data.guide, u);
  return u;
}

// A guided game of the mill: Pat plays Bran (pc1), Sam plays Isolt (pc2). `run`: the DM has chosen the guided version.
function game(change, { run = true } = {}) {
  const u = mill(change), alias = u.manifest.module.id;
  const s = startAdventure(u, 7, { party: "pregens", guided: true, hash: "a".repeat(64) });
  s.entities.pc1.owner = "pat";
  s.entities.pc2.owner = "sam";
  const modules = { [alias]: { manifest: u.manifest, data: u.data } };
  if (run) ok(s, { type: "guide", module: alias }, DM);
  return { s, u, alias, modules, cue: (who) => viewGuide(s, who, modules) };
}
const ok = (s, a, ctx) => { const r = apply(s, a, ctx); assert.ok(r.ok, r.error); return r; };
const no = (s, a, ctx, re) => { const r = apply(s, a, ctx); assert.equal(r.ok, false); assert.match(r.error, re); return r; };
const whose = (s) => s.encounter.order[s.encounter.turn].id;
const next = (s) => ok(s, { type: "endTurn", actor: whose(s) }, DM);
const until = (s, id) => { for (let i = 0; i < 40 && whose(s) !== id; i++) next(s); assert.equal(whose(s), id); };

test("before a fight, and with no guided version chosen, nobody is sent a cue", () => {
  const g = game();
  assert.equal(g.cue(DM), undefined, "no fight yet");
  const h = game(undefined, { run: false });
  ok(h.s, h.u.data.guide.opening[0], DM);
  for (const who of [DM, PAT, SAM]) assert.equal(h.cue(who), undefined, "the DM has not chosen the guided version");
  assert.equal(view(h.s, PAT, h.modules).guide, undefined);
});

test("on a hero's scripted turn its player and the DM are sent the cue, filled in; the other player is sent nothing", () => {
  const { s, u, cue } = game();
  ok(s, u.data.guide.opening[0], DM);
  until(s, "pc2");
  const want = {
    kind: "turn", round: 1, turn: "r1-isolt", sees: "Rats in the dark.", do: "Stay behind Bran and shield him.", why: "He holds the door.", rule: "Shield is a Reaction.",
    control: { action: "follow", pick: "bran" }, expect: [{ type: "follow", target: "pc1", actor: "pc2" }],
    video: { id: "vid-isolt", title: "A first cantrip", link: "https://example.com/fire-bolt", seconds: 30 },
  };
  assert.deepEqual(cue(SAM), want);
  assert.deepEqual(cue(DM), want);
  assert.equal(cue(PAT), undefined, "Bran's player is not told Isolt's cue");
  assert.equal(cue({ role: "player" }), undefined, "a viewer with no id is told nothing");
  next(s);
  assert.equal(whose(s), "pc1");
  assert.deepEqual(cue(PAT), { kind: "turn", round: 1, turn: "r1-bran", do: "Push the door.", expect: [{ type: "check", skill: "athletics", actor: "pc1" }] });
  assert.equal(cue(SAM), undefined);
});

test("view() lays the cue over the view of the DM and of its player only, as `guide`", () => {
  const { s, u, modules } = game();
  ok(s, u.data.guide.opening[0], DM);
  until(s, "pc2");
  assert.equal(view(s, SAM, modules).guide.turn, "r1-isolt");
  assert.equal(view(s, DM, modules).guide.turn, "r1-isolt");
  assert.equal("guide" in view(s, PAT, modules), false);
  assert.equal("guide" in view(s, SAM), false, "without the table's modules a view is what it always was");
  assert.equal(view(s, DM), s);
  assert.equal(s.guide, undefined, "the cue is never put in the game");
});

test("a DM cue goes to the DM alone, on the turn of each creature of its encounter, with that creature's own actions filled in", () => {
  const { s, u, cue } = game();
  ok(s, u.data.guide.opening[0], DM);
  const rats = [];
  for (let i = 0; i < 12 && s.encounter.round === 1; i++) {
    const id = whose(s);
    if (s.entities[id].enc === "flooded-mill/cellar-rats") {
      const c = cue(DM);
      assert.equal(c.kind, "dm");
      assert.equal(c.cue, "The rats hold back.");
      for (const who of [PAT, SAM]) assert.equal(cue(who), undefined, "a player is never sent a DM cue");
      rats.push([id, c.expect]);
    }
    next(s);
  }
  assert.deepEqual(rats.find(([id]) => id === "m1")[1], [{ type: "dodge", actor: "m1" }]);
  assert.deepEqual(rats.find(([id]) => id === "m3")[1], [{ type: "dodge", actor: "m3" }]);
  assert.equal(rats.find(([id]) => id === "m2")[1], undefined, "creature 2 has no action of the cue");
});

test("a player's cue leaves `expect` out when it aims at a creature the party does not know of; the DM's keeps it", () => {
  // The rats are in the cellar, which the party has not seen: none of them is known to it.
  const { s, u, cue } = game((g) => { g.turns[1].expect = [{ type: "cast", spell: "fire-bolt", target: { encounter: "cellar-rats", creature: 2 } }]; });
  ok(s, u.data.guide.opening[0], DM);
  until(s, "pc2");
  assert.equal(view(s, SAM).entities.m2, undefined, "the party does not know of the rat");
  assert.equal(cue(SAM).expect, undefined);
  assert.equal(cue(SAM).do, "Stay behind Bran and shield him.");
  assert.deepEqual(cue(DM).expect, [{ type: "cast", spell: "fire-bolt", target: "m2", actor: "pc2" }]);
  const t = game((g) => { g.turns[1].expect = [{ type: "follow", targets: [{ hero: "bran" }, { encounter: "cellar-rats", creature: 1 }] }]; });
  ok(t.s, t.u.data.guide.opening[0], DM);
  until(t.s, "pc2");
  assert.equal(t.cue(SAM).expect, undefined, "one unknown creature in `targets` leaves the whole `expect` out");
  assert.deepEqual(t.cue(DM).expect[0].targets, ["pc1", "m1"]);
});

test("guide { off: true }: a player turns the guide off for themselves alone, once; the DM is still sent their cue, marked off", () => {
  const { s, u, cue } = game();
  const r = ok(s, { type: "guide", off: true }, SAM);
  assert.deepEqual(s.campaign.guideOff, ["sam"]);
  assert.deepEqual(r.events, [{ type: "guide", off: true, by: "sam" }]);
  no(s, { type: "guide", off: true }, SAM, /already off for you/);
  no(s, { type: "guide", off: false }, PAT, /turns the guide off for themselves/);
  no(s, { type: "guide", module: "flooded-mill" }, PAT, /Only the DM/);
  no(s, { type: "guide", off: true }, { role: "player" }, /no player here/);
  no(s, { type: "guide", off: true }, DM, /DM chooses whether/);
  ok(s, u.data.guide.opening[0], DM);
  until(s, "pc2");
  assert.equal(cue(SAM), undefined, "Sam turned it off");
  assert.equal(cue(DM).off, true);
  assert.equal(cue(DM).turn, "r1-isolt");
  next(s);
  assert.equal(cue(PAT).turn, "r1-bran", "Pat still has the guide");
  assert.equal(cue(DM).off, undefined);
});

test("from round scripted + 1 the cue is the hints the round has reached, still private", () => {
  const { s, u, cue } = game();
  ok(s, u.data.guide.opening[0], DM);
  until(s, "pc1");
  next(s);
  until(s, "pc2");
  assert.equal(s.encounter.round, 2);
  assert.equal(cue(SAM), undefined, "Isolt has no scripted turn in round 2");
  next(s);
  assert.equal(whose(s), "pc1");
  assert.equal(cue(PAT).turn, "r2-bran");
  next(s);
  until(s, "pc2");
  assert.equal(s.encounter.round, 3);
  assert.deepEqual(cue(SAM), { kind: "hints", round: 3, hints: ["Fight as you like now."] });
  assert.equal(cue(PAT), undefined);
  assert.deepEqual(cue(DM), { kind: "hints", round: 3, hints: ["Fight as you like now."] });
});

test("the guide runs in one fight only: the next fight, a stopped guide and a retired module cue nobody", () => {
  const { s, u, alias, cue } = game();
  ok(s, u.data.guide.opening[0], DM);
  until(s, "pc2");
  assert.ok(cue(SAM));
  ok(s, { type: "endEncounter" }, DM);
  ok(s, u.data.guide.opening[0], DM);
  until(s, "pc2");
  assert.equal(s.encounter.round, 1);
  assert.equal(cue(SAM), undefined, "a later fight is not the guided one");
  assert.equal(cue(DM), undefined);
  // Chosen during a fight, it runs in that fight.
  ok(s, { type: "guide", module: alias }, DM);
  assert.equal(s.campaign.guide.fight, s.encounter.id);
  assert.equal(cue(SAM).turn, "r1-isolt");
  no(s, { type: "guide", module: alias }, DM, /already running/);
  ok(s, { type: "retire", module: alias }, DM);
  assert.equal(cue(SAM), undefined, "a retired module cues nobody");
  ok(s, { type: "retire", module: alias, back: true }, DM);
  assert.equal(cue(SAM).turn, "r1-isolt");
  ok(s, { type: "guide", module: null }, DM);
  assert.equal(s.campaign.guide, undefined);
  assert.equal(cue(SAM), undefined);
  no(s, { type: "guide", module: null }, DM, /No module's guide is running/);
  no(s, { type: "guide", module: "no-such" }, DM, /No such module/);
});

test("a hero is the party's one character with the pregen's name: a renamed hero, or a namesake, is sent no cue", () => {
  const { s, u, cue } = game();
  ok(s, u.data.guide.opening[0], DM);
  until(s, "pc2");
  s.entities.pc2.sheet.name = "Isolde";
  assert.equal(cue(SAM), undefined);
  assert.equal(cue(DM), undefined);
  s.entities.pc2.sheet.name = "Isolt";
  s.entities.pc1.sheet.name = "Isolt";
  assert.equal(cue(SAM), undefined, "two characters bear the name");
});

test("the sheet's videos: each player is sent their own hero's list only, the DM every hero's, while a guide runs", () => {
  const { s, modules } = game();
  const isolt = [{ id: "vid-isolt", title: "A first cantrip", link: "https://example.com/fire-bolt", seconds: 30 }], bran = [{ id: "vid-bran", title: "Meet Bran", link: null }];
  assert.deepEqual(viewGuideVideos(s, SAM, modules), { pc2: isolt }, "a turn's video, outside any fight");
  assert.deepEqual(viewGuideVideos(s, PAT, modules), { pc1: bran }, "a video whose `sheet` names the hero");
  assert.deepEqual(viewGuideVideos(s, DM, modules), { pc1: bran, pc2: isolt });
  assert.equal(viewGuideVideos(s, { role: "player", userId: "lee" }, modules), undefined, "a player with no hero is sent nothing");
  assert.equal(viewGuideVideos(s, { role: "player" }, modules), undefined);
  assert.deepEqual(view(s, PAT, modules).guideVideos, { pc1: bran });
  assert.equal("guideVideos" in view(s, PAT), false);
  ok(s, { type: "guide", off: true }, PAT);
  assert.deepEqual(viewGuideVideos(s, PAT, modules), { pc1: bran }, "turning the guide off stops the cues, not the sheet's videos");
  ok(s, { type: "guide", module: null }, DM);
  assert.equal(viewGuideVideos(s, DM, modules), undefined, "no guide running, no videos");
  const h = game(undefined, { run: false });
  assert.equal(viewGuideVideos(h.s, SAM, h.modules), undefined);
});
