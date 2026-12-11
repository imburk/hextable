// Flyby (DEBT W25; docs/specs/rules-expansion.md, "Build notes: Flyby", #726 job 9): a trait `flyby: true`; a creature that has it
// provokes no Opportunity Attack when it flies out of an enemy's reach, whether it is a monster, a familiar, a summon or a
// druid in the form of a beast that has it. The brain's guard does not look for foes that could make one.
// #1521 (DEBT W42): only when it flies. A move is a flight when it sets off in the air, goes through the air anywhere on its way (taking
// off, landing), or runs along the ground further than the creature could go without flying; a move that keeps to the ground within its
// walking feet is a walk and provokes as anyone's does. Tests below that walked a flyer 10 ft along the ground now send it into the air
// (the Giant Wasp and the Pteranodon have a Speed of 10 ft: that walk provokes now); the Owl's (Speed 5 ft) is past its walking feet.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { newGame } from "../src/scenario.js";
import { CONTENT } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { flyby } from "../src/modifiers.js";
import { aiStep } from "../src/ai.js";
import { apart } from "../src/space.js";
import { viewEvents } from "../src/view.js";
import * as kit from "./c7-brain-kit.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false); if (re) assert.match(r.error, re); };
const TAGGED = ["flying-snake", "gargoyle", "giant-owl", "giant-wasp", "hippogriff", "owl", "pteranodon"];

