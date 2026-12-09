// Light cast on a map object (#1536; docs/specs/rules-expansion.md, "Build notes: Light on an object and Mage Armor on a monster"): the object sheds light, and light changes what
// players see, so a Light the party has no way to know of must send players nothing. Twin worlds through the table server, each against a world where the cast was not made:
//  - a creature the DM keeps hidden lights a crate the party sees and stands beside, under the sight rule `light`: the crate's light is left out of what the party sees (sight.js
//    `lightSources`, as Daylight's of a hidden caster is, #1273), the cast does not show the caster, and the party walking about afterwards is sent the same tiles;
//  - a hidden creature lights a crate in a region of the map the party has never made out (in the dark, beyond its light and Darkvision), under `light`: the cast, its effect and the
//    lit crate are things players are sent nothing of, and the party looking again afterwards makes out no more than without it. (Under `los` and `light` a region is shown by line of
//    sight and its tiles are made out by light; a creature that casts from inside a region not yet shown shows the region, by design: world.js `showPlace`.)
//  - a creature the party sees lights a thing in a region it has not explored, under `rooms` (the caster stands beside the region: one that casts from inside it shows it, by
//    design): the worlds differ in what the thing is called, and the players, who are sent the cast, are sent no word that names it.
// The hidden caster is twinned alive, dead (`harm`) and gone (`remove`) after its cast. Each case asserts that the hidden cast really happened and really lit the object. What is not
// claimed: a creature the party merely cannot see yet (not hidden by the DM) that lights an object under `los` or `light` sheds light the party sees, as it would by lighting a
// torch: light is physical, and that is the same in both worlds only if the cast is.
import assert from "node:assert/strict";
import { test } from "node:test";
import { lightSources } from "../../rules/src/sight.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const lit = (w) => (w.state.effects ?? []).find((fx) => fx.spell === "light" && fx.terrain?.object === "crate1");
const base = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  Object.assign(s.map, { regions: [], objects: [], walls: [] });
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -8, 2], ["wizard", -8, 3]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
};
const crate = (w, q, r) => w.state.map.objects.push({ id: "crate1", def: "crate", level: w.state.map.levels[0].id, at: { q, r }, state: "standing" });

// What becomes of the hidden caster after its cast, in both worlds alike: nothing, the DM kills it, or the DM takes it off the map.
const AFTER = {
  "alive": [],
  "dead": [{ type: "harm", amount: 500 }],
  "gone": [{ type: "remove" }],
};
for (const [fate, acts] of Object.entries(AFTER)) test(`a creature the DM keeps hidden lights a crate the party sees (the caster ${fate} afterwards): the players are sent what a world where it did not is sent, as the party walks about after`, () => {
  let lurk = null;
  twin({
    players: ["Pat"],
    setup(w) {
      base(w);
      w.must({ type: "setting", key: "sight", value: "light" }); w.state.map.levels[0].light = "dark";
      w.must({ type: "setLight", actor: "fighter", light: { bright: 20, dim: 20 } });
      crate(w, -5, 0);
      w.must({ type: "spawn", monster: "mage", at: { q: -4, r: 0 }, name: "Lurk", hidden: true });
      lurk = byName(w, "Lurk").id;
      w.must({ type: "place", actor: "fighter", to: { q: -8, r: 0 } });      // look again: the crate is in the fighter's light
    },
    steps: [
      { by: "dm", act: { type: "setting", key: "autoEngage", value: false } },
      { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -7, r: 0 } } },
      ...acts.map((act) => ({ by: "dm", act: () => ({ ...act, actor: lurk }) })),
      { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -8, r: -1 } } },
      (w) => {
        const e = byName(w, "Lurk");
        if (fate === "gone") assert.equal(e, undefined, "the caster is off the map"); else assert.equal(e.hidden, true, "the caster is still hidden");
        if (fate === "dead") assert.equal(e.dead, true, "and dead");
        for (const m of w.raw.Pat) assert.ok(!/Lurk|sheds light/.test(JSON.stringify(m)), "Pat was told of the cast");
      },
    ],
  }, {
    at: 1,
    hide: (w) => {
      const err = w.act("dm", { type: "cast", actor: lurk, spell: "light", object: "crate1" });
      assert.equal(err, undefined, `the hidden cast was refused: ${err}`);
      const fx = lit(w);
      assert.ok(fx, "the crate is lit");
      assert.equal(byName(w, "Lurk").hidden, true, "the cast did not show the caster");
      assert.ok(lightSources(w.state).some((x) => x.fx === fx.id), "its light is in the game");
      assert.ok(!lightSources(w.state, { party: true }).some((x) => x.fx === fx.id), "and left out of what the party sees");
      assert.ok(w.raw.dm.some((m) => m.t === "update" && (m.events ?? []).some((e) => e.type === "cast" && e.actor === lurk && e.object === "crate1")), "the DM saw it cast");
    },
    plain: (w) => { w.must({ type: "setting", key: "autoEngage", value: false }); },
  });
});

