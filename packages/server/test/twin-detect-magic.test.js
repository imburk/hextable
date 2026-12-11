// Detect Magic run by the engine (#1568; docs/specs/rules-expansion.md, "Build notes: Detect Magic run by the engine"), as the table server sends it. The caster's
// player is told whether it senses magic (at the cast, at each Magic action, at the start of its turns in a fight) and the auras it sees, worked out only from
// what the party may know of (the lead's ruling on #1568, DEBT T320): a creature the party does not know of, with or without a magic item, alive or dead, in
// range of the spell changes nothing any player is sent. The DM alone is told of its magic.
import assert from "node:assert/strict";
import { test } from "node:test";
import { twin } from "./twin.js";
import { startEffect } from "../../rules/src/durations.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const current = (s) => (s.encounter ? s.encounter.order[s.encounter.turn]?.id ?? null : null);
const toWizard = (w) => { for (let i = 0; i < 12 && current(w.state) !== "wizard"; i++) w.act("dm", { type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), "wizard"); };

const SCRIPTOF = ({ bruteRing = true, vault = false, dark = false, bruteZone = false, stash = false } = {}) => ({
  players: ["Pat", "Sam"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "mapEdit", ops: [{ op: "tile", level: s.map.levels[0].id, at: { q: 0, r: 0 }, tile: { t: "grass" } }] });      // the flattened ground reaches every view, as an edit's would, in both worlds (as twin-worlds.test.js GLYPH does)
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -8, 4], ["rogue", -8, 5], ["cleric", -8, 6], ["wizard", 0, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", slots: { 1: 4 }, slotsMax: { 1: 4 } });
    Object.assign(s.entities.fighter, { owner: w.ids.Sam, ownerName: "Sam" });
    s.entities.wizard.spells.push("detect-magic");
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 }, name: "Brute" });         // a foe the party sees, with a magic ring
    if (bruteRing) byName(w, "Brute").sheet = { items: [{ id: "b1", item: "ring-of-protection" }] };
    if (stash) s.map.objects.push({ id: "stash", def: "pile", level: s.map.levels[0].id, at: { q: 2, r: -1 }, state: "lying", contents: [{ id: "s1", item: "ring-of-protection" }] });      // a ring on the ground in plain view, 10 feet away
    if (bruteZone) webOf(w, byName(w, "Brute").id, "fxbweb", ["2,-2", "3,-2", "2,-3"]);      // the foe's Web, 10 feet away: the players are sent it (#1653)
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost", hidden: true });   // 25 feet away, outside the fight's 3 hexes
    if (vault) {
      // A region the DM has not revealed, from 25 feet east, in plain sight of the caster (no wall): a creature the DM did not hide stands in it, and a pile lies in it.
      s.map.regions.push({ id: "vault", name: "The vault", level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= 5), revealed: false });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: -2 }, name: "Lurker" });
      s.map.objects.push({ id: "cache", def: "pile", level: s.map.levels[0].id, at: { q: 5, r: -1 }, state: "lying", contents: [{ id: "c1", name: "a rope" }] });
    }
    if (dark) {
      // A pile in plain sight 25 feet from the caster and out of reach of the others' darkvision (60 feet), by the light rule: the party sees it (and so remembers it) while the ground is bright; the steps below turn the ground dark.
      w.must({ type: "mapEdit", ops: [{ op: "level", level: { id: s.map.levels[0].id, light: "bright" } }] });
      w.must({ type: "setting", key: "sight", value: "light" });
      s.map.objects.push({ id: "cache", def: "pile", level: s.map.levels[0].id, at: { q: 5, r: -1 }, state: "lying", contents: [{ id: "c1", name: "a rope" }] });
    }
    if (!dark) w.putIn();      // a dark scenario puts the hidden thing in itself, after the party has seen the pile and the ground has gone dark (`at: 2`)
  },
  steps: [
    ...(dark ? [{ by: "Pat", act: { type: "say", as: "wizard", text: "A rope, there." } }, { by: "dm", act: { type: "mapEdit", ops: [{ op: "level", level: { id: "ground", light: "dark" } }] } }] : []),
    { by: "Pat", act: { type: "cast", actor: "wizard", spell: "detect-magic", slot: 1 } },
    { by: "Pat", act: { type: "search", actor: "wizard", mode: "aura" } },
    { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 } },
    (w) => toWizard(w),
    { by: "Pat", act: { type: "search", actor: "wizard", mode: "aura" } },
    { by: "Pat", act: { type: "say", as: "wizard", text: "Anything?" } },
  ],
});
// A lasting area (a Web, going off on nothing: only its magic is in question) of `source` on `hexes`, its id given so that no counter moves.
const webOf = (w, source, id, hexes) => {
  const fx = startEffect(w.state, { id, name: "Web", spell: "web", source, conc: true, duration: "1 hour", level: 2 }), [q, r] = hexes[0].split(",").map(Number);
  fx.zone = { area: { shape: "cube", size: 20 }, on: [], steps: [], hexes, origin: { q, r, z: 0 } };
};
const SCRIPT = SCRIPTOF();
const ring = (w) => { byName(w, "Ghost").sheet = { items: [{ id: "g1", item: "ring-of-protection" }] }; };
const told = (world, who) => JSON.stringify(world.raw[who]);