// The wizard (Pat's) and one goblin; `foe` is the creature beside the wizard that moves away.
function field(foe) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  ok(apply(s, { type: "claim", entity: "wizard", user: "pat", userName: "Pat" }, PAT));
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
  s.entities.wizard.hp = s.entities.wizard.maxHp = 500;
  const id = ok(apply(s, { type: "spawn", monster: foe, at: { q: 1, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  return { s, id };
}
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
const turnOf = (s, id) => { for (let i = 0; i < 20 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const leave = (foe, to = { q: 3, r: 0 }) => {
  const { s, id } = field(foe);
  fight(s); turnOf(s, id);
  const r = ok(apply(s, { type: "move", actor: id, to }, DM));
  return { s, id, r };
};
const struck = (r, by) => r.events.some((e) => e.type === "attack" && e.opportunity && e.actor === by);

test("the seven SRD creatures with Flyby carry the tag, and no other does", () => {
  const has = Object.values(CONTENT.monsters).filter((m) => m.traits?.some((t) => t.flyby === true)).map((m) => m.id).sort();
  assert.deepEqual(has, TAGGED);
  const text = Object.values(CONTENT.monsters).filter((m) => m.traits?.some((t) => t.id === "flyby")).map((m) => m.id).sort();
  assert.deepEqual(text, TAGGED, "every trait named Flyby has the tag");
});

test("a flyby monster leaving a foe's reach draws no Opportunity Attack; a creature without the trait does", () => {
  for (const foe of ["owl", "giant-wasp", "pteranodon"]) {
    const { s, id, r } = leave(foe, foe === "owl" ? undefined : { q: 3, r: 0, z: 5 });      // #1521: the Owl's 10 ft is more than it can walk (Speed 5 ft); the other two (Speed 10 ft) take to the air
    assert.ok(!struck(r, "wizard") && !r.events.some((e) => e.type === "reaction"), foe);
    assert.equal(s.entities.wizard.reactionUsed, false, "the wizard's Reaction is not spent");
    assert.ok(apart(s, s.entities[id], s.entities.wizard) > 1, "it did leave");
  }
  const g = leave("goblin-warrior");
  assert.ok(struck(g.r, "wizard"), "a goblin provokes");
  assert.equal(g.s.entities.wizard.reactionUsed, true);
});

test("the tag is read from the stat block, not the name: the same walk with it taken away provokes", () => {
  const { s, id } = field("owl");
  fight(s); turnOf(s, id);
  const up = [{ q: 2, r: 0, z: 5 }];                    // #1521: asked of a way that leaves the ground (on the ground and going nowhere, the answer is no)
  assert.ok(flyby(s, s.entities[id], up));
  const owl = CONTENT.monsters.owl, was = owl.traits[0].flyby;
  try {
    delete owl.traits[0].flyby;
    assert.ok(!flyby(s, s.entities[id], up));
    assert.ok(struck(ok(apply(s, { type: "move", actor: id, to: { q: 3, r: 0 } }, DM)), "wizard"));
  } finally { owl.traits[0].flyby = was; }
});

test("a familiar owl on the party's side leaves a foe's reach unpunished; the DM's foe at 1 Hit Point is not asked", () => {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
  const owl = ok(apply(s, { type: "spawn", monster: "owl", at: { q: 1, r: 1 } }, DM)).events.find((e) => e.type === "spawned").id;
  const gob = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  s.entities[owl].side = "party"; s.entities[owl].hp = 1;
  fight(s); turnOf(s, owl);
  const r = ok(apply(s, { type: "move", actor: owl, to: { q: -2, r: 2 } }, DM));
  assert.ok(!struck(r, gob), "no Opportunity Attack");
  assert.equal(s.entities[owl].hp, 1);
  assert.equal(s.entities[gob].reactionUsed, false);
});

// ---------- a druid in a flyby form ----------
const druid = { name: "Ven", class: "druid", level: 8, subclass: "land", abilities: { str: 10, dex: 14, con: 14, int: 12, wis: 16, cha: 10 },
  skills: ["nature", "perception"], choices: { "primal-order": "warden" }, armour: "leather-armor", shield: true, weapons: ["quarterstaff"], spells: ["produce-flame", "cure-wounds"] };
function druidField() {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["rogue"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(druid).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
  ok(apply(s, { type: "claim", entity: "hero", user: "pat", userName: "Pat" }, PAT));
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -5, r: 0 } }, DM));
  const gob = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  s.entities[gob].hp = s.entities[gob].maxHp = 300;
  return { s, gob };
}
const away = (s, gob) => { fight(s); turnOf(s, "hero"); return apply(s, { type: "move", actor: "hero", to: { q: -3, r: 0 } }, DM); };

test("a druid in the form of an owl leaves a goblin's reach unpunished; in a wolf's, or out of any form, it provokes", () => {
  for (const [form, flies] of [["owl", true], ["wolf", false], [null, false]]) {
    const { s, gob } = druidField();
    if (form) { ok(apply(s, { type: "feature", actor: "hero", feature: "wild-shape", form }, DM)); assert.equal(s.entities.hero.form.block, form); }
    assert.equal(flyby(s, s.entities.hero, [{ q: -1, r: 0, z: 5 }]), flies, String(form));       // #1521: asked of a way that leaves the ground; the move below is 15 ft, past an owl's 5 ft of walking
    const r = ok(away(s, gob));
    assert.equal(struck(r, gob), !flies, `${form}: ${r.events.map((e) => e.type)}`);
    assert.equal(s.entities[gob].reactionUsed, !flies);
  }
});

test("a rejected move changes nothing", () => {
  const { s, id } = field("owl");
  fight(s); turnOf(s, id);
  const snap = JSON.stringify(s);
  no(apply(s, { type: "move", actor: id, to: { q: 40, r: 0 } }, DM));
  assert.equal(JSON.stringify(s), snap);
  no(apply(s, { type: "move", actor: "wizard", to: { q: -1, r: 0 } }, PAT), /turn/i);
  assert.equal(JSON.stringify(s), snap);
});

test("a hidden flyer leaving a foe's reach: the tag only removes the prompt, so the players are told no more than before", () => {
  // The Opportunity Attack on a hidden mover is what would find it (the walk makes it known first); with the tag there is none, so a hidden
  // flyer stays as hidden as it was, and what a player is sent is what it is sent with no such creature near.
  const { s, id } = field("owl");
  s.entities[id].hidden = true;
  fight(s); turnOf(s, id);
  const r = ok(apply(s, { type: "move", actor: id, to: { q: 3, r: 0 } }, DM));
  assert.ok(!struck(r, "wizard") && !r.events.some((e) => e.type === "reaction"));
  assert.equal(s.entities.wizard.reactionUsed, false);
  assert.deepEqual(viewEvents(r.events, s, PAT).map((e) => e.type), r.events.map((e) => e.type), "the player is sent only the move: no attack, no prompt, no Reaction spent");
  assert.deepEqual(r.events.map((e) => e.type), ["moved"]);
});

// ---------- the brain ----------
test("the brain's guard: a familiar owl beside a goblin, in the air or on the ground, flies out of its reach and is not struck; without the trait it Dodges and stays", () => {
  for (const grid of kit.GRIDS) {
    const run = () => {
      const s = kit.table(grid);
      const c = kit.near(s, "cleric", "owl", { name: "Pet" }, { min: 2, max: 3 });
      ok(apply(s, { type: "bond", actor: c, to: "cleric", kind: "familiar", orders: "command" }, kit.DM));
      const g = kit.near(s, c, "goblin-warrior", { name: "Goblin" });
      if (high) s.entities[c].pos.z += 5;                 // #1521: in the air beside the goblin, where whatever move it makes is a flight
      assert.ok(apart(s, s.entities[c], s.entities[g]) <= 1, "beside the goblin");
      kit.fight(s, grid); kit.turnOf(s, c);
      const sent = kit.autoTurn(s, c);
      assert.ok(!sent.some((x) => x.r.events.some((e) => e.type === "attack" && e.opportunity)), "never struck as it goes");
      last = { s, c, g };
      return sent.map((x) => x.a.type);
    };
    let high = true, last = null;
    const aloftOut = (where) => { const { s, c, g } = last; assert.ok((s.entities[c].pos.z ?? 0) > 0, `${grid}: ${where}: it ends in the air`); assert.ok(apart(s, s.entities[c], s.entities[g]) > 1, `${grid}: ${where}: out of the goblin's reach`); };
    assert.deepEqual(run(), ["dodge", "move", "endTurn"], grid);
    aloftOut("in the air");
    // #1633: on the ground the brain asks Flyby of the way it takes: taking off holds it, so the owl flies out of the goblin's reach (a way along the ground would not, see ai-flyby.test.js).
    high = false;
    assert.deepEqual(run(), ["dodge", "move", "endTurn"], `${grid}: on the ground it takes off`);
    aloftOut("from the ground");
    high = true;
    const owl = CONTENT.monsters.owl, was = owl.traits[0].flyby;
    try { delete owl.traits[0].flyby; assert.deepEqual(run(), ["dodge", "endTurn"], `${grid}: no trait, so it stays`); } finally { owl.traits[0].flyby = was; }
  }
});

// ---------- the vocabulary ----------
test("the linter and the reader know the tag; a homebrew monster may carry it", () => {
  const base = structuredClone(CONTENT.monsters.owl);
  assert.deepEqual(lintEntry("monsters", base, { strict: false }), []);
  const bad = structuredClone(base); bad.traits[0].flyby = "yes";
  assert.match(lintEntry("monsters", bad, { strict: false }).join(), /flyby is true or left out/);
  const text = readEntry("monsters", base);
  assert.match(JSON.stringify(text), /provokes no Opportunity Attack/);
});

test("a flyby creature with no Speed to fly in its present shape provokes as usual", () => {
  const { s, id } = field("owl");
  s.entities[id].speeds = { ...s.entities[id].speeds, fly: 0 };
  assert.ok(!flyby(s, s.entities[id], [{ q: 2, r: 0, z: 5 }]));
  fight(s); turnOf(s, id);
  assert.ok(struck(ok(apply(s, { type: "move", actor: id, to: { q: 2, r: 0 } }, DM)), "wizard"));
});

// ---------- #1521 (DEBT W42): only when it flies ----------
// The Gargoyle (Speed 30 ft, Fly 60 ft) beside the wizard at (1,0) on flat grass. `moves`: the places it is sent to, one `move` each.
const gargoyle = (moves, before = () => {}) => {
  const { s, id } = field("gargoyle");
  fight(s); turnOf(s, id);
  before(s, s.entities[id]);
  const rs = moves.map((to) => ok(apply(s, { type: "move", actor: id, to }, DM)));
  return { s, id, rs, hit: rs.map((r) => struck(r, "wizard")), paths: rs.map((r) => r.events.filter((e) => e.type === "moved" && e.id === id).flatMap((e) => e.path.map((h) => [h.q, h.r, h.z]))) };
};

test("a Gargoyle that walks out of a foe's reach provokes as anyone does; one that flies out does not", () => {
  const walked = gargoyle([{ q: 3, r: 0 }]);
  assert.deepEqual(walked.paths, [[[2, 0, 0], [3, 0, 0]]], "along the ground");
  assert.deepEqual(walked.hit, [true], "walking provokes");
  assert.equal(walked.s.entities.wizard.reactionUsed, true);
  // Already in the air beside the wizard (the DM put it there), it flies off.
  const flew = gargoyle([{ q: 3, r: 0, z: 5 }], (s, e) => { e.pos.z = 5; });
  assert.deepEqual(flew.paths, [[[2, 0, 5], [3, 0, 5]]]);
  assert.deepEqual(flew.hit, [false], "flying provokes nothing");
  assert.equal(flew.s.entities.wizard.reactionUsed, false);
  assert.ok(!flew.rs[0].events.some((e) => e.type === "reaction" || e.type === "manual"), "no prompt and no note for the DM");
  // The full walking Speed along the ground is still a walk.
  assert.deepEqual(gargoyle([{ q: 7, r: 0 }]).hit, [true], "30 ft along the ground: it can walk that");
});

test("taking off: a move that leaves the ground is a flight from its first step", () => {
  // Straight into the air and out of reach in one step.
  const up = gargoyle([{ q: 2, r: 0, z: 5 }]);
  assert.deepEqual(up.paths, [[[2, 0, 5]]]);
  assert.deepEqual(up.hit, [false]);
  // The engine lays this way along the ground first and takes off on the second step: the step that leaves the wizard's reach is on the ground, and the move is a flight all the same (the mover
  // chose where to go, not the steps).
  const later = gargoyle([{ q: 3, r: 0, z: 5 }]);
  assert.deepEqual(later.paths, [[[2, 0, 0], [3, 0, 5]]]);
  assert.deepEqual(later.hit, [false], "a step along the ground before the take-off is not held against it");
  // Straight up beside the wizard (still in its reach), then away through the air: two moves, neither provokes.
  const two = gargoyle([{ q: 1, r: 0, z: 5 }, { q: 3, r: 0, z: 5 }]);
  assert.deepEqual(two.hit, [false, false]);
  assert.ok(apart(two.s, two.s.entities[two.id], two.s.entities.wizard) > 1, "it did leave");
});

test("landing: a move that comes down to the ground is a flight to its last step", () => {
  const down = gargoyle([{ q: 3, r: 0, z: 0 }], (s, e) => { e.pos.z = 5; });
  assert.deepEqual(down.paths, [[[2, 0, 5], [3, 0, 0]]]);
  assert.deepEqual(down.hit, [false], "it lands out of reach, unpunished");
  // Once landed it is on the ground: the next move, along the ground, is a walk. A goblin stands where it came down.
  const { s, id } = field("gargoyle");
  const gob = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  s.entities[gob].side = "party";                                   // the goblin is the wizard's ally here, so it may strike the Gargoyle
  fight(s); turnOf(s, id);
  s.entities[id].pos.z = 5;
  const land = ok(apply(s, { type: "move", actor: id, to: { q: 3, r: 0, z: 0 } }, DM));
  assert.ok(!land.events.some((e) => e.type === "attack" && e.opportunity), "the landing provokes nothing");
  const walk = ok(apply(s, { type: "move", actor: id, to: { q: 3, r: -2 } }, DM));
  assert.ok(struck(walk, gob), "walking on from where it landed provokes");
});

test("a move along the ground further than it could go without flying is a flight; within its walking feet it is a walk", () => {
  // Gargoyle: 35 ft along the ground is 5 ft more than its Speed.
  assert.deepEqual(gargoyle([{ q: 8, r: 0 }]).hit, [false], "35 ft: only flight covers it");
  // After 10 ft of walking it has 20 ft left on foot: 25 ft more along the ground is a flight, 20 ft is a walk.
  const spent = (to) => {
    const { s, id } = field("gargoyle");
    fight(s); turnOf(s, id);
    ok(apply(s, { type: "place", actor: "wizard", to: { q: -5, r: 3 } }, DM));   // the wizard stands away while it walks
    ok(apply(s, { type: "move", actor: id, to: { q: 1, r: -2 } }, DM));          // 10 ft, and beside nobody
    assert.equal(s.entities.wizard.reactionUsed, false);
    ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: -2 } }, DM));   // the wizard is put beside it
    return struck(ok(apply(s, { type: "move", actor: id, to }, DM)), "wizard");
  };
  assert.equal(spent({ q: 5, r: -2 }), true, "20 ft with 20 ft of walking left: a walk");
  assert.equal(spent({ q: 6, r: -2 }), false, "25 ft with 20 ft of walking left: a flight");
  // Giant Wasp and Pteranodon (Speed 10 ft): 10 ft along the ground is a walk, 15 ft is not.
  for (const foe of ["giant-wasp", "pteranodon"]) {
    assert.ok(struck(leave(foe).r, "wizard"), `${foe}: 10 ft on the ground provokes`);
    assert.ok(!struck(leave(foe, { q: 4, r: 0 }).r, "wizard"), `${foe}: 15 ft is flown`);
  }
  // The Owl (Speed 5 ft): one step on the ground is a walk.
  assert.ok(struck(leave("owl", { q: 2, r: 0 }).r, "wizard"), "an owl that hops 5 ft provokes");
});