test("a hidden creature lights a crate in a part of the map the party has never made out (a region in the dark, beyond its light and Darkvision): the players are sent what a world where it did not is sent", () => {
  let lurk = null;
  twin({
    players: ["Pat"],
    setup(w) {
      base(w);
      const s = w.state;
      w.must({ type: "setting", key: "sight", value: "light" }); s.map.levels[0].light = "dark";
      w.must({ type: "setLight", actor: "fighter", light: { bright: 20, dim: 20 } });
      s.map.regions.push({ id: "vault", name: "The vault", level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= 8), revealed: false });
      crate(w, 8, 0);
      w.must({ type: "spawn", monster: "mage", at: { q: 7, r: 0 }, name: "Lurk", hidden: true });      // out of the party's light and Darkvision, beside the vault, not in it: a creature that acts inside an unexplored region shows the region, by design (world.js `showPlace`)
      lurk = byName(w, "Lurk").id;
      w.must({ type: "place", actor: "fighter", to: { q: -8, r: 0 } });
    },
    steps: [
      { by: "dm", act: { type: "setting", key: "autoEngage", value: false } },
      // The DM sets the fighter down a step on, twice: the party looks again.
      { by: "dm", act: { type: "place", actor: "fighter", to: { q: -7, r: 0 } } },
      { by: "dm", act: { type: "place", actor: "fighter", to: { q: -6, r: 1 } } },
      (w) => {
        for (const m of w.raw.Pat) assert.ok(!/Lurk|sheds light|crate1/.test(JSON.stringify(m)), "Pat was told of the vault's crate or its light");
      },
    ],
  }, {
    at: 1,
    hide: (w) => {
      const err = w.act("dm", { type: "cast", actor: lurk, spell: "light", object: "crate1" });
      assert.equal(err, undefined, `the hidden cast was refused: ${err}`);
      assert.ok(lit(w), "the crate in the vault is lit");
      assert.equal(byName(w, "Lurk").hidden, true, "the cast did not show the caster");
      assert.ok(!lightSources(w.state, { party: true }).some((x) => x.fx === lit(w).id), "its light is left out of what the party sees");
    },
    plain: (w) => { w.must({ type: "setting", key: "autoEngage", value: false }); },
  });
});

test("a creature the party sees lights a thing in a region it has not explored: the players are sent the cast, and nothing that tells what the thing is", () => {
  let seen = null;
  twin({
    players: ["Pat"],
    setup(w) {
      base(w);
      const s = w.state;
      s.map.regions.push({ id: "vault", name: "The vault", level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= 5), revealed: false });
      crate(w, 5, 0);
      w.must({ type: "spawn", monster: "mage", at: { q: 4, r: 0 }, name: "Seen" });
      seen = byName(w, "Seen").id;
    },
    steps: [
      { by: "dm", act: () => ({ type: "cast", actor: seen, spell: "light", object: "crate1" }) },
      { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -7, r: 0 } } },
      (w) => {
        assert.ok(lit(w), "the thing in the vault is lit");
        assert.equal(w.state.map.regions.find((r) => r.id === "vault").revealed, false, "the vault is still not explored");
        assert.ok(w.raw.Pat.some((m) => m.t === "update" && (m.events ?? []).some((e) => e.type === "cast" && e.actor === seen)), "Pat was sent the cast");
        for (const m of w.raw.Pat) assert.ok(!/sheds light|crate1|idol/i.test(JSON.stringify(m)), "Pat was told of the thing in the vault");
      },
    ],
  }, (w) => { w.state.map.objects.find((o) => o.id === "crate1").name = "Gilded idol"; });
});

// The same under the sight rule `light` (the note's other branch: the party's view and memory, not shown tiles). A wall along the south edge of the party's row hides one cell from
// every party member and stops short of the caster, who stands lit beside it and reaches the thing round the wall's end.
test("under the light rule, a creature the party sees lights a thing behind a wall in a region it has not explored: the players are sent the cast, and nothing that tells what the thing is", () => {
  let seen = null;
  twin({
    players: ["Pat"],
    setup(w) {
      base(w);
      const s = w.state, level = s.map.levels[0].id;
      w.must({ type: "setting", key: "sight", value: "light" }); s.map.levels[0].light = "dark";
      s.map.walls.push({ id: "south", level, kind: "wall", a: [-3000, -1.3], b: [18, -1.3] });
      s.map.regions.push({ id: "vault", name: "The vault", level, hexes: ["4,-1"], revealed: false });
      s.map.objects.push({ id: "crate1", def: "crate", level, at: { q: 4, r: -1 }, state: "standing" });
      w.must({ type: "spawn", monster: "mage", at: { q: 4, r: 0 }, name: "Seen" });
      seen = byName(w, "Seen").id;
      w.must({ type: "setLight", actor: seen, light: { bright: 20, dim: 20 } });
      assert.ok(!unknown(w.state, byName(w, "Seen")), "the party sees the caster");
      assert.equal(s.map.regions.find((r) => r.id === "vault").revealed, false, "and has no line of sight into the vault");
    },
    steps: [
      { by: "dm", act: () => ({ type: "cast", actor: seen, spell: "light", object: "crate1" }) },
      { by: "dm", act: { type: "setting", key: "autoEngage", value: false } },
      (w) => {
        assert.ok(lit(w), "the thing in the vault is lit");
        assert.equal(w.state.map.regions.find((r) => r.id === "vault").revealed, false, "the vault is still not explored");
        assert.ok(w.raw.Pat.some((m) => m.t === "update" && (m.events ?? []).some((e) => e.type === "cast" && e.actor === seen)), "Pat was sent the cast");
        for (const m of w.raw.Pat) assert.ok(!/sheds light|crate1|idol/i.test(JSON.stringify(m)), "Pat was told of the thing in the vault");
      },
    ],
  }, (w) => { w.state.map.objects.find((o) => o.id === "crate1").name = "Gilded idol"; });
});