test("detect magic: a creature the party does not know of with a magic ring in range changes nothing any player is sent, the caster's player included; the DM is told", () => {
  const { plain, hidden } = twin(SCRIPT, { hide: ring, plain: () => {} });
  assert.equal(byName(hidden.w, "Ghost").sheet.items[0].item, "ring-of-protection", "the hidden creature carries its ring");
  assert.match(told(hidden, "dm"), /which the party does not know of[^"]*Ghost: Ring of Protection/, "the DM is told of the hidden creature's magic");
  assert.ok(!/Ghost: Ring of Protection/.test(told(plain, "dm")), "and not in the world without the ring");
  for (const who of ["Pat", "Sam"]) assert.ok(!told(hidden, who).includes("Ghost"));
  const pat = told(hidden, "Pat");
  assert.match(pat, /you sense magic within 30 feet/, "the caster's player is told the presence (the Brute's ring)");
  assert.match(pat, /faint aura around: [^"]*Brute/, "and the aura on the foe it sees");
  assert.ok((pat.match(/you sense magic within 30 feet/g) ?? []).length >= 4, "at the cast, at each Magic action and at the start of its turn");
  assert.ok(!/you sense magic|finds no magic it can tell|faint aura around/.test(told(hidden, "Sam")), "another player is sent nothing of it");
});

test("detect magic: a creature the party does not know of without magic, or dead with its ring, is sent the same as none there", () => {
  const gone = (w) => { delete w.state.entities[byName(w, "Ghost").id]; };
  twin(SCRIPT, { hide: () => {}, plain: gone });                                    // there and without magic, against gone
  const dead = (w) => { ring(w); Object.assign(byName(w, "Ghost"), { dead: true, hp: 0 }); };
  const { hidden } = twin(SCRIPT, { hide: dead, plain: () => {} });                // dead with its ring, against alive without
  assert.ok(byName(hidden.w, "Ghost").dead);
});

test("detect magic: with no magic the party may know of in range, the caster's player is told the engine finds none it can tell, with or without the hidden ring", () => {
  const { plain, hidden } = twin(SCRIPTOF({ bruteRing: false }), { hide: ring, plain: () => {} });
  assert.match(told(hidden, "dm"), /which the party does not know of[^"]*Ghost: Ring of Protection/, "the hidden case happened: the DM is told of it");
  for (const world of [plain, hidden]) {
    assert.match(told(world, "Pat"), /the engine finds no magic it can tell you of within 30 feet; the DM may tell you of more/);
    assert.ok(!/you sense magic/.test(told(world, "Pat")));
  }
});

// ---- review of #1568: what the party may not know of, in each form it takes in range ----
const level = (w) => w.state.map.levels[0].id;
// A lasting spell a hidden caster keeps on the foe the players see (its id given, so no counter moves).
const ghostSpell = (w) => { startEffect(w.state, { id: "fxghost", name: "Shield of Faith", spell: "shield-of-faith", source: byName(w, "Ghost").id, conc: true, duration: "10 minutes", level: 1 }).parts.push({ target: byName(w, "Brute").id, cond: "x" }); };
// A glyph the hidden creature wrote, not found (state hidden), 15 feet away.
const glyphBy = (who) => (w) => {
  const src = w.state.entities[who] ? who : byName(w, who).id, fx = startEffect(w.state, { id: "fxglyph", name: "Glyph of Warding", spell: "glyph-of-warding", source: src, conc: false, duration: "until dispelled", level: 3 });
  w.state.map.objects.push({ id: "glx", def: "glyph", level: level(w), at: { q: 3, r: -3 }, state: "hidden", dc: { find: 40, save: 15 }, glyph: { fx: fx.id, on: "enter", from: { q: 3, r: -3, z: 0 } } });
  fx.glyph = { kind: "rune", steps: [{ save: "dex", half: true, onFail: [{ damage: "5d8", type: "fire" }] }], src: { dc: 15, name: "Glyph of Warding", level: 3, caster: src, side: w.state.entities[src].side }, area: { shape: "sphere", size: 20 } };
  fx.parts.push({ target: src, glyph: { map: w.state.map.id, ids: ["glx"] } });      // the part names its writer as the holder of the glyph: no magic on the writer itself
};
const ghostGlyph = glyphBy("Ghost");
// A hidden caster's Spike Growth (a zone the players are not sent: its ground is camouflaged) reaching within 15 feet.
const ghostZone = (w) => {
  const fx = startEffect(w.state, { id: "fxzone", name: "Spike Growth", spell: "spike-growth", source: byName(w, "Ghost").id, conc: true, duration: "10 minutes", level: 2 });
  fx.zone = { area: { shape: "sphere", size: 5 }, on: [], steps: [], hexes: ["3,-3", "4,-3", "3,-4"], origin: { q: 3, r: -3, z: 0 } };      // it goes off on nothing: only its magic is in question
};
const vaultRing = (w) => { w.state.map.objects.find((o) => o.id === "cache").contents = [{ id: "c1", item: "ring-of-protection" }]; };
const lurkerRing = (w) => { byName(w, "Lurker").sheet = { items: [{ id: "l1", item: "ring-of-protection" }] }; };

test("detect magic: a hidden caster's spell on the foe the players see, its unfound glyph and its camouflaged zone in range change nothing any player is sent", () => {
  for (const [label, hide, mark] of [["spell on the foe", ghostSpell, /Brute: Shield of Faith/], ["unfound glyph", ghostGlyph, /Glyph: Glyph of Warding/], ["zone", ghostZone, /the area of Spike Growth/]]) {
    for (const bruteRing of [false, true]) {
      const { plain, hidden } = twin(SCRIPTOF({ bruteRing }), { hide, plain: () => {} });
      assert.match(told(hidden, "dm"), mark, `${label}: the hidden case happened (the DM is told)`);
      assert.ok(!mark.test(told(plain, "dm")), `${label}: and not in the plain world`);
      assert.match(told(hidden, "Pat"), bruteRing ? /you sense magic/ : /finds no magic it can tell you of/, `${label}: the caster's player is told only what the party may know of`);
    }
  }
});

test("detect magic: a pile, and a creature the DM did not hide, in a region not yet revealed, both in plain sight, change nothing any player is sent", () => {
  for (const [label, hide, mark] of [["pile", vaultRing, /Items on the ground: Ring of Protection/], ["creature", lurkerRing, /Lurker: Ring of Protection/]]) {
    for (const bruteRing of [false, true]) {
      const { plain, hidden } = twin(SCRIPTOF({ bruteRing, vault: true }), { hide, plain: () => {} });
      assert.match(told(hidden, "dm"), mark, `${label}: the hidden case happened`);
      assert.ok(!mark.test(told(plain, "dm")));
      assert.ok(!told(hidden, "Pat").includes("Lurker"), `${label}: the creature in the vault is never named to the caster's player`);
    }
  }
});

test("detect magic: an unfound glyph written by the foe the players see, or by the caster itself, is no magic on its writer: players are sent the same as with no glyph", () => {
  for (const who of ["Brute", "wizard"]) {
    const { plain, hidden } = twin(SCRIPTOF({ bruteRing: false }), { hide: glyphBy(who), plain: () => {} });
    assert.match(told(hidden, "dm"), /Glyph: Glyph of Warding/, `${who}: the hidden case happened (the DM is told of the glyph)`);
    assert.ok(!/Glyph: Glyph of Warding/.test(told(plain, "dm")));
    assert.match(told(hidden, "Pat"), /finds no magic it can tell you of/, `${who}: the glyph's part on its writer does not count as magic on the writer`);
  }
});

// ---- #1576: a pile the players are not sent, or are sent without its contents ----
// What a creature the party does not know of dropped lies on a pile of its own, marked `by`: players are not sent it (view-map.js, E17), so it is no magic they may know of.
const byPile = (ring, dead = false) => (w) => {
  const ghost = byName(w, "Ghost");
  if (dead) Object.assign(ghost, { dead: true, hp: 0 });
  w.state.map.objects.push({ id: "pile-ground-3_0-h1", def: "pile", by: ghost.id, level: level(w), at: { q: 3, r: 0 }, state: "lying", contents: [ring ? { id: "c1", item: "ring-of-protection" } : { id: "c1", name: "a rope" }] });
};
test("detect magic: a pile a creature the party does not know of dropped, alive or dead, beside the caster changes nothing any player is sent; the DM is told", () => {
  for (const dead of [false, true]) for (const bruteRing of [false, true]) {
    const { plain, hidden } = twin(SCRIPTOF({ bruteRing }), { hide: byPile(true, dead), plain: byPile(false, dead) });
    assert.ok(hidden.w.state.map.objects.some((o) => o.by && o.contents[0].item === "ring-of-protection"), "the hidden pile is there");
    assert.match(told(hidden, "dm"), /which the party does not know of[^"]*Items on the ground: Ring of Protection/, `dead ${dead}: the hidden case happened (the DM is told)`);
    assert.ok(!/Items on the ground: Ring of Protection/.test(told(plain, "dm")));
    assert.match(told(hidden, "Pat"), bruteRing ? /you sense magic/ : /finds no magic it can tell you of/, "the caster's player is told only what the party may know of");
    for (const who of ["Pat", "Sam"]) assert.ok(!/pile-ground|Items on the ground/.test(told(hidden, who)), `${who} is never sent the hidden pile`);
  }
});

test("detect magic: a pile the party remembers but cannot see, with a ring put on it unseen, is sent the same as one with a rope on it (its contents are not sent)", () => {
  for (const bruteRing of [false, true]) {
    const ringOn = (w) => { w.state.map.objects.find((o) => o.id === "cache").contents = [{ id: "c1", item: "ring-of-protection" }]; };
    const { plain, hidden } = twin(SCRIPTOF({ bruteRing, dark: true }), { hide: ringOn, plain: () => {}, at: 2 });
    assert.equal(hidden.w.state.map.objects.find((o) => o.id === "cache").contents[0].item, "ring-of-protection", "the ring lies on the pile");
    assert.match(told(hidden, "dm"), /Items on the ground: Ring of Protection/, "the hidden case happened (the DM is told)");
    assert.ok(!/Items on the ground: Ring of Protection/.test(told(plain, "dm")));
    assert.match(told(hidden, "Pat"), /finds no magic it can tell you of/, "in the dark the foe's ring is not known either: the party sees neither it nor the pile's contents");
  }
});

// ---- #1653 (DEBT T322 (1)): a lasting area counts for the caster's player exactly when the players are sent it ----
// An Emanation round the hidden Ghost (Spirit Guardians, reaching within 15 feet of the caster) is not sent: the creature it follows is one the party does not know of.
const ghostAura = (w) => {
  const id = byName(w, "Ghost").id, fx = startEffect(w.state, { id: "fxguard", name: "Spirit Guardians", spell: "spirit-guardians", source: id, conc: true, duration: "10 minutes", level: 3 });
  fx.zone = { area: { shape: "emanation", size: 10 }, on: [], steps: [], follows: id };
};
// A Web the Lurker laid in the vault, a region not yet revealed, in plain sight 25 feet away: not sent until the vault is.
const vaultWeb = (w) => webOf(w, byName(w, "Lurker").id, "fxvweb", ["5,-1", "6,-1", "5,0"]);
test("detect magic: a hidden creature's lasting area in range, which the players are not sent, is never counted; a known foe's, which they are sent, is", () => {
  for (const [label, hide, opts, mark, kept] of [
    ["emanation round the hidden creature", ghostAura, {}, /the area of Spirit Guardians, conjuration/, /not of the area of Spirit Guardians, conjuration, which the party does not know of/],
    ["web in the vault", vaultWeb, { vault: true }, /the area of Web, conjuration \(25 ft\)/, /not of [^"]*the area of Web, conjuration, which the party does not know of/],
  ]) {
    for (const bruteZone of [false, true]) {
      const script = SCRIPTOF({ bruteRing: false, bruteZone, ...opts });
      const { plain, hidden } = twin(script, { hide, plain: () => {} });
      assert.match(told(hidden, "dm"), mark, `${label}: the hidden case happened (the DM is told of the area)`);
      assert.ok(!mark.test(told(plain, "dm")), `${label}: and not in the plain world`);
      assert.match(told(hidden, "dm"), kept, `${label}: kept from the player`);
      for (const world of [plain, hidden]) {
        const pat = told(world, "Pat");
        if (bruteZone) {
          assert.match(pat, /you sense magic within 30 feet/, `${label}: the foe's Web the players are sent is counted`);
          assert.ok(!/finds no magic it can tell you of/.test(pat), `${label}: at every reading`);
        } else {
          assert.match(pat, /finds no magic it can tell you of/, `${label}: the hidden area is never counted`);
          assert.ok(!/you sense magic/.test(pat), `${label}: at any reading`);
        }
      }
    }
  }
  // The hidden creature gone (its area with it), against it there with its area.
  twin(SCRIPTOF({ bruteRing: false, bruteZone: true }), { hide: ghostAura, plain: (w) => { delete w.state.entities[byName(w, "Ghost").id]; } });
});

// ---- review of #1653: the aura is judged from what the party is sent ----
// A Fog Cloud (Heavily Obscured) or a Darkness the hidden Ghost keeps over one cell: a terrain effect of a caster the party does not know of, which players are never sent.
const ghostOver = (at, dark) => (w) => {
  const [q, r] = at.split(",").map(Number), fx = startEffect(w.state, { id: "fxover", name: dark ? "Darkness" : "Fog Cloud", spell: dark ? "darkness" : "fog-cloud", source: byName(w, "Ghost").id, conc: true, duration: "10 minutes", level: dark ? 2 : 1 });
  fx.terrain = { area: { shape: "sphere", size: 5 }, hexes: [at], origin: { q, r, z: 0 }, obscured: "heavy", ...(dark ? { dark: true } : {}) };
};
test("detect magic: a hidden creature's Fog Cloud or Darkness over a known magic pile, or over the foe the players see, changes no aura the caster's player is told", () => {
  for (const dark of [false, true]) {
    for (const [label, opts, at, mark] of [["pile", { bruteRing: false, stash: true }, "2,-1", /faint aura around: Items on the ground/], ["foe", { bruteRing: true }, "2,0", /faint aura around: [^"]*Brute/]]) {
      const { plain, hidden } = twin(SCRIPTOF(opts), { hide: ghostOver(at, dark), plain: () => {} });
      assert.ok(hidden.w.state.effects.some((x) => x.id === "fxover" && x.terrain.hexes[0] === at), `${label} ${dark ? "Darkness" : "fog"}: the hidden case happened`);
      for (const world of [plain, hidden]) assert.match(told(world, "Pat"), mark, `${label} ${dark ? "Darkness" : "fog"}: the aura is told as the party knows the ground`);
    }
  }
});

test("detect magic: a known foe's Web partly in a region not revealed: how far its unsent part reaches changes nothing any player is sent", () => {
  // Both Webs are sent as their two cells in the open, 40 feet away (out of range), and neither whole; one reaches into range in the vault (25 feet), the other only deep in it (45 feet).
  const far = (w) => webOf(w, byName(w, "Brute").id, "fxpart", ["-4,-4", "-3,-4", "9,-1"]);
  const near = (w) => webOf(w, byName(w, "Brute").id, "fxpart", ["-4,-4", "-3,-4", "5,-1"]);
  const { plain, hidden } = twin(SCRIPTOF({ bruteRing: false, vault: true }), { hide: near, plain: far });
  assert.match(told(hidden, "dm"), /the area of Web, conjuration \(25 ft\)/, "the hidden case happened: the DM is told the Web reaches into range");
  assert.ok(!/the area of Web/.test(told(plain, "dm")), "and in the other world it does not");
  assert.match(told(hidden, "dm"), /not of [^"]*the area of Web, conjuration, which the party does not know of/);
  for (const world of [plain, hidden]) assert.match(told(world, "Pat"), /finds no magic it can tell you of/);
});

test("detect magic: a torch a hiding creature carries, on dark ground beside a known magic pile, changes no aura the caster's player is told", () => {
  const darkGround = (w) => { w.must({ type: "mapEdit", ops: [{ op: "level", level: { id: level(w), light: "dark" } }] }); };
  const script = SCRIPTOF({ bruteRing: false, stash: true });
  const setup = script.setup;
  script.setup = (w) => { darkGround(w); setup(w); };
  const torch = (w) => { const g = byName(w, "Ghost"); Object.assign(g, { hidden: false, hiding: true, pos: { q: 3, r: -1, z: 0 }, light: { bright: 20, dim: 20 } }); };
  const dim = (w) => { const g = byName(w, "Ghost"); Object.assign(g, { hidden: false, hiding: true, pos: { q: 3, r: -1, z: 0 } }); };
  const { plain, hidden } = twin(script, { hide: torch, plain: dim });
  assert.equal(byName(hidden.w, "Ghost").light?.bright, 20, "the hidden case happened: the hiding Ghost carries a torch");
  for (const world of [plain, hidden]) assert.ok(!/faint aura around: Items on the ground/.test(told(world, "Pat")), "the pile in the dark is no aura the caster sees, torch or not");
});