test("a flyer that cannot fly now walks: Prone, a Gargoyle crawls out of reach and provokes", () => {
  const { s, id } = field("gargoyle");
  fight(s); turnOf(s, id);
  s.entities[id].cond.prone = true;
  const r = ok(apply(s, { type: "move", actor: id, to: { q: 2, r: 0 } }, DM));
  assert.ok(struck(r, "wizard"));
});

test("`flyby` asked of a creature where it stands (the brain's question): yes in the air, no on the ground", () => {
  const { s, id } = field("gargoyle");
  const e = s.entities[id];
  assert.equal(flyby(s, e), false, "on the ground");
  assert.equal(flyby(s, e, [{ q: 2, r: 0, z: 0 }]), false, "a way along the ground");
  assert.equal(flyby(s, e, [{ q: 2, r: 0, z: 0 }, { q: 3, r: 0, z: 5 }]), true, "a way that takes off");
  e.pos.z = 5;
  assert.equal(flyby(s, e), true, "in the air");
  assert.equal(flyby(s, e, [{ q: 2, r: 0, z: 0 }]), true, "a way that lands");
  assert.equal(flyby(s, s.entities.wizard, [{ q: 0, r: 1, z: 5 }]), false, "no trait");
});

test("the Gargoyle is entered at tier auto: its stat block has nothing the engine does not do", () => {
  assert.equal(CONTENT.monsters.gargoyle.tier, "auto");
  assert.deepEqual(lintEntry("monsters", CONTENT.monsters.gargoyle, { strict: false }), []);
});
