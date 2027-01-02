// The hand-made "twin" tests of the rules and server suites, as one-liners on the harness (twin.js): the same script in two worlds that
// differ only in a hidden thing, through the table server, and every player sent the same bytes in both. Ported from
// rules/test/monster-area-choose.test.js (creatures), server/test/sight.test.js (sight), server/test/travel-view.test.js (travel W4),
// server/test/shops.test.js (hidden lines and stalls), server/test/packs.test.js (homebrew monsters) and rules/test/grapple*.test.js (grapple).
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import * as H from "../../rules/src/hex.js";
import { newMap } from "../../rules/src/map.js";
import { CONTENT, PREGEN_SHEETS, SPELLS } from "../../rules/src/content/index.js";
import { spellProfile } from "../../rules/src/effects.js";
import { riverPack } from "../../rules/test/fixtures/world-pack.js";
import { createAssets } from "../src/assets.js";
import { createModuleFiles, moduleAssets } from "../src/adventure-http.js";
import { lintAdventure, readAdventureJson } from "../../rules/src/adventure.js";
import { hashOf } from "../../rules/src/content/packs.js";
import { worldAssets } from "../src/tables.js";
import { createDesks } from "../src/desks.js";
import { apply, current, makeEntity } from "../../rules/src/engine.js";
import { derive } from "../../rules/src/derive.js";
import { aiStep } from "../../rules/src/ai.js";
import { submerged } from "../../rules/src/space.js";
import { startEffect } from "../../rules/src/durations.js";
import { layLine } from "../../rules/src/engine/world.js";
import { gridOf } from "../../rules/src/grid.js";
import { rand } from "../../rules/src/rng.js";
import { unknown } from "../../rules/src/vision.js";
import { playerView, viewShops } from "../../rules/src/view.js";
import { describe, diffStreams, twin, twinRun } from "./twin.js";

// ---- an outline (#1285): Faerie Fire's colour is sent with an object the party is sent while it is in view, and only then ----
// Under the light rule an object remembered but not in view is sent as it was last seen, and its outline (it may have ended unseen) is not part of that; and an object in a region not explored is not sent at all.
const outline = (kind) => twin({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    s.map.regions.push({ id: "vault", name: "The vault", level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= 9), revealed: false });
    s.map.levels[0].light = "dark";
    w.must({ type: "setting", key: "sight", value: "light" });
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -9, 1], ["rogue", -9, 2], ["cleric", -8, 0], ["wizard", -9, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat" });
    const lvl = s.map.levels[0].id;
    s.map.objects.push({ id: "mem", def: "crate", level: lvl, at: { q: 7, r: 0 }, state: "standing" }, { id: "vc", def: "crate", level: lvl, at: { q: 10, r: 0 }, state: "standing" });
    s.map.seen = { tiles: { [lvl]: ["7,0"] }, objects: { mem: "standing" } };      // the party has seen the crate and it is out of sight now
    w.putIn();
  },
  steps: [
    (w) => {
      const v = playerView(w.state, { role: "player", userId: w.ids.Pat });
      const mem = v.map.objects.find((o) => o.id === "mem");
      assert.ok(mem && mem.outlined === undefined, "the remembered crate is sent, without an outline, in both worlds");
      assert.ok(!v.map.objects.some((o) => o.id === "vc"), "the unexplored one is not sent");
    },
    { by: "Pat", send: { type: "sync" } },
    { by: "dm", act: { type: "setting", key: "pace", value: "table" }, allowError: true },
  ],
}, {
  hide: (w) => {
    const OUT = { colour: "#5b6fb5", dim: 0, fx: ["fx9"] };      // no light of its own, so the outline does not bring the crate into view: only the guard keeps it out
    if (kind !== "unexplored") w.state.map.objects.find((o) => o.id === "mem").outlined = { ...OUT };
    if (kind !== "remembered") w.state.map.objects.find((o) => o.id === "vc").outlined = { ...OUT };
  },
  plain: () => {},
});
test("outline: an outline on an object the party remembers but cannot see now is sent the same as with none", () => { outline("remembered"); });
test("outline: an outline on an object in a region the party has not explored is sent the same as with none", () => { outline("unexplored"); });

// A hidden foe's Faerie Fire on a crate the party sees: the outline's colour is the caster's `look.color`, which must not tell one hidden caster from another. Players are sent blue for any caster not of the party.
// ---- where an object went (#1291): a loose object pushed while the party cannot see it goes its full distance, and the players are sent it where it was last seen ----
// The hidden thing is the object's real place. In one world it stands where the party last saw it; in the other it was pushed (here: its place changed, as `moveObject` does) to a cell the party has also made out
// ("remembered"), to a cell in a region it has not explored ("vault"), or the party never saw it at all ("never"). Before the party looks again, the players are sent the same bytes: the crate where it was seen, or not at all.
const pushedUnseen = (kind) => twin({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    s.map.regions.push({ id: "vault", name: "The vault", level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= 9), revealed: false });
    s.map.levels[0].light = "dark";
    w.must({ type: "setting", key: "sight", value: "light" });
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -9, 1], ["rogue", -9, 2], ["cleric", -8, 0], ["wizard", -9, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat" });
    const lvl = s.map.levels[0].id;
    s.map.objects.push({ id: "crate1", def: "crate", level: lvl, at: { q: 7, r: 0 }, state: "standing", loose: true });
    s.map.seen = { tiles: { [lvl]: ["7,0", "8,0"] }, objects: kind === "never" ? {} : { crate1: "standing" }, at: kind === "never" ? {} : { crate1: { q: 7, r: 0 } } };      // the crate was seen at 7,0 and is out of sight now
    w.putIn();
  },
  steps: [
    (w) => {
      const v = playerView(w.state, { role: "player", userId: w.ids.Pat });
      const c = v.map.objects.find((o) => o.id === "crate1");
      if (kind === "never") assert.equal(c, undefined, "a crate never seen is not sent");
      else assert.deepEqual(c?.at, { q: 7, r: 0 }, "the crate is sent where it was last seen, in both worlds");
      assert.equal(JSON.stringify(v).includes("9,0"), false);
    },
    { by: "Pat", send: { type: "sync" } },
    { by: "dm", act: { type: "setting", key: "pace", value: "table" }, allowError: true },
  ],
}, {
  hide: (w) => {
    const c = w.state.map.objects.find((o) => o.id === "crate1");
    assert.deepEqual(c.at, { q: 7, r: 0 });
    c.at = kind === "vault" ? { q: 9, r: 0 } : { q: 8, r: 0 };      // the push, unseen
  },
  plain: () => {},
});
test("push: a loose object pushed to a cell the party has also made out, out of its sight, is sent where it was last seen, the same as one not pushed", () => { pushedUnseen("remembered"); });
test("push: a loose object pushed into a region the party has not explored is sent where it was last seen, the same as one not pushed", () => { pushedUnseen("vault"); });
test("push: a loose object the party never saw, pushed, is sent the same as one not pushed (not at all)", () => { pushedUnseen("never"); });

// Stacked levels (#1302): a crate on the upper floor, where the wizard stands, is really pushed (in the hidden world only: it is not loose in the other) from 2,0 to 4,0 behind a curtain the wizard cannot see through.
// The fighter, on the ground floor, sees the ground cells under both places, which is no sight of the floor above. The `moved` line must not tell the players where it went: the same bytes with the push and without.
test("push: a crate on a floor the party cannot see, really pushed over columns it sees on another floor, is sent the same as one not pushed", () => {
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      Object.assign(s.map, { regions: [], objects: [], walls: [] });
      const g = s.map.levels[0], up = { id: "up", name: "Loft", z: 5, light: "bright", tiles: {} };
      g.light = "bright";
      for (const k of Object.keys(g.tiles)) { g.tiles[k] = { t: "grass" }; up.tiles[k] = { t: "grass" }; }
      s.map.levels.push(up);
      const G = gridOf(s.map), a = G.center({ q: 1, r: 0 }), b = G.center({ q: 2, r: 0 }), x = (a[0] + b[0]) / 2;
      s.map.walls.push({ id: "wu", level: "up", kind: "curtain", a: [x, a[1] - 3000], b: [x, a[1] + 3000] });
      w.must({ type: "setting", key: "sight", value: "los" });
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", 5, 0], ["rogue", -9, 2], ["cleric", -9, 3], ["wizard", 0, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.wizard, { pos: { q: 0, r: 0, z: 5 }, owner: w.ids.Pat, ownerName: "Pat", slots: { 1: 3 }, slotsMax: { 1: 3 } });
      s.entities.wizard.spells.push("thunderwave");
      s.map.objects.push({ id: "crate1", def: "crate", level: "up", at: { q: 2, r: 0 }, state: "standing", loose: false });
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 6 });
      w.putIn();
    },
    steps: [
      (w) => turnOf(w, "wizard"),
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "thunderwave", hex: { q: 1, r: 0 }, slot: 1 } },
      (w) => {
        const c = w.state.map.objects.find((o) => o.id === "crate1");
        assert.deepEqual(c.at, w.variant === "hidden" ? { q: 4, r: 0 } : { q: 2, r: 0 }, "the push happened in the hidden world only");
        const v = playerView(w.state, { role: "player", userId: w.ids.Pat });
        assert.ok(v.sight.now.ground.includes("4,0") && !(v.sight.now.up ?? []).includes("4,0"), "the party sees the ground cell, not the floor above");
      },
    ],
  }, {
    hide: (w) => { w.state.map.objects.find((o) => o.id === "crate1").loose = true; },
    plain: () => {},
  });
});

// Stacked levels (#1304): a goblin walks the loft above the party, which they cannot see, over columns whose ground cells they do see, and comes down a step at 2,0 (a loft tile 5 feet lower) to the ground at 1,0, in their view.
// It sets off from 4,0 in the hidden world and from 4,-1 in the plain one, so its steps on the loft differ and nothing else does. The `moved` path must not tell which: the same bytes either way.
test("walk: a creature walking a floor the party cannot see, over columns it sees on another floor, is sent the same wherever on that floor it set off", () => {
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      Object.assign(s.map, { regions: [], objects: [], walls: [] });
      const g = s.map.levels[0], up = { id: "up", name: "Loft", z: 10, light: "bright", tiles: {} };
      g.light = "bright";
      for (const k of Object.keys(g.tiles)) { g.tiles[k] = { t: "grass" }; up.tiles[k] = { t: "grass" }; }
      up.tiles["2,0"] = { t: "grass", h: -5 };
      s.map.levels.push(up);
      w.must({ type: "setting", key: "sight", value: "los" });
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", 5, 2], ["rogue", -9, 2], ["cleric", -9, 3], ["wizard", 0, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Loftgob" });
      w.putIn();
    },
    steps: [
      (w) => {
        const v = playerView(w.state, { role: "player", userId: w.ids.Pat });
        assert.ok(v.sight.now.ground.includes("3,0") && v.sight.now.ground.includes("3,-1") && !(v.sight.now.up ?? []).includes("3,0"), "the ground cells are in view, the loft's are not");
      },
      (w) => { byName(w, "Loftgob").pos = w.variant === "hidden" ? { q: 4, r: 0, z: 10 } : { q: 4, r: -1, z: 10 }; },
      { by: "dm", act: (w) => ({ type: "move", actor: byName(w, "Loftgob").id, to: { q: 1, r: 0, z: 0 } }) },
      (w) => {
        const e = byName(w, "Loftgob");
        assert.deepEqual(e.pos, { q: 1, r: 0, z: 0 }, "it came down into view");
        const v = playerView(w.state, { role: "player", userId: w.ids.Pat });
        assert.ok(Object.values(v.entities ?? {}).some((x) => x.name === "Loftgob"), "and is known of");
      },
    ],
  }, {
    hide: () => {},
    plain: () => {},
  });
});

// A REAL push (#1291): the party remembers a crate at 2,0 in the dark; its wizard's Thunderwave pushes it (in one world; the crate is not loose in the other) to 4,0, out of sight; then the player raises a Wall of Stone through 4,0.
// A refusal "where something solid stands" would tell where the crate went: the wall must be accepted in both worlds, and the players sent the same bytes.
test("push: a player's Wall of Stone through the cell an unseen crate was really pushed to is accepted and sent the same as with no push", () => {
  const cols = []; for (let q = 0; q <= 6; q++) for (let r = -3; r <= 3; r++) cols.push(`${q},${r}`);
  const column = Array.from({ length: 10 }, (_, i) => ({ a: [20, -50 + i * 10], b: [20, -50 + (i + 1) * 10] }));
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      s.map.levels[0].light = "dark";
      w.must({ type: "setting", key: "sight", value: "light" });
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", -9, 1], ["rogue", -9, 2], ["cleric", -8, 0], ["wizard", 0, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", slots: { 1: 3, 5: 3 }, slotsMax: { 1: 3, 5: 3 } });
      s.entities.wizard.spells.push("thunderwave", "wall-of-stone");
      const lvl = s.map.levels[0].id;
      s.map.objects.push({ id: "crate1", def: "crate", level: lvl, at: { q: 2, r: 0 }, state: "standing", loose: false });
      s.map.seen = { tiles: { [lvl]: cols }, objects: { crate1: "standing" }, at: { crate1: { q: 2, r: 0 } } };
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 6 });
      w.putIn();
    },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "thunderwave", hex: { q: 1, r: 0 }, slot: 1 } },
      { by: "Pat", act: { type: "endTurn", actor: "wizard" } },
      (w) => {
        const c = w.state.map.objects.find((o) => o.id === "crate1");
        assert.deepEqual(c.at, w.variant === "hidden" ? { q: 4, r: 0 } : { q: 2, r: 0 }, "the push happened in the hidden world only");
        const v = playerView(w.state, { role: "player", userId: w.ids.Pat });
        assert.deepEqual(v.map.objects.find((o) => o.id === "crate1")?.at, { q: 2, r: 0 }, "the party is sent it where it last saw it, in both worlds");
      },
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, panels: column } },
      (w) => assert.ok(w.state.map.walls.some((x) => x.from), "the wall stands in both worlds"),
    ],
  }, {
    hide: (w) => { w.state.map.objects.find((o) => o.id === "crate1").loose = true; },
    plain: () => {},
  });
});

const foeOutline = () => twin({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", 0, 0], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat" });
    s.map.objects.push({ id: "seen", def: "crate", level: s.map.levels[0].id, at: { q: 1, r: 1 }, state: "standing" });
    w.putIn();
  },
  steps: [
    (w) => {
      const o = playerView(w.state, { role: "player", userId: w.ids.Pat }).map.objects.find((x) => x.id === "seen");
      assert.deepEqual(o?.outlined, { colour: "blue" }, "the crate is seen and outlined, in the default blue, in both worlds");
    },
    { by: "Pat", send: { type: "sync" } },
  ],
}, {
  hide: (w) => outlinedByFoe(w, "#ff0000"),
  plain: (w) => outlinedByFoe(w, "#00ff00"),
});
const outlinedByFoe = (w, color) => {
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 12, r: -6 }, name: "Caster", hidden: true });
  const c = byName(w, "Caster");
  c.look = { ...(c.look ?? {}), color };
  w.state.effects ??= [];
  w.state.effects.push({ id: "fxo", name: "Faerie Fire", spell: "faerie-fire", source: c.id, parts: [] });
  Object.assign(w.state.map.objects.find((o) => o.id === "seen"), { outlined: { colour: color, dim: 0, fx: ["fxo"] } });
};
test("outline: a hidden foe's Faerie Fire on a crate the party sees is sent in the same colour whatever the caster's look.color", () => { foeOutline(); });


const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const turnOf = (w, id) => { for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); };

// What a hidden creature costs a world that has none: the ids and the fight's number come from one counter (DEBT T11, issue #630),
// so the plain world makes one and drops it, and the twin tests what else a hidden creature does.
const burn = (w, at = { q: 8, r: -6 }) => { w.must({ type: "spawn", monster: "goblin-warrior", at, name: "Burnt", hidden: true }); delete w.state.entities[byName(w, "Burnt").id]; };
const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);

// ---- creatures: a hidden creature in the area of a player's area action (was monster-area-choose.test.js) ----
const BLAST = { id: "blast", name: "Blast", target: { area: { shape: "emanation", size: 30, exceptCaster: true, choose: 2 } },
  effects: [{ save: "dex", dc: 30, half: false, onFail: [{ damage: "1d4", type: "fire" }] }] };
test("creatures: a player's area action with `choose` is told and sent the same with and without a hidden creature in the area", () => {
  const goblin = (w, at, name) => { w.must({ type: "spawn", monster: "goblin-warrior", at, name }); const g = byName(w, name); Object.assign(g, { hp: 500, maxHp: 500, saveBonus: { dex: -100 } }); return g.id; };
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500, actions: [BLAST] });
      goblin(w, { q: 2, r: 0 }, "A"); goblin(w, { q: 3, r: 0 }, "B");
      w.putIn();                                                  // the hidden creature exists before the fight, which leaves it outside the arena
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 });
      turnOf(w, "fighter");
    },
    steps: [
      { by: "Pat", act: { type: "act", actor: "fighter", action: "blast", targets: ["nobody"] } },     // refused, the same words
      { by: "Pat", act: { type: "act", actor: "fighter", action: "blast" } },                           // two seen in the area: no pick needed
      { by: "Pat", act: { type: "endTurn", actor: "fighter" } },
    ],
  }, { hide: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost", hidden: true }); Object.assign(byName(w, "Ghost"), { hp: 500, maxHp: 500, saveBonus: { dex: -100 } }); }, plain: burn });
});

// ---- Death Ward (#726 job 3): a hidden creature under the ward, caught by a player's area action ----
test("death ward: damage the DM does to a hidden warded creature, enough to drop it to 0 Hit Points, is sent the same as with no creature there", () => {
  const WARD = { target: null, modifier: { on: "hp.zero", op: "min", value: 1, uses: 1 } };
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500, actions: [{ ...BLAST, target: { area: { shape: "emanation", size: 30, exceptCaster: true } } }] });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 }, name: "Seen" });
      Object.assign(byName(w, "Seen"), { hp: 500, maxHp: 500, saveBonus: { dex: -100 } });
      w.putIn();                                                  // the hidden creature exists before the fight, which leaves it outside the arena
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 });
      turnOf(w, "fighter");
    },
    steps: [
      (w) => {                                                    // a player's own hostile area would reveal it (by design), so the DM does the harm
        const g = byName(w, "Ghost");
        if (!g || g.dead) return;                                  // a dead one is caught by nothing: that twin is the dead state
        w.must({ type: "harm", actor: g.id, amount: 50, dtype: "fire" });
        assert.equal([g.hp, g.dead, w.state.effects.some((fx) => fx.parts.some((p) => !p.ended))].join(), "1,false,false", "the ward held and ended");
      },
      { by: "Pat", act: { type: "endTurn", actor: "fighter" } },
    ],
  }, {
    hide: (w) => {
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost", hidden: true });
      const g = byName(w, "Ghost");
      Object.assign(g, { hp: 1, maxHp: 7, saveBonus: { dex: -100 } });
      const fx = startEffect(w.state, { name: "Death Ward", spell: "death-ward", source: g.id, duration: "8 hours" });
      fx.parts.push({ ...WARD, target: g.id });
    },
    plain: (w) => { burn(w, { q: 5, r: 0 }); w.state.seq++; },
  });
});

// ---- Heroism and Regenerate (#726 job 2): a hidden creature's own turn starts, and its eachTurn part runs ----
test("regenerate: a hidden creature holding an eachTurn part, outside the arena (a hidden creature that joins a fight is revealed, by design), changes nothing a player is sent as the fight's turns start, sent the same as with no creature there", () => {
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
      w.putIn();
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 });
    },
    steps: [
      { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
      { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
      { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
    ],
  }, {
    hide: (w) => {
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost", hidden: true });
      const g = byName(w, "Ghost");
      Object.assign(g, { hp: 3, maxHp: 7 });
      const fx = startEffect(w.state, { name: "Regenerate", spell: "regenerate", source: g.id, duration: "1 hour" });
      fx.parts.push({ target: g.id, turn: { steps: [{ heal: "+1" }], src: { name: "Regenerate", spell: "regenerate" } } });
    },
    plain: (w) => { burn(w, { q: 5, r: 0 }); w.state.seq++; },
  });
});

// ---- Luck on Initiative (#1070): a hidden lucky creature the fight does not reach ----
test("luck: a hidden creature with Luck, outside the arena (one inside it is revealed and rolls in the open, by design), changes nothing a player is sent as the fight starts and its turns go, sent the same as with no creature there", () => {
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
      w.putIn();
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 });
    },
    steps: [
      { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
      { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
    ],
  }, {
    hide: (w) => {
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost", hidden: true });
      byName(w, "Ghost").feats = [{ id: "species-luck", name: "Luck", lucky: true }];
    },
    plain: (w) => { burn(w, { q: 5, r: 0 }); w.state.seq++; },
  });
});

// ---- Guardian of Faith (#786 wave 1): a zone with a damage budget it keeps on its effect ----
test("guardian of faith: a player's cast of it with a hidden creature in the area, outside the arena, and the party's turns after, are sent the same as with no creature there", () => {
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", 0, 0], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.cleric.spells, "guardian-of-faith"], slots: { ...s.entities.cleric.slots, 4: 1 }, slotsMax: { ...s.entities.cleric.slotsMax, 4: 1 } });
      w.putIn();
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 });
      turnOf(w, "cleric");
    },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "cleric", spell: "guardian-of-faith", slot: 4, hex: { q: 4, r: 0 } } },
      { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
      { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
      { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
    ],
  }, {
    hide: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost", hidden: true }); },
    plain: (w) => { burn(w, { q: 5, r: 0 }); },
  });
});

// ---- Faerie Fire (#1074): "can't benefit from the Invisible condition" makes an Invisible creature seen; one the party does not know of must stay unknown ----
// The party does not know of what stands in an unexplored region (a creature the DM hid is revealed by a spell that catches it, by design), so the Invisible creature stands in one, inside the cube.
const faerieFire = (state) => twin({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    s.map.regions.push({ id: "vault", name: "The vault", level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= 5), revealed: false });
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", 0, 0], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.cleric.spells, "faerie-fire"] });
    w.putIn();
    w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 });
    turnOf(w, "cleric");
  },
  steps: [
    { by: "Pat", act: { type: "cast", actor: "cleric", spell: "faerie-fire", slot: 1, hex: { q: 4, r: 0 } } },
    (w) => {                                                     // in the world with the creature: it really is outlined and denied, so the twin is not vacuous
      const g = byName(w, "Ghost");
      if (!g || g.dead) return;                                  // a dead one is caught by nothing: that twin is the dead state
      const fx = w.state.effects.find((x) => x.spell === "faerie-fire");
      assert.ok(fx.parts.some((p) => p.target === g.id && p.modifier?.on === "invisible" && p.modifier.op === "deny"), "Ghost carries the deny part");
      assert.ok(g.cond.invisible, "and keeps the condition");
    },
    { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
    { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
    { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
  ],
}, {
  hide: (w) => {
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Ghost" });
    const g = byName(w, "Ghost");
    w.must({ type: "condition", actor: g.id, condition: "paralyzed" });      // an automatic failure on a Dexterity save: whatever is rolled it is outlined, and so denied the Invisible condition it has
    w.must({ type: "condition", actor: g.id, condition: "invisible" });
    if (state === "dead") Object.assign(g, { hp: 0, dead: true });
  },
  plain: (w) => { burn(w, { q: 6, r: 0 }); },
});
test("faerie fire: an Invisible creature in a region the party has not explored, in the area, outlined and denied the condition, changes nothing a player is sent, sent the same as with no creature there", () => { faerieFire("alive"); });
test("faerie fire: an Invisible creature that is dead in a region the party has not explored, in the area, changes nothing a player is sent", () => { faerieFire("dead"); });

// ---- Sunburst (#1177): the Blinded of an instant spell times out through a per-creature effect (rolls.js `timedKid`), which must not reveal a creature the party does not know of ----
const sunburst = (state) => twin({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    s.map.regions.push({ id: "vault", name: "The vault", level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= 5), revealed: false });
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", 0, 0], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.cleric.spells, "sunburst"], slots: { 8: 2 }, slotsMax: { 8: 2 }, hp: 900, maxHp: 900 });
    w.putIn();
    w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 });
    turnOf(w, "cleric");
  },
  steps: [
    { by: "Pat", act: { type: "cast", actor: "cleric", spell: "sunburst", slot: 8, hex: { q: 4, r: 0 } } },
    { by: "dm", act: { type: "endEncounter" } },                 // this fight has no foe in its order, so it no longer ends as won by itself (#2432)
    (w) => {                                                     // in the world with the creature: it really is blinded, with an effect of its own, so the twin is not vacuous
      const g = byName(w, "Ghost");
      if (!g || g.dead) return;
      assert.ok(g.cond.blinded, "Ghost is blinded");
      assert.ok(w.state.effects.some((x) => x.kid && x.spell === "sunburst" && x.parts.some((p) => p.target === g.id)), "by an effect of its own");
    },
    { by: "dm", act: { type: "spawn", monster: "bandit", at: { q: -6, r: 2 }, name: "Later" } },      // the ids issued after the cast are the same whether or not a hidden creature was blinded by it
    ...Array.from({ length: 48 }, () => ({ by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true })),
  ],
}, {
  hide: (w) => {
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Ghost" });
    const g = byName(w, "Ghost");
    Object.assign(g, { hp: 900, hpMax: 900, maxHp: 900, saveBonus: { con: -100 } });
    if (state === "dead") Object.assign(g, { hp: 0, dead: true });
  },
  plain: (w) => { burn(w, { q: 6, r: 0 }); },
});
test("sunburst: a creature in a region the party has not explored, blinded by it with a timed end of its own, changes nothing a player is sent", () => { sunburst("alive"); });
test("sunburst: a dead creature in a region the party has not explored, in the area, changes nothing a player is sent", () => { sunburst("dead"); });

// ---- a creature's timed condition (#1610, DEBT T350): a Pseudodragon stings a party creature, and the Poisoned (an hour of the world's clock, by a `kid` effect of its own, rolls.js `timedKid`) and the Unconscious held to it are laid;
// then the DM hides it again (`reveal`: a creature that acts is revealed, by design, so it is the state after the sting that the players must not be able to tell from one with no stinger). The sting is made in the hidden world's
// `hide`, through `apply` (nothing of it is sent), and the world is synced; the Poisoned and the hit points it cost are the party's to see in both worlds, so the plain world is the same sting by a creature that is then gone from play. The hidden Pseudodragon is alive or dead. The effect lasts an hour, so the clock is moved past it: its end must say no more. ----
const DMROLE = { role: "dm", userId: "dm" };
const run = (w, a) => { const r = apply(w.state, a, DMROLE); assert.ok(r.ok, r.error); return r; };
// The two worlds make the stinger with another name and, in the plain one, another id (what it left in the state is renamed: the counter's ids come in one order, DEBT T11), so that a name or an id sent anywhere shows.
const renamed = (w, from, to) => {
  const swap = (v) => JSON.parse(JSON.stringify(v).replaceAll(`"${from}"`, `"${to}"`));
  w.state.effects = swap(w.state.effects);
  for (const e of Object.values(w.state.entities)) e.cond = swap(e.cond);
};
const stung = (w, name) => {
  const id = run(w, { type: "spawn", monster: "pseudodragon", at: { q: 1, r: 0 }, name }).events.find((e) => e.type === "spawned").id;
  Object.assign(w.state.entities[id], { hp: 900, maxHp: 900 });
  run(w, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 });
  for (let i = 0; i < 30 && current(w.state) !== id; i++) run(w, { type: "endTurn", actor: current(w.state) });
  run(w, { type: "act", actor: id, action: "sting", target: "fighter" });
  run(w, { type: "endEncounter" });
  return id;
};
const stinger = (state) => twin({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -6, 1], ["cleric", -6, 2], ["wizard", -6, 3]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 900, maxHp: 900, saveBonus: { con: -100 } });
  },
  steps: [
    (w) => {                                                     // in the world with the creature: the condition really is laid, with a timed effect of its own, so the twin is not vacuous
      if (!w.lurker) return;
      const f = w.state.entities.fighter;
      assert.ok(f.cond.poisoned && f.cond.unconscious, "the Sting laid the Poisoned and the Unconscious");
      assert.ok(w.state.effects.some((x) => x.kid && x.timed && x.lasts === "1 hour" && x.parts.some((p) => p.target === "fighter" && p.cond === "poisoned")), "by an effect of its own");
      assert.ok(unknown(w.state, w.state.entities[w.lurker]), "the party does not know of it");
      const g = w.state.entities[w.lurker];
      if (state === "dead") Object.assign(g, { hp: 0, dead: true });
    },
    { by: "Pat", act: { type: "check", actor: "fighter", skill: "athletics" }, allowError: true },
    { by: "dm", act: { type: "advanceTime", minutes: 30 } },
    (w) => { if (w.lurker) assert.ok(w.state.entities.fighter.cond.poisoned, "half an hour on, still Poisoned"); },
    { by: "dm", act: { type: "advanceTime", minutes: 31 } },
    (w) => { assert.ok(!w.state.entities.fighter.cond.poisoned && !w.state.entities.fighter.cond.unconscious, "an hour on, the Poisoned and the Unconscious are gone"); },
    { by: "Pat", send: { type: "sync" } },
  ],
}, {
  hide: (w) => { const id = stung(w, "Lurker"); w.lurker = id; run(w, { type: "reveal", actor: id, hidden: true }); },
  plain: (w) => { const id = stung(w, "Sprite"); delete w.state.entities[id]; renamed(w, id, "m77"); },      // the same sting by a creature that is then gone: what the players are sent of the hour must not depend on who is left
});
test("a hidden creature's timed condition (twin): a Pseudodragon the party does not know of stung a party creature, and what the players are sent is the same with it alive or dead afterwards", () => {
  for (const state of ["alive", "dead"]) stinger(state);
});

// ---- a hidden creature's second save (#1615, DEBT T356): a brass wyrmling the party does not know of breathes sleep on a party creature, and the Incapacitated ends at the end of its turn with a second save (durations.js `repeatSave`) and a failure lays
// the Unconscious (`ON.tallyFail`, a timed effect of its own). The breath is made in `hide`, through `apply` (nothing of it is sent) and the dragon hidden again (`reveal`: a creature that acts is revealed, by design); the second save is made in the script,
// with the fight going on. The party creature's save, the Unconscious and the minute are the party's to see in both worlds, so the plain world is the same breath by a creature that is then gone from play, before the second save. The hidden wyrmling is
// alive, dead or gone (removed) when the second save is made: the save is sent with no `by` and no `dc`, and the effect of the Unconscious names no source, whichever it is.
// The creature is gone from the state; its place in the fight's order stays, as a husk (resolve.js `vanishUnseen`), so that the turns still come in the same order, and the same events, in every world.
const vanish = (w, id) => { delete w.state.entities[id]; };
// The fight's order is set by hand once the wyrmling has breathed: the fighter is up, then the cleric, and the wyrmling comes after them (a hidden creature's turn is told as someone's, and a gone one's is passed over): the script then compares
// the same turns in every world, and the second save is at the end of the fighter's turn.
const seat = (w, id) => {
  const enc = w.state.encounter, by = (x) => enc.order.find((o) => o.id === x);
  enc.order = [by("fighter"), by("cleric"), by(id), ...enc.order.filter((o) => !["fighter", "cleric", id].includes(o.id))];
  enc.turn = 0;
};
const sleeper = (state) => twin({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    s.settings.legendaryWindows = false;
    for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -6, 1], ["cleric", -6, 2], ["wizard", -6, 3]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 900, maxHp: 900, saveBonus: { con: -100 } });
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Bystander" });      // a foe in both worlds, so that the fight goes on when the wyrmling is gone
  },
  steps: [
    (w) => {                                                     // the fighter is Incapacitated by a breath of a creature the party does not know of, so the twin is not vacuous
      const f = w.state.entities.fighter;
      assert.ok(f.cond.incapacitated && !f.cond.unconscious, "the breath laid the Incapacitated");
      if (w.lurker) assert.ok(unknown(w.state, w.state.entities[w.lurker]), "the party does not know of it");
    },
    (w) => {
      if (w.variant !== "hidden") return;
      const g = w.state.entities[w.lurker];
      if (state === "dead") Object.assign(g, { hp: 0, dead: true });
      if (state === "gone") vanish(w, w.lurker);
    },
    (w) => { assert.equal(current(w.state), "fighter", "the fighter is up"); },
    { by: "Pat", act: { type: "endTurn", actor: "fighter" } },
    (w) => {                                                     // the second save was made and failed, and the Unconscious is laid, in both worlds
      const f = w.state.entities.fighter;
      assert.ok(f.cond.unconscious && !f.cond.incapacitated, "the second failure");
      const sv = w.raw.Pat.flatMap((m) => m.events ?? []).filter((e) => e.type === "save" && e.id === "fighter" && e.abil === "con");
      assert.ok(sv.length >= 1, "the players were sent the second save");
      assert.ok(sv.every((e) => e.by === undefined && e.dc === undefined), "with no source and no DC");
      assert.ok(w.state.effects.some((x) => x.kid && x.timed && x.lasts === "1 minute" && x.parts.some((p) => p.target === "fighter" && p.cond === "unconscious")), "a minute, by an effect of its own");
    },
    { by: "dm", act: { type: "endEncounter" } },
    { by: "dm", act: { type: "advanceTime", minutes: 2 } },
    (w) => { assert.ok(!w.state.entities.fighter.cond.unconscious, "the minute is over"); },
    { by: "Pat", send: { type: "sync" } },
  ],
}, {
  hide: (w) => {
    const id = run(w, { type: "spawn", monster: "brass-dragon-wyrmling", at: { q: 1, r: 0 }, name: "Lurker" }).events.find((e) => e.type === "spawned").id;
    Object.assign(w.state.entities[id], { hp: 900, maxHp: 900 });
    run(w, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 });
    for (let i = 0; i < 30 && current(w.state) !== id; i++) run(w, { type: "endTurn", actor: current(w.state) });
    run(w, { type: "act", actor: id, action: "sleep-breath", hex: { q: 0, r: 0 } });
    run(w, { type: "endTurn", actor: id });
    seat(w, id);
    w.state.entities[id].hidden = true;      // what `reveal` with `hidden` does, which a creature in the fight cannot be given: the party does not know of it
    w.lurker = id;
  },
  plain: (w) => {
    const id = run(w, { type: "spawn", monster: "brass-dragon-wyrmling", at: { q: 1, r: 0 }, name: "Sprite" }).events.find((e) => e.type === "spawned").id;
    Object.assign(w.state.entities[id], { hp: 900, maxHp: 900 });
    run(w, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 });
    for (let i = 0; i < 30 && current(w.state) !== id; i++) run(w, { type: "endTurn", actor: current(w.state) });
    run(w, { type: "act", actor: id, action: "sleep-breath", hex: { q: 0, r: 0 } });
    run(w, { type: "endTurn", actor: id });
    seat(w, id);
    vanish(w, id);      // gone before the second save
    renamed(w, id, "m77");
  },
});
test("a hidden creature's second save (twin): a brass wyrmling the party does not know of put a party creature to sleep, and what the players are sent of the second save and the Unconscious is the same with it alive, dead or gone", () => {
  for (const state of ["alive", "dead", "gone"]) sleeper(state);
});

// ---- Conjure Celestial (#1194, W69 (4)): `zone.seen` applies as the zone appears: a creature the caster cannot see in the Cylinder is not caught, revealed or named ----
const celestial = (state) => twin({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", 0, 0], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.cleric.spells, "conjure-celestial"], slots: { 7: 2 }, slotsMax: { 7: 2 }, hp: 900, maxHp: 900 });
    w.putIn();                                                   // the hidden creature exists before the fight, which leaves it outside the arena
    w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 });
    turnOf(w, "cleric");
  },
  steps: [
    { by: "Pat", act: { type: "cast", actor: "cleric", spell: "conjure-celestial", slot: 7, hex: { q: 4, r: 0 } } },
    (w) => {                                                     // in the world with the creature: it was left alone, still hidden and with its turn's go unused, so the twin is not vacuous
      const g = byName(w, "Ghost");
      if (!g) return;
      assert.equal(g.hidden, true, "Ghost is still hidden");
      assert.equal(w.state.effects.find((x) => x.spell === "conjure-celestial").zone.last[g.id], undefined, "and was not caught");
    },
    { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
    { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
    { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
  ],
}, {
  hide: (w) => {
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost", hidden: true });
    const g = byName(w, "Ghost");
    Object.assign(g, { hp: 900, maxHp: 900, saveBonus: { dex: -100 } });
    if (state === "dead") Object.assign(g, { hp: 0, dead: true });
  },
  plain: (w) => { burn(w, { q: 5, r: 0 }); },
});
test("conjure celestial: a hidden creature in the Cylinder as it appears is not caught, revealed or named: players are sent the same as with no creature there", () => { celestial("alive"); });
test("conjure celestial: a dead hidden creature in the Cylinder changes nothing a player is sent", () => { celestial("dead"); });

// ---- Conjure Celestial (#1195): the Cylinder moves with its caster and goes off on whom it moves onto, if the caster can see it ----
// (a) a player's caster walks and moves the Cylinder onto a cell a DM-hidden goblin stands in (alive / dead / absent): it is not bathed, revealed or named. (b) a DM-hidden caster's Cylinder moves: the worlds differ in
// where the Ghost walked first, and it moves the Cylinder to the same place, so the players are sent the same bytes whichever way it walked.
const celestialMove = (state) => twin({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", 0, 0], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.cleric.spells, "conjure-celestial"], slots: { 7: 2 }, slotsMax: { 7: 2 }, hp: 900, maxHp: 900 });
    w.putIn();
    w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 });
    turnOf(w, "cleric");
  },
  steps: [
    { by: "Pat", act: { type: "cast", actor: "cleric", spell: "conjure-celestial", slot: 7, hex: { q: 4, r: 0 } } },
    { by: "Pat", act: { type: "move", actor: "cleric", to: { q: -1, r: 0 } } },
    { by: "Pat", act: { type: "moveZone", actor: "cleric", to: { q: 9, r: 0 } } },
    (w) => {                                                     // where the creature is: still hidden, not bathed, its go unused, so the twin is not vacuous
      const fx = w.state.effects.find((x) => x.spell === "conjure-celestial"), g = byName(w, "Ghost");
      assert.ok(fx.zone.hexes.includes("9,0"), "the Cylinder moved onto the Ghost's cell");
      if (!g) return;
      assert.equal(g.hidden, true, "Ghost is still hidden");
      assert.equal(fx.zone.last[g.id], undefined, "and was not bathed");
      if (state !== "dead") assert.equal(g.hp, 900, "and took nothing");
    },
    { by: "Pat", act: { type: "say", as: "fighter", text: "Anything?" } },
  ],
}, {
  hide: (w) => {
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 9, r: 0 }, name: "Ghost", hidden: true });
    const g = byName(w, "Ghost");
    Object.assign(g, { hp: 900, maxHp: 900, saveBonus: { dex: -100 } });
    if (state === "dead") Object.assign(g, { hp: 0, dead: true });
  },
  plain: (w) => { burn(w, { q: 9, r: 0 }); },
});
test("conjure celestial: the Cylinder moved onto a hidden creature the caster cannot see bathes, reveals and names nothing: players are sent the same as with no creature there", () => { celestialMove("alive"); });
test("conjure celestial: the Cylinder moved onto a dead hidden creature changes nothing a player is sent", () => { celestialMove("dead"); });
test("conjure celestial: a hidden caster that walks to different places and moves the Cylinder to one place is sent to the players the same", () => {
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -9, 1], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 0, r: 0 }, name: "Ghost", hidden: true });
      // A hidden creature's cast is not a thing the DM can make (a hostile cast reveals it), so its Cylinder is laid by hand, as a cast would have: the zone and the Bright Light, 10 feet round (6, 0).
      const g = byName(w, "Ghost"), sp = SPELLS["conjure-celestial"].def, area = { ...sp.target.area };
      const fx = startEffect(s, { name: "Conjure Celestial", spell: "conjure-celestial", source: g.id, conc: true, duration: "10 minutes", level: 7 });
      fx.parts.push({ target: g.id, ends: { on: "concentration" } });
      const hexes = H.range({ q: 6, r: 0 }, 2).map(H.col), origin = { q: 6, r: 0, z: 0 };
      fx.zone = { area: { ...area }, on: [...sp.zone.on], once: sp.zone.once, hexes: [...hexes], origin: { ...origin }, spare: [], steps: structuredClone(sp.effects), src: { name: "Conjure Celestial" }, last: {}, seen: true, move: 30, with: "move" };
      fx.terrain = { area: { ...area }, hexes: [...hexes], origin: { ...origin }, bright: true };
      w.putIn();
    },
    steps: [
            { by: "dm", act: (w) => ({ type: "place", actor: byName(w, "Ghost").id, to: w.walk }) },
      { by: "dm", act: (w) => ({ type: "moveZone", actor: byName(w, "Ghost").id, to: { q: 9, r: 0 } }) },
      (w) => { const fx = w.state.effects.find((x) => x.spell === "conjure-celestial"); assert.ok(fx && fx.zone.hexes.includes("9,0") && !fx.zone.hexes.includes("6,0"), "the hidden caster's Cylinder moved"); },
      { by: "Pat", act: { type: "say", as: "fighter", text: "Anything?" } },
    ],
  }, {
    hide: (w) => { w.walk = { q: 1, r: 0 }; },
    plain: (w) => { w.walk = { q: -1, r: 1 }; },
  });
});

// ---- Conjure Celestial's lights (#1395): the caster names a light for each creature it sees in the Cylinder, and its player is asked about a creature the Cylinder later moves onto ----
// A DM-hidden goblin stands where the Cylinder appears, and where it is then moved to (alive / dead / absent). The player (a) names a light for the hidden creature's id, which must be refused in the
// words an id that names nothing gets, (b) casts with a light for the foe it sees, and (c) moves the Cylinder onto a foe it sees with the hidden creature beside it: one question, about the foe alone.
const celestialLights = (state) => twin({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", 0, 0], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.cleric.spells, "conjure-celestial"], slots: { 7: 2 }, slotsMax: { 7: 2 }, hp: 900, maxHp: 900 });
    for (const [name, q] of [["Near", 4], ["Far", 9]]) { w.must({ type: "spawn", monster: "goblin-warrior", at: { q, r: 0 }, name }); Object.assign(byName(w, name), { hp: 900, maxHp: 900, saveBonus: { dex: -100 } }); }
    w.putIn();                                                   // the hidden creature is made last, so its id is the one the plain world burns
    w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 1 });
    turnOf(w, "cleric");
  },
  steps: [
    { by: "Pat", act: (w) => ({ type: "cast", actor: "cleric", spell: "conjure-celestial", slot: 7, hex: { q: 4, r: 0 }, lights: { [w.gid]: "searing" } }), allowError: true },
    (w) => { assert.equal(w.state.effects.some((x) => x.spell === "conjure-celestial"), false, "a light named for the hidden creature: the cast was refused"); assert.equal(w.state.entities.cleric.slots[7], 2); },
    { by: "Pat", act: (w) => ({ type: "cast", actor: "cleric", spell: "conjure-celestial", slot: 7, hex: { q: 4, r: 0 }, lights: { [byName(w, "Near").id]: "healing" } }) },
    (w) => {                                                     // where the creature is: left alone by the cast, still hidden, so the twin is not vacuous
      const g = byName(w, "Ghost"), fx = w.state.effects.find((x) => x.spell === "conjure-celestial");
      assert.ok(fx, "the cast went through"); assert.ok(byName(w, "Near").hp > 900 - 1 && fx.zone.last[byName(w, "Near").id] !== undefined, "the foe it sees was bathed in Healing Light");
      if (!g) return;
      assert.equal(g.hidden, true, "Ghost is still hidden"); assert.equal(fx.zone.last[g.id], undefined, "and was not bathed");
    },
    { by: "Pat", act: { type: "move", actor: "cleric", to: { q: 1, r: 0 } } },
    { by: "Pat", act: { type: "moveZone", actor: "cleric", to: { q: 9, r: 0 } } },
    (w) => {                                                     // one question, about the foe the caster sees; nothing about the hidden creature beside it
      assert.equal(w.state.pending?.ask.target, byName(w, "Far").id, "Pat is asked about the foe the Cylinder moved onto");
    },
    { by: "Pat", act: (w) => ({ type: "react", prompt: w.state.pending.n, take: "searing" }) },
    (w) => {
      const fx = w.state.effects.find((x) => x.spell === "conjure-celestial"), g = byName(w, "Ghost");
      assert.equal(w.state.pending, undefined, "no second question"); assert.ok(fx.zone.hexes.includes("9,0")); assert.ok(byName(w, "Far").hp < 900, "Searing Light, as answered");
      if (!g) return;
      assert.equal(g.hidden, true); assert.equal(fx.zone.last[g.id], undefined);
      if (state !== "dead") assert.equal(g.hp, 900, "the hidden creature took nothing");
    },
    { by: "Pat", act: { type: "say", as: "fighter", text: "Anything?" } },
  ],
}, {
  hide: (w) => {
    // It stands where the Cylinder is moved to, beside the foe the caster sees there: the move's question is the one that could name it. The cast's refusal does not depend on where it stands
    // (its id is refused before the area is looked at).
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 8, r: 0 }, name: "Ghost", hidden: true });
    const g = byName(w, "Ghost");
    w.gid = g.id;
    Object.assign(g, { hp: 900, maxHp: 900, saveBonus: { dex: -100 } });
    if (state === "dead") Object.assign(g, { hp: 0, dead: true });
  },
  plain: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 8, r: 0 }, name: "Burnt", hidden: true }); w.gid = byName(w, "Burnt").id; delete w.state.entities[w.gid]; },
});
test("conjure celestial's lights: a light named for a hidden creature is refused as an id that is nothing, and the question about the Cylinder's move names only the foe the caster sees", () => { celestialLights("alive"); });
test("conjure celestial's lights: a dead hidden creature changes nothing a player is sent", () => { celestialLights("dead"); });

// ---- Flaming Sphere (#786 wave 2): a zone that rolls, and a placed wall's hexes, are never sent ----
test("flaming sphere: a player's cast with a hidden creature in the area, and the sphere rolled away, are sent the same as with no creature there", () => {
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["wizard", 0, 0], ["cleric", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "flaming-sphere", "wall-of-fire"], slots: { ...s.entities.wizard.slots, 2: 2, 4: 1 }, slotsMax: { ...s.entities.wizard.slotsMax, 2: 2, 4: 1 } });
      w.putIn();
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 });
      turnOf(w, "wizard");
    },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "flaming-sphere", slot: 2, hex: { q: 4, r: 0 } } },
      { by: "Pat", act: { type: "moveZone", actor: "wizard", to: { q: 4, r: 3 } } },
      { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
      { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
    ],
  }, {
    hide: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost", hidden: true }); },
    plain: (w) => { burn(w, { q: 5, r: 0 }); },
  });
});

test("flaming sphere: a player's cast on the very hex of a hidden creature is accepted and sent the same as the cast on an empty hex (the refusal must not tell it is there)", () => {
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["wizard", 0, 0], ["cleric", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "flaming-sphere"], slots: { ...s.entities.wizard.slots, 2: 2 }, slotsMax: { ...s.entities.wizard.slotsMax, 2: 2 } });
      w.putIn();
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 });
      turnOf(w, "wizard");
    },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "flaming-sphere", slot: 2, hex: { q: 5, r: 0 } } },
    ],
  }, {
    hide: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost", hidden: true }); },
    plain: (w) => { burn(w, { q: 5, r: 0 }); },
  });
});

// #1373 (DEBT W45 (5)): the sphere's roll follows the ground. A hidden creature beyond a closed door on its way is never reached (the door refuses the roll, in words that name the door),
// and one at the bottom of a pit it jumps is passed over in the air (not met, not revealed). Each world is sent the same, the creature alive or dead.
for (const state of ["alive", "dead"]) {
  test(`flaming sphere's path: a hidden creature (${state}) beyond a closed door, and one in a pit the sphere jumps, are sent the same as no creature there`, () => {
    const make = (w, at, name) => { w.must({ type: "spawn", monster: "goblin-warrior", at, name, hidden: true }); const g = byName(w, name); Object.assign(g, { hp: 500, maxHp: 500 }); if (state === "dead") w.must({ type: "harm", actor: g.id, amount: 900 }); return g; };
    const r = twin({
      players: ["Pat"],
      setup(w) {
        const s = w.state;
        for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
        const lv = s.map.levels[0];
        for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
        for (const k of ["5,0", "6,0"]) lv.tiles[k] = { t: "grass", h: -10 };      // a pit 10 feet wide and 10 deep on the way east
        s.map.walls = [];
        s.map.objects = [{ id: "gate", def: "door-wooden", level: lv.id, at: { q: 3, r: 1 }, edge: 5, state: "closed" }];      // between (3,1) and (3,2), on the way south
        w.must({ type: "setting", key: "autoEngage", value: false });
        for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["wizard", 0, 0], ["cleric", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
        Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "flaming-sphere"], slots: { ...s.entities.wizard.slots, 2: 2 }, slotsMax: { ...s.entities.wizard.slotsMax, 2: 2 } });
        w.putIn();
        w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 });
        turnOf(w, "wizard");
      },
      steps: [
        { by: "Pat", act: { type: "cast", actor: "wizard", spell: "flaming-sphere", slot: 2, hex: { q: 3, r: 0 } } },
        { by: "Pat", act: { type: "moveZone", actor: "wizard", to: { q: 3, r: 4 } }, allowError: true },
        { by: "Pat", act: { type: "moveZone", actor: "wizard", to: { q: 7, r: 0 } } },
        { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
      ],
    }, {
      hide: (w) => { make(w, { q: 3, r: 2 }, "Ghost"); make(w, { q: 5, r: 0 }, "Pit"); },
      plain: (w) => { burn(w, { q: 3, r: 2 }); burn(w, { q: 5, r: 0 }); },
    });
    const pit = byName(r.hidden.w, "Pit"), ghost = byName(r.hidden.w, "Ghost");
    assert.equal(pit.pos.z, -10, "the hidden case happened: a creature stands at the bottom of the pit");
    assert.deepEqual([ghost.pos.q, ghost.pos.r], [3, 2], "and one just beyond the door");
    if (state === "alive") assert.ok(pit.hidden && ghost.hidden, "neither was met, so neither was revealed");
    const fx = r.hidden.w.state.effects.find((x) => x.spell === "flaming-sphere");
    assert.deepEqual([fx.zone.origin.q, fx.zone.origin.r, fx.zone.origin.z], [7, 0, 0], "the sphere jumped the pit");
    const told = JSON.stringify(r.hidden.raw.Pat);
    assert.ok(/closed wooden door/.test(told), "the roll south was refused at the door, in words that name it");
  });
}

// A player's roll into a room the party has not explored (review of #1373): a wall, a closed door, a pit and a rise in the hidden room are refused in the same words as an empty hidden room,
// before any of them is judged. It fails if the path judges the ground of a cell the party has not seen.
test("flaming sphere's path: a player's rolls into an unexplored room with a wall, a door, a pit and a rise in it are sent the same as into an empty unexplored room", () => {
  const r = twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      const lv = s.map.levels[0];
      for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
      s.map.walls = [];
      s.map.objects = [];
      s.map.regions.push({ id: "hid", name: "Hid", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => Number(k.split(",")[0]) >= 5), revealed: false });
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["wizard", 0, 0], ["cleric", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "flaming-sphere"], slots: { ...s.entities.wizard.slots, 2: 2 }, slotsMax: { ...s.entities.wizard.slotsMax, 2: 2 } });
      w.putIn();
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 });
      turnOf(w, "wizard");
    },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "flaming-sphere", slot: 2, hex: { q: 3, r: 0 } } },
      { by: "Pat", act: { type: "moveZone", actor: "wizard", to: { q: 8, r: 0 } }, allowError: true },      // a closed door between (6,0) and (7,0)
      { by: "Pat", act: { type: "moveZone", actor: "wizard", to: { q: 7, r: -4 } }, allowError: true },     // a pit at (6,-3) and (7,-4)
      { by: "Pat", act: { type: "moveZone", actor: "wizard", to: { q: 7, r: 2 } }, allowError: true },      // a wall at x = 37.5 south of the row, and a 10-foot rise at (6,1) and (6,2)
    ],
  }, {
    hide: (w) => {
      const m = w.state.map, lv = m.levels[0];
      m.objects.push({ id: "gate", def: "door-wooden", level: lv.id, at: { q: 6, r: 0 }, edge: 0, state: "closed" });
      for (const k of ["6,-3", "7,-4"]) lv.tiles[k] = { t: "grass", h: -10 };
      for (const k of ["6,1", "6,2"]) lv.tiles[k] = { t: "grass", h: 10 };
      m.walls.push({ id: "hw", level: lv.id, kind: "wall", a: [37.5, 3], b: [37.5, 10] });
    },
    plain: () => {},
  });
  assert.ok(r.hidden.w.state.map.walls.some((x) => x.id === "hw") && r.hidden.w.state.map.objects.some((o) => o.id === "gate"), "the hidden case happened: the room holds a wall and a door");
  const told = JSON.stringify(r.hidden.raw.Pat);
  assert.equal((told.match(/Pick a place the party has seen for Flaming Sphere/g) ?? []).length, 3, "each roll was refused in the neutral words");
  const fx = r.hidden.w.state.effects.find((x) => x.spell === "flaming-sphere");
  assert.deepEqual([fx.zone.origin.q, fx.zone.origin.r], [3, 0], "and the sphere did not move");
});

// A player's roll under the `light` sight rule (DEBT W101 (3), #1414): a tile of a revealed region that the party has never made out is not sent, so a roll to it, or across it, is refused in the neutral words
// whatever it holds. The unmade-out ground east of column 1 holds a wall in the hidden world and open floor in the plain one; one roll names a tile of it, one names a tile the party has made out beyond it
// (the way crosses it). It fails if the target or the path judges the ground of a tile the players are not sent: the plain world's roll would go, or the words would name the wall.
test("flaming sphere's roll under the light rule: a wall on ground the party has never made out, named or crossed, is sent the same as open floor", () => {
  const SEEN = (lv) => [...Object.keys(lv.tiles).filter((k) => Number(k.split(",")[0]) <= 1), ...Object.keys(lv.tiles).filter((k) => Number(k.split(",")[0]) >= 6)];
  const r = twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      const lv = s.map.levels[0];
      for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
      s.map.walls = [{ id: "shut", level: lv.id, kind: "wall", a: [-5, -80], b: [-5, 80] }];      // between the party and the sphere's ground, in both worlds: no sight of it
      s.map.objects = [];
      s.map.regions.push({ id: "far", name: "Far", level: lv.id, hexes: ["-8,8"], revealed: true });      // in both worlds: the players' map is rebuilt for the edits above whether or not the wall is in
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["wizard", -2, 0], ["cleric", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "flaming-sphere"], slots: { ...s.entities.wizard.slots, 2: 2 }, slotsMax: { ...s.entities.wizard.slotsMax, 2: 2 } });
      w.must({ type: "startEncounter", center: { q: -2, r: 0 }, radius: 3 });
      turnOf(w, "wizard");
      w.state.map.levels[0].light = "dark";
      w.must({ type: "setting", key: "sight", value: "light" });
      w.putIn();      // after the light rule is in: the wall is then on ground the players are not sent
    },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "flaming-sphere", slot: 2, hex: { q: 0, r: 0 } } },
      // What the party has made out: columns up to 1, and 6 and beyond. (The wall of the setup keeps the sphere's light out of the party's sight, so nothing else is.)
      (w) => { const lv = w.state.map.levels[0]; w.state.map.seen = { tiles: { [lv.id]: SEEN(lv) }, objects: {}, at: {} }; },
      (w) => assert.ok(!w.state.map.seen.tiles[w.state.map.levels[0].id].includes("3,0"), "the tile named is not one the party has made out"),
      { by: "Pat", act: { type: "moveZone", actor: "wizard", to: { q: 3, r: 0 } }, allowError: true },      // a tile never made out
      { by: "Pat", act: { type: "moveZone", actor: "wizard", to: { q: 6, r: 0 } }, allowError: true },      // a tile made out, beyond ground that is not
      { by: "Pat", act: { type: "moveZone", actor: "wizard", to: { q: 1, r: 0 } } },                         // ground made out: it goes
      { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
    ],
  }, {
    hide: (w) => { w.state.map.walls.push({ id: "hw", level: w.state.map.levels[0].id, kind: "wall", a: [12.5, -2], b: [12.5, 2] }); },      // between (2,0) and (3,0), far from any tile the players are sent
    plain: () => {},
  });
  assert.ok(r.hidden.w.state.map.walls.some((x) => x.id === "hw"), "the hidden case happened: the unmade-out ground holds a wall");
  const told = JSON.stringify(r.hidden.raw.Pat);
  assert.equal((told.match(/Pick a place the party has seen for Flaming Sphere/g) ?? []).length, 2, "both rolls were refused in the neutral words");
  assert.ok(!/can't roll through/.test(told), "no refusal names the wall");
  const fx = r.hidden.w.state.effects.find((x) => x.spell === "flaming-sphere");
  assert.deepEqual([fx.zone.origin.q, fx.zone.origin.r], [1, 0], "the sphere rolled only over ground the party had made out");
});

// DEBT W101 (4): the path guard under the default sight rule, by a twin: the target is a tile the party has seen, beyond a room it has not explored (a region not revealed) that holds a wall in one world.
test("flaming sphere's path: a target beyond an unexplored room holding a wall is refused, and sent the same as with open floor there", () => {
  const r = twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      const lv = s.map.levels[0];
      for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
      s.map.walls = [];
      s.map.objects = [];
      s.map.regions.push({ id: "hid", name: "Hid", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => { const q = Number(k.split(",")[0]); return q >= 2 && q <= 4; }), revealed: false });
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["wizard", 0, 0], ["cleric", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "flaming-sphere"], slots: { ...s.entities.wizard.slots, 2: 2 }, slotsMax: { ...s.entities.wizard.slotsMax, 2: 2 } });
      w.putIn();
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 });
      turnOf(w, "wizard");
    },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "flaming-sphere", slot: 2, hex: { q: 1, r: 0 } } },
      { by: "Pat", act: { type: "moveZone", actor: "wizard", to: { q: 5, r: 0 } }, allowError: true },      // seen ground beyond the room; the way crosses it
    ],
  }, {
    hide: (w) => { w.state.map.walls.push({ id: "hw", level: w.state.map.levels[0].id, kind: "wall", a: [17.5, -2], b: [17.5, 2] }); },      // between (3,0) and (4,0), inside the room
    plain: () => {},
  });
  assert.ok(r.hidden.w.state.map.walls.some((x) => x.id === "hw"), "the hidden case happened: the unexplored room holds a wall");
  const told = JSON.stringify(r.hidden.raw.Pat);
  assert.equal((told.match(/Pick a place the party has seen for Flaming Sphere/g) ?? []).length, 1, "the roll was refused in the neutral words");
  const fx = r.hidden.w.state.effects.find((x) => x.spell === "flaming-sphere");
  assert.deepEqual([fx.zone.origin.q, fx.zone.origin.r], [1, 0], "and the sphere did not move");
});

// Review of #1414, a column of two levels: the ground of columns 2 and 3 is not explored (a region not revealed, or, under light, not made out) and a balcony 15 feet over it is sent. The roll reads the ground
// the sphere would roll onto, so a player is refused in the neutral words whether that ground is flat or a pit: the balcony being sent does not make it seen. It fails if `sentCell` asks any level of the column.
for (const rule of ["rooms", "light"]) {
  test(`flaming sphere's roll under ${rule}: a pit or flat ground under a balcony the party can see is sent the same`, () => {
    const r = twin({
      players: ["Pat"],
      setup(w) {
        const s = w.state;
        for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
        const lv = s.map.levels[0];
        for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
        const up = {};
        for (let q = 2; q <= 3; q++) for (let r = -8; r <= 8; r++) if (lv.tiles[`${q},${r}`]) up[`${q},${r}`] = { t: "stone" };
        s.map.levels.push({ id: "balcony", name: "Balcony", z: 15, tiles: up });
        s.map.walls = rule === "light" ? [{ id: "shut", level: lv.id, kind: "wall", a: [-5, -80], b: [-5, 80] }] : [];
        s.map.objects = [];
        if (rule === "rooms") s.map.regions.push({ id: "room", name: "Room", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => { const q = Number(k.split(",")[0]); return q >= 2 && q <= 3; }), revealed: false });
        else s.map.regions.push({ id: "far", name: "Far", level: lv.id, hexes: ["-8,8"], revealed: true });
        w.must({ type: "setting", key: "autoEngage", value: false });
        for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["wizard", -2, 0], ["cleric", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
        Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "flaming-sphere"], slots: { ...s.entities.wizard.slots, 2: 2 }, slotsMax: { ...s.entities.wizard.slotsMax, 2: 2 } });
        w.must({ type: "startEncounter", center: { q: -2, r: 0 }, radius: 3 });
        turnOf(w, "wizard");
        if (rule === "light") { w.state.map.levels[0].light = "dark"; w.must({ type: "setting", key: "sight", value: "light" }); }
        w.putIn();
      },
      steps: [
        { by: "Pat", act: { type: "cast", actor: "wizard", spell: "flaming-sphere", slot: 2, hex: { q: 0, r: 0 } } },
        (w) => { if (rule === "light") { const m = w.state.map, g = m.levels[0]; m.seen = { tiles: { [g.id]: Object.keys(g.tiles).filter((k) => Number(k.split(",")[0]) <= 1), balcony: Object.keys(m.levels[1].tiles) }, objects: {}, at: {} }; } },
        { by: "Pat", act: { type: "moveZone", actor: "wizard", to: { q: 2, r: 0 } }, allowError: true },
        { by: "Pat", act: { type: "moveZone", actor: "wizard", to: { q: 3, r: 0 } }, allowError: true },
      ],
    }, {
      hide: (w) => { for (let r = -8; r <= 8; r++) if (w.state.map.levels[0].tiles[`2,${r}`]) w.state.map.levels[0].tiles[`2,${r}`] = { t: "grass", h: -10 }; },
      plain: () => {},
    });
    assert.equal(r.hidden.w.state.map.levels[0].tiles["2,0"].h, -10, "the hidden case happened: a pit under the balcony");
    const told = JSON.stringify(r.hidden.raw.Pat);
    assert.equal((told.match(/Pick a place the party has seen for Flaming Sphere/g) ?? []).length, 2, "both rolls were refused in the neutral words");
    assert.ok(!/can't stop over|rise of/.test(told), "and neither names the ground");
  });
}

// Review of #1414: the target alone. A target cell with a tile in an unexplored room, and one with no tile at all, are refused in the same words ("Pick a place the party has seen"), not "There's nothing
// there to roll on" for the empty one. It fails without the guard on the place named (`moveZone`, before the ground there is looked up).
test("flaming sphere's roll: a target with no tile and one in an unexplored room are refused in the same words", () => {
  const r = twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      const lv = s.map.levels[0];
      for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
      s.map.walls = [];
      s.map.objects = [];
      s.map.regions.push({ id: "room", name: "Room", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => Number(k.split(",")[0]) >= 3), revealed: false });
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["wizard", 0, 0], ["cleric", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "flaming-sphere"], slots: { ...s.entities.wizard.slots, 2: 2 }, slotsMax: { ...s.entities.wizard.slotsMax, 2: 2 } });
      w.putIn();
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 });
      turnOf(w, "wizard");
    },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "flaming-sphere", slot: 2, hex: { q: 1, r: 0 } } },
      { by: "Pat", act: { type: "moveZone", actor: "wizard", to: { q: 4, r: 0 } }, allowError: true },
    ],
  }, {
    hide: () => {},
    plain: (w) => { delete w.state.map.levels[0].tiles["4,0"]; },      // no tile at all there
  });
  const told = JSON.stringify(r.hidden.raw.Pat);
  assert.equal((told.match(/Pick a place the party has seen for Flaming Sphere/g) ?? []).length, 1, "refused in the neutral words");
  assert.ok(!/nothing there to roll on/.test(told) && !/nothing there to roll on/.test(JSON.stringify(r.plain.raw.Pat)), "in neither world");
});

// ---- Revivify (#726 job 6): a hidden body, and a player's cast of a spell aimed at the dead ----
test("revivify: a hidden dead creature beside a player's Revivify of a seen body, and an aim at the hidden body, is sent the same as with no creature there", () => {
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", -8, 0], ["rogue", 1, 0], ["cleric", 0, 0], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat", level: 13, spells: [...new Set([...(s.entities.cleric.spells ?? []), "revivify"])] });
      s.entities.cleric.slots = { ...s.entities.cleric.slots, 3: 3 };
      s.entities.cleric.slotsMax = { ...s.entities.cleric.slotsMax, 3: 3 };
      w.must({ type: "harm", actor: "rogue", amount: 999, dtype: "necrotic" });
      assert.equal(s.entities.rogue.dead, true);
    },
    steps: [
      { by: "Pat", act: (w) => ({ type: "cast", actor: "cleric", spell: "revivify", target: byName(w, "Ghost")?.id ?? "m99" }), allowError: true },       // refused the same words: nobody the party knows of
      { by: "Pat", act: { type: "cast", actor: "cleric", spell: "revivify", target: "rogue" } },
      { by: "Pat", act: { type: "cast", actor: "cleric", spell: "revivify", target: "rogue" }, allowError: true },                                           // up again: refused
    ],
  }, {
    hide: (w) => {
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 1 }, name: "Ghost", hidden: true });
      w.must({ type: "harm", actor: byName(w, "Ghost").id, amount: 999, dtype: "necrotic" });
      assert.equal(byName(w, "Ghost").dead, true);
      assert.ok(Number.isFinite(byName(w, "Ghost").diedAt));
    },
    plain: (w) => burn(w, { q: 1, r: 1 }),
  });
});

test("revivify: a seen body that died over a minute ago (the old-body note) is sent the same with and without a hidden creature", () => {
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", -8, 0], ["rogue", 1, 0], ["cleric", 0, 0], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat", level: 13, spells: [...new Set([...(s.entities.cleric.spells ?? []), "revivify"])] });
      s.entities.cleric.slots = { ...s.entities.cleric.slots, 3: 3 };
      s.entities.cleric.slotsMax = { ...s.entities.cleric.slotsMax, 3: 3 };
      w.must({ type: "harm", actor: "rogue", amount: 999, dtype: "necrotic" });
      assert.equal(s.entities.rogue.dead, true);
      w.must({ type: "advanceTime", minutes: 2 });
    },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "cleric", spell: "revivify", target: "rogue" } },     // slot spent, nothing happens, the note
    ],
  }, {
    hide: (w) => {
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 1 }, name: "Ghost", hidden: true });
      w.must({ type: "harm", actor: byName(w, "Ghost").id, amount: 999, dtype: "necrotic" });
      assert.equal(byName(w, "Ghost").dead, true);
    },
    plain: (w) => burn(w, { q: 1, r: 1 }),
  });
});

// ---- the revive family (#899): Raise Dead and Resurrection, days and years after a death, the penalty that fades at a Long Rest ----
test("revive family: a hidden body beside a player's Raise Dead (an aim at the hidden body too), then a Long Rest that fades its penalty, is sent the same as with no creature there", () => {
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", -8, 0], ["rogue", 1, 0], ["cleric", 0, 0], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat", level: 17, spells: [...new Set([...(s.entities.cleric.spells ?? []), "raise-dead", "resurrection"])] });
      s.entities.cleric.slots = { ...s.entities.cleric.slots, 5: 3, 7: 2 };
      s.entities.cleric.slotsMax = { ...s.entities.cleric.slotsMax, 5: 3, 7: 2 };
      w.must({ type: "harm", actor: "rogue", amount: 999, dtype: "necrotic" });
      assert.equal(s.entities.rogue.dead, true);
      w.must({ type: "advanceTime", minutes: 5 * 1440 });
    },
    steps: [
      { by: "Pat", act: (w) => ({ type: "cast", actor: "cleric", spell: "raise-dead", target: byName(w, "Ghost")?.id ?? "m99" }), allowError: true },     // refused the same words: nobody the party knows of
      { by: "Pat", act: { type: "cast", actor: "cleric", spell: "raise-dead", target: "rogue" } },
      { by: "dm", act: { type: "rest" } },
      { by: "dm", act: { type: "rest" } },
    ],
  }, {
    hide: (w) => {
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 1 }, name: "Ghost", hidden: true });
      w.must({ type: "harm", actor: byName(w, "Ghost").id, amount: 999, dtype: "necrotic" });
      assert.equal(byName(w, "Ghost").dead, true);
      assert.ok(Number.isFinite(byName(w, "Ghost").diedAt));
    },
    plain: (w) => burn(w, { q: 1, r: 1 }),
  });
});

// ---- a Long Rest at 0 Hit Points (#1624, DEBT T277): the DM rests a creature the party does not know of beside the party's own Stable hero ----
// The note for the hero says after how many hours it woke (a 1d4 rolled on the table's dice); the DM's own creature, Stable too, rolls its own and has its own note, `partial`, which names it
// to the DM alone. The party's note must not name it or count it ("Pip and Ghost"), and what a player is sent is the same with it alive, dead or not there. Its roll follows the hero's even when the DM lists it first (the party's hours are rolled first), and the
// script ends at the rest, so the one die it takes from the table's dice changes nothing a player is sent afterwards.
const longRestAtZero = (state, ghostFirst = false) => {
  const res = twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -8, 2], ["wizard", -8, 3]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 0, hd: 0, death: { s: 0, f: 0 } });
      s.entities.fighter.cond.unconscious = {}; s.entities.fighter.cond.stable = {};
    },
    steps: [
      { by: "dm", act: (w) => { const g = byName(w, "Ghost") ? [byName(w, "Ghost").id] : []; return { type: "rest", ids: ghostFirst ? [...g, "fighter", "rogue"] : ["fighter", "rogue", ...g] }; } },
    ],
  }, {
    hide: (w) => {
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost", hidden: true });
      const g = byName(w, "Ghost");
      Object.assign(g, { hp: 0, death: { s: 0, f: 0 } });
      g.cond.unconscious = {}; g.cond.stable = {};
      if (state === "dead") w.must({ type: "harm", actor: g.id, amount: 999, dtype: "necrotic" });
    },
    plain: (w) => burn(w, { q: 5, r: 0 }),
  });
  const said = (raw) => raw.flatMap((m) => m.events ?? []).filter((e) => e.type === "manual" && e.name === "Long Rest");
  const dm = said(res.hidden.raw.dm), pat = said(res.hidden.raw.Pat);
  assert.equal(pat.length, 1, "Pat is told of the hero's own, once");
  const hero = res.hidden.w.state.entities.fighter.name;
  assert.match(pat[0].text, new RegExp(`^${hero} began this Long Rest at 0 Hit Points .* ${hero} was Stable and regained 1 Hit Point after [1-4] hours?`));
  assert.ok(pat[0].text.startsWith(`${hero} began`), "the hero alone is named: not 'and Ghost'");
  assert.equal(JSON.stringify(res.hidden.raw.Pat).includes("Ghost"), false, "nothing sent to Pat names it");
  if (state === "alive") {
    assert.equal(dm.length, 2, "the DM is told of both");
    assert.ok(dm.some((e) => e.partial === true && e.text.startsWith("Ghost began this Long Rest") && /Ghost was Stable and regained 1 Hit Point after [1-4] hours?/.test(e.text)), "the DM's own creature has its note and its hours");
  } else assert.equal(dm.length, 1, "a dead one is rested by nothing and told of nothing");
};
test("long rest at 0 Hit Points: a Stable creature of the DM's that the party does not know of, rested with the party's hero, is neither named nor counted in what a player is sent", () => { longRestAtZero("alive"); });
test("long rest at 0 Hit Points: a dead one among those the DM rests changes nothing a player is sent", () => { longRestAtZero("dead"); });
test("long rest at 0 Hit Points: the DM lists the creature the party does not know of before the hero, and the hero's hours are the same", () => { longRestAtZero("alive", true); });

// ---- grapple: a hidden creature beside a player's grapple and drag (was the hidden-grappler and drag cases of grapple*.test.js) ----
test("grapple: grappling and dragging a seen creature sends the same with and without a hidden one beside the path", () => {
  const { plain } = twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
      s.entities.fighter.attacks = [{ id: "unarmed-strike", name: "Unarmed Strike", type: "melee", bonus: 40, damage: "+1", dtype: "bludgeoning", reach: 5, abil: "str", dc: 12 }];
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 }, name: "Seen" });
      const g = byName(w, "Seen");
      Object.assign(g, { hp: 500, maxHp: 500, ac: 1, saveBonus: { str: -100, dex: -100 } });
      w.putIn();
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 4 });
      turnOf(w, "fighter");
    },
    steps: [
      { by: "Pat", act: (w) => ({ type: "attack", actor: "fighter", attack: "unarmed-strike", option: "grapple", target: byName(w, "Seen").id }) },
      { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -2, r: 0 } } },
      { by: "Pat", act: { type: "endTurn", actor: "fighter" } },
    ],
  }, { hide: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -5, r: 2 }, name: "Lurker", hidden: true }); }, plain: burn });
  assert.ok(JSON.stringify(plain.raw.Pat).includes("grappled"), "the script did grapple the goblin");
  assert.ok(!plain.raw.Pat.some((m) => m.t === "error"), "and nothing was refused");
});

// ---- sight/regions: a creature behind a wall (was sight.test.js) ----
function wallMap() {
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 7).map((h) => [H.col(h), { t: "stone" }]));
  return newMap({ id: "w", name: "Wall", starts: [{ q: -3, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }], walls: [{ id: "w", level: "ground", a: [2.5, -100], b: [2.5, -2], kind: "wall" }] });
}
test("sight: a goblin out of sight behind a wall, moving, with undo and redo, changes nothing any player is sent", () => {
  const { plain, hidden } = twin({
    setup(w) {
      for (const [n, id] of [["Pat", "fighter"], ["Sam", "cleric"]]) w.state.entities[id].owner = w.ids[n];
      w.must({ type: "loadMap", map: wallMap() });
      w.must({ type: "setting", key: "autoEngage", value: false });
      w.must({ type: "setting", key: "sight", value: "los" });
    },
    steps: [
      { by: "dm", allowError: true, act: (w) => ({ type: "move", actor: byName(w, "Grishnak")?.id ?? "none", to: { q: 5, r: -4 } }) },
      { by: "dm", act: { type: "advanceTime", minutes: 1 } },
      { by: "dm", send: { t: "undo" } }, { by: "dm", send: { t: "redo" } }, { by: "dm", send: { t: "undo" } }, { by: "dm", send: { t: "undo" } },
      { by: "Pat", send: { t: "history", limit: 200 } },
      { by: "Sam", act: { type: "say", as: "cleric", text: "Anything out there?" } },
    ],
  }, { hide: (w) => w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 4, r: -3 }, name: "Grishnak" }), plain: (w) => burn(w, { q: 6, r: 1 }) });
  assert.ok(!JSON.stringify(plain.raw.Pat).includes("Grishnak"));
  assert.ok(JSON.stringify(hidden.raw.dm).includes("Grishnak"), "the goblin is there, for the DM");
});

// ---- Plant Growth (#923): a sphere that covers ground the party has not seen ----
// The far room is an unrevealed region. In the hidden world its ground is grass, which the cast overgrows; in the plain world it is stone, which it leaves alone. The note, the
// cast event, the patches and the views a player is sent must be the same in both (the DM alone is told how many tiles changed).
test("plant growth: a player's cast whose sphere covers an unrevealed region of grass, and a walk after, is sent the same as over stone", () => {
  const tiles = {};
  for (let q = -4; q <= 20; q++) for (let r = -2; r <= 2; r++) tiles[`${q},${r}`] = { t: q > 10 ? "stone" : "grass" };
  const cells = (a, b) => { const out = []; for (let q = a; q <= b; q++) for (let r = -2; r <= 2; r++) out.push(`${q},${r}`); return out; };
  const map = newMap({ id: "twinfield", name: "Field", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }],
    regions: [{ id: "near", name: "Near", level: "g", hexes: cells(-4, 10), revealed: true }, { id: "far", name: "Far", level: "g", hexes: cells(11, 20), revealed: false }] });
  const { plain, hidden } = twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      w.must({ type: "loadMap", map });
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", -2, 0], ["rogue", -2, 1], ["wizard", 0, 0], ["cleric", -2, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "plant-growth"], slots: { ...s.entities.wizard.slots, 3: 2 }, slotsMax: { ...s.entities.wizard.slotsMax, 3: 2 } });
    },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "plant-growth", slot: 3, hex: { q: 8, r: 0 }, except: [{ q: 7, r: 0 }] } },
      { by: "Pat", act: { type: "move", actor: "rogue", to: { q: 1, r: 1 } }, allowError: true },
    ],
  }, {
    hide: (w) => { for (const k of Object.keys(w.state.map.levels[0].tiles)) if (+k.split(",")[0] > 10) w.state.map.levels[0].tiles[k] = { t: "grass" }; },
    plain: () => {},
  });
  assert.ok(JSON.stringify(hidden.raw.dm).includes("overgrown"), "the far grass was overgrown, for the DM");
  assert.ok(!JSON.stringify(plain.raw.Pat).includes('"15,0"'), "the unrevealed ground is in nothing the player is sent");
});

// ---- travel W4: a place nobody has been to, in a world with a split party (was travel-view.test.js) ----
const SECRET = "Hidden Vault";
test("travel: a place nobody has been to, in a world with a split party, is in nothing any player is sent", () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-twin-"));
  dirs.push(dir);
  const { plain, hidden } = twin({
    tables: () => worldAssets(() => createAssets({ dir })),
    mask: (w) => Object.values(w.t.world?.assets ?? {}).map((a) => a.id),          // a stored picture's id is made at random
    setup(w) {
      w.pack = riverPack();
      w.putIn();                                                   // the hidden world's pack has the vault
      w.dm.say({ t: "world", pack: w.pack });
      assert.equal(w.last("dm", "error")?.error, undefined);
      for (const id of ["fighter", "rogue"]) w.state.entities[id].owner = w.ids.Pat;
      for (const id of ["cleric", "wizard"]) w.state.entities[id].owner = w.ids.Sam;
      w.must({ type: "loadMap", node: "keep", entry: "gate" });
      w.must({ type: "loadMap", node: "tavern", entry: "door", who: ["fighter", "rogue"] });
    },
    steps: [
      { by: "dm", act: { type: "advanceTime", minutes: 7 } },
      { by: "Pat", act: { type: "say", as: "fighter", text: "Ale for the road" } },
      { by: "Sam", act: { type: "say", as: "cleric", text: "Quiet here" } },
      { by: "dm", act: { type: "goTo", node: "keep" } },
      { by: "dm", act: { type: "goTo", node: "tavern" } },
      { by: "Pat", act: { type: "goTo", node: "vault" } },       // refused the same as a place that is nothing
      { by: "Pat", act: { type: "goTo", node: "pl9" } },
      { by: "dm", act: { type: "advanceTime", minutes: 30 } },
      { by: "Sam", send: { t: "history", types: ["say"] } },
    ],
  }, (w) => {
    const p = w.pack;
    p.maps["vault-map"] = { ...structuredClone(p.maps["tavern-map"]), id: "vault-map", name: SECRET };
    p.nodes.push({ id: "vault", kind: "map", scale: "tactical", parent: "continent", map: "vault-map", name: SECRET });
    p.nodes[0].pins.push({ id: "p-vault", at: [400, 400], name: SECRET, to: "vault" });
  });
  assert.ok(!JSON.stringify(plain.raw.Pat).includes(SECRET));
  assert.ok(JSON.stringify(hidden.raw.dm).includes(SECRET), "the vault is there, for the DM");
});

// ---- travel: the arrival line (#650): a group arrives at places the players know, and a vault in the pack that nobody has been told of stays out ----
test("travel: a group's arrival line is sent the same with and without a place in the pack nobody has been to, and says nothing of it", () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-twin-"));
  dirs.push(dir);
  const { plain, hidden } = twin({
    tables: () => worldAssets(() => createAssets({ dir })),
    mask: (w) => Object.values(w.t.world?.assets ?? {}).map((a) => a.id),
    setup(w) {
      w.pack = riverPack();
      w.putIn();
      w.dm.say({ t: "world", pack: w.pack });
      assert.equal(w.last("dm", "error")?.error, undefined);
      for (const id of ["fighter", "rogue"]) w.state.entities[id].owner = w.ids.Pat;
      for (const id of ["cleric", "wizard"]) w.state.entities[id].owner = w.ids.Sam;
      w.must({ type: "loadMap", node: "keep", entry: "gate" });
    },
    steps: [
      { by: "dm", act: (w) => ({ type: "loadMap", node: w.tav ?? "tavern", entry: w.door ?? "door", who: ["fighter", "rogue"] }) },       // the keep keeps the others
      { by: "dm", act: { type: "goTo", node: "keep" } },
      { by: "dm", act: (w) => ({ type: "loadMap", node: w.tav ?? "tavern", entry: w.door ?? "door", who: ["cleric", "wizard"] }) },        // the whole party, at the tavern
      { by: "Pat", act: { type: "loadMap", node: "vault" } },                                                   // refused the same as a place that is nothing
      { by: "Sam", act: { type: "enter", pin: "p-vault" } },
      { by: "dm", act: { type: "advanceTime", minutes: 10 } },
      { by: "Sam", send: { t: "history", types: ["arrived"] } },
    ],
  }, (w) => {
    const p = w.pack;
    p.maps["vault-map"] = { ...structuredClone(p.maps["tavern-map"]), id: "vault-map", name: SECRET };
    p.nodes.push({ id: "vault", kind: "map", scale: "tactical", parent: "continent", map: "vault-map", name: SECRET });
    p.nodes[0].pins.push({ id: "p-vault", at: [400, 400], name: SECRET, to: "vault" });
    // The same place under another node id and another entry id in the hidden world: a raw id in a player's stream is a difference.
    w.tav = "tavern-zzz-raw"; w.door = "door-zzz-raw";
    const tav = p.nodes.find((n) => n.id === "tavern");
    tav.id = w.tav;
    for (const pin of p.nodes.find((n) => n.id === "port").pins) { pin.to = w.tav; pin.entry = w.door; }
    const m = p.maps["tavern-map"];
    m.entries[0].id = w.door;
    for (const st of m.starts) if (st.entry === "door") st.entry = w.door;
  });
  const arrivals = (who, w) => w.raw[who].flatMap((m) => (m.events ?? []).filter((e) => e.type === "arrived"));
  for (const who of ["Pat", "Sam"]) {
    const got = arrivals(who, plain);
    assert.ok(got.length >= 2, `${who} is told of the arrivals`);
    for (const e of got) assert.deepEqual(Object.keys(e).sort(), ["ids", "name", "node", "type"], "an allow list: no entry, pin or from");
    assert.ok(got.every((e) => /^pl[0-9]+$/.test(e.node) && typeof e.name === "string"));
    assert.ok(!JSON.stringify(plain.raw[who]).includes(SECRET));
  }
  assert.ok(arrivals("dm", hidden).every((e) => ["keep", "tavern-zzz-raw"].includes(e.node)), "the DM is sent the arrivals, with the pack's ids");
  assert.ok(arrivals("dm", hidden).some((e) => e.entry === "door-zzz-raw"));
  for (const who of ["Pat", "Sam"]) assert.ok(!JSON.stringify(hidden.raw[who]).includes("zzz-raw"), "no raw id");
  assert.ok(JSON.stringify(hidden.raw.dm).includes(SECRET), "the vault is there, for the DM");
});

// ---- shops: a hidden line and a stall nobody was shown (was shops.test.js) ----
const market = (hiddenLine) => ({
  format: "hextable-market", v: 1, id: "port-goods", name: "Port city goods", version: 1,
  lists: [{ id: "standard", name: "Standard goods", lines: [{ id: "rope", name: "Rope", price: "1 GP", kind: "gear" }] }],
  stores: [{ id: "outfitter", name: "Outfitter", lists: ["standard"], special: hiddenLine ? [{ id: "canary-orb", name: "CANARY ORB", price: "999 GP", kind: "valuable", qty: 1, hidden: true }] : [] }],
  loot: [],
});
const outfitter = (w) => Object.values(w.state.shops ?? {}).find((x) => x.name === "Outfitter").id;       // ids count every shop made (see burn)
const SHOP_STEPS = [
  { by: "dm", act: (w) => ({ type: "showShop", shop: outfitter(w), to: [w.ids.Pat] }) },
  { by: "dm", act: { type: "give", actor: "fighter", coins: { gp: 5 } } },
  { by: "Pat", act: (w) => ({ type: "buy", actor: "fighter", shop: outfitter(w), line: "rope" }) },       // the valley has no shop area: refused, in the same words
  { by: "Sam", act: (w) => ({ type: "buy", actor: "fighter", shop: outfitter(w), line: "rope" }) },
  { by: "Pat", act: (w) => ({ type: "buy", actor: "fighter", shop: outfitter(w), line: "canary-orb" }) },
  { by: "dm", act: (w) => ({ type: "buy", actor: "fighter", shop: outfitter(w), line: "rope" }) },
  { by: "dm", act: (w) => ({ type: "showShop", shop: outfitter(w), to: "none" }) },
];
test("shops: a store's hidden line, never revealed, is in nothing any player is sent", () => {
  const { hidden } = twin({
    setup(w) { w.state.entities.fighter.owner = w.ids.Pat; w.putIn(); },
    steps: [
      (w) => w.must({ type: "market", add: market(w.hiddenLine) }),
      { by: "dm", act: { type: "openShop", kind: "store", market: "port-goods", template: "outfitter", name: "Outfitter" } },
      ...SHOP_STEPS,
    ],
  }, (w) => { w.hiddenLine = true; });
  assert.ok(JSON.stringify(hidden.raw.dm).includes("CANARY ORB"), "the DM has the line");
});
const STALL = { type: "openShop", kind: "store", market: "port-goods", template: "outfitter", name: "SECRET-STALL" };
const stallScenario = {
  setup(w) { w.state.entities.fighter.owner = w.ids.Pat; w.must({ type: "market", add: market(false) }); },
  steps: [{ by: "dm", act: { type: "openShop", kind: "store", market: "port-goods", template: "outfitter", name: "Outfitter" } }, ...SHOP_STEPS],
};
test("shops: a stall opened and never shown to anyone is in nothing any player is sent (the plain world burns its shop id)", () => {
  twin(stallScenario, { hide: (w) => w.must(STALL), plain: (w) => { w.must({ ...STALL, name: "Burnt" }); w.must({ type: "closeShop", shop: Object.values(w.state.shops).find((x) => x.name === "Burnt").id }); } });
});
// Found by this harness: the shop's id (and the fight's number) count what players were not shown. Issue #630.
test("shops: the id of a shop does not tell how many unshown shops there are", () => {
  twin(stallScenario, (w) => w.must(STALL));
});
test("creatures: a fight's number does not tell how many hidden creatures there are (DEBT T11)", { todo: "DEBT T11: creature ids still share one counter (fight numbers fixed by #630)" }, () => {
  twin({
    players: ["Pat"],
    setup(w) { w.state.entities.fighter.owner = w.ids.Pat; w.must({ type: "setting", key: "autoEngage", value: false }); w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 }, name: "Seen" }); w.putIn(); w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 }); },
    steps: [{ by: "Pat", act: { type: "endTurn", actor: "fighter" } }],
  }, (w) => w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 8, r: -6 }, name: "Ghost", hidden: true }));
});

// A later action with steps and an aim of its own (`again: { time, target, range, effects }`, #1021): Pat's wizard wears a homebrew mantle whose later action is a burst at a point within 60 feet,
// and a creature stands in a region the party has not explored in one world, none there in the other (alive at the point, alive where the burst's edge would reach, dead at the point). A player may
// name a point only where the party has seen, so both aims are refused in both worlds with the same words, no die is rolled for the creature, and the next check rolls the same. Without that
// refusal the creature saved and was hurt, the players were sent its save, and the next roll differed.
const MANTLE_PACK = { format: "hextable-pack", v: 1, pack: { id: "mantle", name: "The mantle pack", version: 1, license: "CC0, by the author", attribution: "Written for a test." },
  spells: [{ id: "hb-mantle-storm", name: "Storm Mantle", source: "homebrew:mantle", level: 2, school: "transmutation", classes: ["wizard"], time: "action", range: "self", components: ["v", "s"],
    duration: "10 minutes", concentration: true, ritual: false, target: { self: true }, effects: [{ modifier: { on: "ac", op: "add", value: 1 } }],
    again: { time: "action", range: 60, target: { area: { shape: "sphere", size: 10 } }, effects: [{ save: "dex", half: true, onFail: [{ damage: "3d6", type: "lightning" }] }] },
    tier: "auto", checked: false, text: "A mantle of storm: a burst of lightning at a point as an action." }] };
const mantleFx = (w) => w.state.effects.find((x) => x.spell === "hb-mantle-storm")?.id ?? "fx999";
const MANTLE_SCRIPT = {
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    w.say("dm", { t: "pack", op: "add", pack: MANTLE_PACK });
    assert.equal(w.last("dm", "error"), undefined);
    for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -2, 0], ["rogue", -2, 1], ["cleric", -2, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "hb-mantle-storm"], slots: { 2: 3 }, slotsMax: { 2: 3 } });
    // In a fight, on the wizard's turn after the cast: outside one a harmful later action starts the fight and is not taken, so nothing would be rolled for anyone and the twin would prove nothing.
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Seen" });
    w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 6 });
    turnOf(w, "wizard");
    w.must({ type: "cast", actor: "wizard", spell: "hb-mantle-storm" });
    w.must({ type: "endTurn", actor: "wizard" });
    turnOf(w, "wizard");
    s.map.regions.push({ id: "r1", name: "Hid", level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= 9), revealed: false });
    w.putIn();
  },
  steps: [
    { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: mantleFx(w), hex: { q: 10, r: -3 } }), allowError: true },      // the point is unexplored
    { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: mantleFx(w), hex: { q: 8, r: -3 } }), allowError: true },       // the point is explored, the burst's edge is not
    { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: mantleFx(w), hex: { q: 3, r: 0 } }), allowError: true },        // explored, on the goblin the party sees: taken
    { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
  ],
};
test("again with its own aim (twin): a player's burst named at a creature in an unexplored region is refused the same as with none there, and no die is rolled for it", () => {
  const lurk = (q, r, dead) => (w) => {
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q, r }, name: "Lurker" });
    if (dead) { const foe = byName(w, "Lurker"); foe.hp = 0; foe.dead = true; }
    assert.ok(w.state.effects.some((x) => x.spell === "hb-mantle-storm"), "the mantle runs");
  };
  for (const [q, r, dead] of [[10, -3, false], [9, -3, false], [10, -3, true]]) twin(MANTLE_SCRIPT, { hide: lurk(q, r, dead), plain: (w) => burn(w, { q, r }) });
});

// ---- what a player's aim may name under the `light` sight rule (DEBT T188, #1416) ----
// The other aimed handlers of casting.js guarded a player's aim by regions alone (`unseenAt`), so a tile of a revealed region that the party has never made out, which players are not sent, could be named and
// was judged. Each now asks for a tile players are sent (`sentAt` in casting.js) before anything there is judged. The field is the sphere's (#1414): all grass, dark, a wall between the party and the ground
// east of it (so the party makes out nothing there while the script runs), and what the party has made out set by hand: the columns up to 1, and 6 and beyond.
const AIM_SEEN = (lv) => Object.keys(lv.tiles).filter((k) => { const q = Number(k.split(",")[0]); return q <= 1 || q >= 6; });
const aimField = (w, more = () => {}) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [{ id: "shut", level: lv.id, kind: "wall", a: [-5, -80], b: [-5, 80] }];
  s.map.objects = [];
  s.map.regions.push({ id: "far", name: "Far", level: lv.id, hexes: ["-8,8"], revealed: true });      // in both worlds: the players' map is rebuilt for the edits above
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["wizard", -2, 0], ["cleric", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
  more(s);
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -8, r: 5 }, name: "Seen" });
  w.must({ type: "startEncounter", center: { q: -2, r: 0 }, radius: 8 });
  turnOf(w, "wizard");
};
const aimDark = (w) => { w.state.map.levels[0].light = "dark"; w.must({ type: "setting", key: "sight", value: "light" }); };
const aimSeen = (w) => { const lv = w.state.map.levels[0]; w.state.map.seen = { tiles: { [lv.id]: AIM_SEEN(lv) }, objects: {}, at: {} }; };

// A teleport's destination: the ground never made out (columns 2 to 5) is water, a pit or no ground at all in the hidden world and open floor in the plain one. Dimension Door needs no sight of the space, so
// without the guard the plain world's wizard arrives there and the hidden world's is told "Nothing can stand there." (or lands 10 feet down, or "There's nothing there to stand on."). With it both are refused
// in the neutral words, nothing is spent, and a door to ground the party has made out goes.
for (const [kind, tile] of [["water", { t: "water", depth: 10 }], ["a pit", { t: "grass", h: -10 }], ["no ground", null]]) {
  test(`a teleport's destination under the light rule: ${kind} on ground the party has never made out is sent the same as open floor`, () => {
    const r = twin({
      players: ["Pat"],
      setup(w) {
        aimField(w, (s) => Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "dimension-door"], slots: { ...s.entities.wizard.slots, 4: 3 }, slotsMax: { ...s.entities.wizard.slotsMax, 4: 3 } }));
        aimDark(w);
        w.putIn();      // after the light rule is in: the ground changed is then ground the players are not sent
      },
      steps: [
        aimSeen,
        (w) => assert.ok(!w.state.map.seen.tiles[w.state.map.levels[0].id].includes("3,0"), "the tile named is not one the party has made out"),
        { by: "Pat", act: { type: "cast", actor: "wizard", spell: "dimension-door", slot: 4, hex: { q: 3, r: 0 } }, allowError: true },
        { by: "Pat", act: { type: "cast", actor: "wizard", spell: "dimension-door", slot: 4, hex: { q: 4, r: -1 } }, allowError: true },
        { by: "Pat", act: { type: "cast", actor: "wizard", spell: "dimension-door", slot: 4, hex: { q: -4, r: 0 } } },      // ground made out: it goes
        { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
      ],
    }, {
      hide: (w) => { const t = w.state.map.levels[0].tiles; for (const k of Object.keys(t)) { const q = Number(k.split(",")[0]); if (q >= 2 && q <= 5) { if (tile) t[k] = { ...tile }; else delete t[k]; } } },
      plain: () => {},
    });
    assert.deepEqual(r.hidden.w.state.map.levels[0].tiles["3,0"] ?? null, tile, `the hidden case happened: ${kind} where the door was named`);
    assert.deepEqual(r.plain.w.state.map.levels[0].tiles["3,0"], { t: "grass" });
    const told = JSON.stringify(r.hidden.raw.Pat);
    assert.equal((told.match(/Pick a place the party has seen for Dimension Door/g) ?? []).length, 2, "both doors were refused in the neutral words");
    assert.ok(!/Nothing can stand there|nothing there to stand on/.test(told), "no refusal tells what the ground is");
    for (const world of [r.hidden, r.plain]) {
      const wz = world.w.state.entities.wizard;
      assert.deepEqual([wz.pos.q, wz.pos.r], [-4, 0], "the wizard went only to ground the party had made out");
      assert.equal(wz.slots[4], 2, "and only that door spent a slot");
    }
  });
}

// The review of #1416: a floor of another level that the party has never made out, over ground it has. A door named 5 feet up over that ground reads every surface in the wizard's space (`airspace`): with
// the floor 8 feet up it was told "Nothing can stand there." and with the floor 5 feet up (the door is then onto it) "Pick a place the party has seen", so the words told where the floor is. Both are refused
// in the neutral words now. The level is in both worlds (its tiles are not sent in either); only how high its floor stands over column 1 differs.
// What no refusal can do: with NO floor there the door goes, and with one in the space it cannot, so a floor not sent that is in the space named is told from none by the refusal itself (DEBT W103 (5)).
// Since #1432 neither is refused (W103 (5), the twin "a floor never made out 8 feet over ground that is, in the space named"): both doors go, and the wizard, left in the air on what players are sent, is
// dropped to the ground they are sent in both, through the floor 5 feet up as well (resolve.js `teleport`, `drop`). Only the DM is told of the floor.
test("a teleport's destination under the light rule: a floor never made out 8 feet over ground that is, or 5 feet over it, is sent the same when a door is named 5 feet up", () => {
  const r = twin({
    players: ["Pat"],
    setup(w) {
      aimField(w, (s) => {
        Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "dimension-door"], slots: { ...s.entities.wizard.slots, 4: 3 }, slotsMax: { ...s.entities.wizard.slotsMax, 4: 3 } });
        const up = {};
        for (let r = -2; r <= 2; r++) if (s.map.levels[0].tiles[`1,${r}`]) up[`1,${r}`] = { t: "stone" };      // east of the wall, out of the party's sight
        s.map.levels.push({ id: "loft", name: "Loft", z: 5, tiles: up });
      });
      aimDark(w);
      w.putIn();
    },
    steps: [
      aimSeen,
      (w) => assert.ok(w.state.map.seen.tiles[w.state.map.levels[0].id].includes("1,0") && !w.state.map.seen.tiles.loft, "the ground named over is made out, the floor over it is not"),
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "dimension-door", slot: 4, hex: { q: 1, r: 0, z: 5 } }, allowError: true },
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "dimension-door", slot: 4, hex: { q: -4, r: 0 } } },      // ground made out, nothing over it: it goes
      { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
    ],
  }, {
    hide: (w) => { const t = w.state.map.levels[1].tiles; for (const k of Object.keys(t)) t[k] = { t: "stone", h: 3 }; },      // 8 feet up: in the wizard's space, over its feet
    plain: () => {},                                                                                                          // 5 feet up: the door would be onto it
  });
  assert.equal(r.hidden.w.state.map.levels[1].tiles["1,0"].h, 3, "the hidden case happened: the floor stands 8 feet up");
  assert.equal(r.plain.w.state.map.levels[1].tiles["1,0"].h, undefined);
  const told = JSON.stringify(r.hidden.raw.Pat);
  assert.ok(!/Pick a place the party has seen for Dimension Door|Nothing can stand there/.test(told), "neither door was refused (since #1432)");
  for (const world of [r.hidden, r.plain]) {
    const wz = world.w.state.entities.wizard;
    assert.equal(wz.slots[4], 2, "the door 5 feet up went (the second, the action spent, did not)");
    assert.deepEqual([wz.pos.q, wz.pos.r, wz.pos.z ?? 0], [1, 0, 0], "and the wizard was dropped to the ground in both worlds");
  }
});

// An area's point: Pat's wizard wears the homebrew mantle (#1021: a burst at a point within 60 feet, its own area), and a creature stands on ground the party has never made out in the hidden world, none
// there in the plain one (alive at the point named, alive where the burst's edge would reach from a point the party has made out, dead at the point). Without the guard the burst was taken, a save was rolled
// for the creature, and the next roll differed. With it both points are refused in both worlds, no die is rolled, and the check that follows rolls the same; a burst on ground all made out is taken.
for (const [what, q, r, dead] of [["alive at the point", 3, 0, false], ["alive where the burst's edge reaches", 2, 0, false], ["dead at the point", 3, 0, true]]) {
  test(`an area's point under the light rule: a creature ${what}, on ground the party has never made out, is sent the same as none there`, () => {
    const res = twin({
      players: ["Pat"],
      setup(w) {
        w.say("dm", { t: "pack", op: "add", pack: MANTLE_PACK });
        assert.equal(w.last("dm", "error"), undefined);
        aimField(w, (s) => Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "hb-mantle-storm"], slots: { 2: 3 }, slotsMax: { 2: 3 } }));
        w.must({ type: "cast", actor: "wizard", spell: "hb-mantle-storm" });
        w.must({ type: "endTurn", actor: "wizard" });
        turnOf(w, "wizard");
        aimDark(w);
        w.putIn();
      },
      steps: [
        aimSeen,
        { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: mantleFx(w), hex: { q: 3, r: 0 } }), allowError: true },      // the point is ground never made out
        { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: mantleFx(w), hex: { q: 0, r: 0 } }), allowError: true },      // the point is made out, the burst's edge (column 2) is not
        { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
        { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: mantleFx(w), hex: { q: -5, r: -3 } }) },                         // ground all made out: taken
        { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
      ],
    }, {
      hide: (w) => {
        w.must({ type: "spawn", monster: "goblin-warrior", at: { q, r }, name: "Lurker" });
        const foe = byName(w, "Lurker");
        if (dead) { foe.hp = 0; foe.dead = true; }
        assert.ok(unknown(w.state, foe), "the party does not know of it");
      },
      plain: (w) => burn(w, { q, r }),
    });
    const foe = byName(res.hidden.w, "Lurker");
    assert.ok(foe && (dead ? foe.dead : foe.hp === foe.maxHp), "the hidden case happened: the creature is there, and the burst never touched it");
    const told = JSON.stringify(res.hidden.raw.Pat);
    assert.equal((told.match(/Pick a place the party has seen for Storm Mantle/g) ?? []).length, 2, "both points were refused in the neutral words");
    assert.ok(/part of its area would lie where the party has not been/.test(told), "the second for its area");
  });
}

// An area read at every surface it reaches (DEBT W103 (1), #1424). The field is the same: dark, a wall to the west, the party has made out the ground of columns up to 1 and 6 on. A level of stone 5 feet up
// covers columns 2 to 4. Forward: the burst's point (column 1) is ground the party has made out, and the balcony over column 2, in reach of the burst, is not; a creature the party does not know of stands on it
// (alive, or dead) in one world and none in the other; the ground of the columns the burst reaches is made out. Reverse: the point is on the balcony, which the party has made out (named by its height), and the creature stands on the ground under it, which it has
// not. Without the guard the burst was taken in both (the first world's creature saved and was hurt, the players were sent its save and the next roll differed); with it both are refused in the neutral
// words in both worlds, no die is rolled, and the check that follows rolls the same. A burst on ground all made out is taken. Since #1432 (DEBT W104) the burst is taken in both worlds, and the creature on a
// surface players are not sent is left out of it (the DM alone told): the same bytes, and the twin "a balcony never made out over ground made out ... is sent the same as no balcony" adds the world with none.
const aimBalcony = (w) => {
  aimField(w, (s) => {
    Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "hb-mantle-storm"], slots: { 2: 3 }, slotsMax: { 2: 3 } });
    const tiles = {};
    for (const q of [2, 3, 4]) for (let r = -8; r <= 12; r++) tiles[`${q},${r}`] = { t: "stone" };
    s.map.levels.push({ id: "up", name: "Up", z: 5, tiles });
  });
  w.say("dm", { t: "pack", op: "add", pack: MANTLE_PACK });
  assert.equal(w.last("dm", "error"), undefined);
  w.must({ type: "cast", actor: "wizard", spell: "hb-mantle-storm" });
  w.must({ type: "endTurn", actor: "wizard" });
  turnOf(w, "wizard");
  aimDark(w);
  w.putIn();
};
for (const dead of [false, true]) {
  test(`an area's reach under the light rule: a creature ${dead ? "dead" : "alive"} on a balcony never made out, over ground made out, is sent the same as none there`, () => {
    const res = twin({
      players: ["Pat"],
      setup: (w) => aimBalcony(w),
      steps: [
        (w) => { const lv = w.state.map.levels[0]; w.state.map.seen = { tiles: { [lv.id]: Object.keys(lv.tiles).filter((k) => Number(k.split(",")[0]) <= 4) }, objects: {}, at: {} }; },      // the ground up to column 4 is made out, the balcony is not
        (w) => assert.ok(!(w.state.map.seen.tiles.up ?? []).length, "the balcony is not one the party has made out"),
        { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: mantleFx(w), hex: { q: 1, r: 0 } }), allowError: true },
        { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
        { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: mantleFx(w), hex: { q: -5, r: -3 } }) },
        { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
      ],
    }, {
      hide: (w) => {
        w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 }, name: "Lurker" });
        const foe = byName(w, "Lurker");
        foe.pos = { q: 2, r: 0, z: 5 };
        if (dead) { foe.hp = 0; foe.dead = true; }
        assert.ok(unknown(w.state, foe), "the party does not know of it");
      },
      plain: (w) => burn(w, { q: 2, r: 0 }),
    });
    const foe = byName(res.hidden.w, "Lurker");
    assert.ok(foe && (dead ? foe.dead : foe.hp === foe.maxHp), "the hidden case happened: the creature is on the balcony, and the burst never touched it");
    const told = JSON.stringify(res.hidden.raw.Pat);
    // Refused in the neutral words until #1432; taken since (DEBT W104), with the creature left out of it.
    assert.ok(!/Pick a place the party has seen for Storm Mantle/.test(told), "the burst was taken");
  });
}
for (const dead of [false, true]) {
  test(`an area's reach under the light rule: a creature ${dead ? "dead" : "alive"} on ground never made out, under a balcony made out that the burst is pointed at, is sent the same as none there`, () => {
    const res = twin({
      players: ["Pat"],
      setup: (w) => aimBalcony(w),
      steps: [
        (w) => { aimSeen(w); w.state.map.seen.tiles.up = Object.keys(w.state.map.levels[1].tiles); },
        { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: mantleFx(w), hex: { q: 2, r: 0, z: 5 } }), allowError: true },
        { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
        { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: mantleFx(w), hex: { q: -5, r: -3 } }) },
        { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
      ],
    }, {
      hide: (w) => {
        w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Lurker" });
        const foe = byName(w, "Lurker");
        if (dead) { foe.hp = 0; foe.dead = true; }
        assert.ok(unknown(w.state, foe), "the party does not know of it");
      },
      plain: (w) => burn(w, { q: 3, r: 0 }),
    });
    const foe = byName(res.hidden.w, "Lurker");
    assert.ok(foe && (dead ? foe.dead : foe.hp === foe.maxHp), "the hidden case happened: the creature is under the balcony, and the burst never touched it");
    const told = JSON.stringify(res.hidden.raw.Pat);
    // Refused in the neutral words until #1432; taken since (DEBT W104), with the creature left out of it.
    assert.ok(!/Pick a place the party has seen for Storm Mantle/.test(told), "the burst was taken");
  });
}

// A teleport's companion (DEBT W103 (3), #1424). Pat's wizard casts Dimension Door to column 1 (ground the party has made out) with her fighter beside her. The four spaces round the destination that players are
// sent are pits (no one steps down 10 feet to them); the other two are on ground never made out. In one world that ground is open floor with a creature the party does not know of on one of the spaces; in the other
// it is pits as well. Without the guard the first world's companion landed on the other open space (the players were sent it move) and the second world's cast was refused "There is no room beside the destination";
// with it neither is told anything of that ground: the wizard goes, the companion stays where she was, and only the DM is told.
test("a teleport's companion under the light rule: ground never made out round the destination, open with a creature on it or not, is sent the same", () => {
  const res = twin({
    players: ["Pat"],
    setup(w) {
      aimField(w, (s) => {
        Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "dimension-door"], slots: { 4: 3 }, slotsMax: { 4: 3 } });
        Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", pos: { q: -3, r: 0, z: 0 } });
        for (const k of ["0,0", "0,1", "1,-1", "1,1"]) s.map.levels[0].tiles[k] = { t: "grass", h: -10 };
      });
      aimDark(w);
      w.putIn();
    },
    steps: [
      aimSeen,
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "dimension-door", slot: 4, hex: { q: 1, r: 0 }, targets: ["fighter"] } },
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    ],
  }, {
    hide: (w) => {
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 }, name: "Lurker" });
      assert.ok(unknown(w.state, byName(w, "Lurker")), "the party does not know of it");
    },
    plain: (w) => { for (const k of ["2,0", "2,-1"]) w.state.map.levels[0].tiles[k] = { t: "grass", h: -10 }; burn(w, { q: 2, r: 0 }); },
  });
  for (const world of [res.hidden, res.plain]) {
    const e = world.w.state.entities;
    assert.deepEqual([e.wizard.pos.q, e.wizard.pos.r], [1, 0], "the wizard went");
    assert.deepEqual([e.fighter.pos.q, e.fighter.pos.r], [-3, 0], "the companion stayed: nothing was placed on ground the party has not made out");
    assert.equal(e.wizard.slots[4], 2);
  }
  const foe = byName(res.hidden.w, "Lurker");
  assert.equal(foe.hp, foe.maxHp, "the hidden case happened: the creature is on ground round the destination");
  assert.ok(!/could not be placed beside the destination/.test(JSON.stringify(res.hidden.raw.Pat)), "only the DM is told");
});

// ---- #1432: what a player's refusal tells of places the party has not made out (DEBT W104, W103 (4), (5)) ----
// W104. The field of the twins above, and in the hidden world a balcony 5 feet up over columns 2 to 4 that the party has never made out (alive, dead or nobody on it); in the plain world no balcony at all.
// The burst's point (column 1) and the ground of the columns it reaches are made out. On main the hidden world's burst was refused in the neutral words (#1424: a surface not sent was in its reach) and the
// plain world's went, so the refusal told the balcony was there. Now the burst is taken in both: a creature on the balcony is left out of it (no save, no damage) and only the DM is told; the check that
// follows rolls the same.
for (const who of ["alive", "dead", "nobody"]) {
  test(`an area's reach under the light rule: a balcony never made out over ground made out, ${who === "nobody" ? "with nobody on it" : `a creature ${who} on it`}, is sent the same as no balcony`, () => {
    const res = twin({
      players: ["Pat"],
      setup(w) {
        aimField(w, (s) => Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "hb-mantle-storm"], slots: { 2: 3 }, slotsMax: { 2: 3 } }));
        w.say("dm", { t: "pack", op: "add", pack: MANTLE_PACK });
        assert.equal(w.last("dm", "error"), undefined);
        w.must({ type: "cast", actor: "wizard", spell: "hb-mantle-storm" });
        w.must({ type: "endTurn", actor: "wizard" });
        turnOf(w, "wizard");
        aimDark(w);
        w.putIn();
      },
      steps: [
        (w) => { const lv = w.state.map.levels[0]; w.state.map.seen = { tiles: { [lv.id]: Object.keys(lv.tiles).filter((k) => Number(k.split(",")[0]) <= 4) }, objects: {}, at: {} }; },
        { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: mantleFx(w), hex: { q: 1, r: 0 } }), allowError: true },
        { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
        { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: mantleFx(w), hex: { q: -5, r: -3 } }), allowError: true },
        { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
      ],
    }, {
      hide: (w) => {
        const tiles = {};
        for (const q of [2, 3, 4]) for (let r = -8; r <= 12; r++) tiles[`${q},${r}`] = { t: "stone" };
        w.state.map.levels.push({ id: "up", name: "Up", z: 5, tiles });
        w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 }, name: "Lurker" });
        const foe = byName(w, "Lurker");
        foe.pos = { q: 2, r: 0, z: 5 };
        if (who === "dead") { foe.hp = 0; foe.dead = true; }
        if (who === "nobody") delete w.state.entities[foe.id];
        else assert.ok(unknown(w.state, foe), "the party does not know of it");
      },
      plain: (w) => burn(w, { q: 2, r: 0 }),
    });
    assert.equal(res.hidden.w.state.map.levels[1]?.id, "up", "the hidden case happened: the balcony is there");
    assert.equal(res.plain.w.state.map.levels.length, 1);
    const foe = byName(res.hidden.w, "Lurker");
    if (who !== "nobody") assert.ok(foe && (who === "dead" ? foe.dead : foe.hp === foe.maxHp), "the creature on the balcony was left out of the burst");
    const told = JSON.stringify(res.hidden.raw.Pat);
    assert.ok(!/Pick a place the party has seen for Storm Mantle/.test(told), "the burst was not refused");
    assert.equal(res.hidden.w.state.entities.wizard.slots[2], res.plain.w.state.entities.wizard.slots[2]);
  });
}

// W104, a moved zone (the review of #1432). Pat's wizard's Moonbeam (a cylinder 40 feet high) is moved to column 0; in the hidden world a balcony 5 feet over column 1 (under the top of the field's wall), which the party has never made out,
// holds a creature (alive) that the moved beam now holds; in the plain world there is no balcony, and the same creature stands on ground never made out far from the beam. The beam does not go off on it when it moves (it is counted as in it already, the DM alone told), and the
// turns that follow, the creature's own included (its turn ends in the beam), are sent the same; the checks after them roll the same.
test("a moved zone under the light rule: a creature on a balcony never made out that the moved beam now holds is sent the same as no balcony, across its later turn", () => {
  const res = twin({
    players: ["Pat"],
    setup(w) {
      aimField(w, (s) => Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "moonbeam"], slots: { 2: 3 }, slotsMax: { 2: 3 } }));
      w.must({ type: "cast", actor: "wizard", spell: "moonbeam", slot: 2, hex: { q: -3, r: -3 } });
      w.must({ type: "endTurn", actor: "wizard" });
      turnOf(w, "wizard");
      aimDark(w);
      w.putIn();
    },
    steps: [
      (w) => turnOf(w, "wizard"),
      (w) => { const lv = w.state.map.levels[0]; w.state.map.seen = { tiles: { [lv.id]: Object.keys(lv.tiles).filter((k) => Number(k.split(",")[0]) <= 4) }, objects: {}, at: {} }; },
      (w) => assert.ok(w.state.effects.some((x) => x.spell === "moonbeam") && current(w.state) === "wizard"),
      { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: w.state.effects.find((x) => x.spell === "moonbeam")?.id ?? "fx999", hex: { q: 0, r: 0 } }), allowError: true },
      (w) => assert.deepEqual(w.state.effects.find((x) => x.spell === "moonbeam")?.zone.origin, { q: 0, r: 0, z: 0 }, "the beam was moved"),
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
      { by: "Pat", act: { type: "endTurn", actor: "wizard" } },
      (w) => turnOf(w, "wizard"),
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    ],
  }, {
    hide: (w) => {
      const tiles = {};
      for (let r = -8; r <= 12; r++) tiles[`1,${r}`] = { t: "stone" };
      w.state.map.levels.push({ id: "up", name: "Up", z: 5, tiles });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 }, name: "Lurker" });
      const foe = byName(w, "Lurker");
      foe.pos = { q: 1, r: 0, z: 5 };
      Object.assign(foe, { hp: 500, maxHp: 500 });
      assert.ok(unknown(w.state, foe), "the party does not know of it");
    },
    // The same creature in the fight, on ground the party has never made out out of the beam's reach: it is in the order of turns as "someone" in both worlds.
    plain: (w) => {
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 }, name: "Lurker" });
      const foe = byName(w, "Lurker");
      foe.pos = { q: 5, r: 6, z: 0 };
      Object.assign(foe, { hp: 500, maxHp: 500 });
      assert.ok(unknown(w.state, foe), "the party does not know of it");
    },
  });
  const foe = byName(res.hidden.w, "Lurker");
  assert.ok(foe && foe.pos.z === 5, "the hidden case happened: the creature is on the balcony");
  assert.ok(res.hidden.w.state.effects.find((x) => x.spell === "moonbeam").zone.hexes.includes("1,0"), "and in the beam's columns");
  assert.ok(!/Pick a place the party has seen for Moonbeam/.test(JSON.stringify(res.hidden.raw.Pat)), "the beam was moved");
});

// W103 (5). Pat's wizard names a Dimension Door 5 feet up over column 1, ground the party has made out. In the hidden world a floor of another level that the party has never made out stands 8 feet up
// over that ground, in the space the wizard would fill; in the plain world there is no floor. On main the hidden world's door was refused in the neutral words and the plain world's went (the wizard
// arrives in the air and drops to the ground), so the refusal told the floor was there. Now both go and land the same, and only the DM is told of the floor. A floor at the very height named is not this
// case: the creature stands on it (DEBT W105). (A summon named there is the same rule, `aim-sent.test.js`; in this dark field the caster cannot see the space a summon needs.)
test("a teleport's destination under the light rule: a floor never made out 8 feet over ground that is, in the space named, is sent the same as no floor", () => {
  const res = twin({
    players: ["Pat"],
    setup(w) {
      aimField(w, (s) => Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "dimension-door"], slots: { 4: 3 }, slotsMax: { 4: 3 } }));
      aimDark(w);
      w.putIn();
    },
    steps: [
      aimSeen,
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "dimension-door", slot: 4, hex: { q: 1, r: 0, z: 5 } }, allowError: true },
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    ],
  }, {
    hide: (w) => {
      const up = {};
      for (let r = -2; r <= 2; r++) up[`1,${r}`] = { t: "stone", h: 3 };
      w.state.map.levels.push({ id: "loft", name: "Loft", z: 5, tiles: up });
    },
    plain: () => {},
  });
  assert.equal(res.hidden.w.state.map.levels[1]?.tiles["1,0"]?.h, 3, "the hidden case happened: the floor stands 8 feet up");
  for (const world of [res.hidden, res.plain]) {
    const wz = world.w.state.entities.wizard;
    assert.deepEqual([wz.pos.q, wz.pos.r], [1, 0], "the wizard went");
    assert.equal(wz.slots[4], 2);
  }
  const told = JSON.stringify(res.hidden.raw.Pat);
  assert.ok(!/Pick a place the party has seen|Nothing can stand there|can't stand there/.test(told), "neither was refused");
  assert.ok(!/something the party has not made out/.test(told), "only the DM is told");
});

// W103 (4). Pat's wizard, at column 0, casts Dispel Magic at column 7, ground the party has made out, 35 feet away; the line to it runs over columns 2 to 5, which the party has never made out. In the
// hidden world a stretch of wall stands there across the line; in the plain world there is none. On main the hidden world was told "can't see that place from here" and the plain world's cast went, so the
// refusal told the wall was there. Now both go and are paid for, the dispel is run as if the line were clear (with nothing at the place no spell ends; the wizard's own Web there, which the players are sent,
// ends in both: leaving it would tell the wall), and only the DM is told that the line was blocked.
for (const web of [false, true]) {
  test(`Dispel Magic at a place under the light rule: a wall on ground never made out across the line to it is sent the same as none${web ? " (a Web the party can see at the place)" : ""}`, () => {
    const res = twin({
      players: ["Pat"],
      setup(w) {
        aimField(w, (s) => Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "dispel-magic", "web"], slots: { 2: 3, 3: 3 }, slotsMax: { 2: 3, 3: 3 } }));
        w.must({ type: "place", actor: "wizard", to: { q: 0, r: 0 } });      // east of the field's wall: nothing the party is sent stands between it and the place
        if (web) { w.must({ type: "cast", actor: "wizard", spell: "web", slot: 2, hex: { q: 7, r: 0 } }); w.must({ type: "endTurn", actor: "wizard" }); turnOf(w, "wizard"); }
        aimDark(w);
        w.putIn();
      },
      steps: [
        aimSeen,
        (w) => assert.equal(!!w.state.effects.find((x) => x.spell === "web"), web),
        { by: "Pat", act: { type: "cast", actor: "wizard", spell: "dispel-magic", slot: 3, hex: { q: 7, r: 0 } }, allowError: true },
        { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
      ],
    }, {
      hide: (w) => {
        const G = gridOf(w.state.map), a = G.center({ q: 3, r: 0 }), b = G.center({ q: 4, r: 0 }), len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], p = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
        w.state.map.walls.push({ id: "across", level: w.state.map.levels[0].id, kind: "wall", a: [m[0] - 6 * p[0], m[1] - 6 * p[1]], b: [m[0] + 6 * p[0], m[1] + 6 * p[1]] });
      },
      plain: () => {},
    });
    assert.ok(res.hidden.w.state.map.walls.some((x) => x.id === "across"), "the hidden case happened: the wall is there");
    for (const world of [res.hidden, res.plain]) {
      assert.equal(world.w.state.entities.wizard.slots[3], 2, "the cast went and was paid for");
      assert.ok(!world.w.state.effects.some((x) => x.spell === "web"), "nothing is left of the Web");
    }
    const told = JSON.stringify(res.hidden.raw.Pat);
    assert.ok(!/can't see that place/.test(told), "not refused");
    assert.ok(!/blocks the line/.test(told), "only the DM is told");
    if (!web) assert.ok(/Dispel Magic: no spell ends/.test(told), "with nothing there, the players are told no spell ends");
  });
}

// The review of #1432 (W103 (5)): Misty Step needs sight of the space. Dark field under the light rule; the cleric's Moonbeam at column 7 is the only light (dim, in its cylinder), and the cleric, east of the
// field's wall at (7, -3), sees every lit cell. Pat's wizard, at column 0, names column 6, 30 feet away, in the moonbeam's light; the dark columns 2 to 5 between are ground the party has never made out.
// In the hidden world a stretch of wall stands there across the wizard's line; in the plain world there is none. What the party sees now is the same in both (the cleric sees what the wall hides from the
// wizard), so before #1432 only the refusal ("can't see that space") told the wall. The sight Misty Step asks for is judged on what players are sent (the walls as they are sent them): the wizard
// arrives in both, the moonbeam goes off on it the same, and only the DM is told.
test("a teleport that needs sight of the space under the light rule: a wall on ground never made out across the caster's line is sent the same as none", () => {
  const res = twin({
    players: ["Pat"],
    setup(w) {
      aimField(w, (s) => {
        Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "misty-step"], slots: { 2: 3 }, slotsMax: { 2: 3 }, hp: 200, maxHp: 200 });
        Object.assign(s.entities.cleric, { spells: [...s.entities.cleric.spells, "moonbeam"], slots: { ...s.entities.cleric.slots, 2: 3 } });
      });
      w.must({ type: "place", actor: "wizard", to: { q: 0, r: 0 } });
      w.must({ type: "place", actor: "cleric", to: { q: 7, r: -3 } });
      turnOf(w, "cleric");
      w.must({ type: "cast", actor: "cleric", spell: "moonbeam", slot: 2, hex: { q: 7, r: 0 } });
      turnOf(w, "wizard");
      aimDark(w);
      w.putIn();
    },
    steps: [
      aimSeen,
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "misty-step", slot: 2, hex: { q: 6, r: 0 } }, allowError: true },
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    ],
  }, {
    hide: (w) => {
      const G = gridOf(w.state.map), a = G.center({ q: 3, r: 0 }), b = G.center({ q: 4, r: 0 }), len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], p = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
      w.state.map.walls.push({ id: "across", level: w.state.map.levels[0].id, kind: "wall", a: [m[0] - 6 * p[0], m[1] - 6 * p[1]], b: [m[0] + 6 * p[0], m[1] + 6 * p[1]] });
    },
    plain: () => {},
  });
  assert.ok(res.hidden.w.state.map.walls.some((x) => x.id === "across"), "the hidden case happened: the wall is there");
  for (const world of [res.hidden, res.plain]) assert.deepEqual([world.w.state.entities.wizard.pos.q, world.w.state.entities.wizard.pos.r], [6, 0], "the wizard went");
  const told = JSON.stringify(res.hidden.raw.Pat);
  assert.ok(!/can't see that space/.test(told), "not refused");
  assert.ok(!/something the party has not made out/.test(told), "only the DM is told");
});

// Eyebite's memory of who saved (`again.unsaved`, #1050): the spell's lasting effect keeps the ids of the creatures that succeeded on a save against the casting (`fx.saved`). A creature that saved and
// is one the party does not know of now (it hid, or the DM hid it) must not show in what Pat is sent: the effect, the patches, the refusals and the next roll. The hidden world gives the memory a hidden
// creature's id (alive and saved, dead, or gone); the plain world has none there. Pat's wizard is refused on a creature it holds and on the id of the hidden one alike, and takes another.
const eyeLurker = (state) => (w) => {
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 8, r: -6 }, name: "Lurker", hidden: true });
  const foe = byName(w, "Lurker"); w.lurker = foe.id;
  const fx = w.state.effects.find((x) => x.spell === "eyebite");
  (fx.saved ??= []).push(foe.id);
  if (state === "dead") { foe.hp = 0; foe.dead = true; } else if (state === "gone") delete w.state.entities[foe.id];
};
const eyebiteScript = {
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -2, 0], ["rogue", -2, 1], ["cleric", -2, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "eyebite"], slots: { 6: 2 }, slotsMax: { 6: 2 } });
    for (const [name, q, r] of [["Seen", 3, 0], ["Other", 4, 1]]) { w.must({ type: "spawn", monster: "goblin-warrior", at: { q, r }, name }); Object.assign(byName(w, name), { hp: 300, maxHp: 300 }); byName(w, name).abil.wis = -100; }
    w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 6 });
    turnOf(w, "wizard");
    w.must({ type: "cast", actor: "wizard", spell: "eyebite", slot: 6, target: byName(w, "Seen").id, choice: "poisoned" });
    w.must({ type: "endTurn", actor: "wizard" });
    turnOf(w, "wizard");
    w.putIn();
  },
  steps: [
    { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: w.state.effects.find((x) => x.spell === "eyebite").id, target: byName(w, "Seen").id, choice: "frightened" }), allowError: true },     // held already
    { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: w.state.effects.find((x) => x.spell === "eyebite").id, target: w.lurker ?? "e999", choice: "frightened" }), allowError: true },   // not a creature it knows
    { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: w.state.effects.find((x) => x.spell === "eyebite").id, target: byName(w, "Other").id, choice: "unconscious" }) },
    { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
  ],
};
test("eyebite memory (twin): a creature that saved against the casting and is hidden from the party is in nothing Pat is sent, alive, dead or gone", () => {
  for (const state of ["alive", "dead", "gone"]) twin(eyebiteScript, { hide: eyeLurker(state), plain: (w) => { burn(w); } });
});
// A burst around the target (`around` on a save step, #1131: Ice Knife): the creatures within 5 feet of the target save, a hidden one among them. The hidden creature is spawned after the seen ones, so it is
// the last of those caught and its save is the last roll (a hidden creature's roll draws from the one seeded stream, as in every area spell: hidden-information.md, section 7). Alive it takes the cold damage
// and its save is in nothing a player is sent; dead or gone it is not caught.
const knifeLurker = (state) => (w) => {
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 7, r: 0 }, name: "Ghost", hidden: true });
  const g = byName(w, "Ghost"); Object.assign(g, { hp: 500, maxHp: 500, saveBonus: { dex: -100 } });
  if (state === "dead") { g.hp = 0; g.dead = true; } else if (state === "gone") delete w.state.entities[g.id];
};
const knifeScript = {
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -2, 0], ["rogue", -2, 1], ["cleric", -2, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "ice-knife"], slots: { 1: 4 }, slotsMax: { 1: 4 } });
    for (const [name, q, r] of [["Seen", 6, 0], ["Other", 5, 1]]) { w.must({ type: "spawn", monster: "goblin-warrior", at: { q, r }, name }); Object.assign(byName(w, name), { hp: 300, maxHp: 300, saveBonus: { dex: -100 } }); }
    w.putIn();       // outside the arena (radius 6 from the origin: Ghost is 7 away, beside Seen, which is 6): a hidden creature the fight takes in is revealed, by design
    w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 6 });
    turnOf(w, "wizard");
  },
  steps: [{ by: "Pat", act: (w) => ({ type: "cast", actor: "wizard", spell: "ice-knife", slot: 1, target: byName(w, "Seen").id }) }],
};
test("ice knife burst (twin): a hidden creature within 5 feet of the target is in nothing Pat is sent, alive, dead or gone", () => {
  for (const state of ["alive", "dead", "gone"]) {
    const { hidden } = twin(knifeScript, { hide: knifeLurker(state), plain: (w) => burn(w, { q: 7, r: 0 }) });
    const g = byName(hidden.w, "Ghost");
    if (state === "alive") assert.ok(g.hp < 500, "the hidden creature took the cold damage (the hidden case happened)");
    else if (state === "dead") assert.equal(g.hp, 0, "the dead one took nothing more");
    assert.ok(byName(hidden.w, "Other").hp < 300, "the seen neighbour was caught");
  }
});
// ---- homebrew monsters: one in the DM's pack, and one the DM hid on the map (was packs.test.js) ----
const HB_NAME = "Zorblax Quillwraith", HB_TEXT = "Gazeblight spoor of the Quillwraith", HB_NOTE = "Secret plan: ambush at the ford", HB_ATTACK = "Gazeblight Claw", WRAITH = "hb-ember-folk-quillwraith";
const hbSpell = { id: "hb-ember-folk-cinder-lash", name: "Cinder Lash", source: "homebrew:ember-folk", level: 1, school: "evocation", classes: ["wizard"], time: "action", range: 60,
  components: ["v", "s"], duration: "instant", concentration: false, ritual: false, target: { creature: { count: 1 } },
  effects: [{ save: "dex", half: true, onFail: [{ damage: "3d6", type: "fire" }] }], tier: "auto", checked: false, text: "A lash of embers." };
function hbPack(withMonster) {
  const m = { ...structuredClone(CONTENT.monsters["goblin-warrior"]), id: WRAITH, name: HB_NAME, source: "homebrew:ember-folk", checked: false, text: HB_TEXT};
  m.actions = m.actions.map((a) => ({ ...a, name: HB_ATTACK }));
  return { format: "hextable-pack", v: 1, pack: { id: "ember-folk", name: "The ember-folk pack", version: 1, license: "CC0, by the author", attribution: "Written for a test." },
    spells: [hbSpell], ...(withMonster ? { monsters: [m] } : {}) };
}
const everything = (w) => JSON.stringify(w.raw.Pat) + JSON.stringify(w.raw.Sam);
test("homebrew monsters: a monster in the DM's pack, never spawned, is in nothing any player is sent", () => {
  const { hidden } = twin({
    setup(w) { w.hb = false; w.putIn(); w.say("dm", { t: "pack", op: "add", pack: hbPack(w.hb) }); assert.equal(w.last("dm", "error"), undefined); },
    steps: [
      { by: "Pat", send: { t: "sync" } },
      { by: "dm", act: { type: "advanceTime", minutes: 10 } },
      { by: "Sam", send: { t: "history", limit: 200 } },
    ],
  }, (w) => { w.hb = true; });
  assert.ok(JSON.stringify(hidden.raw.dm).includes(HB_NAME), "the DM has the monster");
  assert.ok(![HB_NAME, HB_TEXT, HB_NOTE, HB_ATTACK, WRAITH].some((x) => everything(hidden).includes(x)));
});
test("homebrew monsters: one the DM hid outside the arena, through a fight, is in nothing any player is sent (the plain world burns its id)", () => {
  const { hidden } = twin({
    setup(w) {
      w.state.entities.fighter.owner = w.ids.Pat;
      w.must({ type: "setting", key: "autoEngage", value: false });
      w.say("dm", { t: "pack", op: "add", pack: hbPack(true) });
      for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 }, name: "Seen" });
      w.putIn();
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 });
    },
    steps: [
      (w) => { for (let i = 0; i < 30 && current(w.state) !== "fighter"; i++) w.must({ type: "endTurn", actor: current(w.state) }); },
      { by: "Pat", act: { type: "endTurn", actor: "fighter" } },
      { by: "Pat", send: { t: "history", limit: 200 } },
    ],
  }, { hide: (w) => w.must({ type: "spawn", monster: WRAITH, at: { q: 8, r: -6 }, name: "Shape in the reeds", hidden: true }), plain: burn });
  assert.ok(JSON.stringify(hidden.raw.dm).includes("Shape in the reeds"), "the DM has the creature");
  assert.ok(![HB_NAME, HB_TEXT, HB_NOTE, HB_ATTACK, WRAITH, "Shape in the reeds"].some((x) => everything(hidden).includes(x)));
});

// ---- imbue: what a refused Magic Weapon on a foe says of the foe's weapons (O4, #666) ----
test("imbue: a player's Magic Weapon refused on a foe is told the same whether the foe's club is magic or it has no weapon", () => {
  const club = { id: "club", name: "Club", weapon: "club", bonus: 4, damage: "1d4+2", dtype: "bludgeoning", type: "melee", die: "1d4", plus: 1, magic: true };
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", spells: [...(s.entities.fighter.spells ?? []), "magic-weapon"], slots: { 2: 2 } });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 }, name: "Foe" });
      byName(w, "Foe").attacks = [];
    },
    steps: [
      { by: "Pat", act: (w) => ({ type: "cast", actor: "fighter", spell: "magic-weapon", target: byName(w, "Foe").id, weapon: "club" }) },
      { by: "Pat", act: (w) => ({ type: "cast", actor: "fighter", spell: "magic-weapon", target: byName(w, "Foe").id }) },
    ],
  }, (w) => { byName(w, "Foe").attacks = [club]; });
});

// ---- Armor Class: an effect of a DM-hidden creature, on that creature (#674) ----
// The view sends `acNow` and `acWhy` for the party's creatures from the effects that sit on them. A hidden creature's Barkskin on itself changes
// nothing a player is sent; one on a party creature would be sent as any effect of a hidden source is (its name, never its source).
test("armor class: a hidden creature's Barkskin on itself changes nothing the players are sent, `acNow` and `acWhy` included", () => {
  twin({
    players: ["Pat"],
    setup(w) {
      w.state.entities.fighter.owner = w.ids.Pat;
      w.putIn();
    },
    steps: [
      { by: "Pat", act: { type: "check", actor: "fighter", skill: "athletics" } },
      { by: "Pat", act: { type: "check", actor: "fighter", skill: "perception" } },
    ],
  }, {
    hide: (w) => {
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 8, r: -6 }, name: "Ghost", hidden: true });
      const g = byName(w, "Ghost");
      w.state.effects.push({ id: `fx${++w.state.seq}`, name: "Barkskin", spell: "barkskin", source: g.id, conc: false, lasts: "1 hour", until: { clock: w.state.clock + 60 }, parts: [{ target: g.id, modifier: { on: "ac", op: "min", value: 17 } }] });
    },
    plain: (w) => { burn(w); w.state.seq++; },
  });
});

// ---- called saves (#676, docs/specs/prompts.md): the DM calls a secret save for a seen creature and a hidden one ----
test("called save: a secret save naming a hidden creature is sent the same as one naming only the seen creature", () => {
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      w.must({ type: "setting", key: "autoEngage", value: false });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
    },
    // The hidden creature's save is the last roll: it takes dice from the one seed, as any creature's roll does.
    steps: [
      { by: "dm", act: { type: "save", who: "fighter", ability: "dex", dc: 15, damage: { dice: "1d4", type: "fire" }, condition: "poisoned" } },
      { by: "dm", act: (w) => ({ type: "save", who: ["fighter", ...(byName(w, "Ghost") ? [byName(w, "Ghost").id] : [])], ability: "con", dc: 15, secret: true }) },
    ],
  }, { hide: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost", hidden: true }); }, plain: (w) => burn(w) });
});

test("called save: an open call with damage and a condition naming a hidden creature is sent the same as one naming only the seen creature", () => {
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      w.must({ type: "setting", key: "autoEngage", value: false });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
    },
    steps: [
      { by: "dm", act: (w) => ({ type: "save", who: ["fighter", ...(byName(w, "Ghost") ? [byName(w, "Ghost").id] : [])], ability: "dex", dc: 15, damage: { dice: "2d6", type: "fire", half: true }, condition: "prone" }) },
    ],
  }, { hide: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost", hidden: true }); }, plain: (w) => burn(w) });
});

// ---- on-hit O1: a smite asked at the hit (docs/specs/on-hit.md, Decisions 6 and 11): the question, its answer, the cast and its damage ----
test("on-hit: a player's Divine Smite, asked at the hit and answered, sends the same with and without a hidden creature beside the fight", () => {
  const { plain } = twin({
    players: ["Pat", "Sam"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      const sheet = { name: "Ka", class: "paladin", level: 5, subclass: "devotion", abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 16 }, skills: ["athletics", "religion"], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"] };
      s.entities.fighter = makeEntity(derive(sheet).record, { id: "fighter", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, owner: w.ids.Pat, ownerName: "Pat" });
      Object.assign(s.entities.fighter, { hp: 500, maxHp: 500 });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 }, name: "Seen" });
      Object.assign(byName(w, "Seen"), { hp: 500, maxHp: 500, ac: 1 });
      w.putIn();
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 4 });
      turnOf(w, "fighter");
    },
    steps: [
      { by: "Pat", act: (w) => ({ type: "hitChoices", actor: "fighter", set: { "divine-smite": "ask" } }) },
      { by: "Pat", act: (w) => ({ type: "attack", actor: "fighter", attack: "longsword", target: byName(w, "Seen").id }) },
      { by: "Sam", act: (w) => ({ type: "endTurn", actor: "rogue" }), allowError: true },
      { by: "Pat", act: (w) => ({ type: "react", prompt: w.state.pending.n, take: "divine-smite", slot: 2 }) },
      { by: "Pat", act: { type: "endTurn", actor: "fighter" } },
    ],
  }, { hide: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -5, r: 2 }, name: "Lurker", hidden: true }); }, plain: burn });
  const text = JSON.stringify(plain.raw.Pat);
  assert.ok(text.includes("ownHit"), "Pat was asked");
  assert.ok(text.includes("Divine Smite"), "and the smite was cast");
  assert.ok(!JSON.stringify(plain.raw.Sam).includes("ownHit"), "Sam was not told what the question was");
  assert.ok(!JSON.stringify(plain.raw.Sam).includes("divine-smite\":\"ask"), "nor the instruction");
});

// The same fight with the hidden creature in it: the TARGET of the smite (a goblin the party has not found, with a distinctive Armor Class), and the ATTACKER (a
// hidden paladin on the party's side, which the DM plays, smiting a hidden goblin). A player is never told of either, nor of the foe's Armor Class.
const SHEET = { name: "Ka", class: "paladin", level: 5, subclass: "devotion", abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 16 }, skills: ["athletics", "religion"], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"] };
function smiteField(w, between) {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
  s.entities.fighter = makeEntity(derive(SHEET).record, { id: "fighter", kind: "pc", side: "party", pos: { q: 4, r: 0, z: 0 }, owner: w.ids.Pat, ownerName: "Pat" });
  Object.assign(s.entities.fighter, { hp: 500, maxHp: 500 });
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Seen" });
  Object.assign(byName(w, "Seen"), { hp: 500, maxHp: 500, ac: 1 });
  w.putIn();
  between?.();
  w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 4 });
  turnOf(w, "fighter");
}
// The hidden goblin gets an Armor Class no one else has, so a leak of it is a string to look for.
const lurker = (w, at, hide = true) => { w.must({ type: "spawn", monster: "goblin-warrior", at, name: "Lurker", ...(hide ? { hidden: true } : {}) }); Object.assign(byName(w, "Lurker"), { hp: 500, maxHp: 500, ac: 23 }); w.lurkId = byName(w, "Lurker").id; };
const noFoeAc = (plain, hid) => { for (const who of ["Pat", "Sam"]) for (const world of [plain, hid]) assert.ok(!JSON.stringify(world.raw[who]).includes('"ac":23'), `${who} was sent the hidden foe's Armor Class`); };
test("on-hit: a Divine Smite aimed at a hidden target sends the other player nothing of it, nor the foe's Armor Class", () => {
  const { plain, hidden } = twin({
    players: ["Pat", "Sam"],
    setup: (w) => smiteField(w),
    steps: [
      { by: "Pat", act: { type: "hitChoices", actor: "fighter", set: { "divine-smite": "ask" } } },
      { by: "Pat", act: (w) => ({ type: "attack", actor: "fighter", attack: "longsword", target: w.lurkId }) },
      { by: "Sam", act: { type: "hitChoices", actor: "fighter", set: { "divine-smite": "always" } }, allowError: true },
      { by: "Pat", act: { type: "endTurn", actor: "fighter" } },
    ],
  }, { hide: (w) => lurker(w, { q: 5, r: 0 }), plain: (w) => { lurker(w, { q: 5, r: 0 }); delete w.state.entities[w.lurkId]; } });
  assert.ok(JSON.stringify(hidden.raw.Pat).includes("No such creature"), "the attempt was answered the same as for a creature that is not there");
  noFoeAc(plain, hidden);
});
// The engine keeps a hidden creature out of a fight (it is revealed when one starts around it, or when it is spawned into one), and an attack that names a smite
// needs a turn in a fight, so a creature the players do not know of cannot smite anyone. The DM's try is refused, and the fight the party plays goes on, sent the
// same as in a world without the pair, with no foe Armor Class in it.
test("on-hit: a hidden foe paladin cannot smite a hidden goblin, and the fight beside them sends both players the same as a world without them", () => {
  let refusal;
  const { plain, hidden } = twin({
    players: ["Pat", "Sam"],
    setup: (w) => smiteField(w),
    steps: [
      (w) => { if (w.state.entities.shade) refusal = w.act("dm", { type: "attack", actor: "shade", attack: "longsword", target: w.lurkId, onHit: [{ spell: "divine-smite" }] }); },
      { by: "Pat", act: { type: "hitChoices", actor: "fighter", set: { "divine-smite": "ask" } } },
      { by: "Pat", act: (w) => ({ type: "attack", actor: "fighter", attack: "longsword", target: byName(w, "Seen").id }) },
      { by: "Pat", act: (w) => ({ type: "react", prompt: w.state.pending.n, take: "divine-smite", slot: 1 }) },
      { by: "Pat", act: { type: "endTurn", actor: "fighter" } },
    ],
  }, { hide: (w) => { lurker(w, { q: -6, r: 6 }); w.state.entities.shade = makeEntity(derive(SHEET).record, { id: "shade", kind: "monster", side: "foe", pos: { q: -5, r: 6, z: 0 }, hidden: true }); },
    plain: (w) => { lurker(w, { q: -6, r: 6 }); delete w.state.entities[w.lurkId]; } });
  assert.match(refusal ?? "", /fight|battle|turn/i, "the DM's smite by a hidden creature was refused");
  assert.equal(hidden.w.state.entities[hidden.w.lurkId].hp, 500, "and nothing was done to the goblin");
  for (const who of ["Pat", "Sam"]) { const t = JSON.stringify(hidden.raw[who]); assert.ok(!t.includes('"ac":23') && !t.includes("shade") && !t.includes("Lurker"), `${who} was told of the hidden pair`); }
  noFoeAc(plain, hidden);
});

// ---- following: a hidden creature on the only level way between the one in front and a follower's place (#736) ----
// A platform 7.5 feet up (q <= 0), a pit at its foot (1,0), and a low terrace east of the pit (q >= 2, 2.5 feet up) that runs south and
// up a ramp, (1,3), onto the platform. The place two squares east of the leader, (2,0), shares its footing only by that ramp
// (`footingOf`), and the hidden goblin stands on the ramp, three squares from everything anyone walks (so nobody spots it: ENGAGE_RANGE).
// The engine once worked the footing out on the game as it is, so the goblin barred it and the follower stopped somewhere else.
const terrace = () => {
  const tiles = {};
  for (let q = -6; q <= 0; q++) for (let r = -6; r <= 3; r++) tiles[`${q},${r}`] = { t: "stone", h: 7.5 };
  tiles["1,0"] = { t: "stone" };
  for (let q = 2; q <= 62; q++) for (let r = -1; r <= 0; r++) tiles[`${q},${r}`] = { t: "stone", h: 2.5 };
  for (let r = 1; r <= 3; r++) tiles[`2,${r}`] = { t: "stone", h: 2.5 };
  tiles["1,3"] = { t: "stone", h: 5 };
  return newMap({ id: "terrace", name: "A terrace", grid: "square", starts: [{ q: 5, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }] });
};
const RAMP = { q: 1, r: 3 };
function terraceField(w, leaderAt, followers) {
  const s = w.state;
  w.must({ type: "loadMap", map: terrace() });
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const id of Object.keys(s.entities)) if (id !== "fighter" && !followers.some(([f]) => f === id)) delete s.entities[id];
  Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", pos: leaderAt });
  for (const [id, pos] of followers) { s.entities[id].pos = pos; w.must({ type: "follow", actor: id, leader: "fighter" }); }
}
const hiddenOnRamp = { hide: (w) => w.must({ type: "spawn", monster: "goblin-warrior", at: RAMP, name: "Ghost", hidden: true }), plain: (w) => burn(w, RAMP) };
const stillHidden = (hidden) => assert.equal(byName(hidden.w, "Ghost").hidden, true, "nobody found the hidden goblin, so the two worlds must look the same");

for (const climbing of ["on", "off"]) test(`following (column, climbing ${climbing}): a follower stops in the same place with and without a hidden creature on the ramp between it and its leader`, () => {
  const { plain, hidden } = twin({
    players: ["Pat"], grid: "square",
    setup(w) {
      terraceField(w, { q: -4, r: 0, z: 7.5 }, [["rogue", { q: 60, r: 0, z: 2.5 }]]);
      if (climbing === "off") w.must({ type: "setting", key: "climbing", value: "off" });
    },
    steps: [{ by: "Pat", act: { type: "move", actor: "fighter", to: { q: 0, r: 0, z: 7.5 } } }],
  }, hiddenOnRamp);
  for (const world of [plain, hidden]) assert.deepEqual(world.w.state.entities.rogue.pos, { q: 2, r: 0, z: 2.5 }, "the follower came up to the place on its leader's footing");
  stillHidden(hidden);
});

test("following (formation): the party takes the same places with and without a hidden creature on the ramp between the leader and a slot", () => {
  const { plain, hidden } = twin({
    players: ["Pat"], grid: "square",
    setup(w) {
      terraceField(w, { q: 0, r: -4, z: 7.5 }, [["rogue", { q: 8, r: 0, z: 2.5 }], ["cleric", { q: -1, r: -5, z: 7.5 }]]);
      w.must({ type: "formation", leader: "fighter", slots: { rogue: { back: 0, side: -2 }, cleric: { back: 1, side: 1 } } });
    },
    steps: [{ by: "Pat", act: { type: "move", actor: "fighter", to: { q: 0, r: 0, z: 7.5 } } }],
  }, hiddenOnRamp);
  for (const world of [plain, hidden]) assert.deepEqual(world.w.state.entities.rogue.pos, { q: 2, r: 0, z: 2.5 }, "the rogue took its slot on the terrace");
  stillHidden(hidden);
});

// ---- Dispel Magic (#726 job 5): a lasting spell keeps its level and whom it was aimed at, which no player is sent ----
const WYN = { name: "Wyn", class: "wizard", level: 9, subclass: "evoker", abilities: { str: 10, dex: 14, con: 12, int: 18, wis: 12, cha: 10 }, skills: ["arcana", "history"], spells: ["dispel-magic", "mage-armor", "light"] };
test("dispel: casting and dispelling spells sends the same with and without a hidden creature that has a spell on it, and no level or aim is sent", () => {
  const { plain, hidden } = twin({
    players: ["Pat", "Sam"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", 1, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      s.entities.wyn = makeEntity(derive(WYN).record, { id: "wyn", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, owner: w.ids.Pat, ownerName: "Pat" });
      s.entities.wyn.sheet = structuredClone(WYN);
    },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "wyn", spell: "mage-armor", target: "wyn" } },
      { by: "Pat", act: { type: "cast", actor: "wyn", spell: "light", target: "wyn" } },
      { by: "Pat", act: { type: "cast", actor: "wyn", spell: "dispel-magic", target: "fighter" } },      // nothing on the fighter
      { by: "Pat", act: (w) => ({ type: "cast", actor: "wyn", spell: "dispel-magic", target: w.lurkId ?? "nobody" }), allowError: true },   // a creature they do not know of: refused the same
      { by: "Pat", act: { type: "cast", actor: "wyn", spell: "dispel-magic", target: "wyn", slot: 4 } },
    ],
  }, {
    hide(w) {
      w.must({ type: "spawn", monster: "bandit", at: { q: 3, r: 0 }, name: "Ghost", hidden: true });
      w.lurkId = byName(w, "Ghost").id;
      w.state.effects.push({ id: "fxghost", name: "Mage Armor", spell: "mage-armor", source: w.lurkId, conc: false, lasts: "8 hours", level: 1, aimed: [w.lurkId], parts: [{ target: w.lurkId, modifier: { on: "ac", op: "add", value: 1 } }], until: null });
    },
    plain: (w) => { burn(w, { q: 3, r: 0 }); },
  });
  assert.deepEqual(hidden.w.state.effects.map((fx) => fx.id), ["fxghost"], "Wyn's spells ended and the hidden creature's stayed");
  for (const world of [plain, hidden]) for (const who of ["Pat", "Sam"]) {
    const sent = JSON.stringify(world.raw[who]);
    assert.ok(!sent.includes('"aimed"'), `${who} was sent whom a spell was aimed at`);
    assert.ok(!/"effects":\[[^\]]*"level":/.test(sent), `${who} was sent a spell's level`);
    assert.ok(sent.includes("spells end") || who !== "Pat", "the script did dispel something");
  }
  assert.ok(JSON.stringify(hidden.raw.Pat).includes("No such creature"), "the cast at the hidden creature was answered as for one that is not there");
  assert.ok(JSON.stringify(plain.raw.dm).includes('"aimed"'), "the DM's own view has them, so the check above is not empty");
});

// One lasting spell on a visible and a hidden creature: a Dispel Magic aimed at the visible one ends it whole, on the hidden one too.
// effectEnd names every creature the spell was on (`targets`); view.js sends each player only those they know of.
const dispelWorld = (extra = () => {}) => ({
  players: ["Pat", "Sam"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", 1, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
    s.entities.wyn = makeEntity(derive(WYN).record, { id: "wyn", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, owner: w.ids.Pat, ownerName: "Pat" });
    s.entities.wyn.sheet = structuredClone(WYN);
    extra(w);
  },
});
const armor = (level, ids) => ({ id: "fxtwo", name: "Mage Armor", spell: "mage-armor", source: "wyn", conc: false, lasts: "8 hours", level, aimed: ids,
  parts: ids.map((target) => ({ target, modifier: { on: "ac", op: "add", value: 1 } })), until: null });
const sharedHidden = (level) => ({
  hide(w) { w.must({ type: "spawn", monster: "bandit", at: { q: 3, r: 0 }, name: "Ghost", hidden: true }); w.state.effects.push(armor(level, ["fighter", byName(w, "Ghost").id])); },
  plain(w) { burn(w, { q: 3, r: 0 }); w.state.effects.push(armor(level, ["fighter"])); },
});
const DISPEL_FIGHTER = [{ by: "Pat", act: { type: "cast", actor: "wyn", spell: "dispel-magic", target: "fighter" } }];

// TODO(effectEnd key order): nothing the player may not know is sent, but the two worlds do not send the same bytes. With a hidden creature on the spell,
// view.js builds the event again and puts `why` after `targets`; without one it keeps the order the engine made (`why` before `targets`).
test("dispel: one spell on a visible and a hidden creature ends whole when dispelled from the visible one, and the players are sent the same", () => {
  const { plain, hidden } = twin({ ...dispelWorld(), steps: DISPEL_FIGHTER }, sharedHidden(1));
  assert.equal(hidden.w.state.effects.length, 0, "the spell ended whole, the hidden creature's part with it");
  assert.equal(plain.w.state.effects.length, 0);
  for (const world of [plain, hidden]) for (const who of ["Pat", "Sam"]) assert.ok(JSON.stringify(world.raw[who]).includes('"effectEnd"'), `${who} was told the spell ended`);
  assert.ok(JSON.stringify(hidden.raw.dm).includes(byName(hidden.w, "Ghost").id), "the DM's own stream names the hidden creature, so the check is not empty");
});

test("dispel: a level 5 spell on a visible and a hidden creature, the caster's ability unknown: the `manual` event the DM gets and what players are sent are the same", () => {
  const { plain, hidden } = twin({ ...dispelWorld((w) => { delete w.state.entities.wyn.castAbil; }), steps: DISPEL_FIGHTER }, sharedHidden(5));
  for (const world of [plain, hidden]) {
    assert.equal(world.w.state.effects.length, 1, "left for the DM");
    assert.ok(JSON.stringify(world.raw.dm).includes("the DM rolls it"), "the DM was handed the check, so the twin is not empty");
  }
});

// ---- offered characters (#757 part 1; docs/specs/portable-characters.md, A4, A5): an offer the DM has not answered ----
// One world has a player's offered sheet waiting, the other none. The offering player is sent nothing either (the client part will tell them, in a
// field or event only they get), so every player's bytes are the same in both, to the end: a player's action, the DM's settings, and a seat taken.
const offeredSheet = (name) => ({ name, class: "fighter", level: 1, abilities: { str: 17, dex: 13, con: 15, int: 8, wis: 12, cha: 10 },
  skills: ["perception", "survival"], extraSkills: ["athletics", "intimidation"], choices: { "fighting-style": "archery" },
  armour: "chain-mail", shield: true, weapons: ["longsword", "javelin"], gear: ["Chain Mail", "Shield", "Longsword", "4 Javelins", "Explorer's Pack"] });
test("offers: a character a player has offered and the DM has not admitted is sent to no player, whatever happens at the table meanwhile", () => {
  const { hidden } = twin({
    players: ["Pat", "Sam"],
    steps: [
      { by: "dm", act: { type: "setting", key: "level", value: { min: 1, max: 3 } } },
      { by: "dm", act: { type: "setting", key: "characters", value: "own" } },
      { by: "Pat", act: { type: "claim", entity: "fighter" } },
      { by: "Pat", act: { type: "say", text: "Hello" } },
      { by: "Sam", act: { type: "release", entity: "fighter" }, allowError: true },
      { by: "dm", act: { type: "setting", key: "characters", value: "own-trusted" } },
    ],
  }, (w) => { assert.equal(w.act("Sam", { type: "offer", sheet: offeredSheet("Secretly Kerrin") }), undefined); });
  assert.equal(hidden.w.state.offers.length, 1, "the offer is waiting in the world that has one");
  assert.ok(JSON.stringify(hidden.raw.dm).includes("Secretly Kerrin"), "the DM is sent it, so the check is not empty");
  for (const who of ["Pat", "Sam"]) assert.ok(!JSON.stringify(hidden.raw[who]).includes("Secretly Kerrin"), `${who} was sent the offered name`);
});

test("characters: Sam's offer, declined with a note, is in nothing Pat is sent (the plain world has no offer at all)", () => {
  const OFFER = { name: "Kerrin", class: "fighter", level: 1, abilities: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 }, skills: ["athletics", "perception"], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"] };
  // Sam is told his own offer was declined, so Sam is the one player who may tell the worlds apart; Pat may not.
  const { plain, hidden } = twinRun({
    players: ["Pat", "Sam"],
    steps: [(w) => w.say("Pat", { t: "sync" })],
  }, {
    hide(w) {
      const was = w.act("Sam", { type: "offer", sheet: OFFER });
      assert.equal(was, undefined, `Sam's offer was refused: ${was}`);
      w.must({ type: "decline", user: w.ids.Sam, note: "Please bring a level 1" });
    },
    plain() {},
  });
  const diffs = diffStreams(plain, hidden, ["Pat"]);
  if (diffs.length) assert.fail(`twin: ${describe(diffs)}`);
  assert.ok(plain.streams.Pat.length > 3, "Pat was sent something to compare");
  assert.ok(JSON.stringify(hidden.raw.Sam).includes("Please bring a level 1"), "Sam is sent the DM's note");
  assert.ok(!JSON.stringify(hidden.raw.Pat).includes("Please bring a level 1"), "Pat is not");
});

// ---- Flyby (#726 job 9): a hidden flyer leaves a player's creature's reach ----
test("flyby: a hidden owl (outside the arena: a hidden creature in it is revealed when the fight starts, so it cannot be in reach of a player's creature) that moves is sent the same as with no creature there", () => {
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 }, name: "Seen" });
      Object.assign(byName(w, "Seen"), { hp: 500, maxHp: 500 });
      w.putIn();                                                  // the hidden creature exists before the fight
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 4 });
      turnOf(w, "fighter");
    },
    steps: [
      (w) => { const o = byName(w, "Ghost"); if (!o) return; w.must({ type: "move", actor: o.id, to: { q: 6, r: 0 } }); },
      { by: "Pat", act: { type: "endTurn", actor: "fighter" } },
    ],
  }, {
    hide: (w) => { w.must({ type: "spawn", monster: "owl", at: { q: 5, r: 0 }, name: "Ghost", hidden: true }); },
    plain: (w) => { burn(w, { q: 5, r: 0 }); w.state.seq++; },
  });
});

// ---- See Invisibility (#786 wave 3a part 3): an Invisible creature, and a character that does or does not have the spell ----
// Put in through the rules, not the table (the harness syncs everyone after): the spawn must not tell the players of it before it is Invisible.
const unseen = (w, at, name) => { const r = apply(w.state, { type: "spawn", monster: "goblin-warrior", at, name }, { role: "dm", userId: "dm" }); assert.ok(r.ok, r.error); const g = byName(w, name); Object.assign(g, { hp: 500, maxHp: 500 }); const c = apply(w.state, { type: "condition", actor: g.id, condition: "invisible" }, { role: "dm", userId: "dm" }); assert.ok(c.ok, c.error); };
const seeInvisibleSetup = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  w.must({ type: "setting", key: "autoEngage", value: false });
  w.must({ type: "setting", key: "sight", value: "light" });
  for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -2, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
  Object.assign(s.entities.wizard, { owner: w.ids.Sam, ownerName: "Sam", slots: { 2: 3 }, slotsMax: { 2: 3 } });
  s.entities.wizard.spells.push("see-invisibility");
};
test("see invisibility: with no See Invisibility at the table, an Invisible creature in plain view is sent to no player: the worlds with and without it are the same", () => {
  twin({
    players: ["Pat", "Sam"],
    setup: seeInvisibleSetup,
    steps: [
      { by: "dm", act: { type: "advanceTime", minutes: 1 } },
      { by: "Pat", act: { type: "say", as: "fighter", text: "Anything there?" } },
      { by: "dm", act: (w) => ({ type: "move", actor: byName(w, "Wisp")?.id ?? "none", to: { q: 4, r: 1 } }), allowError: true },
    ],
  }, { hide: (w) => unseen(w, { q: 3, r: 0 }, "Wisp"), plain: (w) => burn(w, { q: 6, r: 1 }) });
});
test("see invisibility: the caster's table is sent the Invisible creature once the spell is cast (the party shares what one of its members sees, as with Truesight), and the other worlds' bytes differ", () => {
  const scenario = {
    players: ["Pat", "Sam"],
    setup: seeInvisibleSetup,
    steps: [
      { by: "dm", act: { type: "advanceTime", minutes: 1 } },
      { by: "Sam", act: { type: "cast", actor: "wizard", spell: "see-invisibility", target: "wizard" } },
      { by: "dm", act: { type: "advanceTime", minutes: 1 } },
    ],
  };
  const { plain, hidden, diffs } = twinRun(scenario, { hide: (w) => unseen(w, { q: 3, r: 0 }, "Wisp"), plain: (w) => burn(w, { q: 6, r: 1 }) });
  assert.ok(diffs.length > 0, "the players are told the creature");
  const sent = (r, who) => JSON.stringify(r.raw[who]).includes("Wisp");
  assert.ok(sent(hidden, "Sam"), "the caster's player is sent the Invisible creature");
  assert.ok(!sent(plain, "Sam"), "not in the world with none");
  // Before the cast nothing differs: the first messages of the hidden world carry no Wisp for either player.
  const first = (r, who) => r.raw[who].findIndex((m) => JSON.stringify(m).includes("Wisp"));
  const cast = (r) => r.raw.Sam.findIndex((m) => m.t === "events" && JSON.stringify(m).includes("See Invisibility"));
  assert.ok(first(hidden, "Sam") === -1 || first(hidden, "Sam") >= cast(hidden) - 1, "not sent before the spell");
});

// ---- True Seeing (#786 wave 4 part 3): Truesight lent for an hour shows an Invisible creature; a player is sent what the sight rules give a Truesight creature ----
const trueSeeingSetup = (w) => { seeInvisibleSetup(w); Object.assign(w.state.entities.wizard, { slots: { 2: 3, 6: 2 }, slotsMax: { 2: 3, 6: 2 } }); w.state.entities.wizard.spells.push("true-seeing"); };
test("true seeing: before the spell an Invisible creature in range is sent to no player (the same as a bare cell); after it the caster's player is sent exactly what See Invisibility's sight gives, no more", () => {
  const sides = { hide: (w) => unseen(w, { q: 3, r: 0 }, "Wisp"), plain: (w) => burn(w, { q: 6, r: 1 }) };
  const before = { players: ["Pat", "Sam"], setup: trueSeeingSetup, steps: [{ by: "dm", act: { type: "advanceTime", minutes: 1 } }, { by: "Pat", act: { type: "say", as: "fighter", text: "Anything there?" } }] };
  twin(before, sides);
  const cast = { players: ["Pat", "Sam"], setup: trueSeeingSetup, steps: [{ by: "dm", act: { type: "advanceTime", minutes: 1 } }, { by: "Sam", act: { type: "cast", actor: "wizard", spell: "true-seeing", target: "wizard", slot: 6 } }, { by: "dm", act: { type: "advanceTime", minutes: 1 } }] };
  const { plain, hidden, diffs } = twinRun(cast, sides);
  assert.ok(diffs.length > 0, "the players are told the creature once the spell is cast");
  const sent = (r, who) => JSON.stringify(r.raw[who]).includes("Wisp");
  assert.ok(sent(hidden, "Sam") && !sent(plain, "Sam"));
  // The same in the world where the sight comes from See Invisibility: Truesight shows the creature, and what is sent about it is what the sight rules already give.
  const sight = (r) => r.raw.Sam.filter((m) => m.t === "events" ? false : JSON.stringify(m).includes("Wisp")).length > 0;
  assert.equal(sight(hidden), true);
  const seeInv = { ...cast, steps: [cast.steps[0], { by: "Sam", act: { type: "cast", actor: "wizard", spell: "see-invisibility", target: "wizard" } }, cast.steps[2]] };
  const other = twinRun(seeInv, sides).hidden;
  const wisp = (r) => r.raw.Sam.flatMap((m) => JSON.stringify(m).match(/"name":"Wisp"[^}]*/g) ?? []).at(-1);
  assert.equal(wisp(hidden), wisp(other), "the creature is described to the player in the same way");
});

test("true seeing: an Invisible creature just past 120 feet, and one behind a wall within 120 feet, are sent to the players as a bare cell is, after the cast", () => {
  const cast = (setup) => ({ players: ["Pat", "Sam"], setup: (w) => { trueSeeingSetup(w); setup(w); }, steps: [{ by: "dm", act: { type: "advanceTime", minutes: 1 } }, { by: "Sam", act: { type: "cast", actor: "wizard", spell: "true-seeing", target: "wizard", slot: 6 } }, { by: "dm", act: { type: "advanceTime", minutes: 1 } }, { by: "Pat", act: { type: "say", as: "fighter", text: "Anything there?" } }] });
  // 125 feet: the wizard stands at the west edge, the creature 25 hexes east.
  const far = twin(cast((w) => w.must({ type: "place", actor: "wizard", to: { q: -12, r: 0 } })), { hide: (w) => unseen(w, { q: 13, r: 0 }, "Wisp"), plain: (w) => burn(w, { q: 12, r: 0 }) });
  assert.ok(!JSON.stringify(far.hidden.raw.Sam).includes("Wisp"), "125 feet: Sam is told of nothing");
  // Behind a wall, 30 feet away: Truesight does not see through it.
  const walled = twin(cast((w) => { w.state.map.walls.push({ id: "wallT", level: "ground", a: [-70, 11], b: [70, 11], kind: "wall" }); }), { hide: (w) => unseen(w, { q: -2, r: 6 }, "Wisp"), plain: (w) => burn(w, { q: -2, r: 7 }) });
  assert.ok(!JSON.stringify(walled.hidden.raw.Sam).includes("Wisp"), "behind a wall: Sam is told of nothing");
});

// ---- Antilife Shell (#786 wave 3b part 1): a hidden caster's shell ----
// A shell refuses a move into it, which would tell the players something stands there. The engine does not enforce the shell of a caster the party does not know of
// (shellSeen), so a visible creature walking into it is sent what it would be sent on a bare cell.
const shellOf = (w, caster) => {
  const g = byName(w, caster), fx = startEffect(w.state, { name: "Antilife Shell", spell: "antilife-shell", source: g.id, conc: true, duration: "1 hour", level: 5 });
  fx.parts.push({ target: g.id, ends: { on: "concentration" } });
  fx.terrain = { area: { shape: "emanation", size: 10 }, hexes: [], origin: { ...g.pos }, shell: true, follows: g.id };
};
test("antilife shell: a visible creature that moves into the shell of a hidden caster is sent the same as it would be on a bare cell", () => {
  const { plain, hidden } = twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Seen" });
      Object.assign(byName(w, "Seen"), { hp: 500, maxHp: 500 });
      w.putIn();
    },
    steps: [
      { by: "dm", act: (w) => ({ type: "move", actor: byName(w, "Seen").id, to: { q: 8, r: 0 } }), allowError: true },
      { by: "dm", act: (w) => ({ type: "move", actor: byName(w, "Seen").id, to: { q: 5, r: 0 } }), allowError: true },
      { by: "Pat", act: { type: "say", as: "fighter", text: "What was that?" } },
    ],
  }, {
    hide: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 7, r: 1 }, name: "Ghost", hidden: true }); shellOf(w, "Ghost"); },
    plain: (w) => { burn(w, { q: 7, r: 1 }); },
  });
  const moved = (r) => JSON.stringify(r.raw.Pat).includes('"moved"');
  assert.ok(moved(plain) && moved(hidden), "the visible creature moved in both: the shell of a hidden caster refuses nothing");
});

// ---- Conjure Minor Elementals (#916): a hidden caster's foes-only Difficult Terrain ----
// The ground costs a party creature double inside the aura of a foe it does not know of, which would tell the players something is there. `difficultAt` is given `shellSeen`, so a
// party creature walks through it at the plain cost: the same bytes as on a bare cell.
const elementalsOf = (w, caster) => {
  const g = byName(w, caster), fx = startEffect(w.state, { name: "Conjure Minor Elementals", spell: "conjure-minor-elementals", source: g.id, conc: true, duration: "10 minutes", level: 4 });
  fx.parts.push({ target: g.id, ends: { on: "concentration" } });
  fx.terrain = { area: { shape: "emanation", size: 15 }, hexes: [], origin: { ...g.pos }, difficult: "foes", follows: g.id };
};
test("conjure minor elementals: a party creature that walks through the aura of a hidden caster is sent the same as on a bare cell", () => {
  twin({
    players: ["Pat", "Sam"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
      Object.assign(s.entities.cleric, { owner: w.ids.Sam, ownerName: "Sam" });
      // A fight is on, so the walk has a budget and the aura's double cost would show (outside a fight a walk is not counted).
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 4 }, name: "Seen" });
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 });
      turnOf(w, "fighter");
      w.putIn();
    },
    steps: [
      { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 6, r: 0 } }, allowError: true },
      { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 4, r: 0 } }, allowError: true },
      { by: "Sam", act: { type: "say", as: "cleric", text: "Did it slow you?" } },
    ],
  }, {
    // Spawned outside the arena (one spawned inside joins the fight and is revealed), then stood where its aura covers the walk.
    hide: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -9, r: -3 }, name: "Ghost", hidden: true }); const g = byName(w, "Ghost"); g.pos = { ...g.pos, q: 9, r: 0 }; elementalsOf(w, "Ghost"); },
    plain: (w) => { burn(w, { q: -9, r: -3 }); },
  });
});

// ---- Gust of Wind (#1179): a hidden caster's line, which doubles a step toward the caster ----
// The cost of a foot moved closer to the caster would tell the players something is there (a refusal of a walk that would have been allowed, a shorter reach), and it also says which way the
// caster is. `costAt` is given `shellSeen`, so a party creature walks the line of a caster it does not know of at the plain cost: the same bytes as on a bare cell. (A Wall of Thorns by a hidden
// caster is the same guard, tested in packages/rules/test/area-move-cost.test.js.)
const gustOf = (w, caster) => {
  const g = byName(w, caster), fx = startEffect(w.state, { name: "Gust of Wind", spell: "gust-of-wind", source: g.id, conc: true, duration: "1 minute", level: 2 });
  fx.parts.push({ target: g.id, ends: { on: "concentration" } });
  const hexes = [-1, 0, 1].flatMap((r) => Array.from({ length: 14 }, (_, i) => `${i - 4},${r}`));
  fx.terrain = { area: { shape: "line", size: 60, width: 10 }, hexes, origin: { ...g.pos }, cost: 2, toward: true };
};
test("gust of wind: a party creature that walks toward the hidden caster is sent the same as on a bare cell", () => {
  twin({
    players: ["Pat", "Sam"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
      Object.assign(s.entities.cleric, { owner: w.ids.Sam, ownerName: "Sam" });
      // A fight is on, so the walk has a budget and the doubled cost would show (outside a fight a walk is not counted).
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 4 }, name: "Seen" });
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 });
      turnOf(w, "fighter");
      w.putIn();
    },
    steps: [
      { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 6, r: 0 } }, allowError: true },
      { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 4, r: 0 } }, allowError: true },
      { by: "Sam", act: { type: "say", as: "cleric", text: "Did it slow you?" } },
    ],
  }, {
    // Spawned outside the arena (one spawned inside joins the fight and is revealed), then stood where its line covers the walk and it is east of the fighter.
    hide: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -9, r: -3 }, name: "Ghost", hidden: true }); const g = byName(w, "Ghost"); g.pos = { ...g.pos, q: 9, r: 0 }; gustOf(w, "Ghost"); },
    plain: (w) => { burn(w, { q: -9, r: -3 }); },
  });
});

// ---- Gust of Wind (#1189): a hidden caster's Line that goes with it, walks and turns ----
// The Line is drawn to the party whoever cast it, so moving it with its caster (or turning it) would draw where the hidden caster walked and which way it faces. The engine leaves the Line where the players
// were last shown it and tells the DM alone (engine/world.js `layLine`, `lineGuarded`). Both worlds have the hidden Ghost and its Line; they differ in where the Ghost walks to and which way it then turns the Line.
// Without the guard the Line the players are sent follows the Ghost, so the two worlds send different cells.
const lineOf = (w, caster) => {
  const g = byName(w, caster), fx = startEffect(w.state, { name: "Gust of Wind", spell: "gust-of-wind", source: g.id, conc: true, duration: "1 minute", level: 2 });
  fx.parts.push({ target: g.id, ends: { on: "concentration" } });
  const area = { shape: "line", size: 60, width: 10 };
  fx.zone = { area: { ...area }, on: ["turnEnd"], hexes: [], origin: { ...g.pos }, spare: [], steps: [], src: { name: "Gust of Wind" }, last: {} };
  fx.terrain = { area: { ...area }, hexes: [], origin: { ...g.pos }, cost: 2, toward: true };
  fx.line = { dir: { q: -1, r: 0 }, at: { q: 99, r: 99, z: 0 }, cast: null };      // `at` is somewhere else, so the first look lays it out from the Ghost's place
  layLine(w.state, [], fx, g);
  return fx;
};
test("gust of wind: a hidden caster that walks and turns its Line is told to the players as it would be if it stood still", () => {
  twin({
    players: ["Pat", "Sam"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
      Object.assign(s.entities.cleric, { owner: w.ids.Sam, ownerName: "Sam" });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 9, r: -3 }, name: "Ghost", hidden: true });
      w.must({ type: "place", actor: byName(w, "Ghost").id, to: { q: 9, r: 0 } });
      w.fx = lineOf(w, "Ghost");
      w.putIn();
    },
    steps: [
      { by: "dm", act: (w) => ({ type: "place", actor: byName(w, "Ghost").id, to: w.dest }) },
      { by: "dm", act: (w) => ({ type: "again", actor: byName(w, "Ghost").id, effect: w.fx.id, hex: w.turnTo }) },
      { by: "Pat", act: (w) => ({ type: "again", actor: "fighter", effect: w.fx.id, hex: { q: 1, r: 0 } }), allowError: true },      // a player turning a Line that is not theirs: refused, the same bytes
      { by: "Pat", act: (w) => ({ type: "again", actor: byName(w, "Ghost").id, effect: w.fx.id, hex: { q: 1, r: 0 } }), allowError: true },      // and naming the hidden caster
      { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 3, r: 0 } }, allowError: true },
      { by: "Sam", act: { type: "say", as: "cleric", text: "Anything?" } },
    ],
  }, {
    hide: (w) => { w.dest = { q: 8, r: 5 }; w.turnTo = { q: 8, r: 6 }; },
    plain: (w) => { w.dest = { q: 6, r: -5 }; w.turnTo = { q: 5, r: -5 }; },
  });
});

// ---- Gust of Wind disperses gas clouds (#1398; docs/specs/rules-expansion.md, "Build notes: Gust of Wind disperses gas clouds (#1398)") ----
// (a) A hidden caster's Line. Both worlds have the hidden Ghost, its Line (which says `disperses: "gas"`) and the party's own Fog Cloud, clear of the Line as the players were shown it. In the hidden world the Ghost walks and
// turns so that the Line from it now runs through the fog; in the plain world it walks and turns away. The engine judges the Line the players were shown (zones.js `disperse`), so the fog stays in both and the DM alone is told;
// were the cloud ended by the Line from where the Ghost went, the hidden world's players would be sent the fog's end. The Line is not laid out again for a hidden caster (engine/world.js `lineGuarded`): without that guard this fails.
const windOf = (w, caster) => { const fx = lineOf(w, caster); fx.terrain.disperses = "gas"; return fx; };
const cellsOf = (w, at, n) => gridOf(w.state.map).range(at, n).filter((h) => w.state.map.levels[0].tiles[`${h.q},${h.r}`]).map((h) => `${h.q},${h.r}`);
test("gust of wind disperses gas: a hidden caster whose Line would now reach the party's fog is told to the players as one whose Line would not", () => {
  twin({
    players: ["Pat", "Sam"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", 0, -2], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
      Object.assign(s.entities.cleric, { owner: w.ids.Sam, ownerName: "Sam" });
      Object.assign(s.entities.wizard, { slots: { 1: 4 }, slotsMax: { 1: 4 } });
      if (!s.entities.wizard.spells.includes("fog-cloud")) s.entities.wizard.spells.push("fog-cloud");
      w.must({ type: "cast", actor: "wizard", spell: "fog-cloud", slot: 1, hex: { q: 1, r: 6 } });
      w.fog = s.effects.find((x) => x.spell === "fog-cloud");
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 9, r: -3 }, name: "Ghost", hidden: true });
      w.must({ type: "place", actor: byName(w, "Ghost").id, to: { q: 9, r: 0 } });
      w.fx = windOf(w, "Ghost");
      assert.ok(!w.fog.terrain.hexes.some((k) => w.fx.zone.hexes.includes(k)), "the fog is clear of the Line as it is first laid out");
      w.putIn();
    },
    steps: [
      { by: "dm", act: (w) => ({ type: "place", actor: byName(w, "Ghost").id, to: w.dest }) },
      { by: "dm", act: (w) => ({ type: "again", actor: byName(w, "Ghost").id, effect: w.fx.id, hex: w.turnTo }) },
      { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 2, r: -2 } }, allowError: true },
      { by: "Sam", act: { type: "say", as: "cleric", text: "Is the fog holding?" } },
      (w) => {
        // The hidden case happened: the Line from where the Ghost now stands, the way it now points, runs through the fog in the hidden world and misses it in the plain one; the fog lasts in both.
        const c = structuredClone(w.state), f = c.effects.find((x) => x.id === w.fx.id), g = c.entities[f.source];
        g.hidden = false; g.side = "party";
        layLine(c, [], f, g);
        assert.equal(f.zone.hexes.some((k) => w.fog.terrain.hexes.includes(k)), w.reaches, "where the Line from the Ghost now runs");
        assert.ok(w.state.effects.includes(w.fog), "the fog lasts: the engine judged the Line the players were shown");
        assert.equal(typeof w.fx.line.gas, "string", "and the DM was told the gas is theirs to judge");
      },
    ],
  }, {
    hide: (w) => { w.dest = { q: 8, r: 5 }; w.turnTo = { q: 7, r: 5 }; w.reaches = true; },
    plain: (w) => { w.dest = { q: 6, r: -5 }; w.turnTo = { q: 7, r: -5 }; w.reaches = false; },
  });
});
// (b) A cloud of a caster the party does not know of, dispersed by the party's own Gust of Wind. Both worlds have two hidden goblins and one Stinking Cloud, drawn to the party under an id of its own; they differ in which
// goblin holds it. The wizard's Line is laid over it and it ends: nothing the players are sent says whose it was (its `effectEnd` carries the caster, which view.js withholds, #1208).
const stinkOf = (w, caster, at) => {
  const g = byName(w, caster), fx = startEffect(w.state, { name: "Stinking Cloud", spell: "stinking-cloud", source: g.id, conc: true, duration: "1 minute", level: 3 });
  fx.parts.push({ target: g.id, ends: { on: "concentration" } });
  const area = { shape: "sphere", size: 20 }, hexes = cellsOf(w, at, 4), origin = { q: at.q, r: at.r, z: 0 };
  fx.zone = { area: { ...area }, on: ["turnStart"], hexes: [...hexes], origin: { ...origin }, spare: [], steps: [], src: { name: "Stinking Cloud" }, last: {} };
  fx.terrain = { area: { ...area }, hexes: [...hexes], origin: { ...origin }, obscured: "heavy", gas: true };
  return fx;
};
test("gust of wind disperses gas: the party's Line ends a cloud of a hidden caster, and nothing says whose it was", () => {
  twin({
    players: ["Pat", "Sam"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", -8, -1], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -2, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", slots: { 2: 4 }, slotsMax: { 2: 4 } });
      Object.assign(s.entities.cleric, { owner: w.ids.Sam, ownerName: "Sam" });
      if (!s.entities.wizard.spells.includes("gust-of-wind")) s.entities.wizard.spells.push("gust-of-wind");
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 9, r: -3 }, name: "Ghost", hidden: true });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: -5 }, name: "Wraith", hidden: true });
      w.must({ type: "startEncounter", center: { q: -2, r: 0 }, radius: 1 });      // the wizard alone, on its own turn: the cast is an action of a fight, not one that starts it
      w.putIn();
    },
    steps: [
      { by: "Sam", act: { type: "say", as: "cleric", text: "That cloud again." } },
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "gust-of-wind", slot: 2, hex: { q: -1, r: 0 } } },
      (w) => {
        assert.ok(!w.state.effects.includes(w.cloud), "the Line dispersed it");
        assert.ok(w.state.effects.some((x) => x.spell === "gust-of-wind"), "and the Gust goes on");
      },
      { by: "Sam", act: { type: "say", as: "cleric", text: "Gone." } },
    ],
  }, {
    hide: (w) => { w.cloud = stinkOf(w, "Ghost", { q: 5, r: 0 }); },
    plain: (w) => { w.cloud = stinkOf(w, "Wraith", { q: 5, r: 0 }); },
  });
});

// ---- Wall of Thorns (#1179): a hidden caster's wall ----
// A wall's zone is drawn to the party whoever cast it, so the 4-for-1 cost tells nothing more and is charged whoever the caster is. The plain world's wall is the seen goblin's, the hidden
// world's the hidden Ghost's: a walk that costs 40 feet is refused in both, with the same bytes. If the cost hung on whether the caster is known, the fighter would be let in the hidden world.
const thornsOf = (w, casterId) => {
  const fx = startEffect(w.state, { name: "Wall of Thorns", spell: "wall-of-thorns", source: casterId, conc: true, duration: "10 minutes", level: 6 });
  fx.parts.push({ target: casterId, ends: { on: "concentration" } });
  fx.terrain = { area: { shape: "line", size: 60, width: 5, height: 10, placed: true }, hexes: Array.from({ length: 12 }, (_, i) => `5,${i - 8}`), origin: { q: 5, r: -3, z: 0 }, obscured: "heavy", cost: 4 };
};
test("wall of thorns: a party creature that walks into the wall of a hidden caster is sent the same as into the wall of a known one", () => {
  twin({
    players: ["Pat", "Sam"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
      Object.assign(s.entities.cleric, { owner: w.ids.Sam, ownerName: "Sam" });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 4 }, name: "Seen" });
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 });
      turnOf(w, "fighter");
      w.putIn();
    },
    steps: [
      { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 5, r: 0 } }, allowError: true },
      { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 4, r: 0 } }, allowError: true },
      { by: "Sam", act: { type: "say", as: "cleric", text: "Did it slow you?" } },
    ],
  }, {
    hide: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -9, r: -3 }, name: "Ghost", hidden: true }); thornsOf(w, byName(w, "Ghost").id); },
    plain: (w) => { burn(w, { q: -9, r: -3 }); thornsOf(w, byName(w, "Seen").id); },
  });
});

// ---- Globe of Invulnerability (#786 wave 3b part 1): a hidden creature inside the barrier, and a spell cast from outside at the area ----
// The barrier leaves the inside out of the area by place, so a hidden creature there is neither hit nor found by it: the same bytes as a bare cell.
test("globe of invulnerability: a spell cast from outside at an area over a hidden creature inside the barrier is sent the same as over a bare cell", () => {
  twin({
    players: ["Pat", "Sam"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["wizard", 0, 0], ["rogue", -8, 3], ["fighter", -8, 4], ["cleric", -6, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", slots: { 6: 2 }, slotsMax: { 6: 2 }, spells: [...s.entities.wizard.spells, "globe-of-invulnerability"] });
      Object.assign(s.entities.cleric, { owner: w.ids.Sam, ownerName: "Sam", slots: { 1: 3 }, slotsMax: { 1: 3 }, spells: [...s.entities.cleric.spells, "fog-cloud"] });
      w.must({ type: "cast", actor: "wizard", spell: "globe-of-invulnerability" });
      w.putIn();
    },
    steps: [
      { by: "Sam", act: { type: "cast", actor: "cleric", spell: "fog-cloud", hex: { q: 1, r: 0 } } },
      { by: "Pat", act: { type: "say", as: "wizard", text: "Anything?" } },
    ],
  }, {
    hide: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 1 }, name: "Ghost", hidden: true }); },
    plain: (w) => { burn(w, { q: 1, r: 1 }); },
  });
});

// ---- Confusion (#786 wave 3b part 2): a confused creature's d10 and its pick, with a hidden creature in its reach ----
// A 7 or 8 picks a creature within reach to attack. The pick is made only among creatures the party knows of, and the die for it is drawn whatever the
// number of them, so a hidden creature changes nothing the players are sent: not the flags (`confusedFoe:<id>:<foe>`), not the turn, not the dice after it.
// The hidden creature stands outside the arena, as in the other scenarios of a fight: one the DM hides is never in the fight, and one forced into it (a creature
// that is hiding) shows as `someone` in the order by design, so a hidden creature in the confused one's reach cannot be built here. That the pick leaves out a creature
// the party does not know of is tested in packages/rules/test/wave3b2-spells.test.js.
const CONFUSED = (seed) => ({
  players: ["Pat"],
  seed,
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", 0, 0], ["rogue", 2, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
    s.entities.rogue.hp = s.entities.rogue.maxHp = 500;
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 }, name: "Seen" });
    const g = byName(w, "Seen");
    Object.assign(g, { hp: 500, maxHp: 500, reactionUsed: true });
    const fx = startEffect(s, { name: "Confusion", spell: "confusion", source: "wizard", conc: true, duration: "1 minute", level: 4 });
    fx.parts.push({ target: g.id, confuse: { had: false }, ends: { on: "save", save: "wis", at: "turnEnd" }, dc: 13 });
    w.putIn();                                                  // the hidden creature exists before the fight, which leaves it outside the arena
    w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 });
    turnOf(w, "fighter");
  },
  steps: [
    { by: "Pat", act: { type: "endTurn", actor: "fighter" } },
    (w) => turnOf(w, byName(w, "Seen").id),                     // the start of its turn: the d10 is rolled here
    { by: "dm", act: (w) => ({ type: "attack", actor: byName(w, "Seen").id, target: "fighter", attack: byName(w, "Seen").actions.find((x) => !x.multiattack).id }), allowError: true },
    { by: "dm", act: (w) => ({ type: "attack", actor: byName(w, "Seen").id, target: "rogue", attack: byName(w, "Seen").actions.find((x) => !x.multiattack).id }), allowError: true },
    { by: "dm", act: (w) => ({ type: "endTurn", actor: byName(w, "Seen").id }), allowError: true },
    { by: "Pat", act: { type: "say", as: "fighter", text: "What was that?" } },
  ],
});
test("confusion: the roll, the pick and the turn of a confused creature are told to the DM alone, and the players are sent the same with a hidden creature on the map as without", () => {
  const sides = { hide: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 1 }, name: "Ghost", hidden: true }); Object.assign(byName(w, "Ghost"), { hp: 500, maxHp: 500 }); }, plain: (w) => { burn(w, { q: 6, r: 1 }); } };
  let seed = 5;
  for (; seed < 120; seed++) { const { plain } = twinRun(CONFUSED(seed), sides); if (/rolled [78] on the d10/.test(JSON.stringify(plain.raw.dm))) break; }
  assert.ok(seed < 120, "a seed that rolls a 7 or 8");
  const { plain, hidden } = twin(CONFUSED(seed), sides);
  assert.ok(/rolled [78] on the d10/.test(JSON.stringify(hidden.raw.dm)), "the DM is told of the roll in both worlds");
  assert.ok(!/on the d10|Confused/.test(JSON.stringify(hidden.raw.Pat)) && !/on the d10|Confused/.test(JSON.stringify(plain.raw.Pat)), "the player is told of none of it");
  assert.ok(!JSON.stringify(hidden.raw.Pat).includes("Ghost"));
});

// ---- Find Traps and Detect Magic (#786 wave 4 part 2): what the spells find is told to the DM alone ----
const SENSE = (spell, slot, seed = 5) => ({
  players: ["Pat"],
  seed,
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    s.map.walls.push({ id: "wall1", level: "ground", a: [-70, 11], b: [70, 11], kind: "wall" });          // between row 2 and row 3
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -8, 4], ["rogue", -8, 5], ["cleric", -8, 6], ["wizard", 0, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", slots: { 1: 4, 2: 3 }, slotsMax: { 1: 4, 2: 3 } });
    s.entities.wizard.spells.push("find-traps", "detect-magic");
  },
  steps: [
    { by: "Pat", act: { type: "cast", actor: "wizard", spell, slot } },
    { by: "Pat", act: { type: "say", as: "wizard", text: "Well?" } },
  ],
});
const trapAt = (q, r) => (w) => { w.state.map.objects.push({ id: "trap1", def: "spiked-pit", level: "ground", at: { q, r }, state: "hidden" }); };
test("find traps: a hidden trap in range is told to the DM alone; the players are sent the same as with a bare cell, and the same for one behind a wall", () => {
  for (const [label, at] of [["in sight", [3, 0]], ["behind a wall", [0, 6]]]) {
    const { plain, hidden } = twin(SENSE("find-traps", 2), { hide: trapAt(...at), plain: () => {} });
    assert.ok(!/trap that poses/.test(JSON.stringify(hidden.raw.Pat)), `${label}: Pat was told what the trap is`);
    assert.ok(/found no trap|senses \d trap/.test(JSON.stringify(hidden.raw.dm)), `${label}: the DM is told`);
    if (label === "in sight") assert.ok(/senses 1 trap/.test(JSON.stringify(hidden.raw.dm)) && /found no trap/.test(JSON.stringify(plain.raw.dm)), "the DM is told of the trap in one world and of none in the other");
    else assert.ok(/found no trap/.test(JSON.stringify(hidden.raw.dm)), "a trap behind a wall is not sensed");
  }
});
test("detect magic: a hidden creature carrying a magic item within 30 feet is told to the DM alone; the players are sent the same as with none there", () => {
  const sides = { hide: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Ghost", hidden: true }); const g = byName(w, "Ghost"); g.sheet = { items: [{ id: "i1", item: "ring-of-protection" }] }; }, plain: (w) => { burn(w, { q: 3, r: 0 }); } };
  const { hidden } = twin(SENSE("detect-magic", 1), sides);
  assert.ok(/Ghost: Ring of Protection/.test(JSON.stringify(hidden.raw.dm)), "the DM is told of it");
  assert.ok(!JSON.stringify(hidden.raw.Pat).includes("Ghost") && !/Ring of Protection/.test(JSON.stringify(hidden.raw.Pat)), "the player is told of none of it");
});

// ---- Teleport (#786 wave 4 part 4): the Teleportation Outcome roll is told to the DM alone; a hidden creature near the destination changes nothing a player is sent ----
const TELEPORT = (choice, seed = 5) => ({
  players: ["Pat"],
  seed,
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -8, 4], ["rogue", -8, 5], ["cleric", -8, 6], ["wizard", 0, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", slots: { 7: 1 }, slotsMax: { 7: 1 } });
    s.entities.wizard.spells.push("teleport");
  },
  steps: [
    { by: "Pat", act: { type: "cast", actor: "wizard", spell: "teleport", slot: 7, choice, hex: { q: 6, r: 0 } } },
    { by: "Pat", act: { type: "say", as: "wizard", text: "Well?" } },
  ],
});
test("teleport: the roll and its outcome are told to the DM alone; a hidden creature near the destination changes nothing the player is sent", () => {
  const sides = { hide: (w) => w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 2 }, name: "Ghost", hidden: true }), plain: (w) => burn(w, { q: 6, r: 2 }) };
  for (const [choice, said] of [["permanent-circle", /on target/], ["false-destination", /Similar Area/]]) {
    const { hidden } = twin(TELEPORT(choice), sides);
    assert.ok(said.test(JSON.stringify(hidden.raw.dm)), `${choice}: the DM is told`);
    assert.ok(!/Teleport \(|\): on target|\): Similar Area/.test(JSON.stringify(hidden.raw.Pat)), `${choice}: the player is told none of the roll`);
    assert.ok(!JSON.stringify(hidden.raw.Pat).includes("Ghost"));
  }
});

test("teleport, very familiar: Mishap damage and Off Target are told to the DM alone, and a hidden creature near the destination changes nothing the player is sent", () => {
  const sides = { hide: (w) => w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 2 }, name: "Ghost", hidden: true }), plain: (w) => burn(w, { q: 6, r: 2 }) };
  const told = { mishap: false, off: false };
  for (let seed = 1; seed <= 60 && !(told.mishap && told.off); seed++) {
    const { hidden } = twin(TELEPORT("very-familiar", seed), sides);
    const dm = JSON.stringify(hidden.raw.dm), pat = JSON.stringify(hidden.raw.Pat);
    if (/A Mishap|Mishaps/.test(dm)) told.mishap = true;
    if (/Off Target\./.test(dm)) told.off = true;
    assert.ok(!/Teleport \(|miles|Off Target\.|A Mishap:/.test(pat), `seed ${seed}: the player is told none of the roll`);
  }
  assert.ok(told.mishap && told.off, JSON.stringify(told));
});
// A creature the party does not know of stands ON the destination: the caster arrives as intended, as it would on a bare cell, and the DM alone is told
// to settle it (one rule for every teleport, Misty Step too). The players are sent the same bytes in both worlds.
test("teleport: a hidden creature on the destination changes nothing the player is sent; the DM is told", () => {
  const sides = { hide: (w) => w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Ghost", hidden: true }), plain: (w) => burn(w, { q: 6, r: 0 }) };
  const { hidden } = twin(TELEPORT("permanent-circle"), sides);
  assert.ok(/did not know of/.test(JSON.stringify(hidden.raw.dm)), "the DM is told");
});
// #1083: Teleport carries a willing companion, which lands in the nearest unoccupied space beside the caster's. Every space beside the destination holds a creature the party does not know of, so the
// companion arrives where one stands: like the caster's own arrival, it goes there and the DM alone is told to settle it, and no player is sent anything a bare ring would not have sent.
// (Dimension Door's collision, which the SRD gives, was a leak, #1085: a companion now shares the hidden creature's space and the DM alone is told, below.)
test("teleport with a companion: hidden creatures in every space beside the destination change nothing the player is sent; the DM is told", () => {
  const ring = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]];
  const sides = {
    hide: (w) => ring.forEach(([dq, dr], i) => w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6 + dq, r: dr }, name: `Ghost${i}`, hidden: true })),
    plain: (w) => ring.forEach(() => burn(w, { q: 6, r: 0 })),
  };
  const WITH = TELEPORT("permanent-circle");
  const script = { ...WITH, setup(w) { WITH.setup(w); w.must({ type: "place", actor: "fighter", to: { q: 1, r: 0 } }); w.state.entities.fighter.owner = w.ids.Pat; },
    steps: [{ by: "Pat", act: { type: "cast", actor: "wizard", spell: "teleport", slot: 7, choice: "permanent-circle", hex: { q: 6, r: 0 }, targets: ["fighter"] } }, ...WITH.steps.slice(1)] };
  const { hidden } = twin(script, sides);
  const dm = JSON.stringify(hidden.raw.dm);
  assert.ok(/Fighter|Brenna|Tavin/.test(dm) && /did not know of/.test(dm), "the hidden case happened: the companion arrived where one the party did not know of stands, and the DM is told");
  assert.ok(!JSON.stringify(hidden.raw.Pat).includes("Ghost"));
});
// #1085: Dimension Door's `blocked` rule: a hidden creature on the companion's landing space once failed the spell and hurt both, which the players were sent. Since #1089 the companion shares the space and the DM alone is told.
test("dimension door with a companion: a hidden creature on the companion's landing changes nothing the player is sent", () => {
  const ring = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]];
  const sides = {
    hide: (w) => ring.forEach(([dq, dr], i) => w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6 + dq, r: dr }, name: `Ghost${i}`, hidden: true })),
    plain: (w) => ring.forEach(() => burn(w, { q: 6, r: 0 })),
  };
  const WITH = TELEPORT("permanent-circle");
  const script = { ...WITH, setup(w) { WITH.setup(w); Object.assign(w.state.entities.wizard, { slots: { 4: 1 }, slotsMax: { 4: 1 } }); w.state.entities.wizard.spells.push("dimension-door"); w.must({ type: "place", actor: "fighter", to: { q: 1, r: 0 } }); w.state.entities.fighter.owner = w.ids.Pat; },
    steps: [{ by: "Pat", act: { type: "cast", actor: "wizard", spell: "dimension-door", slot: 4, hex: { q: 6, r: 0 }, targets: ["fighter"] } }, ...WITH.steps.slice(1)] };
  const { hidden } = twin(script, sides);
  assert.ok(/did not know of/.test(JSON.stringify(hidden.raw.dm)), "the hidden case happened");
});
test("misty step: a hidden creature on the landing changes nothing the player is sent; the DM is told", () => {
  const sides = { hide: (w) => w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 0 }, name: "Ghost", hidden: true }), plain: (w) => burn(w, { q: 4, r: 0 }) };
  const MISTY = {
    players: ["Pat"],
    seed: 5,
    setup(w) {
      TELEPORT("permanent-circle").setup(w);
      Object.assign(w.state.entities.wizard, { slots: { 2: 1 }, slotsMax: { 2: 1 } });
      w.state.entities.wizard.spells.push("misty-step");
    },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "misty-step", slot: 2, hex: { q: 4, r: 0 } } },
      { by: "Pat", act: { type: "say", as: "wizard", text: "Well?" } },
    ],
  };
  const { hidden } = twin(MISTY, sides);
  assert.ok(/did not know of/.test(JSON.stringify(hidden.raw.dm)), "the DM is told");
});

// ---- deep pits (#806): a party member that falls into a region on the level below ----
// By the existing rules a party member that lands in a region reveals it (lookAround: it stands in it), so the landing room is
// sent to the players in both worlds. A second room of that level, far from the landing and unrevealed, is a bare cell in the
// plain world and a whole layout in the other; the players are sent the same in both.
const ROOM_B = "5,-3";
const pitWorld = () => {
  const ground = Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: "grass" }]));
  const cellar = { "0,0": { t: "stone" }, "1,0": { t: "stone" }, [ROOM_B]: { t: "stone" } };
  return newMap({ id: "deep", name: "Deep", starts: [{ q: -4, r: 0 }],
    levels: [{ id: "ground", name: "Ground", z: 0, tiles: ground }, { id: "cellar", name: "Cellar", z: -30, tiles: cellar }],
    regions: [{ id: "landing", name: "Landing", level: "cellar", hexes: ["0,0", "1,0"], revealed: false }, { id: "far", name: "Far room", level: "cellar", hexes: [ROOM_B], revealed: false }],
    objects: [{ id: "pit1", def: "hidden-pit", level: "ground", at: { q: 1, r: 0 }, state: "hidden", fall: 30 }] });
};
test("deep pits: a party member that falls into the room below reveals that room by the usual rules, and sends players nothing of another unrevealed room there", () => {
  const { hidden } = twin({
    setup(w) {
      for (const [n, id] of [["Pat", "fighter"], ["Sam", "cleric"]]) w.state.entities[id].owner = w.ids[n];
      w.must({ type: "loadMap", map: pitWorld() });
      w.must({ type: "setting", key: "autoEngage", value: false });
      Object.assign(w.state.entities.fighter, { hp: 500, maxHp: 500 });
    },
    steps: [
      { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 1, r: 0 } } },
      { by: "Pat", send: { t: "sync" } },
      { by: "Pat", act: { type: "say", as: "fighter", text: "Ow." } },
    ],
  }, { hide: (w) => w.must({ type: "mapEdit", ops: [{ op: "tile", level: "cellar", at: { q: 6, r: -3 }, tile: { t: "stone" } }, { op: "tile", level: "cellar", at: { q: 5, r: -2 }, tile: { t: "stone" } },
      { op: "region", region: { id: "far", name: "Far room", level: "cellar", hexes: [ROOM_B, "6,-3", "5,-2"], revealed: false } }] }), plain: () => {} });
  const st = hidden.w.state;
  assert.deepEqual(st.entities.fighter.pos, { q: 1, r: 0, z: -30 }, "the fighter fell to the cellar");
  assert.equal(st.map.regions.find((r) => r.id === "landing").revealed, true, "the landing room is revealed by the fall");
  assert.equal(st.map.regions.find((r) => r.id === "far").revealed, false);
  assert.ok(JSON.stringify(hidden.raw.Pat).includes("cellar"), "Pat is sent the room the party fell into");
  { const t = JSON.stringify(hidden.raw.Pat); const m = t.match(/.{150}(6,-3|5,-2)\\*":\\*\{\\*"t\\*":\\*"stone.{40}/); assert.ok(!m, "and nothing of the far room: " + m?.[0]); }
});

// ---- Feather Fall (#786 wave 4 part 5): a caster of the DM's side with the instruction set, and a hidden ally of it that falls ----
// The floor under the hidden creature is taken away (a mapEdit), so it falls. A visible foe caster must not react for a creature the party does
// not know of (its Reaction and cast would be sent to the players); a hidden caster may, and is sent to nobody.
const fallWorld = () => newMap({ id: "drop", name: "Drop", starts: [{ q: -4, r: 0 }],
  levels: [{ id: "ground", name: "Ground", z: 0, tiles: Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: "grass" }])) },
    { id: "cellar", name: "Cellar", z: -30, tiles: Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: "stone" }])) }] });
function fallTwin(casterHidden) {
  const caster = (w) => {
    const c = w.state.entities.foe = structuredClone(w.state.entities.wizard);
    delete c.owner; delete c.reactions;
    Object.assign(c, { id: "foe", name: "Foe", side: "foe", kind: "npc", pos: { q: 2, r: 1, z: 0 }, reactionUsed: false, slots: { 1: 4 }, slotsMax: { 1: 4 }, ...(casterHidden ? { hidden: true } : {}) });
    if (!c.spells.includes("feather-fall")) c.spells.push("feather-fall");
    c.reactions = { "feather-fall": "always" };
    return c;
  };
  const ghost = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Ghost", hidden: true }); };
  return twin({
    setup(w) {
      for (const [n, id] of [["Pat", "fighter"], ["Sam", "wizard"]]) w.state.entities[id].owner = w.ids[n];
      w.must({ type: "loadMap", map: fallWorld() });
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const id of Object.keys(w.state.entities)) if (w.state.entities[id].side === "foe") delete w.state.entities[id];
      w.must({ type: "place", actor: "fighter", to: { q: 0, r: 0 } });
      w.must({ type: "place", actor: "wizard", to: { q: 0, r: 1 } });
      caster(w);
    },
    steps: [
      { by: "dm", act: { type: "mapEdit", ops: [{ op: "tile", level: "ground", at: { q: 3, r: 0 }, tile: null }] } },
      { by: "Pat", send: { t: "sync" } },
      { by: "Sam", act: { type: "say", as: "wizard", text: "What was that?" } },
    ],
  }, { hide: ghost, plain: (w) => burn(w, { q: 3, r: 0 }) });
}
test("feather fall: a visible foe caster with the instruction does not react for a hidden ally that falls: the players are sent the same as with no creature there", () => {
  const { hidden } = fallTwin(false);
  const g = byName(hidden.w, "Ghost");
  assert.equal(g.pos.z, -30, "it fell");
  assert.equal(hidden.w.state.entities.foe.slots[1], 4, "and the caster spent nothing");
  assert.ok(g.hp < g.maxHp, "and was hurt");
});
// The other way round: a hidden caster must not react for a VISIBLE ally that falls. Its saving fall (no damage) would tell the players that
// something they do not know of is there, where a bare cell lets the fall hurt. The hidden thing here is the caster; the faller is in both worlds.
test("feather fall: a hidden caster does not react for a visible ally that falls: the players are sent the same as with no caster there", () => {
  const { hidden } = twin({
    setup(w) {
      for (const [n, id] of [["Pat", "fighter"], ["Sam", "wizard"]]) w.state.entities[id].owner = w.ids[n];
      w.must({ type: "loadMap", map: fallWorld() });
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const id of Object.keys(w.state.entities)) if (w.state.entities[id].side === "foe") delete w.state.entities[id];
      w.must({ type: "place", actor: "fighter", to: { q: 0, r: 0 } });
      w.must({ type: "place", actor: "wizard", to: { q: 0, r: 1 } });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Faller" });
    },
    steps: [
      { by: "dm", act: { type: "mapEdit", ops: [{ op: "tile", level: "ground", at: { q: 3, r: 0 }, tile: null }] } },
      { by: "Pat", send: { t: "sync" } },
      { by: "Sam", act: { type: "say", as: "wizard", text: "What was that?" } },
    ],
  }, {
    hide: (w) => {
      const c = w.state.entities.foe = structuredClone(w.state.entities.wizard);
      delete c.owner; delete c.reactions;
      Object.assign(c, { id: "foe", name: "Foe", side: "foe", kind: "npc", pos: { q: 2, r: 1, z: 0 }, reactionUsed: false, slots: { 1: 4 }, slotsMax: { 1: 4 }, hidden: true });
      if (!c.spells.includes("feather-fall")) c.spells.push("feather-fall");
      c.reactions = { "feather-fall": "always" };
    },
    plain: (w) => burn(w, { q: 2, r: 1 }),
  });
  assert.equal(hidden.w.state.entities.foe.slots[1], 4, "the hidden caster spent nothing");
  const f = byName(hidden.w, "Faller");
  assert.ok(f.hp < f.maxHp, "the visible faller was hurt, as on a bare cell");
});
test("feather fall: a hidden caster may react for its hidden ally, and the players are sent the same as with neither there", () => {
  const { hidden } = fallTwin(true);
  assert.equal(byName(hidden.w, "Ghost").pos.z, -30);
});

// ---- Knock (#786 wave 4 part 6): a spell aimed at a map object. An undiscovered secret door is refused in the same words as an object that is not there ----
const KNOCK = (seed = 5) => ({
  players: ["Pat"],
  seed,
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -8, 4], ["rogue", -8, 5], ["cleric", -8, 6], ["wizard", 0, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", slots: { 1: 4, 2: 3 }, slotsMax: { 1: 4, 2: 3 } });
    s.entities.wizard.spells.push("knock");
    s.map.objects.push({ id: "c1", def: "door-iron", level: "ground", at: { q: 2, r: 1 }, edge: 0, state: "locked", key: "iron-key" });
  },
  steps: [
    { by: "Pat", act: { type: "cast", actor: "wizard", spell: "knock", slot: 2, object: "sd" }, allowError: true },      // the secret door, or nothing: refused the same words, and nothing spent
    { by: "Pat", act: { type: "cast", actor: "wizard", spell: "knock", slot: 2, object: "c1" } },                         // the locked iron door: unlocked
    { by: "Pat", act: { type: "say", as: "wizard", text: "Open." } },
  ],
});
test("knock: a player naming an undiscovered secret door is refused in the same words as for an object that is not there, and the players are sent the same", () => {
  const { plain, hidden } = twin(KNOCK(), {
    hide: (w) => { w.state.map.objects.push({ id: "sd", def: "secret-door", level: "ground", at: { q: 3, r: 0 }, edge: 0, state: "secret" }); },
    plain: (w) => { w.state.map.walls.push({ id: "w0", level: "ground", kind: "wall", a: [17.5, -1.4433756729740645], b: [17.5, 1.4433756729740645] }); },       // a secret door looks like the wall it stands in
  });
  const refused = (world) => world.raw.Pat.filter((m) => m.t === "error").map((m) => m.error);
  assert.deepEqual(refused(hidden), refused(plain));
  assert.match(refused(hidden)[0], /No such object/);
  assert.equal(hidden.w.state.map.objects.find((o) => o.id === "sd").state, "secret", "the secret door stays undiscovered");
  assert.equal(hidden.w.state.map.objects.find((o) => o.id === "c1").state, "closed", "the known locked door was unlocked, as in the other world");
  assert.equal(hidden.w.state.entities.wizard.slots[2], 2, "the refused cast spent nothing: only the second was paid for");
});

// ---- Stone Shape (#817, wave 4 part 9): a cut through a wall. An undiscovered secret door on the cut stretch stands as the wall it passes for, and is cut away with it ----
const STONE = (seed = 5) => ({
  players: ["Pat"],
  seed,
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -8, 4], ["rogue", -8, 5], ["cleric", -8, 6], ["wizard", 3, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", slots: { 1: 4, 4: 3 }, slotsMax: { 1: 4, 4: 3 } });
    s.entities.wizard.spells.push("stone-shape");
  },
  steps: [
    { by: "Pat", act: { type: "cast", actor: "wizard", spell: "stone-shape", slot: 4, choice: "passage", wall: { level: "ground", x: 17.5, y: 30 } }, allowError: true },     // no wall there: refused
    { by: "Pat", act: { type: "cast", actor: "wizard", spell: "stone-shape", slot: 4, choice: "passage", wall: { level: "ground", x: 17.5, y: 0 } } },                        // the secret door, or the wall: cut
    { by: "Pat", act: { type: "say", as: "wizard", text: "Done." } },
  ],
});
test("stone shape: a secret door on the cut stretch is cut away with the wall, and the players are sent the same as for a plain wall", () => {
  const { plain, hidden } = twin(STONE(), {
    hide: (w) => { w.state.map.objects.push({ id: "sd", def: "secret-door", level: "ground", at: { q: 3, r: 0 }, edge: 0, state: "secret" }); },
    plain: (w) => { w.state.map.walls.push({ id: "w0", level: "ground", kind: "wall", a: [17.5, -1.4433756729740645], b: [17.5, 1.4433756729740645] }); },
  });
  assert.equal(hidden.w.state.map.objects.some((o) => o.id === "sd"), false, "the door went with the cut");
  assert.equal(plain.w.state.map.walls.length, 0);
  assert.equal(hidden.w.state.entities.wizard.slots[4], 2, "the refused cast spent nothing");
});

// Stone Shape, review of #820: a wall the players are not sent is refused as no wall, even when it lies within a foot of the aimed point; and a refusal from the map edit names no hidden creature.
const SEG_ = [[17.5, -1.4433756729740645], [17.5, 1.4433756729740645]];
const unexploredEast = (w) => { const keys = Object.keys(w.state.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= 4); w.state.map.regions.push({ id: "r1", name: "Hid", level: "ground", hexes: keys, revealed: false }); };
const stoneTwin = (casts, setup, sides) => twinRun({ ...STONE(), setup(w) { STONE().setup(w); setup?.(w); },
  steps: [...casts.map((c) => ({ by: "Pat", act: { type: "cast", actor: "wizard", spell: "stone-shape", slot: 4, choice: "passage", wall: { level: "ground", ...c } }, allowError: true })), { by: "Pat", act: { type: "say", as: "wizard", text: "Done." } }] }, sides);
const noDiffs = (r) => { if (r.diffs.length) assert.fail(describe(r.diffs)); };
for (const kind of ["wall", "window"]) test(`stone shape: an unsent ${kind} just beyond the aimed point is refused as no wall`, () => {
  const r = stoneTwin([{ x: 17.8, y: 0 }], unexploredEast, { hide: (w) => { w.state.map.walls.push({ id: "h", level: "ground", kind, a: [18.6, -1], b: [18.6, 1] }); }, plain: () => {} });
  noDiffs(r);
  assert.equal(r.hidden.w.state.map.walls.length, 1, "nothing was cut");
});
test("stone shape: a refusal from the cut names no hidden creature", () => {
  const spawn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 8, r: 3 }, name: "Skulker", hidden: true }); };
  const r = stoneTwin([{ x: 17.5, y: 0 }], (w) => { w.state.map.walls.push({ id: "w0", level: "ground", kind: "wall", a: SEG_[0], b: SEG_[1] }); }, {
    hide: (w) => { spawn(w); delete w.state.map.levels[0].tiles["8,3"]; },
    plain: (w) => { spawn(w); delete w.state.entities[Object.values(w.state.entities).find((e) => e.name === "Skulker").id]; delete w.state.map.levels[0].tiles["8,3"]; } });
  noDiffs(r);
});

test("stone shape: a lever linked to the secret door that was cut loses the link; the cut is not refused (second review of #820)", () => {
  const lever = (links) => (w) => { w.state.map.objects.push({ id: "lv", def: "lever", level: "ground", at: { q: 2, r: 2 }, state: "up", ...(links ? { links } : {}) }); };
  const r = stoneTwin([{ x: 17.5, y: 0 }], null, {
    hide: (w) => { lever([{ object: "sd", when: "down", sets: "open" }])(w); w.state.map.objects.push({ id: "sd", def: "secret-door", level: "ground", at: { q: 3, r: 0 }, edge: 0, state: "secret" }); },
    plain: (w) => { lever(null)(w); w.state.map.walls.push({ id: "w0", level: "ground", kind: "wall", a: SEG_[0], b: SEG_[1] }); } });
  noDiffs(r);
  assert.equal(r.hidden.w.state.map.objects.some((o) => o.id === "sd"), false, "the door was cut away");
  assert.equal(r.hidden.w.state.map.objects.find((o) => o.id === "lv").links, undefined, "the lever's link to it went too");
});

// ---- leap (#813, wave 4 part 8): what a Long Jump passes over is not entered, so a hidden thing there is not found and does not stop it ----
const leapScene = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 12).map((h) => [H.col(h), { t: "grass" }]));
  w.must({ type: "loadMap", map: newMap({ id: "leap", name: "Leap", starts: [{ q: 0, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }] }) });
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
  s.entities.fighter.abil.str = 40;                              // 40 ft: eight hexes, a free run-up outside a fight
  w.putIn();                                                     // the hidden thing is in before the script starts
};
const LEAP = { by: "Pat", act: { type: "leap", actor: "fighter", to: { q: 7, r: 0 } } };
test("leap: a hidden creature on a hex the leap passes over: the players are sent what a bare cell sends them", () => {
  const { plain } = twin({ players: ["Pat"], setup: leapScene, steps: [LEAP, { by: "Pat", act: { type: "leap", actor: "fighter", to: { q: 0, r: 0 } } }] },
    { hide: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Lurker", hidden: true }); }, plain: burn });
  assert.ok(!plain.raw.Pat.some((m) => m.t === "error"), "and the leaps were not refused");
  assert.ok(JSON.stringify(plain.raw.Pat).includes("leaps"), "the script did leap");
});
test("leap: a hidden trap on a hex the leap passes over: the players are sent what a bare cell sends them (it is not set off, found or told)", () => {
  const { plain, hidden } = twin({ players: ["Pat"], setup: leapScene, steps: [LEAP, { by: "Pat", act: { type: "leap", actor: "fighter", to: { q: 0, r: 0 } } }] },
    { hide: (w) => { w.state.map.objects.push({ id: "trap1", def: "spiked-pit", level: "ground", at: { q: 3, r: 0 }, state: "hidden" }); }, plain: () => {} });
  assert.ok(!plain.raw.Pat.some((m) => m.t === "error"));
  assert.ok(!JSON.stringify(hidden.raw.Pat).includes("trap1") && !JSON.stringify(hidden.raw.Pat).includes("triggered"), "nothing of the trap reached the player");
  assert.ok(JSON.stringify(hidden.raw.dm).includes("trap1"), "the trap is there, for the DM");
});
test("leap: a hidden pit that is not found, as a creature's own pit: an undiscovered pit-trap on the line, same bytes", () => {
  twin({ players: ["Pat"], setup: leapScene, steps: [LEAP] },
    { hide: (w) => { w.state.map.objects.push({ id: "pit1", def: "pit-trap", level: "ground", at: { q: 4, r: 0 }, state: "hidden" }); }, plain: () => {} });
});

// ---- Meld into Stone (#824, wave 4 part 10): a creature merged with a wall is, to players who do not run it, exactly as if it were not there ----
// (a) A hostile creature (hidden by the DM from the start) melds into the wall beside the party; the other world has no creature. Before, while the party walks onto its
// space, Searches and casts an area spell over it, and when it leaves the stone unseen: every player is sent the same bytes in both worlds.
const MELD_WALL = [[17.5, -30], [17.5, 30]];
const meldScene = (w, { fight = false } = {}) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.walls.push({ id: "mw", level: "ground", kind: "wall", a: MELD_WALL[0], b: MELD_WALL[1] });
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["fighter", 1, 0], ["rogue", -8, 5], ["cleric", -8, 6], ["wizard", 3, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
  Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500, slots: { 1: 4, 3: 3 }, slotsMax: { 1: 4, 3: 3 } });
  s.entities.wizard.spells.push("fireball");
};
const MELDED_FOE_SEQ = 2;           // the ids a melded foe uses up in the world that has it (its creature and the spell's effect), spent in the other as well (DEBT T11)
const meldFoe = (w, { seen = false } = {}) => {
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 1 }, name: "Wallflower", hidden: true });
  const g = byName(w, "Wallflower");
  Object.assign(g, { hp: 500, maxHp: 500, slots: { 3: 2 }, slotsMax: { 3: 2 }, spells: ["meld-into-stone"], castAbil: "wis", prof: 2, abil: { ...g.abil, wis: 14 } });
  w.must({ type: "cast", actor: g.id, spell: "meld-into-stone", slot: 3, wall: { level: "ground", x: 17.5, y: 4 } });
  assert.ok(g.melded, "it is merged");
  if (seen) delete g.hidden;           // no one was sent anything while it was hidden: from here only its being merged keeps it from them
};
const meldTwin = (extra = {}) => ({
  players: ["Pat", "Sam"],
  seed: 7,
  setup: (w) => meldScene(w),
  steps: [
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 2, r: 1 } } },                                     // walks past
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 3, r: 1 } } },                                     // onto the space the creature stands in
    { by: "Pat", act: { type: "search", actor: "wizard" }, allowError: true },                                      // looks for it
    { by: "Pat", act: { type: "cast", actor: "wizard", spell: "fireball", slot: 3, hex: { q: 3, r: 1 } }, allowError: true },    // an area spell over its space
    { by: "Pat", act: { type: "say", as: "wizard", text: "Hm." } },
    (w) => { const g = byName(w, "Wallflower"); if (g) { const fx = w.state.effects.find((f) => f.source === g.id); w.must({ type: "endEffect", effect: fx.id }); } },     // it leaves the stone, unseen
    { by: "Pat", act: { type: "say", as: "wizard", text: "Nothing." } },
  ],
  ...extra,
});
const meldSides = { hide: (w) => meldFoe(w), plain: (w) => { w.state.seq += MELDED_FOE_SEQ; } };
test("meld into stone: a hidden foe merged with a wall beside the party, and none, are sent the same, as the party walks onto it, Searches, casts over it and it leaves", () => {
  twin(meldTwin(), meldSides);
});
// (b) The same, but the DM never hid the creature: it stands in plain view in the open and merges before anyone is sent anything, so it is the merging alone that keeps it from the players
// (no leaving: a creature that steps out in view is seen).
test("meld into stone: a foe the DM never hid, merged with a wall, is sent as no creature at all, through the same walk, Search and area spell", () => {
  const sc = meldTwin();
  sc.steps = sc.steps.filter((s) => typeof s !== "function");
  twin(sc, { hide: (w) => meldFoe(w, { seen: true }), plain: (w) => { w.state.seq += MELDED_FOE_SEQ; } });
});
// (c) The same under the table's sight rules: the party is sent only what it sees, and a creature merged with stone is seen by no one (partyView, `unknown`, `sees`).
for (const rule of ["los", "light"]) test(`meld into stone: under the ${rule} sight rule a foe in plain view, merged with a wall, is sent as no creature at all`, () => {
  const sc = meldTwin();
  sc.steps = sc.steps.filter((s) => typeof s !== "function");
  const setup = sc.setup;
  sc.setup = (w) => { setup(w); w.must({ type: "setting", key: "sight", value: rule }); };
  twin(sc, { hide: (w) => meldFoe(w, { seen: true }), plain: (w) => { w.state.seq += MELDED_FOE_SEQ; } });
});

// ---- Darkvision (#786 wave 5 part 1): Darkvision lent for 8 hours shows a creature in the dark out to 150 feet; the players are sent what the sight rules give a creature with Darkvision ----
const lurk = (w, at, name) => { const r = apply(w.state, { type: "spawn", monster: "goblin-warrior", at, name }, { role: "dm", userId: "dm" }); assert.ok(r.ok, r.error); Object.assign(byName(w, name), { hp: 500, maxHp: 500 }); };
const darkvisionSetup = (w) => {
  seeInvisibleSetup(w);
  const s = w.state;
  for (let q = -16; q <= 17; q++) s.map.levels[0].tiles[`${q},0`] = { t: "grass" };           // a row long enough for 150 feet
  w.must({ type: "mapEdit", ops: [{ op: "level", level: { id: "ground", light: "dark" } }] });
  w.must({ type: "place", actor: "wizard", to: { q: -14, r: 0 } });
  s.entities.wizard.spells.push("darkvision");
};
test("darkvision: before the spell a creature 140 feet off in the dark is sent to no player (a bare cell); after it the caster's player is sent it; a creature at 155 feet and one behind a wall are sent as a bare cell is", () => {
  const cast = (setup) => ({ players: ["Pat", "Sam"], setup: (w) => { darkvisionSetup(w); setup(w); }, steps: [{ by: "dm", act: { type: "advanceTime", minutes: 1 } }, { by: "Sam", act: { type: "cast", actor: "wizard", spell: "darkvision", target: "wizard", slot: 2 } }, { by: "dm", act: { type: "advanceTime", minutes: 1 } }, { by: "Pat", act: { type: "say", as: "fighter", text: "Anything there?" } }] });
  const before = { players: ["Pat", "Sam"], setup: darkvisionSetup, steps: [{ by: "dm", act: { type: "advanceTime", minutes: 1 } }, { by: "Pat", act: { type: "say", as: "fighter", text: "Anything there?" } }] };
  twin(before, { hide: (w) => lurk(w, { q: 14, r: 0 }, "Lurker"), plain: (w) => burn(w, { q: 13, r: 0 }) });
  const near = twinRun(cast(() => {}), { hide: (w) => lurk(w, { q: 14, r: 0 }, "Lurker"), plain: (w) => burn(w, { q: 13, r: 0 }) });
  assert.ok(near.diffs.length > 0, "the players are told the creature once the spell is cast");
  const sent = (r, who) => JSON.stringify(r.raw[who]).includes("Lurker");
  assert.ok(sent(near.hidden, "Sam") && !sent(near.plain, "Sam"), "the caster's player is sent the creature at 140 feet");
  const far = twin(cast(() => {}), { hide: (w) => lurk(w, { q: 17, r: 0 }, "Lurker"), plain: (w) => burn(w, { q: 16, r: 0 }) });
  assert.ok(!JSON.stringify(far.hidden.raw.Sam).includes("Lurker"), "155 feet: Sam is told of nothing");
  const walled = twin(cast((w) => { w.state.map.walls.push({ id: "wallD", level: "ground", a: [-70, 11], b: [70, 11], kind: "wall" }); w.must({ type: "place", actor: "wizard", to: { q: -2, r: 0 } }); }), { hide: (w) => lurk(w, { q: -2, r: 6 }, "Lurker"), plain: (w) => burn(w, { q: -2, r: 7 }) });
  assert.ok(!JSON.stringify(walled.hidden.raw.Sam).includes("Lurker"), "behind a wall: Sam is told of nothing");
});

// ---- Produce Flame (#786 wave 5 part 1): the flame the caster carries lights 40 feet round it, and no more ----
test("produce flame: a creature in the dark just past the flame's 40 feet is sent as a bare cell is; one inside it is sent to the caster's player after the cast", () => {
  const cast = { players: ["Pat", "Sam"], setup: (w) => { darkvisionSetup(w); w.state.entities.wizard.spells.push("produce-flame"); w.must({ type: "place", actor: "wizard", to: { q: -2, r: 0 } }); }, steps: [{ by: "dm", act: { type: "advanceTime", minutes: 1 } }, { by: "Sam", act: { type: "cast", actor: "wizard", spell: "produce-flame" } }, { by: "dm", act: { type: "advanceTime", minutes: 1 } }, { by: "Pat", act: { type: "say", as: "fighter", text: "Anything there?" } }] };
  const sent = (r, who) => JSON.stringify(r.raw[who]).includes("Lurker");
  const outside = twin(cast, { hide: (w) => lurk(w, { q: 7, r: 0 }, "Lurker"), plain: (w) => burn(w, { q: 8, r: 0 }) });      // 45 feet
  assert.ok(!sent(outside.hidden, "Sam"), "45 feet: Sam is told of nothing");
  const inside = twinRun(cast, { hide: (w) => lurk(w, { q: 4, r: 0 }, "Lurker"), plain: (w) => burn(w, { q: 5, r: 0 }) });     // 30 feet
  assert.ok(inside.diffs.length > 0 && sent(inside.hidden, "Sam") && !sent(inside.plain, "Sam"), "30 feet: the flame shows it");
});

// ---- A light carried by a creature the DM keeps hidden (review of #830, F1): it lights nothing the players are sent ----
test("a DM-hidden foe carrying a light lights nothing the players are sent (sight rule 'light', a dark level)", () => {
  const byN = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
  const setup = (w) => {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (let q = -16; q <= 17; q++) for (let r = -3; r <= 3; r++) s.map.levels[0].tiles[`${q},${r}`] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    w.must({ type: "setting", key: "sight", value: "light" });
    w.must({ type: "mapEdit", ops: [{ op: "level", level: { id: "ground", light: "dark" } }] });
    for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -2, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
    Object.assign(s.entities.wizard, { owner: w.ids.Sam, ownerName: "Sam" });
  };
  const r = twinRun({ players: ["Pat", "Sam"], setup, steps: [{ by: "dm", act: { type: "advanceTime", minutes: 1 } }, { by: "Pat", act: { type: "say", as: "fighter", text: "Anything?" } }] }, {
    hide: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 8, r: 0 }, name: "Lurker", hidden: true }); Object.assign(byN(w, "Lurker"), { light: { bright: 20, dim: 20 } }); },
    plain: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 9, r: 0 }, name: "Burnt", hidden: true }); delete w.state.entities[byN(w, "Burnt").id]; },
  });
  if (r.diffs.length) assert.fail(describe(r.diffs));
});

// ---- Daylight (#786 wave 5 part 2): a lit sphere is cast where everyone sees it, and the light shows a DM-hidden creature in it to nobody ----
// What the rule shows: the sphere lights the cells (the players are sent the lit area either way); a creature the DM keeps hidden is withheld from the view whether it stands in the light or not.
const daylightSetup = (w) => {
  darkvisionSetup(w);
  const s = w.state;
  w.must({ type: "place", actor: "wizard", to: { q: -2, r: 0 } });
  Object.assign(s.entities.wizard, { slots: { 3: 3 }, slotsMax: { 3: 3 } });
  s.entities.wizard.spells.push("daylight");
};
test("daylight: a DM-hidden creature standing in the lit sphere (or just past its Dim Light) is sent to no player: the worlds with and without it are the same", () => {
  const script = { players: ["Pat", "Sam"], setup: daylightSetup, steps: [{ by: "dm", act: { type: "advanceTime", minutes: 1 } }, { by: "Sam", act: { type: "cast", actor: "wizard", spell: "daylight", hex: { q: 4, r: 0 }, slot: 3 } }, { by: "dm", act: { type: "advanceTime", minutes: 1 } }, { by: "Pat", act: { type: "say", as: "fighter", text: "Anything there?" } }] };
  const sit = (w, at) => { w.must({ type: "spawn", monster: "goblin-warrior", at, name: "Lurker", hidden: true }); Object.assign(byName(w, "Lurker"), { hp: 500, maxHp: 500 }); };
  for (const q of [8, 4 + 12, 4 + 13]) {
    const r = twin(script, { hide: (w) => sit(w, { q, r: 0 }), plain: (w) => burn(w, { q: q - 1, r: 0 }) });
    for (const who of ["Pat", "Sam"]) assert.ok(!JSON.stringify(r.hidden.raw[who]).includes("Lurker"), `${who} is told of nothing (q ${q})`);
  }
});

// ---- Enlarge/Reduce (#786 wave 5 part 2): growth is judged on what the caster's side knows, so a DM-hidden creature in the new space neither stops it nor is told of ----
test("enlarge: a Large fighter growing into the spaces of hidden creatures (all six neighbours) is sent the same as with a bare cell: the growth is not refused or shoved", () => {
  const ring = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]];
  const setup = (w) => {
    seeInvisibleSetup(w);
    const s = w.state;
    w.must({ type: "place", actor: "fighter", to: { q: 0, r: 0 } });
    w.must({ type: "place", actor: "wizard", to: { q: -3, r: 0 } });
    Object.assign(s.entities.wizard, { slots: { 2: 3 }, slotsMax: { 2: 3 } });
    s.entities.wizard.spells.push("enlarge-reduce");
  };
  const script = { players: ["Pat", "Sam"], setup, steps: [{ by: "dm", act: { type: "advanceTime", minutes: 1 } }, { by: "Sam", act: { type: "cast", actor: "wizard", spell: "enlarge-reduce", target: "fighter", choice: "enlarge", slot: 2 } }, { by: "dm", act: { type: "advanceTime", minutes: 1 } }, { by: "Pat", act: { type: "say", as: "fighter", text: "Bigger." } }] };
  const sit = (w) => ring.forEach(([dq, dr], i) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: dq, r: dr }, name: `Lurker${i}`, hidden: true }); });
  const r = twin(script, { hide: sit, plain: (w) => ring.forEach(([dq, dr]) => burn(w, { q: dq + 8, r: dr - 6 })) });
  for (const who of ["Pat", "Sam"]) assert.ok(!JSON.stringify(r.hidden.raw[who]).includes("Lurker"), `${who} is told of nothing`);
  assert.ok(JSON.stringify(r.hidden.raw.Pat).includes('"size":"large"'), "it grew (the players are sent the new size)");
});

// ---- review of #832: a non-party caster, and a DM-hidden Daylight caster ----
const wait1 = [{ by: "dm", act: { type: "advanceTime", minutes: 1 } }, { by: "Pat", act: { type: "say", as: "fighter", text: "Anything?" } }];
test("enlarge: a visible foe enlarging itself next to hidden creatures is sent the same as with bare cells (room is judged on what the players know)", () => {
  const ring = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]];
  const setup = (w) => { seeInvisibleSetup(w); w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 0 }, name: "Shaman" }); Object.assign(byName(w, "Shaman"), { size: "medium", hp: 500, maxHp: 500, spells: ["enlarge-reduce"], slots: { 2: 3 }, slotsMax: { 2: 3 } }); };
  const script = { players: ["Pat", "Sam"], setup, steps: [{ by: "dm", act: (w) => ({ type: "cast", actor: byName(w, "Shaman").id, spell: "enlarge-reduce", target: byName(w, "Shaman").id, choice: "enlarge", slot: 2 }) }, ...wait1] };
  twin(script, { hide: (w) => ring.forEach(([dq, dr], i) => w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 4 + dq, r: dr }, name: `Lurker${i}`, hidden: true })), plain: (w) => ring.forEach(([dq, dr]) => burn(w, { q: 12 + dq, r: dr - 6 })) });
});
test("daylight: a DM-hidden caster's sphere lights nothing the players are sent (the cast is not public either)", () => {
  const script = { players: ["Pat", "Sam"], setup: darkvisionSetup, steps: wait1 };
  twin(script, {
    hide: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 10, r: 0 }, name: "Mage", hidden: true }); Object.assign(byName(w, "Mage"), { hp: 500, maxHp: 500, spells: ["daylight"], slots: { 3: 3 }, slotsMax: { 3: 3 } }); w.must({ type: "cast", actor: byName(w, "Mage").id, spell: "daylight", hex: { q: 8, r: 0 }, slot: 3 }); },
    plain: (w) => burn(w, { q: 10, r: 0 }),
  });
});

// ---- Conjure Animals and Magic Circle (#786 wave 5 part 3, issue #833) ----
// The pack and the circle are public (their cast shows the cells), but nothing about a DM-hidden creature may reach a player: not a save, an event, a refusal, a stop or a count.
const w5p3Field = (w, { fey = false } = {}) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (let q = -16; q <= 24; q++) for (let r = -8; r <= 8; r++) s.map.levels[0].tiles[`${q},${r}`] = { t: "grass" };
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["fighter", fey ? 14 : -8, 0], ["rogue", -8, 1], ["wizard", -8, 2], ["cleric", 0, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.cleric.spells, "conjure-animals", "magic-circle"], slots: { ...s.entities.cleric.slots, 3: 3 }, slotsMax: { ...s.entities.cleric.slotsMax, 3: 3 } });
  Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
  if (fey) s.entities.fighter.type = "fey";
};
const packScript = (steps) => ({
  players: ["Pat"],
  setup(w) { w5p3Field(w); w.putIn(); w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 }); turnOf(w, "cleric"); },
  steps,
});
const ghost = (q, r) => ({ hide: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q, r }, name: "Ghost", hidden: true }); }, plain: (w) => { burn(w, { q, r }); } });
test("conjure animals: a cast on a space a hidden creature stands in, and the pack moved onto another hidden creature's space and over a third, is accepted and sent the same as over bare cells", () => {
  twin(packScript([
    { by: "Pat", act: { type: "cast", actor: "cleric", spell: "conjure-animals", slot: 3, hex: { q: 4, r: 0 } } },
    { by: "Pat", act: { type: "move", actor: "cleric", to: { q: -1, r: 0 } } },
    { by: "Pat", act: { type: "moveZone", actor: "cleric", to: { q: 8, r: 0 } } },
    { by: "Pat", act: { type: "say", as: "fighter", text: "Anything?" } },
  ]), {
    hide: (w) => { for (const [q, r, n] of [[5, 0, "GhostA"], [8, 0, "GhostB"], [11, 0, "GhostC"]]) w.must({ type: "spawn", monster: "goblin-warrior", at: { q, r }, name: n, hidden: true }); },
    plain: (w) => { for (const [q, r] of [[5, 0], [8, 0], [11, 0]]) burn(w, { q, r }); },
  });
});
test("conjure animals: a hidden creature the pack's zone reaches, by the pack moving to it and by it walking in, is made to save nothing and sent no player", () => {
  const r = twin(packScript([
    { by: "Pat", act: { type: "cast", actor: "cleric", spell: "conjure-animals", slot: 3, hex: { q: 4, r: 0 } } },
    { by: "Pat", act: { type: "move", actor: "cleric", to: { q: -1, r: 0 } } },
    { by: "Pat", act: { type: "moveZone", actor: "cleric", to: { q: 9, r: 0 } } },
    { by: "dm", act: (w) => ({ type: "move", actor: byName(w, "Ghost")?.id ?? "nobody", to: { q: 12, r: 1 } }), allowError: true },
    { by: "Pat", act: { type: "check", actor: "fighter", skill: "athletics" } },
    { by: "Pat", act: { type: "say", as: "fighter", text: "Anything?" } },
  ]), ghost(11, 0));
  assert.ok(!JSON.stringify(r.hidden.raw.Pat).includes("Ghost"));
});
const circleScript = (steps, { fey = false } = {}) => ({
  players: ["Pat"],
  setup(w) { w5p3Field(w, { fey }); w.must({ type: "place", actor: "cleric", to: { q: 6, r: 0 } }); w.putIn(); },
  steps: [{ by: "Pat", act: { type: "cast", actor: "cleric", spell: "magic-circle", slot: 3, hex: { q: 8, r: 0 }, choice: ["fey"] } }, ...steps],
});
test("magic circle: a DM-hidden creature of a chosen type that tries to walk in, and one that walks up to the edge, is sent no player and changes nothing they see", () => {
  const r = twin(circleScript([
    { by: "dm", act: (w) => ({ type: "move", actor: byName(w, "Ghost")?.id ?? "nobody", to: { q: 8, r: 0 } }), allowError: true },
    { by: "dm", act: (w) => ({ type: "move", actor: byName(w, "Ghost")?.id ?? "nobody", to: { q: 11, r: 0 } }), allowError: true },
    { by: "Pat", act: { type: "say", as: "fighter", text: "Anything?" } },
  ]), ghost(14, 3));
  assert.ok(!JSON.stringify(r.hidden.raw.Pat).includes("Ghost"));
});
test("magic circle: a party creature of a chosen type that tries to walk into a hidden creature's space inside the circle, or ends its move beside the circle, is refused and sent the same as over a bare cell", () => {
  const r = twin(circleScript([
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 8, r: 0 } }, allowError: true },
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 9, r: 0 } }, allowError: true },
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 11, r: 0 } }, allowError: true },
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 11, r: 1 } }, allowError: true },
  ], { fey: true }), ghost(8, 0));
  assert.ok(!JSON.stringify(r.hidden.raw.Pat).includes("Ghost"));
  assert.ok(JSON.stringify(r.hidden.raw.Pat).includes("keeps"), "the party's creature was refused by the circle");
});

// ---- review of #837: a circle cast by a DM-hidden creature binds nothing the players are sent (attack Disadvantage, Charmed/Frightened refusal) ----
const hiddenCircle = (w) => {
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Ghost", hidden: true });
  Object.assign(byName(w, "Ghost"), { hp: 500, maxHp: 500, spells: ["magic-circle"], slots: { 3: 3 }, slotsMax: { 3: 3 } });
  w.must({ type: "cast", actor: byName(w, "Ghost").id, spell: "magic-circle", hex: { q: 8, r: 0 }, slot: 3, choice: ["fey"] });
};
// The plain world spends the same ids (creature and effect counters are shared, DEBT T11) and then drops both the caster and its circle.
const burnCircle = (w) => { hiddenCircle(w); delete w.state.entities[byName(w, "Ghost").id]; w.state.effects = w.state.effects.filter((fx) => !fx.zone?.ward); };
const seenInCircle = (w, monster = "goblin-warrior") => { w.must({ type: "spawn", monster, at: { q: 10, r: 0 }, name: "Seen" }); Object.assign(byName(w, "Seen"), { hp: 500, maxHp: 500 }); };
test("magic circle: a party creature of a chosen type attacking a target inside a hidden caster's circle (a fight started with the caster outside) rolls as it would with no circle", () => {
  const script = {
    players: ["Pat"],
    setup(w) { w5p3Field(w, { fey: true }); w.must({ type: "place", actor: "fighter", to: { q: 11, r: 0 } }); seenInCircle(w); w.putIn(); },
    steps: [
      { by: "dm", act: { type: "startEncounter", center: { q: 11, r: 0 }, radius: 3 } },
      { by: "Pat", act: (w) => { turnOf(w, "fighter"); return { type: "attack", actor: "fighter", attack: "longsword", target: byName(w, "Seen").id }; } },
    ],
  };
  const r = twin(script, { hide: hiddenCircle, plain: burnCircle });
  assert.ok(!JSON.stringify(r.hidden.raw.Pat).includes("Ghost"));
});
test("magic circle: a party creature of a chosen type giving Charmed to a target inside a hidden caster's circle is sent the same as with no circle (no refusal note)", () => {
  const script = {
    players: ["Pat"],
    setup(w) { w5p3Field(w, { fey: true }); w.must({ type: "place", actor: "wizard", to: { q: 13, r: 0 } }); seenInCircle(w, "bandit"); byName(w, "Seen").abil.wis = 1; Object.assign(w.state.entities.wizard, { type: "fey", spells: [...w.state.entities.wizard.spells, "charm-person"], slots: { 1: 3 }, slotsMax: { 1: 3 } }); w.putIn(); },
    steps: [{ by: "dm", act: { type: "startEncounter", center: { q: 11, r: 0 }, radius: 4 } }, { by: "dm", act: (w) => { turnOf(w, "wizard"); return { type: "cast", actor: "wizard", spell: "charm-person", target: byName(w, "Seen").id, slot: 1 }; } }],
  };
  const r = twin(script, { hide: hiddenCircle, plain: burnCircle });
  assert.ok(!JSON.stringify(r.hidden.raw.Pat).includes("Ghost"));
  assert.ok(!JSON.stringify(r.hidden.raw.Pat).includes("keeps"), "no refusal told");
});

// ---- Hallow (#918): a barrier-only ward of a DM-hidden caster binds nothing the players are sent (the walk, the teleportation) ----
const hiddenHallow = (w) => {
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Ghost", hidden: true });
  Object.assign(byName(w, "Ghost"), { hp: 500, maxHp: 500, spells: ["hallow"], slots: { 5: 2 }, slotsMax: { 5: 2 } });
  w.must({ type: "cast", actor: byName(w, "Ghost").id, spell: "hallow", hex: { q: 7, r: 0 }, slot: 5, choice: ["fey", "aberration"] });
};
const burnHallow = (w) => { hiddenHallow(w); delete w.state.entities[byName(w, "Ghost").id]; w.state.effects = w.state.effects.filter((fx) => !fx.zone?.ward); };
test("hallow: a party creature of a chosen type walking, then teleporting, into a hidden caster's ward is sent the same as with no ward (no refusal, no stop note)", () => {
  const r = twin({
    players: ["Pat"],
    setup(w) {
      w5p3Field(w, { fey: true });
      Object.assign(w.state.entities.fighter, { spells: ["misty-step"], slots: { 2: 3 }, slotsMax: { 2: 3 } });
      w.must({ type: "place", actor: "fighter", to: { q: 22, r: 0 } });
      w.putIn();
    },
    steps: [
      { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 17, r: 0 } }, allowError: true },
      { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 12, r: 0 } }, allowError: true },
      { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 17, r: 0 } }, allowError: true },
      { by: "Pat", act: { type: "cast", actor: "fighter", spell: "misty-step", hex: { q: 14, r: 0 } }, allowError: true },
      { by: "Pat", act: { type: "say", as: "fighter", text: "Anything?" } },
    ],
  }, { hide: hiddenHallow, plain: burnHallow });
  assert.ok(!JSON.stringify(r.hidden.raw.Pat).includes("Ghost"));
  assert.ok(!JSON.stringify(r.hidden.raw.Pat).includes("keeps"), "no refusal told");
});

// ---- Lasting zones (#842): what players are sent of a zone, and what they are not ----
// A zone is put in through the rules, as a cast leaves it (rules zones.js: area, on, follows or hexes and origin, spare, steps, src, last), because a creature the DM
// has hidden cannot cast in a fight, and one that casts is told of. The players are kept clear of every zone: a creature that walked into one would be hurt by it, and
// that is a real difference between the worlds.
const zoneWorld = (w, fighterAt = { q: -4, r: 0 }) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["fighter", fighterAt.q, fighterAt.r], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
};
const STEPS = [{ save: "dex", dc: 14, half: true, onFail: [{ damage: "3d8", type: "radiant" }] }];
// A zone of `who` as a cast makes it. `shape` is what differs: `follows`, or `hexes` and `origin`, with `area`.
const zoneFor = (w, who, spell, name, shape, more = {}) => {
  const fx = startEffect(w.state, { name, spell, source: who.id, conc: true, duration: "1 minute", level: 2 });
  fx.zone = { on: ["enter", "turnEnd"], spare: [], steps: structuredClone(STEPS), src: { name, dc: 14, range: 60 }, last: {}, ...shape, ...more };
  return fx;
};
const cellsAround = (at, n) => H.range(at, n).map(H.col);
const hideOne = (w, at, name = "Ghost", monster = "goblin-warrior") => { w.must({ type: "spawn", monster, at, name, hidden: true }); const g = byName(w, name); Object.assign(g, { hp: 500, maxHp: 500 }); return g; };
const walk = (name, ...to) => to.map((t) => (w) => { const o = byName(w, name) ?? (name === "Ghost" ? byName(w, "Other") : null); if (!o) return; w.must({ type: "move", actor: o.id, to: t }); });

test("zones: Spirit Guardians round a hidden caster that walks about is sent the same as with no caster there, and its cells follow nothing", () => {
  twin({
    players: ["Pat"],
    setup: (w) => zoneWorld(w),
    steps: [
      ...walk("Ghost", { q: 5, r: 1 }, { q: 4, r: 3 }, { q: 6, r: -2 }),
      { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -5, r: 1 } } },
      ...walk("Ghost", { q: 3, r: 4 }),
    ],
  }, {
    hide: (w) => { const g = hideOne(w, { q: 5, r: 0 }); zoneFor(w, g, "spirit-guardians", "Spirit Guardians", { area: { shape: "emanation", size: 15 }, follows: g.id }); },
    plain: (w) => { burn(w, { q: 5, r: 0 }); w.state.seq++; },
  });
});

test("zones: a zone whose `spare` names a creature the DM has hidden is sent the same as one that names nobody", () => {
  twin({
    players: ["Pat"],
    setup(w) {
      zoneWorld(w);
      w.putIn();
      Object.assign(w.state.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat", spells: [...w.state.entities.cleric.spells, "spirit-guardians"], slots: { ...w.state.entities.cleric.slots, 3: 2 }, slotsMax: { ...w.state.entities.cleric.slotsMax, 3: 2 } });
      w.must({ type: "place", actor: "cleric", to: { q: -6, r: 0 } });
      w.must({ type: "startEncounter", center: { q: -6, r: 0 }, radius: 1 });
      turnOf(w, "cleric");
    },
    steps: [
      // The DM casts for the cleric: a player's own cast that names a creature they cannot see is refused (`No such creature.`), the same whether or not it is there.
      { by: "dm", act: (w) => ({ type: "cast", actor: "cleric", spell: "spirit-guardians", slot: 3, choice: "radiant", spare: w.variant === "hidden" ? ["fighter", byName(w, "Ghost").id] : ["fighter"] }) },
      { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
    ],
  }, {
    hide: (w) => { hideOne(w, { q: 5, r: 0 }); },
    plain: (w) => { hideOne(w, { q: 5, r: 0 }); },
  });
});

test("zones: a zone in a region the party has not explored is sent to no player, the same as with no zone there", () => {
  const vault = (w) => {
    const s = w.state, tiles = s.map.levels[0].tiles;
    s.map.regions = [{ id: "hall", name: "The hall", level: s.map.levels[0].id, hexes: Object.keys(tiles).filter((k) => H.parse(k).q < 4), revealed: true }, { id: "vault", name: "The vault", level: s.map.levels[0].id, hexes: Object.keys(tiles).filter((k) => H.parse(k).q >= 4) }];
  };
  twin({
    players: ["Pat"],
    setup(w) { zoneWorld(w); vault(w); },
    steps: [{ by: "Pat", act: { type: "move", actor: "fighter", to: { q: -5, r: 1 } } }, ...walk("Ghost", { q: 9, r: 2 })],
  }, {
    hide: (w) => { const g = hideOne(w, { q: 8, r: 0 }); zoneFor(w, g, "moonbeam", "Moonbeam", { area: { shape: "cylinder", size: 5, height: 40 }, hexes: cellsAround({ q: 8, r: 3 }, 1), origin: { q: 8, r: 3, z: 0 } }); },
    plain: (w) => { burn(w, { q: 8, r: 0 }); w.state.seq++; },
  });
});

test("zones: a Moonbeam cast by a hidden caster is sent the same whichever hidden caster it was (the zone is in both worlds; only the caster differs)", () => {
  const moonbeam = (w, g) => zoneFor(w, g, "moonbeam", "Moonbeam", { area: { shape: "cylinder", size: 5, height: 40 }, hexes: cellsAround({ q: 3, r: 1 }, 1), origin: { q: 3, r: 1, z: 0 } });
  const r = twin({
    players: ["Pat"],
    setup: (w) => zoneWorld(w),
    steps: [{ by: "Pat", act: { type: "move", actor: "fighter", to: { q: -5, r: 1 } } }, ...walk("Ghost", { q: 7, r: 0 })],
  }, {
    hide: (w) => { moonbeam(w, hideOne(w, { q: 6, r: 0 })); },
    plain: (w) => { burn(w, { q: 9, r: -4 }); moonbeam(w, hideOne(w, { q: 5, r: 3 }, "Other", "owl")); },      // the other caster has another id, and the effect another number
  });
  const text = JSON.stringify(r.hidden.raw.Pat);
  assert.ok(text.includes('"Moonbeam"') && text.includes('"zone"'), "the zone itself is sent, in both worlds");
  for (const k of ["Ghost", "Other", "\"owl\""]) assert.ok(!text.includes(k), `and nothing of whose it is: ${k} at ${text.indexOf(k)}: ${text.slice(Math.max(0, text.indexOf(k) - 80), text.indexOf(k) + 60)}`);
});

// ---- A zone on a floor the party does not see (#1306, DEBT T162 (3)): its cells are judged on the zone's own level, not by column ----
// The map has a loft over the whole ground floor. The party stands on the ground under los, so every ground cell near it is in view and no loft cell is. A hidden caster's Moonbeam is on the loft over cells the party sees below:
// it is sent to no player (the plain world has no zone there), and one laid on the floor they see is sent in both worlds alike.
const loftWorld = (w) => {
  zoneWorld(w);
  const s = w.state, l0 = s.map.levels[0];
  s.map.levels.push({ id: "loft", name: "Loft", z: 10, tiles: structuredClone(l0.tiles) });
  w.must({ type: "setting", key: "sight", value: "los" });
};
const loftBeam = (w, g, z) => zoneFor(w, g, "moonbeam", "Moonbeam", { area: { shape: "cylinder", size: 5, height: 40 }, hexes: cellsAround({ q: -3, r: 0 }, 1), origin: { q: -3, r: 0, z } });
test("zones: a hidden caster's Moonbeam on the loft over cells the party sees below is sent to no player, the same as with no zone there", () => {
  const r = twin({
    players: ["Pat"],
    setup: loftWorld,
    steps: [{ by: "Pat", act: { type: "move", actor: "fighter", to: { q: -5, r: 1 } } }, ...walk("Ghost", { q: 7, r: 0 })],
  }, {
    hide: (w) => { loftBeam(w, hideOne(w, { q: 6, r: 0 }), 10); },
    plain: (w) => { burn(w, { q: 6, r: 0 }); w.state.seq++; /* the hidden world's zone takes an effect id from the shared counter */ },
  });
  assert.ok(r.hidden.w.state.effects.some((x) => x.spell === "moonbeam" && x.zone.origin.z === 10), "the hidden case happened: the zone is on the loft");
  assert.ok(!JSON.stringify(r.hidden.raw.Pat).includes('"Moonbeam"'), "and no player was told of it");
});
test("zones: the same Moonbeam on the floor the party sees is sent, whoever cast it", () => {
  const r = twin({
    players: ["Pat"],
    setup: loftWorld,
    steps: [{ by: "Pat", act: { type: "move", actor: "fighter", to: { q: -5, r: 1 } } }, ...walk("Ghost", { q: 7, r: 0 })],
  }, {
    hide: (w) => { loftBeam(w, hideOne(w, { q: 6, r: 0 }), 0); },
    plain: (w) => { burn(w, { q: 9, r: -4 }); loftBeam(w, hideOne(w, { q: 5, r: 3 }, "Other", "owl"), 0); },
  });
  assert.ok(JSON.stringify(r.hidden.raw.Pat).includes('"Moonbeam"'), "the zone on their floor is sent");
});

// A real Moonbeam (#1289: it now sheds Dim Light, `zone.light`) cast by a caster the party does not know of, under the light rule in the dark: the light is physical, so it lights the same cells whoever cast it. The caster is alive, dead (its Concentration ends the spell) or gone from play;
// the other world has another hidden caster (other name, id, place) do the same, and both are sent the same bytes.
for (const state of ["alive", "dead", "gone"]) {
  test(`zones: a Moonbeam cast by a hidden caster that is ${state} lights the same cells and names nobody (under the light rule, in the dark)`, () => {
    const make = (name, at, monster) => (w) => { const g = hideOne(w, at, name, monster); Object.assign(g, { spells: ["moonbeam"], slots: { 2: 3 }, slotsMax: { 2: 3 } }); };
    const r = twin({
      players: ["Pat"],
      setup(w) {
        zoneWorld(w, { q: 4, r: 0 });
        w.must({ type: "setting", key: "sight", value: "light" }); w.state.map.levels[0].light = "dark";
        w.putIn();
        const g = byName(w, "Ghost") ?? byName(w, "Other");
        w.must({ type: "startEncounter", center: { q: 3, r: 0 }, radius: 10 });
        turnOf(w, g.id);
        w.must({ type: "cast", actor: g.id, spell: "moonbeam", slot: 2, hex: { q: 3, r: 1 } });
        assert.ok(w.state.effects.some((fx) => fx.spell === "moonbeam" && fx.source === g.id), "the Moonbeam was cast");
        if (state === "dead") w.must({ type: "harm", actor: g.id, amount: 900 });
        if (state === "gone") delete w.state.entities[g.id];
      },
      steps: [{ by: "dm", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true }, { by: "dm", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true }, { by: "dm", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true }],
    }, {
      hide: make("Ghost", { q: 6, r: 0 }),
      plain: make("Other", { q: 7, r: 1 }, "owl"),
    });
    const text = JSON.stringify(r.hidden.raw.Pat);
    for (const k of ["Ghost", "Other", "\"owl\""]) assert.ok(!text.includes(k), `nothing of whose it is: ${k}`);
    if (state !== "dead") assert.ok(r.hidden.w.state.effects.find((x) => x.spell === "moonbeam")?.glow, "the light is on the effect: the hidden case happened");
  });
}

test("zones: a rolled zone of a hidden caster tells players the zone moved, and never who moved it", () => {
  const sphere = (w, g) => zoneFor(w, g, "flaming-sphere", "Flaming Sphere", { area: { shape: "sphere", size: 5 }, hexes: cellsAround({ q: 3, r: 1 }, 1), origin: { q: 3, r: 1, z: 0 } }, { move: 30 });
  const roll = (name, to) => (w) => { const o = byName(w, name) ?? byName(w, "Other"); w.must({ type: "moveZone", actor: o.id, to }); };
  const r = twin({
    players: ["Pat"],
    setup: (w) => zoneWorld(w),
    steps: [roll("Ghost", { q: 3, r: 3 }), roll("Ghost", { q: 5, r: 3 })],
  }, {
    hide: (w) => { sphere(w, hideOne(w, { q: 6, r: 0 })); },
    plain: (w) => { burn(w, { q: 9, r: -4 }); sphere(w, hideOne(w, { q: 8, r: -3 }, "Other", "owl")); },
  });
  const moved = r.hidden.raw.Pat.flatMap((m) => JSON.stringify(m).match(/"type":"zoneMoved"[^}]*}[^}]*}/g) ?? []);
  assert.ok(moved.length >= 1, "the players were told the zone moved");
  for (const m of moved) assert.ok(!m.includes('"by"') && !m.includes("Ghost"), m);
});

test("zones: Spike Growth of a foe the party sees is sent to no player; the same zone as Moonbeam is, so the twin is not empty", () => {
  const script = (spell, name) => ({
    players: ["Pat"],
    setup(w) { zoneWorld(w); w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Seen" }); Object.assign(byName(w, "Seen"), { hp: 500, maxHp: 500 }); w.putIn(); },
    steps: [{ by: "Pat", act: { type: "move", actor: "fighter", to: { q: -5, r: 1 } } }],
  });
  const put = (spell, name, area) => ({ hide: (w) => { zoneFor(w, byName(w, "Seen"), spell, name, { area, hexes: cellsAround({ q: 3, r: 1 }, 2), origin: { q: 3, r: 1, z: 0 } }); }, plain: (w) => { w.state.seq++; } });
  twin(script(), put("spike-growth", "Spike Growth", { shape: "sphere", size: 20 }));
  const control = twinRun(script(), put("moonbeam", "Moonbeam", { shape: "cylinder", size: 5, height: 40 }));
  assert.ok(control.diffs.length > 0, "a zone that is not camouflaged is told of: the worlds differ");
});

// ---- Polymorph (#786 wave 5 part 4, #835): the form is the target's, so a player is told of it; who cast it and where from are not told unless the caster is known ----
// Decided: a creature of the party that is polymorphed is sent the change (form, size, Temporary Hit Points, the effect's start and end), whoever cast it; the cast itself, the caster's name and position, and any note that
// names the caster as its actor (the DM-only hand-over, the "no room" note) go only where the caster is known to the party. Two worlds that differ in WHO the hidden caster is (name and place) must be sent the same bytes.
const polySetup = (w) => {
  seeInvisibleSetup(w);
  w.must({ type: "place", actor: "fighter", to: { q: 0, r: 0 } });
  w.must({ type: "place", actor: "wizard", to: { q: -3, r: 0 } });
  w.state.entities.fighter.saveBonus = { ...w.state.entities.fighter.saveBonus, wis: -100 };      // a foe's cast: it saves, and fails
};
const hiddenCaster = (name, at) => (w) => {
  w.must({ type: "spawn", monster: "goblin-warrior", at, name, hidden: true });
  Object.assign(byName(w, name), { hp: 500, maxHp: 500, spells: ["polymorph"], slots: { 4: 3 }, slotsMax: { 4: 3 } });
  w.must({ type: "cast", actor: byName(w, name).id, spell: "polymorph", target: "fighter", choice: "wolf", slot: 4 });
};
test("polymorph: a DM-hidden caster polymorphing a party member: the players are sent the form and not the caster, the same whoever (and wherever) the hidden caster is", () => {
  const script = { players: ["Pat", "Sam"], setup: polySetup, steps: [{ by: "dm", act: { type: "advanceTime", minutes: 1 } }, { by: "dm", act: { type: "harm", actor: "fighter", amount: 3 } }, { by: "Pat", act: { type: "say", as: "fighter", text: "Woof." } },
    { by: "dm", act: { type: "harm", actor: "fighter", amount: 30 } }, { by: "Pat", act: { type: "say", as: "fighter", text: "Back." } }] };
  const r = twin(script, { hide: hiddenCaster("Mage", { q: 6, r: 0 }), plain: hiddenCaster("Witch", { q: 9, r: 2 }) });
  for (const who of ["Pat", "Sam"]) { const raw = JSON.stringify(r.hidden.raw[who]); assert.ok(!raw.includes("Mage") && !raw.includes("Witch"), `${who} is not told who cast it`); }
  { const raw = JSON.stringify(r.hidden.raw.Pat); assert.ok(raw.includes("\"type\":\"form\"") && raw.includes('"form":"wolf"') && raw.includes('"name":"Polymorph"'), "the party member's form and the effect on it are sent (the record)"); }
});
test("polymorph: a party member polymorphed beside hidden creatures that a Large Beast would overlap is sent the same as with bare cells (not refused, not made smaller, no note)", () => {
  const ring = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]];
  const setup = (w) => { polySetup(w); Object.assign(w.state.entities.wizard, { slots: { 4: 3 }, slotsMax: { 4: 3 } }); w.state.entities.wizard.spells.push("polymorph"); };
  const script = { players: ["Pat", "Sam"], setup, steps: [{ by: "dm", act: { type: "advanceTime", minutes: 1 } }, { by: "Sam", act: { type: "cast", actor: "wizard", spell: "polymorph", target: "fighter", choice: "brown-bear", slot: 4 } }, { by: "dm", act: { type: "advanceTime", minutes: 1 } }, { by: "Pat", act: { type: "say", as: "fighter", text: "Grr." } }] };
  const r = twin(script, { hide: (w) => ring.forEach(([dq, dr], i) => w.must({ type: "spawn", monster: "goblin-warrior", at: { q: dq, r: dr }, name: `Lurker${i}`, hidden: true })), plain: (w) => ring.forEach(([dq, dr]) => burn(w, { q: dq + 8, r: dr - 6 })) });
  for (const who of ["Pat", "Sam"]) assert.ok(!JSON.stringify(r.hidden.raw[who]).includes("Lurker"), `${who} is told of nothing`);
  assert.ok(JSON.stringify(r.hidden.raw.Pat).includes('"size":"large"'), "it became a Large Beast");
});

// ---- Animal Shapes and Shapechange (#786 B4, #903): a form wider than Polymorph's, a Large form beside a creature the party does not know of: a homebrew monster the DM hid ----
// The hidden case itself is what differs: in one world a hidden creature of the DM's own pack stands where the Large form would overlap it, in the other the same cells are bare. A refusal or a smaller size or a note would tell a
// player it is there; the DM alone is told (a `partial` manual). The refusals of these spells (a form the SRD forbids) name the form and the spell's own caps, never a creature.
const familySetup = (w) => {
  polySetup(w);
  w.say("dm", { t: "pack", op: "add", pack: hbPack(true) });
  Object.assign(w.state.entities.wizard, { level: 9, slots: { 8: 2, 9: 2 }, slotsMax: { 8: 2, 9: 2 } });
  w.state.entities.wizard.spells.push("animal-shapes", "shapechange");
};
const familyRing = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]];
const familyLurkers = { hide: (w) => familyRing.forEach(([dq, dr], i) => w.must({ type: "spawn", monster: WRAITH, at: { q: dq, r: dr }, name: `Lurker${i}`, hidden: true })), plain: (w) => familyRing.forEach(([dq, dr]) => burn(w, { q: dq + 8, r: dr - 6 })) };
test("animal shapes: a party member made a Large Beast beside hidden homebrew monsters is sent the same as with bare cells (not refused, not made smaller, no note)", () => {
  const script = { players: ["Pat", "Sam"], setup: familySetup, steps: [{ by: "dm", act: { type: "advanceTime", minutes: 1 } }, { by: "Sam", act: { type: "cast", actor: "wizard", spell: "animal-shapes", targets: ["fighter"], choice: "brown-bear", slot: 8 } }, { by: "dm", act: { type: "advanceTime", minutes: 1 } }, { by: "Pat", act: { type: "say", as: "fighter", text: "Grr." } }] };
  const r = twin(script, familyLurkers);
  for (const who of ["Pat", "Sam"]) { const raw = JSON.stringify(r.hidden.raw[who]); assert.ok(!raw.includes("Lurker") && ![HB_NAME, HB_TEXT, HB_ATTACK, WRAITH].some((x) => raw.includes(x)), `${who} is told of nothing`); }
  assert.ok(JSON.stringify(r.hidden.raw.Pat).includes('"size":"large"'), "it became a Large Beast");
  assert.ok(JSON.stringify(r.hidden.raw.dm).includes("Lurker0"), "the DM has them in the hidden world");
});
test("shapechange: the caster made an Ogre beside hidden homebrew monsters is sent the same as with bare cells, and a form the spell forbids is refused alike in both worlds", () => {
  const script = { players: ["Pat", "Sam"], setup: familySetup, steps: [{ by: "dm", act: { type: "advanceTime", minutes: 1 } }, { by: "Sam", act: { type: "cast", actor: "wizard", spell: "shapechange", target: "wizard", choice: "zombie", slot: 9 } },
    { by: "Sam", act: { type: "cast", actor: "wizard", spell: "shapechange", target: "wizard", choice: "ogre", slot: 9 } }, { by: "dm", act: { type: "advanceTime", minutes: 1 } }] };
  const r = twin(script, familyLurkers);
  for (const who of ["Pat", "Sam"]) { const raw = JSON.stringify(r.hidden.raw[who]); assert.ok(!raw.includes("Lurker") && ![HB_NAME, HB_TEXT, HB_ATTACK, WRAITH].some((x) => raw.includes(x)), `${who} is told of nothing`); }
  assert.ok(JSON.stringify(r.hidden.raw.Sam).includes('"form":"ogre"'), "it became an Ogre");
});

test("shapechange: a choice that is a homebrew monster's id (in the DM's pack in one world only) is refused the same as an id that does not exist", () => {
  const setup = (w) => {
    polySetup(w);
    w.hb = false; w.putIn();
    w.say("dm", { t: "pack", op: "add", pack: hbPack(w.hb) });
    Object.assign(w.state.entities.wizard, { level: 9, slots: { 9: 2 }, slotsMax: { 9: 2 } });
    w.state.entities.wizard.spells.push("shapechange");
  };
  const cast = (choice) => ({ by: "Sam", act: { type: "cast", actor: "wizard", spell: "shapechange", target: "wizard", choice, slot: 9 } });
  const { hidden } = twin({ players: ["Pat", "Sam"], setup, steps: [{ by: "dm", act: { type: "advanceTime", minutes: 1 } }, cast(WRAITH), cast("hb-no-such-form"), cast("ogre")] }, (w) => { w.hb = true; });
  assert.ok(JSON.stringify(hidden.raw.dm).includes(HB_NAME), "the DM has the monster in the hidden world");
  for (const who of ["Pat", "Sam"]) assert.ok(![HB_NAME, HB_TEXT, HB_ATTACK, WRAITH].some((x) => JSON.stringify(hidden.raw[who]).includes(x)), `${who} is told of nothing`);
});

// ---- swimming (#836, E1): a creature under the water is in its level, so what hides a creature on land hides it there ----
// A lake of water 15 feet deep from q = 1 east, its far water (q 5 and beyond) a region the party has not seen. The party's fighter swims in the near water, down
// to 10 feet under the surface and across. A creature swimming under the far water (not hidden by the DM: hidden by the region), and a creature the DM hid there,
// are sent to no player: the worlds with and without them are the same, in every message.
const lakeScene = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const tiles = {};
  for (let q = -4; q <= 8; q++) for (let r = -3; r <= 3; r++) tiles[H.col({ q, r })] = q >= 1 ? { t: "water", depth: 15 } : { t: "grass" };
  const far = Object.keys(tiles).filter((k) => Number(k.split(",")[0]) >= 5);
  w.must({ type: "loadMap", map: newMap({ id: "lake", name: "Lake", starts: [{ q: 0, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }], regions: [{ id: "deep", name: "Far water", level: "ground", hexes: far, revealed: false }] }) });
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -3, 0], ["cleric", -3, 1], ["wizard", -3, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
};
const SWIM = [
  { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 2, r: 0, z: 0 } } },
  { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 2, r: 0, z: -10 } } },
  { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 3, r: 0, z: -10 } } },
  { by: "Pat", act: { type: "say", as: "fighter", text: "Anything down here?" } },
];
const swimmer = (w, hidden) => {
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 0 }, name: "Lurker", hidden: true });          // spawned hidden, so no one is sent it on the shore on its way in
  Object.assign(byName(w, "Lurker"), { pos: { q: 6, r: 0, z: -10 }, hp: 500, maxHp: 500 });
  if (!hidden) delete byName(w, "Lurker").hidden;                                                                      // from here only the region hides it
};
for (const hidden of [false, true]) test(`swimming: a creature ${hidden ? "the DM hid" : "in a region the party has not seen"}, under the far water, is sent to no player; the worlds with and without it are the same`, () => {
  const r = twin({ players: ["Pat", "Sam"], setup: lakeScene, steps: SWIM }, { hide: (w) => swimmer(w, hidden), plain: (w) => burn(w, { q: -4, r: 0 }) });
  for (const who of ["Pat", "Sam"]) assert.ok(!JSON.stringify(r.hidden.raw[who]).includes("Lurker"), `${who} is told of nothing`);
  assert.ok(JSON.stringify(r.hidden.raw.dm).includes("Lurker"), "the DM is told of it");
  assert.deepEqual(r.hidden.w.state.entities.fighter.pos, { q: 3, r: 0, z: -10 }, "the swimmer went where it was sent");
  assert.equal(r.hidden.w.state.map.regions[0].revealed, false, "and the far water stayed unseen");
});
// A hidden creature in the water column the party swims to, above or below the place asked for: nothing is sent of it, and the swimmer goes where it was sent
// (a creature in the very place asked for is found by the bump, by design: swim.test.js).
for (const [label, z] of [["a hand's breadth under the surface", -5], ["at the bed, under a surface target", -15]]) test(`swimming: a hidden creature ${label} of the place a swimmer is sent to is sent to no player; the worlds with and without it are the same`, () => {
  const put = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 0 }, name: "Lurker", hidden: true }); Object.assign(byName(w, "Lurker"), { pos: { q: 3, r: 0, z }, hp: 500, maxHp: 500 }); };
  const r = twin({ players: ["Pat", "Sam"], setup: lakeScene, steps: [
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 2, r: 0, z: 0 } } },
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 3, r: 0, z: 0 } } },
    { by: "Pat", act: { type: "say", as: "fighter", text: "Anything down there?" } },
  ] }, { hide: put, plain: (w) => burn(w, { q: -4, r: 0 }) });
  for (const who of ["Pat", "Sam"]) assert.ok(!JSON.stringify(r.hidden.raw[who]).includes("Lurker"), `${who} is told of nothing`);
  assert.deepEqual(r.hidden.w.state.entities.fighter.pos, { q: 3, r: 0, z: 0 }, "the swimmer went where it was sent");
});

// ---- swimming (#840, E2): a hidden creature under the water runs out of breath, gains Exhaustion, comes up ----
// The far water of the lake (q 5 and beyond) is a region the party has not seen. A creature the DM hid there under the surface holds its breath (1 minute: Constitution 10),
// runs out, gains Exhaustion level by level (events, the `cond` of a creature the party does not know of, and its record's `breath`), and is moved to the surface, where the
// Exhaustion suffocation gave it comes off. The party's own fighter swims under the near water meanwhile and runs out of breath too: that is sent to its players, the same in both
// worlds. Nothing of the hidden creature's breath, Exhaustion or surfacing is sent: the worlds with and without it are the same in every message.
const sink = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 0 }, name: "Lurker", hidden: true }); Object.assign(byName(w, "Lurker"), { pos: { q: 6, r: 0, z: -10 }, hp: 500, maxHp: 500 }); };
const onLurker = (f) => (w) => { const l = byName(w, "Lurker"); if (l) f(w, l); };
test("swimming: a hidden creature that runs out of breath under the far water, gains Exhaustion and surfaces, is sent to no player; the worlds with and without it are the same", () => {
  const r = twin({ players: ["Pat", "Sam"], setup: lakeScene, steps: [
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 2, r: 0, z: 0 } } },
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 2, r: 0, z: -10 } } },
    { by: "dm", act: { type: "advanceTime", minutes: 1 } },
    { by: "dm", act: { type: "advanceTime", minutes: 0.2 } },
    { by: "Sam", act: { type: "say", as: "wizard", text: "How long can he stay down there?" } },
    onLurker((w, l) => { assert.ok((l.cond.exhaustion?.level ?? 0) >= 2, "it has run out of breath and suffocates"); assert.ok(l.breath.gave >= 2); }),
    onLurker((w, l) => w.must({ type: "move", actor: l.id, to: { q: 6, r: 0, z: 0 } })),
    { by: "dm", act: { type: "advanceTime", minutes: 0.1 } },
    onLurker((w, l) => { assert.equal(l.cond.exhaustion, undefined, "it came up and took the Exhaustion off"); assert.equal(l.breath, undefined); }),
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 2, r: 0, z: 0 } } },
    { by: "dm", act: { type: "advanceTime", minutes: 0.1 } },
  ] }, { hide: sink, plain: (w) => burn(w, { q: -4, r: 0 }) });
  for (const who of ["Pat", "Sam"]) assert.ok(!JSON.stringify(r.hidden.raw[who]).includes("Lurker"), `${who} is told of nothing`);
  assert.ok(JSON.stringify(r.hidden.raw.dm).includes("Lurker"), "the DM is told of it");
  assert.equal(r.hidden.w.state.entities.fighter.cond.exhaustion, undefined, "the party's own fighter came up too, and has none");
});
// The same by the rounds of a fight the party is in: the hidden creature is outside the arena (no turns of its own), and the clock moves a round at a time; its Exhaustion
// comes round by round, and nothing of it, of the round's timing or of its surfacing (the move the brain makes of a creature that would run out of breath) is sent.
test("swimming: a hidden creature under the far water through the rounds of a fight, and brought up, is sent to no player; the worlds with and without it are the same", () => {
  const through = (round) => (w) => { while (w.state.encounter.round < round) w.must({ type: "endTurn", actor: current(w.state) }); };
  const r = twin({ players: ["Pat", "Sam"], setup: (w) => { lakeScene(w); w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -2, r: 0 }, name: "Watcher" }); Object.assign(byName(w, "Watcher"), { hp: 5000, maxHp: 5000 }); w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 }); }, steps: [
    through(14),
    onLurker((w, l) => { assert.ok((l.cond.exhaustion?.level ?? 0) >= 1 && l.breath.held > 60, "it ran out of breath by the clock of the rounds"); }),
    onLurker((w, l) => { w.must({ type: "move", actor: l.id, to: { q: 6, r: 0, z: 0 } }); }),
    through(16),
    onLurker((w, l) => { assert.equal(l.cond.exhaustion, undefined, "it came up and took the Exhaustion off"); }),
  ] }, { hide: sink, plain: (w) => burn(w, { q: -4, r: 0 }) });
  for (const who of ["Pat", "Sam"]) assert.ok(!JSON.stringify(r.hidden.raw[who]).includes("Lurker"), `${who} is told of nothing`);
});

// ---- swimming (#849, E3): a tide lifts a hidden creature, and a tide runs in a region the party has not seen ----
// A stone floor from q = -4 east, the part from q = 5 on a region the party has not seen. A tide of 5 feet a round runs over the near cells (q 1 to 3, in view) and
// another over the far region. A creature the DM hid stands on a flooded near cell and is lifted by the water (the move is its own record only); another hidden one
// stands in the far region. The party's fighter swims by the tide too. Nothing of what the water did to them is sent: the worlds with and without them are the same.
const tideScene = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const tiles = {};
  for (let q = -4; q <= 8; q++) for (let r = -3; r <= 3; r++) tiles[H.col({ q, r })] = { t: "stone" };
  const far = Object.keys(tiles).filter((k) => Number(k.split(",")[0]) >= 5);
  w.must({ type: "loadMap", map: newMap({ id: "cave", name: "Cave", starts: [{ q: 0, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }], regions: [{ id: "deep", name: "Far cave", level: "ground", hexes: far, revealed: false }] }) });
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -3, 0], ["cleric", -3, 1], ["wizard", -3, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(w.state.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -1, r: 0 }, name: "Watcher" });
  Object.assign(byName(w, "Watcher"), { hp: 5000, maxHp: 5000 });
};
const tideNear = Object.keys({ "1,0": 1, "2,0": 1, "3,0": 1, "0,0": 1 });
const tideFar = [5, 6, 7].map((q) => `${q},0`);
const tideLurk = (w) => {
  for (const [name, q, hidden] of [["Lurker", 2, true], ["Deep", 6, true]]) {
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 0 }, name, hidden });
    Object.assign(byName(w, name), { pos: { q, r: 0, z: 0 }, hp: 500, maxHp: 500 });
  }
};
const tideSteps = (round) => [
  { by: "dm", act: { type: "water", level: "ground", cells: tideNear, surface: -5, rise: { by: 5, to: 10 } } },
  { by: "dm", act: { type: "water", level: "ground", cells: tideFar, surface: -5, rise: { by: 5, to: 10 } } },
  { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 1 } },
  (w) => { while (w.state.encounter.round < round) w.must({ type: "endTurn", actor: current(w.state) }); },
  { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 0, r: 0, z: round * 5 - 5 } }, allowError: true },
  { by: "Sam", act: { type: "say", as: "wizard", text: "The water is rising." } },
];
test("tides: a hidden creature lifted by a rising tide, and a tide in a region the party has not seen, are sent to no player; the worlds with and without them are the same", () => {
  const r = twin({ players: ["Pat", "Sam"], setup: tideScene, steps: tideSteps(5) }, { hide: tideLurk, plain: (w) => { burn(w, { q: -4, r: 0 }); burn(w, { q: -4, r: 0 }); } });
  for (const who of ["Pat", "Sam"]) { const raw = JSON.stringify(r.hidden.raw[who]); assert.ok(!raw.includes("Lurker") && !raw.includes("Deep"), `${who} is told of nothing`); }
  assert.ok(JSON.stringify(r.hidden.raw.dm).includes("Lurker"), "the DM is told of the one the water lifted");
  assert.equal(byName(r.hidden.w, "Lurker").pos.z, 10, "the hidden creature was lifted by the tide");
  assert.equal(byName(r.hidden.w, "Deep").pos.z, 10, "and the one in the far region");
  assert.equal(r.hidden.w.state.map.regions[0].revealed, false);
  assert.equal(r.hidden.w.state.tides, undefined, "both tides ran their course");
});

// ---- swimming (#1887): players are told that the water they can see moved, and by how much; never of a tide in a place they are not sent ----
// The near tide (q 0 to 3, in view) runs from -5 by 5 to 15: its steps wet the floor at rounds 3 to 5, the last of them (round 5) the tide's end, which is told like the others (the step's own `keys` and `by`).
// The hidden thing is a tide in the far region (q 5 to 7, not revealed) from -10 by 5 to 20: it steps at rounds 2 to 7, its last step (round 7) its end, and at round 6 its water stands at 15 feet, the height
// of the near water that has stopped. The players are sent the same bytes with and without it: no `water` event after round 5, none for the far tide's last step, and no tide's name.
const tideWordsSteps = [
  { by: "dm", act: { type: "water", level: "ground", cells: tideNear, surface: -5, rise: { by: 5, to: 15 } } },
  { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 1 } },
  (w) => { while (w.state.encounter.round < 7) w.must({ type: "endTurn", actor: current(w.state) }); },
  { by: "Pat", act: { type: "say", as: "fighter", text: "The water is rising." } },
];
const hideFarTide = (w) => { w.must({ type: "water", level: "ground", cells: tideFar, surface: -10, rise: { by: 5, to: 20 } }); };
const waterEvents = (raw) => JSON.stringify(raw).match(/\{[^{}]*"type":"water"[^{}]*\}/g) ?? [];
test("tides: players are told by how much the water they can see rose, last step included, and a tide in a region the party has not seen is not told of; the worlds with and without it are the same", () => {
  const r = twin({ players: ["Pat", "Sam"], setup: tideScene, steps: tideWordsSteps }, { hide: hideFarTide, plain: (w) => { w.state.seq += 1; } });
  for (const who of ["Pat", "Sam"]) {
    const told = waterEvents(r.hidden.raw[who].filter((m) => m.t === "update"));       // the live updates; the record sent after holds the same again
    assert.equal(told.length, 3, `${who} is told of the near tide's three steps, the last included: ${told.join(" ")}`);
    assert.ok(told.every((x) => /"by":5\b/.test(x)), `${who}: each by 5 feet`);
    assert.equal(waterEvents(r.hidden.raw[who]).length, 6, `${who} is sent the three again in the record`);
    assert.equal(waterEvents(r.plain.raw[who]).length, 6, `${who} is sent as many in the plain world`);
    assert.ok(!/"tide"|"surface"|"level"|"cells"|"keys"|T[12]\b/.test(told.join(" ")), `${who} is told of no tide, level, place or cell`);
  }
  assert.equal(r.hidden.w.state.tides, undefined, "both tides ran to their end, the far one's last step at round 7");
  const dm = JSON.stringify(r.hidden.raw.dm);
  assert.ok(dm.includes('"surface":15') && dm.includes('"surface":20'), "the DM is told of the far tide's steps, the last included");
});

// ---- swimming (#853, E4): Control Water cast by a DM-hidden caster over water, a hidden creature that swims into it after, and the spell ending ----
// A pond of water 10 feet deep (q 1 to 4) in a stone cave. A hidden caster (a goblin the DM gave Control Water) floods or parts it (an area spell reveals the creatures it catches, by
// the engine's own rule, so no hidden creature is in the cube at the cast); a hidden creature then comes to the water's surface, or the trench's bed, and the spell is ended: the water comes down
// or fills in and carries it (its moves are the DM's alone). The plain world has none of them and does the same to the water with the DM's own `water` action: the players are sent the same
// bytes (the tiles, without `dry`; the effect, the caster's cast and the carried creature's moves are the DM's alone).
const pondScene = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const tiles = {};
  for (let q = -5; q <= 9; q++) for (let r = -3; r <= 3; r++) tiles[H.col({ q, r })] = { t: "stone" };
  for (let q = 1; q <= 4; q++) tiles[H.col({ q, r: 0 })] = { t: "water", h: 0, depth: 10 };
  w.must({ type: "loadMap", map: newMap({ id: "pond", name: "Pond", starts: [{ q: 0, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }] }) });
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["fighter", -3, 0], ["rogue", -3, 1], ["cleric", -3, 2], ["wizard", -3, -1]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(w.state.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
};
const pondCells = [1, 2, 3, 4].map((q) => H.col({ q, r: 0 }));
const pondHide = (w) => {
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -5, r: 0 }, name: "Mage", hidden: true });
  Object.assign(byName(w, "Mage"), { hp: 500, maxHp: 500, spells: ["control-water"], slots: { 4: 2 }, slotsMax: { 4: 2 } });
};
const pondSteps = (kind) => [
  { by: "dm", act: (w) => { const m = byName(w, "Mage"); if (m) return { type: "cast", actor: m.id, spell: "control-water", hex: { q: 1, r: 0 }, slot: 4, choice: kind }; w.state.seq++; return { type: "water", level: "ground", cells: pondCells, ...(kind === "flood" ? { by: 20 } : { surface: -10 }) }; } },
  (w) => {
    if (!byName(w, "Mage")) { burn(w, { q: -5, r: 1 }); return; }
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -5, r: 1 }, name: "Swimmer", hidden: true });
    Object.assign(byName(w, "Swimmer"), { pos: { q: 2, r: 0, z: kind === "flood" ? 20 : -10 }, hp: 500, maxHp: 500 });
  },
  { by: "Pat", act: { type: "say", as: "fighter", text: "The pond!" } },
  { by: "dm", act: (w) => { const fx = w.state.effects.find((x) => x.spell === "control-water"); return fx ? { type: "endEffect", effect: fx.id } : { type: "water", level: "ground", cells: pondCells, ...(kind === "flood" ? { by: -20 } : { surface: 0 }) }; } },
  { by: "Pat", act: { type: "say", as: "fighter", text: "And now?" } },
];
for (const kind of ["flood", "part"]) {
  test(`control water: a ${kind} cast by a hidden caster, a hidden creature carried when the spell ends, are sent the same as the DM's own water change`, () => {
    const r = twin({ players: ["Pat", "Sam"], setup: pondScene, steps: pondSteps(kind) }, { hide: pondHide, plain: (w) => { burn(w, { q: -5, r: 0 }); } });
    for (const who of ["Pat", "Sam"]) { const raw = JSON.stringify(r.hidden.raw[who]); assert.ok(!raw.includes("Mage") && !raw.includes("Swimmer") && !raw.includes("control-water") && !raw.includes("Control Water"), `${who} is told of nothing`); }
    assert.ok(JSON.stringify(r.hidden.raw.dm).includes("Control Water"), "the DM is told");
    assert.equal(r.hidden.w.state.effects.some((x) => x.spell === "control-water"), false);
    assert.equal(byName(r.hidden.w, "Swimmer").pos.z, kind === "flood" ? 0 : 0, "the hidden creature was carried back to the surface by the end");
  });
}

// ---- review of #855: a PARTY caster floods water that reaches into a region the party has not seen ----
// The lasting effect is sent to the table (a party caster), but what it recorded of the water (every cell's tile before and after) is the DM's: the cells of the unseen region
// (q 5 to 8) are water in the hidden world and stone in the plain one, and the players are sent the same bytes.
const deepScene = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const tiles = {};
  for (let q = -5; q <= 9; q++) for (let r = -3; r <= 3; r++) tiles[H.col({ q, r })] = { t: "stone" };
  for (let q = 1; q <= 4; q++) tiles[H.col({ q, r: 0 })] = { t: "water", h: 0, depth: 10 };
  const far = [5, 6, 7, 8].flatMap((q) => [-3, -2, -1, 0, 1, 2, 3].map((r) => H.col({ q, r })));
  w.must({ type: "loadMap", map: newMap({ id: "pond", name: "Pond", starts: [{ q: 0, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }], regions: [{ id: "deep", name: "Far cave", level: "ground", hexes: far, revealed: false }] }) });
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["fighter", -3, 0], ["rogue", -3, 1], ["cleric", -3, 2], ["wizard", -3, -1]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(w.state.entities.wizard, { owner: w.ids.Sam, ownerName: "Sam", hp: 500, maxHp: 500, spells: [...w.state.entities.wizard.spells, "control-water"], slots: { 4: 2 }, slotsMax: { 4: 2 } });
};
const deepHide = (w) => {
  const t = w.state.map.levels[0].tiles;
  for (const q of [5, 6, 7, 8]) t[H.col({ q, r: 0 })] = { t: "water", h: 0, depth: 30 };
};
for (const kind of ["flood", "part"]) {
  test(`control water: a party caster's ${kind} that reaches into an unexplored region sends the players the same as when there is no water there`, () => {
    const steps = [
      { by: "Sam", act: { type: "cast", actor: "wizard", spell: "control-water", hex: { q: 1, r: 0 }, slot: 4, choice: kind } },
      { by: "Pat", act: { type: "say", as: "fighter", text: "The pond!" } },
      { by: "dm", act: (w) => ({ type: "endEffect", effect: w.state.effects.find((x) => x.spell === "control-water").id }) },
      { by: "Pat", act: { type: "say", as: "fighter", text: "And now?" } },
    ];
    const r = twin({ players: ["Pat", "Sam"], setup: deepScene, steps }, { hide: deepHide, plain: () => {} });
    for (const who of ["Pat", "Sam"]) assert.ok(!JSON.stringify(r.hidden.raw[who]).includes('"water":{'), `${who} is sent none of the water record`);
  });
}

// ---- climbing (#847): a climb to a ledge a DM-hidden creature holds stops at the last free place and finds it, as walking does ----
// One ledge hex at 3,0, 10 feet up, with nothing beside it up there. In the plain world the fighter climbs onto it; where the DM hid a creature on it the fighter stops
// at the foot and finds it (a bump, as walking onto a hex with something unseen on it: the reveal is the one thing the players are sent that differs, and only from the climb on).
// Before the climb the two worlds are sent the same bytes; the refusal ("Can't get there") that told a player something was there is gone.
const ledgeScene = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const ground = {};
  for (let q = -4; q <= 6; q++) for (let r = -3; r <= 3; r++) ground[H.col({ q, r })] = { t: "stone" };
  delete ground["3,0"];
  w.must({ type: "loadMap", map: newMap({ id: "ledge", name: "Ledge", starts: [{ q: 0, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles: ground }, { id: "ledge", name: "Ledge", z: 10, tiles: { "3,0": { t: "stone" } } }] }) });
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["fighter", 1, 0], ["rogue", -3, 0], ["cleric", -3, 1], ["wizard", -3, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
};
const onLedge = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 0 }, name: "Lurker", hidden: true }); Object.assign(byName(w, "Lurker"), { pos: { q: 3, r: 0, z: 10 }, hp: 500, maxHp: 500 }); };
for (const [label, to] of [["no height given", { q: 3, r: 0 }], ["the ledge's height given", { q: 3, r: 0, z: 10 }]]) test(`climbing: a climb to a ledge a hidden creature holds (${label}) stops at the foot and finds it; nothing differs before the climb`, () => {
  const steps = [
    { by: "Pat", act: { type: "say", as: "fighter", text: "A ledge." } },
    { by: "Pat", act: { type: "move", actor: "fighter", to } },
    { by: "Pat", act: { type: "say", as: "fighter", text: "Well." } },
  ];
  const r = twinRun({ players: ["Pat", "Sam"], setup: ledgeScene, steps }, { hide: onLedge, plain: (w) => burn(w, { q: -4, r: 0 }) });
  assert.deepEqual(r.plain.w.state.entities.fighter.pos, { q: 3, r: 0, z: 10 }, "with no creature the fighter climbs onto the ledge");
  assert.deepEqual(r.hidden.w.state.entities.fighter.pos, { q: 2, r: 0, z: 0 }, "with one it stops at the foot of the ledge, the last free place of its route, and does not end at its start");
  assert.equal(byName(r.hidden.w, "Lurker").hidden, undefined, "and the creature is found");
  assert.ok(r.diffs.length > 0, "the players are told what was found");
  for (const d of r.diffs) assert.match(d.step, /move/, `${d.who}: nothing differs before the climb (${d.step})`);
  assert.ok(!JSON.stringify(r.hidden.raw.Sam).includes("Can't get there"), "no refusal is sent");
});

// The same in a fight, the ledge out of the climber's movement: both worlds are refused in the same words ("Too far"), so the refusal does not tell a creature is there.
for (const from of [{ q: 0, r: 0 }, { q: -2, r: 0 }]) test(`climbing: in a fight, a ledge a hidden creature holds, too far for the climber (from ${from.q},0), is refused in the same words as with no creature`, () => {
  // A creature hiding joins the fight in both worlds (it takes a place in the order, which players are sent as "someone"): in the plain one it hides far from the ledge.
  const put = (at) => (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 0 }, name: "Lurker", hidden: true }); Object.assign(byName(w, "Lurker"), { pos: at, hp: 500, maxHp: 500, hiding: true }); delete byName(w, "Lurker").hidden; };
  const setup = (w) => {
    ledgeScene(w);
    w.must({ type: "place", actor: "fighter", to: from });
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -3, r: 3 }, name: "Foe" });
  };
  const steps = [{ by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 } }, (w) => turnOf(w, "fighter"), { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 3, r: 0 } }, allowError: true }, { by: "Pat", act: { type: "say", as: "fighter", text: "Hm." } }];
  const r = twinRun({ players: ["Pat", "Sam"], setup, steps }, { hide: put({ q: 3, r: 0, z: 10 }), plain: put({ q: 5, r: 3, z: 0 }) });
  assert.ok(JSON.stringify(r.hidden.raw.Pat).includes("Too far"), "the refusal is Too far");
  for (const d of r.diffs) assert.fail(describe([d]));
});

// ---- legendary actions, L1b: a window open between two turns (docs/specs/legendary.md, Decision 9) ----
// Worlds that differ only in how many legendary actions the dragon has spent (1 or 0, both under the 3 it has): the table waits for it the same way,
// the players are sent `between: true` and the same refusals, and the DM's skip, undo and redo send them the same bytes.
test("legendary: a window open for a dragon is sent the same whatever it has spent (uses left, both above 0), with undo and redo", () => {
  const setup = (w) => {
    for (const [n, id] of [["Pat", "fighter"], ["Sam", "cleric"]]) w.state.entities[id].owner = w.ids[n];
    w.must({ type: "setting", key: "autoEngage", value: false });
    w.must({ type: "setting", key: "legendaryWindows", value: true });
    w.must({ type: "spawn", monster: "adult-green-dragon", at: { q: -3, r: 2 }, name: "Verdigris" });
    w.must({ type: "startEncounter", center: { q: -6, r: 2 }, radius: 8 });
  };
  const open = (w) => { for (let i = 0; i < 12 && !w.state.encounter.between; i++) w.must({ type: "endTurn", actor: current(w.state) }); };
  const set = (acts) => (w) => w.must({ type: "legendarySet", actor: byName(w, "Verdigris").id, set: { acts } });
  const r = twinRun({
    setup,
    steps: [
      open,
      { by: "Pat", act: { type: "endTurn", actor: "fighter" }, allowError: true },
      { by: "Sam", act: { type: "say", as: "cleric", text: "Waiting." } },
      { by: "dm", act: (w) => ({ type: "legendary", actor: byName(w, "Verdigris").id, skip: true }) },
      { by: "dm", send: { t: "undo" } }, { by: "dm", send: { t: "redo" } }, { by: "dm", send: { t: "undo" } },
      open,
      { by: "dm", act: { type: "legendary", done: true } },
      { by: "Pat", send: { t: "history", limit: 200 } },
    ],
  }, { hide: set(1), plain: set(0) });
  assert.ok(JSON.stringify(r.hidden.raw.Pat).includes('"between":true'), "the players were sent that the table waits");
  assert.ok(!JSON.stringify(r.hidden.raw.Pat).includes("offered"), "and never for whom");
  assert.ok(JSON.stringify(r.hidden.raw.Pat).includes("deciding on legendary actions"), "the refusal is the same sentence");
  for (const d of r.diffs) assert.fail(describe([d]));
});

// A legendary creature the party does not know of IS offered the window (owner, 4 Dec, leg-12: "pause anyway; the DM accepts the tell"; docs/specs/legendary.md,
// Decision 3 and "What a pause tells"). Players are sent that the table waits (`between: true`) and nothing else of it. FORM OF THIS TWIN: a world with no such
// creature cannot send the same bytes (it has no pause: that is the accepted tell), and no known-to-nobody stand-in can differ from it only by the pause, so the twin
// holds the other side of the promise: two worlds that both have a hidden legendary creature in the fight and differ in everything else about it (which creature it is,
// its place, what it has spent, its lair mark, its options, `show`) are sent the same bytes: the pause in the same places, the same refusals, nothing more. A stray
// field (an id, a count, a name, who is offered) in the pause fails it. Here the creature is out of sight behind a wall; the next test has it hidden by the DM.
// `turns` plays the table on: the DM ends each turn and closes the window whenever it is open.
const turns = (n) => (w) => { for (let i = 0; i < n; i++) w.must(w.state.encounter.between ? { type: "legendary", done: true } : { type: "endTurn", actor: current(w.state) }); };
test("legendary: a hidden legendary creature in a fight's order pauses the table: players are sent `between` and nothing else, whichever creature it is", () => {
  const putIn = (monster, at) => (w) => {
    w.must({ type: "spawn", monster, at, name: "Verdigris" });
    const e = byName(w, "Verdigris");
    e.abil = { ...e.abil, dex: 12 }; e.initBonus = 1;
  };
  const setup = (w) => {
    for (const [n, id] of [["Pat", "fighter"], ["Sam", "cleric"]]) w.state.entities[id].owner = w.ids[n];
    w.must({ type: "loadMap", map: wallMap() });
    w.must({ type: "setting", key: "autoEngage", value: false });
    w.must({ type: "setting", key: "sight", value: "los" });
    w.must({ type: "setting", key: "legendaryWindows", value: true });
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 2 }, name: "Foe" });
    w.putIn();
  };
  const r = twinRun({
    setup,
    steps: [
      { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 } },
      turns(6),
      { by: "Pat", act: { type: "say", as: "fighter", text: "Anything?" } },
      { by: "Pat", send: { t: "history", limit: 200 } },
    ],
  }, { hide: putIn("adult-green-dragon", { q: 4, r: -3 }), plain: putIn("unicorn", { q: 4, r: -3 }) });
  for (const w of [r.hidden.w, r.plain.w]) {
    const d = byName(w, "Verdigris");
    assert.ok(d.legendary && w.state.encounter.order.some((o) => o.id === d.id), "the creature is in the fight, for the DM");
  }
  const raw = JSON.stringify(r.hidden.raw.Pat);
  assert.ok(raw.includes('"between":true'), "the pause is sent: the accepted tell");
  for (const bad of ["Verdigris", "offered", "\"type\":\"legendaryWindow\"", "\"legend\""]) assert.ok(!raw.includes(bad), `${bad} was sent`);
  for (const x of r.diffs) assert.fail(describe([x]));
});

// A hidden legendary creature that SKIPS and one that ACTS on something the party does not know of (a creature of the party's side the DM hid) are sent the same bytes:
// the pause (`between: true`) in the same places, and the act (a hidden creature's, on a hidden one) dropped from every view and patch (leg-12).
// Two arms. Mind Invasion (a `manual` option: the DM's note, nothing is rolled or moved) passes. Pounce on a hidden creature of the party's side is a `todo`: the
// `damage` event on a creature the party does not know of is sent with its id and `hp` (view.js `viewEvents`, case 'damage': the same for any hidden creature's blow on a
// hidden one, not specific to legendary actions); the fix is in view.js, outside this issue's files.
for (const [how, todo] of [["takes Mind Invasion", false], ["pounces on a hidden creature", true]]) test(`legendary: a hidden dragon that skips and one that ${how} are sent the same bytes`, () => {
  const setup = (w) => {
    for (const [n, id] of [["Pat", "fighter"], ["Sam", "cleric"]]) w.state.entities[id].owner = w.ids[n];
    w.must({ type: "setting", key: "autoEngage", value: false });
    w.must({ type: "setting", key: "legendaryWindows", value: true });
    w.must({ type: "spawn", monster: "adult-green-dragon", at: { q: 5, r: 3 }, name: "Verdigris" });
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 4 }, name: "Lurker" });
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 2 }, name: "Foe" });
    byName(w, "Lurker").hp = byName(w, "Lurker").maxHp = 900;
  };
  const dmStep = { by: "dm", act: (w) => (w.acts ? { type: "legendary", actor: byName(w, "Verdigris").id, ...(todo ? { option: "pounce", to: { q: 3, r: 3 }, target: byName(w, "Lurker").id } : { option: "mind-invasion" }) } : { type: "legendary", actor: byName(w, "Verdigris").id, skip: true }) };
  const open = (w) => { for (let i = 0; i < 12 && !w.state.encounter.between; i++) w.must({ type: "endTurn", actor: current(w.state) }); };
  const r = twinRun({
    setup,
    steps: [
      { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 } },
      (w) => { for (const n of ["Verdigris", "Lurker"]) byName(w, n).hidden = true; },      // a fight's start brings a creature the DM hid into it, and the DM cannot hide one in a fight: the mark is set directly, once it has begun
      open, { by: "Pat", act: { type: "endTurn", actor: "fighter" }, allowError: true },
      dmStep,
      turns(5), open, dmStep, turns(3),
      { by: "Pat", act: { type: "say", as: "fighter", text: "Anything?" } },
      { by: "Pat", send: { t: "history", limit: 200 } },
    ],
  }, { hide: (w) => { w.acts = true; } , plain: () => {} });
  assert.ok(r.hidden.w.state.entities[byName(r.hidden.w, "Verdigris").id].legend.acts > 0, "in the hidden world the dragon acted, for the DM");
  assert.equal(byName(r.plain.w, "Verdigris").legend.acts, 0, "in the other it skipped");
  if (todo) assert.ok(byName(r.hidden.w, "Lurker").hp < 900, "in the hidden world the blow landed on the hidden Lurker");      // a foe the party knows nothing of: its damage event is not sent (#1269)
  assert.ok(JSON.stringify(r.hidden.raw.Pat).includes('"between":true'), "the pause is sent");
  for (const x of r.diffs) assert.fail(describe([x]));
});

// A hidden dragon ACTS on a creature the party CAN see: Pounce on the fighter. What players are sent is what a hidden creature's blow on a creature they see always is
// (the attack, the damage and the move as any hidden attacker's, nothing naming the dragon and no `legendary` event); that the blow came after a pause is the accepted tell
// (leg-12). No honest twin exists: the other world would need a hidden non-legendary source whose dice, reach and place come out the same, and the seed's dice would differ. So
// this pins what players are told: the blow's events carry no id of the dragon, the pause (`between`) is sent, the fighter's hp changed, and a skip sends the same pause bytes.
test("legendary: a hidden dragon that pounces on the visible fighter: players are sent the blow and the pause, and nothing that names the dragon", () => {
  const setup = (w) => {
    for (const [n, id] of [["Pat", "fighter"], ["Sam", "cleric"]]) w.state.entities[id].owner = w.ids[n];
    w.must({ type: "setting", key: "autoEngage", value: false });
    w.must({ type: "setting", key: "legendaryWindows", value: true });
    w.must({ type: "spawn", monster: "adult-green-dragon", at: { q: -3, r: 2 }, name: "Verdigris" });
  };
  const open = (w) => { for (let i = 0; i < 12 && !w.state.encounter.between; i++) w.must({ type: "endTurn", actor: current(w.state) }); };
  const go = (w) => {
    w.hp0 = w.state.entities.fighter.hp;
    w.must(w.acts ? { type: "legendary", actor: byName(w, "Verdigris").id, option: "pounce", to: { q: -5, r: 2 }, target: "fighter" } : { type: "legendary", actor: byName(w, "Verdigris").id, skip: true });
  };
  const r = twinRun({
    setup,
    steps: [
      { by: "dm", act: { type: "startEncounter", center: { q: -6, r: 2 }, radius: 8 } },
      (w) => { byName(w, "Verdigris").hidden = true; },
      open, { by: "Pat", act: { type: "endTurn", actor: "fighter" }, allowError: true },
      go,
      { by: "Pat", act: { type: "say", as: "fighter", text: "Ow?" } },
      { by: "Pat", send: { t: "history", limit: 200 } },
    ],
  }, { hide: (w) => { w.acts = true; }, plain: () => {} });
  const dh = byName(r.hidden.w, "Verdigris"), dp = byName(r.plain.w, "Verdigris");
  assert.ok(dh.legend.acts > 0 && dp.legend.acts === 0, "it acted in one world and skipped in the other");
  assert.ok(r.hidden.w.state.entities.fighter.hp < r.hidden.w.hp0 || r.hidden.w.state.entities.fighter.hp < r.plain.w.state.entities.fighter.hp, "the fighter was hurt");
  const all = r.hidden.raw.Pat.map((m) => JSON.stringify(m)), from = all.findIndex((m) => m.includes('"between":true'));
  assert.ok(from >= 0, "the pause is sent");
  const raw = all.slice(from).join("\n");           // from the pause on: the dragon was seen being spawned, before the DM hid it
  for (const bad of [dh.id + '"', "Verdigris", "Pounce", "pounce", '"type":"legendary"', '"legend"']) assert.ok(!raw.includes(bad), `${bad} was sent: ${raw.slice(Math.max(0, raw.indexOf(bad) - 100), raw.indexOf(bad) + 100)}`);
  // The pause is the same in both worlds; what differs is the blow (the accepted difference): every difference is in the fighter's hp, an attack or a damage event.
  assert.ok(r.diffs.length > 0, "the blow is a difference players see");
});

// ---- legendary actions, L1d: what players are sent (docs/specs/legendary.md, Decision 9 and test 12 without Legendary Resistance) ----
// Worlds that differ only in the dragon's counters (uses spent 1 or 0, both under the 3 it has), its lair mark, an option the DM did not take (a
// spare one on its block), and `show` off, send every player the same bytes through a window, an option taken, and its undo and redo. With `show` on
// the count is sent.
const legendSetup = (w) => {
  for (const [n, id] of [["Pat", "fighter"], ["Sam", "cleric"]]) w.state.entities[id].owner = w.ids[n];
  w.must({ type: "setting", key: "autoEngage", value: false });
  w.must({ type: "setting", key: "legendaryWindows", value: true });
  w.must({ type: "spawn", monster: "adult-green-dragon", at: { q: -3, r: 2 }, name: "Verdigris" });
  w.must({ type: "startEncounter", center: { q: -6, r: 2 }, radius: 8 });
  for (const e of Object.values(w.state.entities)) if (e.side === "party") e.hp = e.maxHp = 900;
};
const legendSteps = [
  (w) => { for (let i = 0; i < 12 && !w.state.encounter.between; i++) w.must({ type: "endTurn", actor: current(w.state) }); },
  { by: "Pat", act: { type: "endTurn", actor: "fighter" }, allowError: true },
  { by: "dm", act: (w) => ({ type: "legendary", actor: byName(w, "Verdigris").id, option: "pounce", to: { q: -5, r: 2 }, target: "fighter" }) },
  { by: "Sam", act: { type: "say", as: "cleric", text: "It moved!" } },
  { by: "dm", send: { t: "undo" } }, { by: "dm", send: { t: "redo" } },
  { by: "Pat", send: { t: "history", limit: 200 } },
];
const legendSet = (set, extra = false) => (w) => {
  const d = byName(w, "Verdigris");
  w.must({ type: "legendarySet", actor: d.id, set });
  if (extra) d.legendary.actions.options.push({ ...structuredClone(d.legendary.actions.options[0]), id: "spare", name: "Spare" });
};

test("legendary: an option taken is sent the same whatever the dragon has spent, its lair mark and the options it did not take", () => {
  const r = twinRun({ setup: legendSetup, steps: legendSteps }, { hide: legendSet({ acts: 1, lair: true }, true), plain: legendSet({ acts: 0 }) });
  const raw = JSON.stringify(r.hidden.raw.Pat);
  assert.ok(raw.includes('"type":"legendary"') && raw.includes("Pounce"), "the players were told who took which option");
  for (const bad of ["\"option\":\"pounce\"", "\"type\":\"legendarySkip", "\"type\":\"legendaryWindow\"", "Spare"]) assert.ok(!raw.includes(bad), `${bad} was sent`);
  for (const d of r.diffs) assert.fail(describe([d]));
});

test("legendary: with `show` on the count is sent; with it off nothing of it is", () => {
  const r = twinRun({ setup: legendSetup, steps: legendSteps }, { hide: legendSet({ show: true }), plain: legendSet({ show: false }) });
  assert.ok(JSON.stringify(r.hidden.raw.Pat).includes('"legend":{"left":'), "the count is sent with show on");
  assert.ok(!JSON.stringify(r.plain.raw.Pat).includes('"legend"'), "and not with it off");
  assert.ok(r.diffs.length > 0, "the worlds differ for the players, as the DM chose");
  const on = (w) => { w.must({ type: "legendarySet", actor: byName(w, "Verdigris").id, set: { show: true } }); };
  const same = twinRun({ setup: legendSetup, steps: [on, ...legendSteps] }, { hide: legendSet({ acts: 1 }), plain: legendSet({ acts: 0 }) });
  assert.ok(same.diffs.length > 0, "with show on a different count is a different thing to be told");
  assert.ok(JSON.stringify(same.hidden.raw.Pat).includes('"legend":{"left":'));
});

// A legendary creature the party does not know of (behind a wall, or hidden by the DM): in V025 both engine jobs leaked through this case. Since leg-12 it is offered the
// window like any other and the pause is sent (`between: true`); the DM closes it with `done` in `turns`, or takes an option, and the players are sent the same bytes whatever it has spent.
// The dragon is in both worlds; they differ only in what it has spent, its lair mark, its spare option and `show` ON (never sent for a creature
// they do not know of); the DM's tries and settings of it send the players nothing either.
for (const [how, spawn] of [["behind a wall", { at: { q: 4, r: -3 } }], ["hidden in the fight", { at: { q: 5, r: 3 } }]]) {
  test(`legendary: a dragon the party does not know of (${how}) is sent the same whatever it has spent, its lair mark, its options and show`, () => {
    const setup = (w) => {
      for (const [n, id] of [["Pat", "fighter"], ["Sam", "cleric"]]) w.state.entities[id].owner = w.ids[n];
      if (how === "behind a wall") { w.must({ type: "loadMap", map: wallMap() }); w.must({ type: "setting", key: "sight", value: "los" }); }
      w.must({ type: "setting", key: "autoEngage", value: false });
      w.must({ type: "setting", key: "legendaryWindows", value: true });
      w.must({ type: "spawn", monster: "adult-green-dragon", name: "Verdigris", ...spawn });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 2 }, name: "Foe" });
    };
    const hideIt = (w) => { if (how !== "behind a wall") byName(w, "Verdigris").hidden = true; };      // a fight's start brings a creature the DM hid into it, and the DM cannot hide one in a fight: the mark is set directly, once the fight has begun
    const r = twinRun({
      setup,
      steps: [
        { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 } },
        turns(6),
        { by: "dm", act: (w) => ({ type: "legendary", actor: byName(w, "Verdigris").id, option: "pounce", to: { q: -5, r: 2 }, target: "fighter" }), allowError: true },
        { by: "dm", act: (w) => ({ type: "legendarySet", actor: byName(w, "Verdigris").id, set: { acts: 2 } }) },
        { by: "Pat", act: { type: "say", as: "fighter", text: "Anything?" } },
        { by: "Pat", send: { t: "history", limit: 200 } },
      ],
    }, { at: 1, hide: (w) => { hideIt(w); legendSet({ acts: 1, lair: true, show: true }, true)(w); }, plain: (w) => { hideIt(w); legendSet({ acts: 0 })(w); } });      // after the fight begins, while the dragon is still known: the counters change after that
    const d = byName(r.hidden.w, "Verdigris");
    assert.ok(d.legendary && d.legend.show && r.hidden.w.state.encounter.order.some((o) => o.id === d.id), "the dragon is in the fight, with show on, for the DM");
    const raw = JSON.stringify(r.hidden.raw.Pat);
    assert.ok(raw.includes('"between":true'), "the pause is sent (the accepted tell, leg-12)");
    for (const bad of ["\"legend\"", "offered", ...(how === "behind a wall" ? ["Verdigris"] : [])]) assert.ok(!raw.includes(bad), `${bad} was sent (${how}): ${raw.slice(Math.max(0, raw.indexOf(bad) - 200), raw.indexOf(bad) + 120)}`);
    for (const x of r.diffs) assert.fail(describe([x]));
  });
}

// ---- Legendary Resistance, L2a (docs/specs/legendary.md, Decision 9 and test 12) ----
// A save that is resisted is sent as any foe's successful save: its id, ability, outcome and DC, never the words "Legendary Resistance", a count or a roll.
// Worlds that differ only in the dragon's saves, its instruction and its uses left send every player the same bytes.
const lrSetup = (w) => {
  for (const [n, id] of [["Pat", "fighter"], ["Sam", "cleric"]]) w.state.entities[id].owner = w.ids[n];
  w.must({ type: "setting", key: "autoEngage", value: false });
  w.must({ type: "setting", key: "legendaryResistance", value: true });
  w.must({ type: "setting", key: "legendaryWindows", value: false });     // these test the saves, not the window (on by default since L4b)
  w.must({ type: "spawn", monster: "adult-green-dragon", at: { q: -3, r: 2 }, name: "Verdigris" });
  w.must({ type: "startEncounter", center: { q: -6, r: 2 }, radius: 8 });
  for (const e of Object.values(w.state.entities)) if (e.side === "party") e.hp = e.maxHp = 900;
};
// The dragon's saves are all the way up (it succeeds on its own) or all the way down (it fails), whatever the dice say.
const lrDragon = ({ bonus, how, spent }) => (w) => {
  const d = byName(w, "Verdigris");
  d.saveBonus = { str: bonus, dex: bonus, con: bonus, int: bonus, wis: bonus, cha: bonus };
  w.must({ type: "reactions", actor: d.id, set: { "legendary-resistance": how } });
  d.legend.resisted = spent;
};
const lrSteps = [
  { by: "dm", act: (w) => ({ type: "save", who: byName(w, "Verdigris").id, ability: "dex", dc: 14, damage: { dice: "4d6", type: "fire" } }) },
  { by: "dm", act: (w) => ({ type: "save", who: byName(w, "Verdigris").id, ability: "wis", dc: 14, condition: "paralyzed" }) },
  (w) => { for (let i = 0; i < 12 && current(w.state) !== "cleric"; i++) w.must({ type: "endTurn", actor: current(w.state) }); },
  { by: "Sam", act: (w) => ({ type: "cast", actor: "cleric", spell: "sacred-flame", target: byName(w, "Verdigris").id }) },
  { by: "Pat", act: { type: "say", as: "fighter", text: "It shrugged that off." } },
  { by: "dm", send: { t: "undo" } }, { by: "dm", send: { t: "redo" } },
  { by: "Pat", send: { t: "history", limit: 200 } },
];

test("legendary resistance: a dragon that succeeds on its own, with 2 or 3 uses left and `always` or `never`, is sent the same", () => {
  const r = twinRun({ setup: lrSetup, steps: lrSteps }, { hide: lrDragon({ bonus: 90, how: "always", spent: 1 }), plain: lrDragon({ bonus: 90, how: "never", spent: 0 }) });
  const raw = JSON.stringify(r.hidden.raw.Pat);
  assert.ok(raw.includes('"type":"save"') && raw.includes('"success":true'), "the players were told the dragon's saves");
  for (const x of r.diffs) assert.fail(describe([x]));
});

test("legendary resistance: a resisted save is sent as any foe's success, with none of its words, its count or its roll", () => {
  // The dragon fails every save by the dice and spends a use each time (`always`); in the other world it succeeds on its own and spends nothing.
  const r = twinRun({ setup: lrSetup, steps: lrSteps }, { hide: lrDragon({ bonus: -90, how: "always", spent: 0 }), plain: lrDragon({ bonus: 90, how: "never", spent: 0 }) });
  const d = byName(r.hidden.w, "Verdigris");
  assert.ok(d.legend.resisted >= 2, `the dragon resisted in the hidden world (${d.legend.resisted})`);
  const raw = JSON.stringify(r.hidden.raw.Pat);
  assert.ok(raw.includes('"type":"save"') && raw.includes('"success":true'), "sent as a success");
  for (const bad of ["Legendary Resistance", "legendary-resistance", "\"resisted\"", "shrugs", "\"legend\""]) assert.ok(!raw.includes(bad), `${bad} was sent`);
  for (const x of r.diffs) assert.fail(describe([x]));
});

test("legendary resistance: a dragon the party does not know of, resisting a called save, is sent the same as a goblin there", () => {
  const putIn = (monster) => (w) => {
    w.must({ type: "spawn", monster, at: { q: 4, r: -3 }, name: "Verdigris" });
    const e = byName(w, "Verdigris");
    e.abil = { ...e.abil, dex: 12 }; e.initBonus = 1;
    if (e.legendary) lrDragon({ bonus: -90, how: "always", spent: 0 })(w);
    else e.saveBonus = { dex: 90, wis: 90 };
  };
  const setup = (w) => {
    for (const [n, id] of [["Pat", "fighter"], ["Sam", "cleric"]]) w.state.entities[id].owner = w.ids[n];
    w.must({ type: "loadMap", map: wallMap() });
    w.must({ type: "setting", key: "autoEngage", value: false });
    w.must({ type: "setting", key: "sight", value: "los" });
    w.must({ type: "setting", key: "legendaryResistance", value: true });
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 2 }, name: "Foe" });
    w.putIn();
  };
  const r = twinRun({
    setup,
    steps: [
      { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 } },
      { by: "dm", act: (w) => ({ type: "save", who: byName(w, "Verdigris").id, ability: "dex", dc: 14, damage: { dice: "4d6", type: "fire" } }) },
      { by: "dm", act: (w) => ({ type: "save", who: byName(w, "Verdigris").id, ability: "wis", dc: 14, condition: "paralyzed" }) },
      { by: "Pat", act: { type: "say", as: "fighter", text: "Anything?" } },
      { by: "Pat", send: { t: "history", limit: 200 } },
    ],
  }, { hide: putIn("adult-green-dragon"), plain: putIn("goblin-warrior") });
  const d = byName(r.hidden.w, "Verdigris");
  assert.ok(d.legendary && d.legend.resisted === 2, `the dragon resisted twice for the DM (${d.legend?.resisted})`);
  const raw = JSON.stringify(r.hidden.raw.Pat);
  for (const bad of ["Verdigris", "Legendary Resistance", "legendary-resistance", "\"resisted\"", "\"legend\""]) assert.ok(!raw.includes(bad), `${bad} was sent: ${raw.slice(Math.max(0, raw.indexOf(bad) - 150), raw.indexOf(bad) + 100)}`);
  for (const x of r.diffs) assert.fail(describe([x]));
});

// ---- Legendary Resistance, L2b: asking the DM (docs/specs/legendary.md, Decisions 6 and 9, test 12) ----
// A dragon under `ask`: the action stops and the DM is asked. A player who does not run it is told only that the table waits, and only where the party can perceive the
// dragon. Worlds that differ only in the uses it has left (both above 0) are sent the same bytes through the questions, a use spent and a use declined, with undo and redo.
const answer = (take) => (w) => ({ type: "react", prompt: w.state.pending.n, take });
const askSteps = [
  { by: "dm", act: (w) => ({ type: "save", who: byName(w, "Verdigris").id, ability: "wis", dc: 14, condition: "paralyzed" }) },
  { by: "dm", act: answer("legendary-resistance") },
  (w) => { for (let i = 0; i < 12 && current(w.state) !== "cleric"; i++) w.must({ type: "endTurn", actor: current(w.state) }); },
  { by: "Sam", act: (w) => ({ type: "cast", actor: "cleric", spell: "sacred-flame", target: byName(w, "Verdigris").id }) },
  { by: "dm", act: answer(null) },
  { by: "Pat", act: { type: "say", as: "fighter", text: "Well?" } },
  { by: "dm", send: { t: "undo" } }, { by: "dm", send: { t: "redo" } },
  { by: "Pat", send: { t: "history", limit: 200 } },
];

test("legendary resistance: a dragon under `ask`, with 2 or 3 uses left, is sent the same through the question, a use spent and one declined", () => {
  const r = twinRun({ setup: lrSetup, steps: askSteps }, { hide: lrDragon({ bonus: -90, how: "ask", spent: 1 }), plain: lrDragon({ bonus: -90, how: "ask", spent: 0 }) });
  const d = byName(r.hidden.w, "Verdigris");
  assert.equal(d.legend.resisted, 2, "the DM spent one use, on top of the one already spent");
  const raw = JSON.stringify(r.hidden.raw.Pat);
  assert.ok(raw.includes('"waiting":true'), "the table was seen to wait");
  for (const bad of ["Legendary Resistance", "legendary-resistance", "\"resisted\"", "\"legend\"", "reactionAsked"]) assert.ok(!raw.includes(bad), `${bad} was sent: ${raw.slice(Math.max(0, raw.indexOf(bad) - 150), raw.indexOf(bad) + 100)}`);
  for (const x of r.diffs) assert.fail(describe([x]));
});

// A dragon the party does not know of, asked, and the same dragon with the instruction `never`: no player is sent anything that tells which.
test("legendary resistance: a dragon the party does not know of is sent the same whether the DM is asked (and declines) or it was set to `never`", () => {
  const putIn = (how) => (w) => {
    w.must({ type: "spawn", monster: "adult-green-dragon", at: { q: 4, r: -3 }, name: "Verdigris" });
    const e = byName(w, "Verdigris");
    e.abil = { ...e.abil, dex: 12 }; e.initBonus = 1;
    lrDragon({ bonus: -90, how, spent: 0 })(w);
  };
  const setup = (w) => {
    for (const [n, id] of [["Pat", "fighter"], ["Sam", "cleric"]]) w.state.entities[id].owner = w.ids[n];
    w.must({ type: "loadMap", map: wallMap() });
    w.must({ type: "setting", key: "autoEngage", value: false });
    w.must({ type: "setting", key: "sight", value: "los" });
    w.must({ type: "setting", key: "legendaryResistance", value: true });
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 2 }, name: "Foe" });
    w.putIn();
  };
  const decline = (w) => ({ type: "react", prompt: w.state.pending?.n ?? 0, take: null });
  const r = twinRun({
    setup,
    steps: [
      { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 } },
      { by: "dm", act: (w) => ({ type: "save", who: byName(w, "Verdigris").id, ability: "dex", dc: 14, damage: { dice: "4d6", type: "fire" } }) },
      { by: "dm", act: decline, allowError: true },
      { by: "dm", act: (w) => ({ type: "save", who: byName(w, "Verdigris").id, ability: "wis", dc: 14, condition: "paralyzed" }) },
      { by: "dm", act: decline, allowError: true },
      { by: "Pat", act: { type: "say", as: "fighter", text: "Anything?" } },
      { by: "Pat", send: { t: "history", limit: 200 } },
    ],
  }, { hide: putIn("ask"), plain: putIn("never") });
  const d = byName(r.hidden.w, "Verdigris");
  assert.ok(d.legendary && d.legend.resisted === 0 && d.cond.paralyzed, "the DM was declined twice, for the DM");
  assert.equal(JSON.stringify(r.hidden.raw.dm).split('"reactionAsked"').length - 1 >= 2, true, "the DM was asked twice in the hidden world");
  assert.ok(!JSON.stringify(r.plain.raw.dm).includes('"reactionAsked"'), "and never in the other");
  const raw = JSON.stringify(r.hidden.raw.Pat);
  for (const bad of ["Verdigris", "\"waiting\"", "Legendary Resistance", "legendary-resistance", "\"resisted\"", "\"legend\"", "reactionAsked"]) assert.ok(!raw.includes(bad), `${bad} was sent: ${raw.slice(Math.max(0, raw.indexOf(bad) - 150), raw.indexOf(bad) + 100)}`);
  for (const x of r.diffs) assert.fail(describe([x]));
});

// A question put to the DM about a dragon the party does not know of once bumped the table's question counter (`s.asked`), so the next question a player is asked carries a number one
// higher than in a world where that dragon is on `never` (#878, fixed: a question put to the DM alone is numbered from `askedDM`).
test("legendary resistance: a player's question after the DM was asked about a dragon they do not know of is numbered the same as with it on `never`", () => {
  const dragon = (how) => (w) => {
    const d = byName(w, "Verdigris");
    d.hidden = true;
    lrDragon({ bonus: -90, how, spent: 0 })(w);
  };
  const decline = (w) => ({ type: "react", prompt: w.state.pending?.n ?? 0, take: null });
  const r = twinRun({
    players: ["Pat", "Sam"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      w.must({ type: "setting", key: "autoEngage", value: false });
      w.must({ type: "setting", key: "legendaryResistance", value: true });
      for (const [id, q, r] of [["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      const sheet = { name: "Ka", class: "paladin", level: 5, subclass: "devotion", abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 16 }, skills: ["athletics", "religion"], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"] };
      s.entities.fighter = makeEntity(derive(sheet).record, { id: "fighter", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, owner: w.ids.Pat, ownerName: "Pat" });
      Object.assign(s.entities.fighter, { hp: 500, maxHp: 500 });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 }, name: "Seen" });
      Object.assign(byName(w, "Seen"), { hp: 500, maxHp: 500, ac: 1 });
      w.must({ type: "spawn", monster: "adult-green-dragon", at: { q: 6, r: 3 }, name: "Verdigris" });
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 4 });
      turnOf(w, "fighter");
    },
    steps: [
      { by: "dm", act: (w) => ({ type: "save", who: byName(w, "Verdigris").id, ability: "wis", dc: 14, condition: "paralyzed" }) },
      { by: "dm", act: decline, allowError: true },
      { by: "Pat", act: () => ({ type: "hitChoices", actor: "fighter", set: { "divine-smite": "ask" } }) },
      { by: "Pat", act: (w) => ({ type: "attack", actor: "fighter", attack: "longsword", target: byName(w, "Seen").id }) },
      { by: "Pat", act: (w) => ({ type: "react", prompt: w.state.pending.n, take: "divine-smite", slot: 2 }) },
      { by: "Pat", send: { t: "history", limit: 200 } },
    ],
  }, { hide: dragon("ask"), plain: dragon("never") });
  for (const x of r.diffs) assert.fail(describe([x]));
});

// The same, for a dragon the party can see: asked and declined, or on `never`. The table is seen to wait for the one and not the other (Decision 9, "what a pause tells":
// accepted), so the scenario compares what the players are sent apart from that: the waiting prompt and the seq it takes.
test("legendary resistance: a visible dragon asked and declined, or on `never`: the players differ only by the table waiting", () => {
  const r = twinRun({ setup: lrSetup, steps: [
    { by: "dm", act: (w) => ({ type: "save", who: byName(w, "Verdigris").id, ability: "wis", dc: 14, condition: "paralyzed" }) },
    { by: "dm", act: (w) => ({ type: "react", prompt: w.state.pending?.n ?? 0, take: null }), allowError: true },
    { by: "Pat", act: { type: "say", as: "fighter", text: "Well?" } },
  ], final: false }, { hide: lrDragon({ bonus: -90, how: "ask", spent: 0 }), plain: lrDragon({ bonus: -90, how: "never", spent: 0 }) });
  assert.ok(JSON.stringify(r.hidden.raw.Pat).includes('"waiting":true'), "the table was seen to wait in the asked world");
  assert.ok(!JSON.stringify(r.plain.raw.Pat).includes('"waiting":true'));
  const raw = JSON.stringify(r.hidden.raw.Pat);
  for (const bad of ["Legendary Resistance", "legendary-resistance", "\"resisted\"", "\"legend\"", "reactionAsked"]) assert.ok(!raw.includes(bad), `${bad} was sent`);
  const d = byName(r.hidden.w, "Verdigris");
  assert.ok(d.cond.paralyzed && d.legend.resisted === 0, "declined, so it applied, as on `never`");
});

// ---- Telekinesis (#911): a player's cast that moves a seen foe onto the space of a creature the party does not know of ----
// The foe lands where it was put, as on a bare cell, and the DM alone is told to settle it (the teleport rule): moving it to the next free space
// would tell the players something stands there.
test("telekinesis: a seen foe moved onto a hidden creature's space is sent the same as onto an empty one; the DM is told", () => {
  const { hidden } = twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", -6, 0], ["rogue", -6, 1], ["wizard", 0, 0], ["cleric", -6, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", level: 9, spells: [...s.entities.wizard.spells, "telekinesis"], slots: { ...s.entities.wizard.slots, 5: 1 }, slotsMax: { ...s.entities.wizard.slotsMax, 5: 1 } });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 0 }, name: "Lifted" });
      byName(w, "Lifted").saveBonus = { ...byName(w, "Lifted").saveBonus, str: -40 };
      w.must({ type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
      turnOf(w, "wizard");
    },
    steps: [
      { by: "Pat", act: (w) => ({ type: "cast", actor: "wizard", spell: "telekinesis", slot: 5, targets: [byName(w, "Lifted").id], hex: { q: 6, r: 3 } }) },
      { by: "Pat", act: { type: "say", as: "wizard", text: "Stay there." } },
    ],
  }, {
    // Spawned outside the arena (one spawned inside joins the fight and is revealed, by design), then stood on the space, out of the fight.
    hide: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -9, r: -3 }, name: "Ghost", hidden: true }); const g = byName(w, "Ghost"); g.pos = { ...g.pos, q: 6, r: 3 }; },
    plain: (w) => { burn(w, { q: -9, r: -3 }); },
  });
  assert.ok(/did not know of/.test(JSON.stringify(hidden.raw.dm)), "the DM is told");
});

// ---- Conjure Elemental (#921): a zone that holds one creature, and a held creature the party does not know of ----
// The spirit forces no one while a creature is Restrained by it. If that creature is one the party does not know of (hidden by the DM after it was held), the spirit holds it all the same
// (the rule does not ask who knows), and a creature the party sees that starts its turn beside the spirit is simply not forced. The players are sent no event, so what they could tell is only that
// the spirit did nothing to a creature it could have forced. So for a party caster a held creature the party does not know of does not count (zones.js `trigger`): the zone goes off as if empty, and the DM alone is told.
test("conjure elemental: a hidden creature held by the spirit changes what the party is sent: a seen foe beside the spirit is forced the same with and without it (the zone goes off as if empty, #921)", () => {
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", -3, 0], ["rogue", -3, 1], ["cleric", 0, 0], ["wizard", -3, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.cleric.spells, "conjure-elemental"], slots: { ...s.entities.cleric.slots, 5: 1 }, slotsMax: { ...s.entities.cleric.slotsMax, 5: 1 } });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Seen" });
      byName(w, "Seen").saveBonus = { dex: -100 };
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 });
      turnOf(w, "cleric");
    },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "cleric", spell: "conjure-elemental", slot: 5, choice: "fire", hex: { q: 4, r: 0 } } },
      { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
      { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
      { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
      { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
      { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
    ],
  }, {
    at: 1,
    // A creature outside the arena that the spirit has Restrained, and the DM has hidden since.
    hide: (w) => {
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -9, r: -3 }, name: "Ghost", hidden: true });
      const g = byName(w, "Ghost"), fx = w.state.effects.find((x) => x.name === "Conjure Elemental");
      g.cond.restrained = { effect: fx.id };
      fx.parts.push({ target: g.id, cond: "restrained" });
    },
    plain: (w) => { burn(w, { q: -9, r: -3 }); },
  });
});

// ---- Goodberry (#925): berries a hidden creature holds, and one it dropped, vanish when the spell ends without telling a player anything ----
test("goodberry: berries a hidden creature holds, and a pile it left, vanishing with the spell's end are sent the same as with no creature there", () => {
  const { hidden } = twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
      w.putIn();
    },
    steps: [
      { by: "Pat", act: { type: "say", as: "fighter", text: "Nothing yet." } },
      { by: "dm", act: { type: "advanceTime", minutes: 30 } },
      { by: "Pat", act: { type: "say", as: "fighter", text: "Half an hour." } },
      { by: "dm", act: { type: "advanceTime", minutes: 31 } },          // the spell's hour is up
      { by: "Pat", act: { type: "say", as: "fighter", text: "An hour." } },
    ],
  }, {
    hide(w) {
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost", hidden: true });
      const g = byName(w, "Ghost");
      const fx = startEffect(w.state, { name: "Goodberry", spell: "goodberry", source: g.id, duration: "1 hour" });
      g.sheet = { name: "Ghost", class: "druid", level: 3, subclass: "land", abilities: { str: 10, dex: 14, con: 14, int: 12, wis: 16, cha: 10 }, skills: ["nature", "perception"], choices: { "primal-order": "warden" }, weapons: ["quarterstaff"],
        items: [{ id: "i1", item: "goodberry", from: fx.id }, { id: "i2", item: "goodberry", from: fx.id }] };
      fx.parts.push({ target: g.id, items: { item: "goodberry", name: "Goodberry" } });
      g.kind = "pc";
      assert.ok(apply(w.state, { type: "drop", actor: g.id, item: "i2" }, { role: "dm", userId: "dm" }).ok);       // a pile of its own, which players are not told of (applied to the state: an action sent would be a message)
    },
    plain: (w) => { burn(w, { q: 5, r: 0 }); w.state.seq++; },
  });
  const g = byName(hidden.w, "Ghost");
  assert.deepEqual(g.sheet.items ?? [], [], "the hidden creature's berries are gone");
  assert.equal(hidden.w.state.map.objects.some((o) => o.contents?.some((x) => x.item === "goodberry")), false, "and the pile it left");
  assert.ok(!JSON.stringify(hidden.raw.Pat).includes("oodberry"), "Pat was told nothing of them");
  assert.ok(JSON.stringify(hidden.raw.dm).includes("Goodberry"), "the DM's own stream has the effect's end, so the check above is not empty");
});

// ---- the DM's map edits in a region the party has not explored (#945) ----
// Preparing a room tells the players nothing. The party stands far from it: a mapEdit ends in `lookAround` (engine/world.js, editMap), as a
// move does, so a party that already stands beside an unrevealed room it has not yet "looked" into (the DM's `place` does not look) is shown
// the room by any edit at all, wherever the edit is. That is the party's sight, the same in both worlds once they have looked, not the edit's.
const prepEdits = {
  statue: { op: "object", object: { id: "st1", def: "statue", level: "ground", at: { q: 10, r: 0 } } },
  paint: { op: "tile", level: "ground", at: { q: 10, r: 0 }, tile: { t: "stone" } },
  wall: { op: "wall", wall: { id: "pw", level: "ground", kind: "wall", a: [70, -1.4433756729740645], b: [70, 1.4433756729740645] } },
};
const prepTwin = (edit, away) => twinRun({ ...STONE(), setup(w) { STONE().setup(w); if (away) w.must({ type: "place", actor: "wizard", to: { q: -8, r: 7 } }); unexploredEast(w); },
  steps: [{ by: "Pat", act: { type: "move", actor: "fighter", to: { q: -7, r: 4 } } }, { by: "Pat", act: { type: "say", as: "wizard", text: "Done." } }] },
{ hide: (w) => { w.must({ type: "mapEdit", ops: [edit] }); }, plain: () => {} });
for (const [name, edit] of Object.entries(prepEdits)) test(`mapEdit ${name} inside an unexplored region is sent to no player (#945)`, () => {
  const r = prepTwin(edit, true);
  assert.equal(r.hidden.w.state.map.regions.find((x) => x.id === "r1").revealed, false, "the region stayed unrevealed");
  noDiffs(r);
});
test("mapEdit beside a party that has not yet looked into the room it stands by shows the room, wherever the edit is (#945: the party's sight, not the edit's)", () => {
  const r = prepTwin(prepEdits.statue, false);
  assert.equal(r.plain.w.state.map.regions.find((x) => x.id === "r1").revealed, false);
  assert.equal(r.hidden.w.state.map.regions.find((x) => x.id === "r1").revealed, true, "editMap's lookAround (world.js) revealed it");
});

// ---- Wall of Stone (#943): panels across a region the party has not been shown, and creatures the party does not know of that a panel cuts or that stand where a pushed creature lands ----
// The wall is laid by the same rule in both worlds: a seen creature it cuts is pushed to the caster's side, to the nearest cell the caster's side knows to be free (a hidden creature there
// does not make it choose another: the creature lands as it was put, and the DM alone is told), and a hidden creature the wall cuts is moved without a word. The walls are sent only
// as far as the party has been shown the ground.
const stoneWorld = (extra = {}) => ({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", 4, 0], ["rogue", -6, 1], ["wizard", 0, 0], ["cleric", -6, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "wall-of-stone"], slots: { ...s.entities.wizard.slots, 5: 2 }, slotsMax: { ...s.entities.wizard.slotsMax, 5: 2 } });
    if (extra.region) {
      const east = Object.keys(s.map.levels[0].tiles).filter((k) => { const [q, r] = k.split(",").map(Number); return 5 * (q + r / 2) > 19; });
      s.map.regions = [{ id: "east", name: "East", level: "ground", hexes: east, revealed: false }];
    }
  },
  steps: [
    { by: "Pat", act: { type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, hex: { q: 4, r: 0 } } },
    (w) => assert.equal(w.state.map.walls.filter((x) => x.from).length, 10, "the wall stands in this world"),
    { by: "Pat", act: (w) => ({ type: "endEffect", effect: w.state.effects.find((x) => x.spell === "wall-of-stone").id }) },
    (w) => assert.equal(w.state.map.walls.length, 0, "and comes down"),
  ],
});
// Hidden creatures are spawned far off the line and then stood where the script wants them (one spawned in the open would be seen).
const stoneGhost = (name, to) => (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -9, r: -3 }, name, hidden: true }); const g = byName(w, name); g.pos = { ...g.pos, ...to }; };
test("wall of stone: a hidden creature cut by the wall, and one standing where the seen creature is pushed to, are sent the same as with none; the DM is told", () => {
  const { hidden } = twin(stoneWorld(), {
    // (3,2) lies on the line x = 20 feet and is cut; (3,0) is the first cell the fighter, cut at (4,0), would be pushed to.
    hide: (w) => { stoneGhost("Cut", { q: 3, r: 2 })(w); stoneGhost("Landing", { q: 3, r: 0 })(w); },
    plain: (w) => { burn(w, { q: -9, r: -3 }); burn(w, { q: -9, r: -3 }); },
  });
  assert.ok(/does not know of/.test(JSON.stringify(hidden.raw.dm)) || /Wall of Stone/.test(JSON.stringify(hidden.raw.dm)), "the DM is told");
  const st = hidden.w.state, f = st.entities.fighter;
  assert.ok(5 * (f.pos.q + f.pos.r / 2) < 20, "the seen creature was pushed to the caster's side");
  const all = Object.values(st.entities).filter((e) => !e.dead);
  assert.ok(!all.some((a) => all.some((b) => b !== a && a.pos.q === b.pos.q && a.pos.r === b.pos.r)), "nobody shares a space: the unknown creatures were moved");
  assert.ok(all.filter((e) => e.hidden).length === 2, "and stayed hidden: the spaces they went to are out of the party's sight");
});
test("wall of stone: a solid object in a region the party has not been shown does not refuse a player's cast, in the world with it or without; the DM is told", () => {
  const { hidden } = twin(stoneWorld({ region: true }), {
    hide: (w) => { w.state.map.objects.push({ id: "stat", def: "statue", level: "ground", at: { q: 5, r: -2 }, state: "standing" }); },
    plain: () => {},
  });
  assert.ok(/runs through/.test(JSON.stringify(hidden.raw.dm)), "the DM is told");
  assert.equal(hidden.w.state.map.walls.filter((x) => x.from).length, 0, "the wall was taken down again at the end of the script");
});
test("wall of stone: panels across a region not yet shown, with a hidden creature in it, are sent as ordinary walls clipped to what the party knows", () => {
  twin(stoneWorld({ region: true }), {
    hide: (w) => { stoneGhost("InEast", { q: 6, r: 2 })(w); stoneGhost("OnLine", { q: 5, r: -2 })(w); },
    plain: (w) => { burn(w, { q: -9, r: -3 }); burn(w, { q: -9, r: -3 }); },
  });
});
// ---- Reverse Gravity (#939): a creature the party does not know of inside the cylinder is lifted, held and dropped without changing what the players are sent ----
test("reverse gravity: a hidden creature that walks into the cylinder, is lifted, held and dropped at the end is sent the same as with none", () => {
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", -3, 0], ["rogue", -3, 1], ["cleric", -4, 0], ["wizard", -3, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "reverse-gravity"], slots: { ...s.entities.wizard.slots, 7: 1 }, slotsMax: { ...s.entities.wizard.slotsMax, 7: 1 }, hp: 900, maxHp: 900 });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Seen" });
      Object.assign(byName(w, "Seen"), { hp: 900, maxHp: 900 });
    },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "reverse-gravity", slot: 7, hex: { q: 0, r: 0 } } },
      // A creature the party does not know of walks into the cylinder after the cast (one caught by the cast itself is revealed by the cast, as any area spell reveals it, casting.js).
      { by: "dm", act: (w) => ({ type: "move", actor: byName(w, "Ghost")?.id ?? "none", to: { q: 10, r: 0 } }), allowError: true },
      (w) => { const g = byName(w, "Ghost"); if (g) assert.equal(g.pos.z, 100, "the hidden creature was lifted"); },
      { by: "Pat", act: { type: "setting", key: "autoEngage", value: false }, allowError: true },
      { by: "dm", act: (w) => ({ type: "endEffect", actor: "wizard", effect: w.state.effects.find((x) => x.spell === "reverse-gravity").id }) },
      (w) => { const g = byName(w, "Ghost"); if (g) assert.equal(g.pos.z, 0, "and dropped"); },
    ],
  }, {
    hide: (w) => {
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 12, r: 0 }, name: "Ghost", hidden: true });
      Object.assign(byName(w, "Ghost"), { hp: 900, maxHp: 900 });
    },
    plain: (w) => { burn(w, { q: 12, r: 0 }); },
  });
});

test("reverse gravity: a hidden secret door (its state blocks movement) beside a creature the cast lifts gives it no save to grab, so the players are sent the same as with none", () => {
  // The sample objects that block are not hidden (a secret door is drawn to players as the wall it passes for), so a hidden plate is made to block here: only the hidden rule stands between it and a grab.
  const was = CONTENT.objects["pressure-plate"].states.hidden.blocks;
  CONTENT.objects["pressure-plate"].states.hidden.blocks = ["move"];
  try { twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", -3, 0], ["rogue", -3, 1], ["cleric", -4, 0], ["wizard", -3, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "reverse-gravity"], slots: { ...s.entities.wizard.slots, 7: 1 }, slotsMax: { ...s.entities.wizard.slotsMax, 7: 1 } });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Seen" });
      Object.assign(byName(w, "Seen"), { hp: 900, maxHp: 900, saveBonus: { dex: 100 } });
    },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "reverse-gravity", slot: 7, hex: { q: 0, r: 0 } } },
      (w) => assert.equal(byName(w, "Seen").pos.z, 100, "the goblin rose whether or not the object was there"),
    ],
  }, { hide: (w) => { w.state.map.objects.push({ id: "plateX", def: "pressure-plate", level: w.state.map.levels[0].id, at: { q: 3, r: 0 }, state: "hidden" }); w.must({ type: "setting", key: "engageRange", value: 30 }); }, plain: (w) => { w.must({ type: "setting", key: "engageRange", value: 30 }); } });
 } finally { CONTENT.objects["pressure-plate"].states.hidden.blocks = was; }
});

// ---- Glyph of Warding (#953, docs/specs/rules-expansion.md, C3 twins 1 to 5): a glyph the party does not know of is a bare cell to every player ----
// The hidden thing is the glyph itself: its objects (state `hidden`) and the lasting effect that holds it, made by the setup as the cast makes them (the plain world burns the same counter).
const glyphIn = (w, { source: named = "wizard", cells = [[2, 1]], state = "hidden", within, on = "enter", feet, types, who, dc = 40 } = {}) => {
  const s = w.state, level = s.map.levels[0].id, source = s.entities[named] ? named : byName(w, named).id;      // a creature by its id, or by its name
  const fx = startEffect(s, { name: "Glyph of Warding", spell: "glyph-of-warding", source, conc: false, duration: "until dispelled", level: 3 });
  const ids = cells.map(([q, r]) => {
    const id = `gl${++s.seq}`;
    s.map.objects.push({ id, def: "glyph", level, at: { q, r }, state, dc: { find: dc, save: 15 }, glyph: { fx: fx.id, on, ...(feet ? { feet } : {}), ...(types ? { types } : {}), ...(who ? { who } : {}), ...(within ? { within } : {}), from: { q: cells[0][0], r: cells[0][1], z: 0 } } });
    return id;
  });
  fx.glyph = { kind: "rune", steps: [{ save: "dex", half: true, onFail: [{ damage: "5d8", type: "fire" }] }], src: { dc: 15, name: "Glyph of Warding", level: 3, caster: source, side: s.entities[source]?.side ?? "foe" }, area: { shape: "sphere", size: 20 } };
  fx.parts.push({ target: source, glyph: { map: s.map.id, ids } });
};
const glyphPair = (opts) => ({ hide: (w) => glyphIn(w, opts), plain: (w) => { w.state.seq += (opts?.cells ?? [[2, 1]]).length + 1; } });
const GLYPH = (steps, extra = {}) => ({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "mapEdit", ops: [{ op: "tile", level: s.map.levels[0].id, at: { q: 0, r: 0 }, tile: { t: "grass" } }] });      // the flattened ground reaches the players' memory of the map, as an edit's would, in both worlds
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -2, 0], ["rogue", -3, 1], ["cleric", -3, 0], ["wizard", 0, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "misty-step"], slots: { ...s.entities.wizard.slots, 2: 2 }, slotsMax: { ...s.entities.wizard.slotsMax, 2: 2 } });
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Caster" });
    extra.setup?.(w);
  },
  steps,
});
test("glyph of warding (twin 1): a hostile caster's hidden glyph on a cell the party walks beside, its DC above passive Perception, is sent the same as a bare cell", () => {
  twin(GLYPH([
    { by: "Pat", act: { type: "move", actor: "wizard", to: { q: 1, r: 0 } } },
    { by: "Pat", act: { type: "move", actor: "wizard", to: { q: 3, r: 0 } } },
    { by: "Pat", act: { type: "move", actor: "wizard", to: { q: 2, r: -1 } } },
  ]), glyphPair({ source: "Caster" }));
});
test("glyph of warding (twin 2): the party's Search that fails against the glyph, with the same dice, is sent the same as against a bare cell", () => {
  twin(GLYPH([
    { by: "Pat", act: { type: "move", actor: "wizard", to: { q: 1, r: 0 } } },
    { by: "Pat", act: { type: "search", actor: "wizard" } },
    { by: "Pat", act: { type: "search", actor: "wizard" } },
  ]), glyphPair({ cells: [[2, 0], [2, 1]] }));
});
test("glyph of warding (twin 3): a glyph in a chest, set for types that exclude the party, is sent the same when the party opens the chest", () => {
  const chest = (w) => { w.state.map.objects.push({ id: "chest1", def: "chest", level: w.state.map.levels[0].id, at: { q: 1, r: 0 }, state: "closed" }); };
  twin(GLYPH([
    { by: "Pat", act: { type: "use", actor: "wizard", object: "chest1", verb: "open" } },
    { by: "Pat", act: { type: "use", actor: "wizard", object: "chest1", verb: "close" } },
  ], { setup: chest }), { hide: (w) => glyphIn(w, { source: "Caster", cells: [[1, 0]], within: "chest1", on: "use", types: ["aberration"] }), plain: (w) => { w.state.seq += 2; } });
});
test("glyph of warding (twin 4): a hidden glyph held by an effect whose caster is one of the party leaves the effect list, and the cast of anything else, as sent with none", () => {
  twin(GLYPH([
    { by: "Pat", act: { type: "move", actor: "wizard", to: { q: 1, r: 0 } } },
    { by: "Pat", act: { type: "cast", actor: "wizard", spell: "misty-step", slot: 2, hex: { q: -1, r: 0 } } },
  ]), glyphPair({ source: "wizard", cells: [[3, 2]] }));
});
test("glyph of warding (twin 5): a creature teleported onto a hidden glyph does not set it off, and the players are sent the same as with a bare cell (the DM alone is told)", () => {
  const { hidden } = twin(GLYPH([
    { by: "Pat", act: { type: "cast", actor: "wizard", spell: "misty-step", slot: 2, hex: { q: 2, r: 0 } } },
    { by: "Pat", act: { type: "move", actor: "wizard", to: { q: 1, r: 0 } } },
  ]), glyphPair({ source: "Caster", cells: [[2, 0]] }));
  assert.ok(/teleported onto/.test(JSON.stringify(hidden.raw.dm)), "the DM is told");
  assert.ok(!/teleported onto/.test(JSON.stringify(hidden.raw.Pat)), "the player is not");
});

test("glyph of warding (twin 6): a player's endEffect aimed at a hidden glyph's effect is answered as an id that names nothing; the DM ending a hidden party glyph's effect tells the players no event", () => {
  twin(GLYPH([
    { by: "Pat", act: (w) => ({ type: "endEffect", actor: "wizard", effect: w.state.effects.find((x) => x.glyph)?.id ?? "fx999" }), allowError: true },
    { by: "Pat", act: { type: "endEffect", actor: "wizard", effect: "fx999" }, allowError: true },
  ], { setup: (w) => { w.must({ type: "place", actor: byName(w, "Caster").id, to: { q: 1, r: 1 } }); } }), glyphPair({ source: "Caster", cells: [[2, 1]] }));
  twin(GLYPH([
    { by: "dm", act: (w) => ({ type: "endEffect", effect: w.state.effects.find((x) => x.glyph)?.id ?? "fx999" }), allowError: true },
  ]), glyphPair({ source: "wizard", cells: [[3, 2]] }));
});
// The cast is seen in both worlds (the caster is in sight); what differs is the one hidden thing, where the glyph is: on the cell beside the party's path, or on the far side of the caster.
test("glyph of warding (twin 7): a visible monster really casts it through apply(); where its hidden glyph lies is not told by the cast or by the party walking past", () => {
  const goblin = (w) => { const g = byName(w, "Caster"); Object.assign(g, { spells: ["glyph-of-warding"], slots: { 3: 1 }, slotsMax: { 3: 1 }, level: 5 }); };
  twin(GLYPH([
    { by: "dm", act: (w) => ({ type: "cast", actor: byName(w, "Caster").id, spell: "glyph-of-warding", slot: 3, choice: "fire", at: w.glyphAt }) },
    { by: "Pat", act: { type: "move", actor: "wizard", to: { q: 2, r: 0 } } },
    { by: "Pat", act: { type: "move", actor: "wizard", to: { q: 4, r: 0 } } },
  ], { setup: goblin }), { hide: (w) => { w.glyphAt = { q: 5, r: 0 }; }, plain: (w) => { w.glyphAt = { q: 7, r: 0 }; } });
});
test("glyph of warding (twin 8): an `enter` glyph set for types or foes that exclude the party creature walking over it is sent the same as a bare cell", () => {
  for (const opts of [{ types: ["aberration"] }, { who: "foes" }]) {
    twin(GLYPH([
      { by: "Pat", act: { type: "move", actor: "wizard", to: { q: 1, r: 0 } } },
      { by: "Pat", act: { type: "move", actor: "wizard", to: { q: 2, r: 0 } } },
      { by: "Pat", act: { type: "move", actor: "wizard", to: { q: 3, r: 0 } } },
    ]), glyphPair({ source: opts.who ? "wizard" : "Caster", cells: [[2, 0]], ...opts }));
  }
});

// ---- Symbol and dispelling a glyph (#957, docs/specs/rules-expansion.md, C3 twins 6 and 7, numbered after Glyph of Warding's eight) ----
// The party's wizard really casts Symbol through apply(); a hidden creature stands in the Sphere when the fighter sets it off, and another walks in after. The ghosts are made last and their saves come
// after every seen creature's, so the dice and the ids the players are sent are the same in a world with none (the plain world burns the ids a ghost costs the setup).
const SYMBOL_WORLD = (steps, extra = {}) => ({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "mapEdit", ops: [{ op: "tile", level: s.map.levels[0].id, at: { q: 0, r: 0 }, tile: { t: "grass" } }] });      // the flattened ground reaches the players' memory of the map, as an edit's would, in both worlds
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["wizard", -7, 0], ["fighter", -3, 0], ["rogue", -4, 4], ["cleric", 10, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", level: 13, spells: [...s.entities.wizard.spells, "symbol"], slots: { 7: 1 }, slotsMax: { 7: 1 } });
    Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
    Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat", level: 13, spells: [...s.entities.cleric.spells, "dispel-magic"], slots: { 3: 2, 7: 1 }, slotsMax: { 3: 2, 7: 1 } });
    for (const e of Object.values(s.entities)) { e.hp = e.maxHp = 900; e.abil.wis = 1; }
    extra.setup?.(w);
  },
  steps,
});
const symbolGhost = (name, at) => (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at, name, hidden: true }); Object.assign(byName(w, name), { hp: 900, maxHp: 900, saveBonus: { wis: -100, con: -100 } }); };
test("symbol (twin 9): a hidden creature in the Sphere when it goes off, and another that walks in after, are stunned and sent the same as a world with neither", () => {
  for (const choice of ["stunning", "death"]) {
    const { hidden } = twin(SYMBOL_WORLD([
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "symbol", slot: 7, choice, at: { q: -6, r: 0 } } },
      { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -6, r: 0 } } },
      { by: "dm", act: (w) => ({ type: "move", actor: byName(w, "Later")?.id ?? "none", to: { q: 5, r: 0 } }), allowError: true },
      (w) => {
        const inside = byName(w, "Inside"), later = byName(w, "Later");
        if (!inside) return;
        if (choice === "stunning") { assert.ok(inside.cond.stunned, "the ghost in the Sphere is stunned"); assert.ok(later.cond.stunned, "the ghost that walked in is stunned"); }
        else { assert.ok(inside.hp < 900, "and hurt"); assert.ok(later.hp < 900); }
        assert.ok(inside.hidden && later.hidden, "and stayed hidden");
      },
      { by: "Pat", act: { type: "endTurn", actor: "fighter" }, allowError: true },
    ]), {
      hide: (w) => { symbolGhost("Inside", { q: -2, r: 1 })(w); symbolGhost("Later", { q: 12, r: 0 })(w); },
      plain: (w) => { burn(w, { q: -2, r: 1 }); burn(w, { q: 12, r: 0 }); },
    });
    assert.ok(/went off/.test(JSON.stringify(hidden.raw.dm)), "the DM is told the Sphere is up");
  }
});
test("dispel magic at a glyph (twin 10): a player aimed at a hidden glyph's cell is answered as for an id that names nothing, in a world with the glyph and in one without", () => {
  twin(SYMBOL_WORLD([
    { by: "Pat", act: (w) => ({ type: "cast", actor: "cleric", spell: "dispel-magic", slot: 7, object: w.state.map.objects.find((o) => o.def === "glyph")?.id ?? "gl9999" }), allowError: true },
    { by: "Pat", act: { type: "cast", actor: "cleric", spell: "dispel-magic", slot: 7, object: "gl9999" }, allowError: true },
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -5, r: 0 } } },
    (w) => assert.equal(w.state.entities.cleric.slots[7], 1, "nothing was spent"),
  ], { setup: (w) => { w.must({ type: "place", actor: "cleric", to: { q: -5, r: 1 } }); } }), glyphPair({ source: "wizard", cells: [[-6, 1]] }));
});
test("symbol (twin 11): one seen creature in the Sphere and a hidden one in the hidden world only roll Death's dice the same (always shared)", () => {
  twin(SYMBOL_WORLD([
    { by: "Pat", act: { type: "cast", actor: "wizard", spell: "symbol", slot: 7, choice: "death", at: { q: -6, r: 0 } } },
    { by: "Pat", act: { type: "move", actor: "wizard", to: { q: -6, r: 0 } } },
  ], { setup: (w) => { w.must({ type: "place", actor: "fighter", to: { q: 11, r: 0 } }); w.must({ type: "place", actor: "rogue", to: { q: 11, r: 1 } }); } }), {
    hide: (w) => { symbolGhost("Inside", { q: -2, r: 1 })(w); },
    plain: (w) => { burn(w, { q: -2, r: 1 }); },
  });
});

// ---- travel: sigils (#961, C4 Engine 1): a creature the party does not know of that knows the sigil of a circle at a place the party does not know ----
// The hidden thing is the monster's own knowledge: in one world it knows the sigil of the vault's circle, in the other of the cellar's (both places are in
// both packs and neither is known to the party). The party's own list (the wizard's, a circle at the tavern the party knows) is sent in both.
function sigilPack() {
  const p = riverPack();
  const circle = (m, sigil) => {
    const at = m.starts[0];
    m.objects.push({ id: "ring", def: "teleportation-circle", at: { q: at.q, r: at.r }, level: "ground", state: "inscribed" });
    m.entries.push({ id: "circle", name: "The circle", kind: "circle", object: "ring", sigil });
    m.starts.push({ q: at.q, r: at.r, level: "ground", entry: "circle" });
  };
  circle(p.maps["tavern-map"], "Sun over wave");
  for (const [id, name, sigil] of [["vault", "Hidden Vault", "SECRET-VAULT-SIGIL"], ["cellar", "Plain Cellar", "PLAIN-CELLAR-SIGIL"]]) {
    p.maps[`${id}-map`] = { ...structuredClone(p.maps["tavern-map"]), id: `${id}-map`, name };
    p.maps[`${id}-map`].entries = p.maps[`${id}-map`].entries.filter((e) => e.id !== "circle");
    p.maps[`${id}-map`].objects = p.maps[`${id}-map`].objects.filter((o) => o.id !== "ring");
    p.maps[`${id}-map`].starts = p.maps[`${id}-map`].starts.filter((s) => s.entry !== "circle");
    circle(p.maps[`${id}-map`], sigil);
    p.nodes.push({ id, kind: "map", scale: "tactical", parent: "continent", map: `${id}-map`, name });
  }
  return p;
}
test("sigils: a monster's sigil to a place the party does not know is in nothing any player is sent, and the party's own list is", () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-twin-"));
  dirs.push(dir);
  const { plain, hidden } = twin({
    tables: () => worldAssets(() => createAssets({ dir })),
    mask: (w) => Object.values(w.t.world?.assets ?? {}).map((a) => a.id),
    setup(w) {
      w.dm.say({ t: "world", pack: sigilPack() });
      assert.equal(w.last("dm", "error")?.error, undefined);
      for (const id of ["fighter", "rogue"]) w.state.entities[id].owner = w.ids.Pat;
      for (const id of ["cleric", "wizard"]) w.state.entities[id].owner = w.ids.Sam;
      w.must({ type: "loadMap", node: "keep", entry: "gate" });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost", hidden: true });
    },
    steps: [
      { by: "dm", act: { type: "sigil", who: "wizard", node: "tavern", entry: "circle" } },
      { by: "dm", act: (w) => ({ type: "sigil", who: byName(w, "Ghost").id, node: w.variant === "hidden" ? "vault" : "cellar", entry: "circle" }) },
      { by: "Pat", act: { type: "sigil", who: "fighter", node: "tavern", entry: "circle" } },       // a player cannot: refused the same
      { by: "dm", act: { type: "advanceTime", minutes: 5 } },
      { by: "Sam", send: { t: "history", types: ["sigil"] } },
    ],
  }, () => {});
  for (const who of ["Pat", "Sam"]) for (const world of [plain, hidden]) {
    const sent = JSON.stringify(world.raw[who]);
    for (const raw of ["SECRET-VAULT-SIGIL", "PLAIN-CELLAR-SIGIL", "Hidden Vault", "Plain Cellar", "vault", "cellar"]) assert.ok(!sent.includes(raw), `${who} was sent ${raw}`);
    assert.ok(sent.includes("Sun over wave"), `${who} is sent the party's own sigil`);
  }
  assert.ok(JSON.stringify(hidden.raw.dm).includes("SECRET-VAULT-SIGIL"), "the DM is told of the monster's sigil");
});

// The same, where the monster's circle is at a place the party knows (the tavern, once the wizard has its sigil): only the party creatures' lists may be sent.
test("sigils: a hidden monster given the sigil of a circle at a place the party knows is sent to no player (the party's own list is)", () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-twin-"));
  dirs.push(dir);
  const { plain, hidden } = twin({
    tables: () => worldAssets(() => createAssets({ dir })),
    mask: (w) => Object.values(w.t.world?.assets ?? {}).map((a) => a.id),
    setup(w) {
      w.dm.say({ t: "world", pack: sigilPack() });
      assert.equal(w.last("dm", "error")?.error, undefined);
      for (const id of ["fighter", "rogue"]) w.state.entities[id].owner = w.ids.Pat;
      for (const id of ["cleric", "wizard"]) w.state.entities[id].owner = w.ids.Sam;
      w.must({ type: "loadMap", node: "keep", entry: "gate" });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost", hidden: true });
    },
    steps: [
      { by: "dm", act: { type: "sigil", who: "wizard", node: "tavern", entry: "circle" } },
      { by: "dm", act: (w) => ({ type: "sigil", who: byName(w, "Ghost").id, node: w.variant === "hidden" ? "tavern" : "cellar", entry: "circle" }) },
      { by: "dm", act: { type: "advanceTime", minutes: 5 } },
    ],
  }, () => {});
  for (const who of ["Pat", "Sam"]) {
    const sent = JSON.stringify(hidden.raw[who]);
    assert.ok(!sent.includes(`${hidden.w.state.entities ? byName(hidden.w, "Ghost").id : "x"}":[`), `${who} was sent the monster's list`);
  }
});

// ---- Teleportation Circle (#963, C4 Engine 2): the cast, the portal, the crossing ----
// The party is at the keep, the tavern (circle "Sun over wave") is the far place, and the wizard (Sam's) knows its sigil. The hidden thing is in or about the far place, or is a caster's.
import { arrivalSpots } from "../../rules/src/places.js";
const PORTAL_AT = { q: -9, r: 3 };
function portalWorld(steps, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), "hextable-twin-"));
  dirs.push(dir);
  return {
    tables: () => worldAssets(() => createAssets({ dir })),
    mask: (w) => Object.values(w.t.world?.assets ?? {}).map((a) => a.id),
    setup(w) {
      w.dm.say({ t: "world", pack: extra.pack?.(w) ?? sigilPack() });
      assert.equal(w.last("dm", "error")?.error, undefined);
      for (const id of ["fighter", "rogue"]) w.state.entities[id].owner = w.ids.Pat;
      for (const id of ["cleric", "wizard"]) w.state.entities[id].owner = w.ids.Sam;
      w.must({ type: "setting", key: "autoEngage", value: false });
      if (extra.visit !== false) { w.must({ type: "loadMap", node: "tavern", entry: "door" }); }
      w.must({ type: "loadMap", node: "keep", entry: "gate" });
      Object.assign(w.state.entities.wizard, { level: 9, spells: [...w.state.entities.wizard.spells, "teleportation-circle"], slots: { ...w.state.entities.wizard.slots, 5: 2 }, slotsMax: { ...w.state.entities.wizard.slotsMax, 5: 2 } });
      if (!extra.noSigil) w.must({ type: "sigil", who: "wizard", node: "tavern", entry: "circle" });
      w.must({ type: "place", actor: "wizard", to: { q: -8, r: 3 } });
      w.must({ type: "place", actor: "fighter", to: { q: -10, r: 3 } });
      extra.setup?.(w);
    },
    steps,
  };
}
const castPortal = (w, by = "Sam") => ({ by, act: (x) => ({ type: "cast", actor: "wizard", spell: "teleportation-circle", slot: 5, node: playerNodeOf(x.state, "tavern"), entry: playerEntryOf(x.state, "tavern", "circle"), at: PORTAL_AT }) });
import { playerEntry as playerEntryOf, playerNode as playerNodeOf } from "../../rules/src/known.js";
// A creature the party does not know of, put into the parked far place at its cell number `n` round the circle.
function ghostAtCircle(n, name = "Ghost") {
  return (w) => {
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name, hidden: true });
    const g = byName(w, name);
    w.must({ type: "place", actor: g.id, node: "tavern", entry: "circle" });
    const rec = w.state.parked.tavern, spots = arrivalSpots(rec.map, 7, "circle").spots;
    rec.entities[g.id].pos = { ...spots[n] };
  };
}
const burnTwin = (w) => { w.state.seq += 1; };
// The hidden creature stands on a cell of the far circle that the party never takes (the sixth of seven; one creature crosses). (On a cell the party would take: the next three twins, #1332.)
test("teleportation circle (twin 1): a hidden creature standing at the far circle, on a cell the party does not take, is sent the same as none when the party crosses", () => {
  const { hidden } = twin(portalWorld([
    castPortal(),
    { by: "Pat", act: { type: "move", actor: "fighter", to: PORTAL_AT } },
  ]), { hide: ghostAtCircle(5), plain: burnTwin });
  assert.equal(hidden.w.state.place, "tavern", "the party crossed");
});
// #1332 (DEBT W78 (6)): a creature the party does not know of stands on the very cell the party would take (the first of seven): the party lands there in both worlds, alive or dead, and is sent the same bytes. The DM alone is told.
const ghostOnLanding = (state) => (w) => {
  ghostAtCircle(0)(w);
  const g = Object.values(w.state.parked.tavern.entities).find((e) => e.name === "Ghost");
  if (state === "dead") Object.assign(g, { hp: 0, dead: true });
};
for (const state of ["alive", "dead"]) {
  test(`teleportation circle (twin 10, ${state}): a creature the party does not know of standing on the cell the party would land in does not shift it`, () => {
    const { hidden } = twin(portalWorld([
      castPortal(),
      { by: "Pat", act: { type: "move", actor: "fighter", to: PORTAL_AT } },
    ]), { hide: ghostOnLanding(state), plain: burnTwin });
    assert.equal(hidden.w.state.place, "tavern", "the party crossed");
    const ghost = byName(hidden.w, "Ghost"), f = hidden.w.state.entities.fighter;
    assert.ok(ghost && f, "both are in play at the tavern");
    assert.equal(`${f.pos.q},${f.pos.r}`, `${ghost.pos.q},${ghost.pos.r}`, "the hidden case happened: the fighter landed on the creature's cell, as in the world with none");
  });
}
// The far place is parked in one world, as the pack has it, and has never been visited in the other (the crossing takes the pack's map of it, `ctx.nodeMap`, #968): the cast, the time it takes,
// the crossing itself and the closing are sent the same. (A place the party has seen is a different thing: the party remembers it, and its regions are not announced again.)
test("teleportation circle (twin 2): a party that crosses into a far place that is parked and into one that nobody has visited is sent the same, with the cast and its closing", () => {
  const { hidden, plain } = twin(portalWorld([
    castPortal(),
    { by: "Pat", act: { type: "move", actor: "fighter", to: PORTAL_AT } },
    { by: "Sam", act: { type: "search", actor: "wizard" } },
    { by: "dm", act: { type: "advanceTime", minutes: 1 } },
  ], { visit: true }), { hide: (w) => { delete w.state.parked.tavern; }, plain: (w) => { w.state.parked.tavern.map = structuredClone(w.t.world.data.maps["tavern-map"]); } });
  assert.equal(hidden.w.state.place, "tavern", "the party crossed into the place nobody had visited");
  assert.equal(plain.w.state.place, "tavern", "and into the one parked");
});
// Sixteen places parked against none: the crossing that cannot be made is told to the DM alone. The place is one nobody has visited in both worlds, and the pack has its map in the hidden
// world (so the only thing that stops the party is the cap, and nothing a player is sent says so) and has none in the plain one (so the party is stopped there too, as it was before #968).
test("teleportation circle (twin 3): a party that steps into a portal that cannot take it (the cap of parked places) is sent the same as one stopped for want of a map; the DM alone is told", () => {
  const fill = (w) => { const rec = w.state.parked.tavern; delete w.state.parked.tavern; for (let i = 0; i < 16; i++) w.state.parked[`filler${i}`] = structuredClone(rec); };
  const noMap = (w) => { delete w.state.parked.tavern; for (const k of Object.keys(w.t.world.data.maps)) if (k === "tavern-map") delete w.t.world.data.maps[k]; };
  const { hidden, plain } = twin(portalWorld([
    castPortal(),
    { by: "Pat", act: { type: "move", actor: "fighter", to: PORTAL_AT } },
    { by: "Sam", act: { type: "search", actor: "wizard" } },
  ], { setup: (w) => { w.putIn(); } }), { hide: fill, plain: noMap });
  assert.equal(hidden.w.state.place, "keep", "the cap stopped the party");
  assert.equal(plain.w.state.place, "keep", "the missing map stopped it too");
  assert.ok(/could not be taken through/.test(JSON.stringify(hidden.raw.dm)) && /could not be taken through/.test(JSON.stringify(plain.raw.dm)), "the DM is told in both");
  assert.ok(!/could not be taken through/.test(JSON.stringify(hidden.raw.Pat)) && !/could not be taken through/.test(JSON.stringify(hidden.raw.Sam)), "no player is");
  assert.ok(/Sixteen places hold changes/.test(JSON.stringify(hidden.raw.dm)) && !/Sixteen places/.test(JSON.stringify(hidden.raw.Pat) + JSON.stringify(hidden.raw.Sam)), "the cap is what stopped it, and the DM alone is told so");
});
// A creature the party does not know of crosses into a place nobody has visited, at the edge of the cap of parked places: it takes the sixteenth slot, and the party's next trip that must park a place is refused
// where it would not be without it. DEBT W78 (9), #1322. (The monster is queued by hand: a monster's own paths avoid the portal.)
test("teleportation circle (twin 9): a hidden monster crossing into an unvisited place at the cap does not change whether the party can travel next", () => {
  const fill = (w) => { const rec = w.state.parked.tavern; delete w.state.parked.tavern; for (let i = 0; i < 15; i++) w.state.parked[`filler${i}`] = structuredClone(rec); };
  const sendGhost = (w) => {
    if (w.variant === "hidden") {
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -3, r: 4 }, name: "Ghost", hidden: true });
      w.state.crossing = [{ id: byName(w, "Ghost").id, fx: w.state.effects.find((x) => x.portal).id }];
    }
    return { type: "setting", key: "autoEngage", value: false };
  };
  const { hidden } = twin(portalWorld([
    castPortal(),
    { by: "dm", act: sendGhost },
    { by: "dm", act: { type: "loadMap", node: "cellar", entry: "circle" }, allowError: true },
  ], { setup: (w) => { w.putIn?.(); } }), { hide: fill, plain: fill });
  assert.ok(hidden.w.state.parked.tavern, "the hidden monster is in the tavern");
});
// A monster casts it (the DM sends the cast): its portal is hidden, and where it lies is told to nobody; the party walks past in both worlds.
test("teleportation circle (twin 4): a visible monster casts it through apply(); where its hidden portal lies is not told by the cast or by the party walking past", () => {
  const goblin = (w) => {
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 3 }, name: "Caster" });
    const g = byName(w, "Caster");
    Object.assign(g, { spells: ["teleportation-circle"], slots: { 5: 1 }, slotsMax: { 5: 1 }, level: 9 });
    w.must({ type: "sigil", who: g.id, node: "tavern", entry: "circle" });
  };
  twin(portalWorld([
    { by: "dm", act: (w) => ({ type: "cast", actor: byName(w, "Caster").id, spell: "teleportation-circle", slot: 5, node: "tavern", entry: "circle", at: w.portalAt }) },
    { by: "Sam", act: { type: "move", actor: "wizard", to: { q: -7, r: 3 } } },
    { by: "Sam", act: { type: "move", actor: "wizard", to: { q: -6, r: 2 } } },
    { by: "Sam", act: { type: "move", actor: "wizard", to: { q: -5, r: 2 } } },
  ], { setup: goblin }), { hide: (w) => { w.portalAt = { q: -6, r: 3 }; }, plain: (w) => { w.portalAt = { q: -2, r: 3 }; } });
});
// A player names a place they were not given, a pack id, and a place they were given whose sigil they do not know: the same refusals in both worlds, whether or not the pack has the place.
test("teleportation circle (twin 5): the cast naming a place the party was not given, or one whose sigil it does not know, is refused the same in both worlds", () => {
  const { hidden } = twin(portalWorld([
    { by: "Sam", act: { type: "cast", actor: "wizard", spell: "teleportation-circle", slot: 5, node: "pl9", entry: "ent1", at: PORTAL_AT }, allowError: true },
    { by: "Sam", act: { type: "cast", actor: "wizard", spell: "teleportation-circle", slot: 5, node: "vault", entry: "circle", at: PORTAL_AT }, allowError: true },
    { by: "dm", act: { type: "sigil", who: "cleric", node: "tavern", entry: "circle" } },       // the cleric knows it: the table knows the place and the circle, the wizard still does not know the sigil
    { by: "Sam", act: (w) => ({ type: "cast", actor: "wizard", spell: "teleportation-circle", slot: 5, node: playerNodeOf(w.state, "tavern"), entry: playerEntryOf(w.state, "tavern", "circle"), at: PORTAL_AT }), allowError: true },
  ], { noSigil: true, pack: (w) => { const p = sigilPack(); if (w.variant !== "hidden") { p.nodes = p.nodes.filter((n) => n.id !== "vault"); delete p.maps["vault-map"]; } return p; } }), {});
  const errs = hidden.raw.Sam.filter((m) => m.t === "error").map((m) => m.error);
  assert.deepEqual(errs.slice(0, 2), ["There is no such place.", "There is no such place."]);
  assert.match(errs[2], /does not know the sigil/);
});
// The caster crosses alone; the others stay in a place with a creature the party does not know of.
test("teleportation circle (twin 6): the caster crossing alone, the stayers' place with a hidden creature in it is sent the same as without", () => {
  const { hidden } = twin(portalWorld([
    castPortal(),
    { by: "Sam", act: { type: "move", actor: "wizard", to: PORTAL_AT } },
    { by: "dm", act: { type: "advanceTime", minutes: 5 } },
  ]), { hide: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -3, r: 4 }, name: "Ghost", hidden: true }); }, plain: burnTwin });
  assert.equal(hidden.w.state.place, "tavern");
  assert.ok(hidden.w.state.parked.keep.entities.fighter, "the stayers are parked");
});
// Dispel Magic aimed at a hidden portal's cell is answered as for an id that names nothing.
test("teleportation circle (twin 7): a player's Dispel Magic aimed at a hidden portal's cell is answered as for an id that names nothing, with the portal and without", () => {
  const caster = (w) => {
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 3 }, name: "Caster" });
    Object.assign(w.state.entities.cleric, { level: 9, spells: [...w.state.entities.cleric.spells, "dispel-magic"], slots: { ...w.state.entities.cleric.slots, 3: 2 }, slotsMax: { ...w.state.entities.cleric.slotsMax, 3: 2 } });
    w.must({ type: "place", actor: "cleric", to: { q: -7, r: 3 } });
  };
  // The portal a monster's cast made, put in directly (no events): its objects hidden, its effect held by the caster.
  const portalIn = (w) => {
    const s = w.state, source = byName(w, "Caster").id;
    const fx = startEffect(s, { name: "Teleportation Circle", spell: "teleportation-circle", source, conc: false, duration: "1 round", level: 5 });
    w.pid = `po${++s.seq}`;
    s.map.objects.push({ id: w.pid, def: "portal", level: s.map.levels[0].id, at: { q: -5, r: 3 }, state: "hidden", dc: { find: 15 }, portal: { fx: fx.id } });
    fx.portal = { node: "tavern", entry: "circle", src: "keep", clock: s.clock };
    fx.parts.push({ target: source, portal: { map: s.map.id, ids: [w.pid] } });
  };
  const { hidden, plain } = twin(portalWorld([
    { by: "Sam", act: (w) => ({ type: "cast", actor: "cleric", spell: "dispel-magic", slot: 3, object: w.pid }), allowError: true },
    { by: "Sam", act: { type: "cast", actor: "cleric", spell: "dispel-magic", slot: 3, object: "po999" }, allowError: true },
  ], { setup: caster }), { hide: portalIn, plain: (w) => { w.pid = `po${w.state.seq + 2}`; w.state.seq += 2; } });
  assert.deepEqual(hidden.raw.Sam.filter((m) => m.t === "error").map((m) => m.error), ["No such object.", "No such object."]);
  assert.ok(hidden.w.state.map.objects.some((o) => o.def === "portal") && !plain.w.state.map.objects.some((o) => o.def === "portal"));
});

// A hidden monster's portal left in a parked place (the party went on without it), the monster then acting in the place in play: the portal closes there (`closeParked`) and nobody is told.
test("teleportation circle (twin 8): a hidden monster caster's portal in a parked place, closed when the monster acts in the place in play, is sent the same as no portal", () => {
  const caster = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 3 }, name: "Caster", hidden: true }); };
  const portalIn = (w) => {
    const s = w.state, source = byName(w, "Caster").id;
    const fx = startEffect(s, { name: "Teleportation Circle", spell: "teleportation-circle", source, conc: false, duration: "1 round", level: 5 });
    const id = `po${++s.seq}`;
    s.map.objects.push({ id, def: "portal", level: s.map.levels[0].id, at: { q: -5, r: 3 }, state: "hidden", dc: { find: 15 }, portal: { fx: fx.id } });
    fx.portal = { node: "tavern", entry: "circle", src: "keep", clock: s.clock };
    fx.parts.push({ target: source, portal: { map: s.map.id, ids: [id] } });
  };
  const { hidden } = twin(portalWorld([
    { by: "dm", act: { type: "loadMap", node: "tavern", entry: "door" } },
    { by: "dm", act: (w) => ({ type: "place", actor: Object.values(w.state.parked.keep.entities).find((e) => e.name === "Caster").id, node: "tavern", entry: "circle" }) },
    // The DM's `place` is not the caster acting (#995, crossing.js NOT_ACTING): the monster's own search is.
    { by: "dm", act: (w) => ({ type: "search", actor: byName(w, "Caster").id }) },
  ], { setup: caster }), { hide: portalIn, plain: (w) => { w.state.seq += 2; } });
  assert.ok(!hidden.w.state.parked.keep?.map.objects.some((o) => o.def === "portal") && !hidden.w.state.effects.some((x) => x.portal), "the portal is closed");
});

// ---- Casting and studying take time (#972, #1266): a creature the party does not know of moves the clock as anyone does (DEBT W82 (1)): players are sent what the DM's `advanceTime` sends (the cast side is pinned in companions-pocket.test.js and twin-hidden-cast-clock.test.js) ----
// A hidden monster studies a circle of the place in play: it learns the sigil for the DM alone, the table learns nothing, and the clock moves a minute, told to the players as the DM's advanceTime of a minute is.
test("cast time (twin 1): a hidden monster that studies the circle beside it is sent as the DM's advanceTime of a minute is: no sigil, no place, a minute", () => {
  const ghost = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Ghost", hidden: true }); };
  const { hidden } = twin(portalWorld([
    { by: "dm", act: { type: "loadMap", node: "tavern", entry: "circle" } },
    (w) => { const g = Object.values(w.state.entities).find((e) => e.name === "Ghost"); if (g) { const o = w.state.map.objects.find((x) => x.def === "teleportation-circle"); g.pos = { ...g.pos, q: o.at.q + 1, r: o.at.r }; w.must({ type: "study", actor: g.id, object: o.id }); } else w.must({ type: "advanceTime", minutes: 1 }); },
    { by: "Sam", act: { type: "search", actor: "wizard" } },
  ], { setup: () => {} }), { hide: (w) => { ghost(w); }, plain: burnTwin, at: 1 });
  const g = Object.values(hidden.w.state.entities).find((e) => e.name === "Ghost");
  assert.deepEqual(hidden.w.state.world.sigils[g.id], [{ node: "tavern", entry: "circle" }], "the ghost learned it");
  assert.equal(hidden.w.state.clock, 481, "the clock moved the minute: a creature nobody knows of moves it as anyone does");
});

// ---- hitWall (#976, DEBT W72): a creature the party does not know of strikes a panel of a Wall of Stone ----
// The panel at x = 20 feet is in sight (it is the line between (3,0) and (4,0)); the one at x = 50 feet (the line through (10,0)) stands in a region not yet revealed.
// In the hidden world a creature the DM hid ("Skulker") makes the attack, for the DM; in the plain world there is none, and where the wall in sight is to go, the DM takes it out by the map's own
// `unwall` (which is what a broken panel is told as: the same `mapEdit`). Every player is sent the same in both.
const HITWALL = (seed = 5) => ({
  players: ["Pat"],
  seed,
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", 3, 1], ["rogue", -8, 5], ["cleric", -8, 6], ["wizard", -8, 4]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
    const keys = Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= 8);
    s.map.regions.push({ id: "r1", name: "Hid", level: "ground", hexes: keys, revealed: false });
    s.map.walls.push({ id: "seen", level: "ground", kind: "wall", a: [20, -5], b: [20, 5], hp: 1, maxHp: 1, ac: 5, from: "fx9" }, { id: "dark", level: "ground", kind: "wall", a: [50, -5], b: [50, 5], hp: 1, maxHp: 1, ac: 5, from: "fx9" });
  },
  steps: [],
});
const skulk = (w, at) => { w.must({ type: "spawn", monster: "goblin-warrior", at, name: "Skulker", hidden: true }); const g = byName(w, "Skulker"); Object.assign(g, { hp: 500, maxHp: 500 }); g.actions.find((x) => x.id === "scimitar").effects[0].bonus = 100; };
const hitFrom = (w, x, plainAct) => (byName(w, "Skulker") ? { type: "hitWall", actor: byName(w, "Skulker").id, at: { x, y: 0 }, attack: "scimitar" } : plainAct);
const say = { by: "Pat", act: { type: "say", as: "fighter", text: "Done." } };
test("hitWall: a creature the party does not know of breaks a panel in a region the party has not seen; the players are sent the same as with no creature and the panel standing", () => {
  const r = twinRun({ ...HITWALL(), steps: [
    { by: "Pat", act: { type: "hitWall", actor: "fighter", at: { x: 50, y: 0 }, attack: "longsword" }, allowError: true },        // a player's point on a wall they are not sent: the refusal is the same as for a bare point
    { by: "dm", act: (w) => hitFrom(w, 50, { type: "hitWall", actor: "nobody", at: { x: 50, y: 0 }, attack: "x" }), allowError: true },
    say,
  ] }, { hide: (w) => skulk(w, { q: 9, r: 0 }), plain: (w) => burn(w, { q: 9, r: 0 }) });
  if (r.diffs.length) assert.fail(describe(r.diffs));
  const refusals = (world) => world.raw.Pat.filter((m) => m.t === "error").map((m) => m.error);
  assert.deepEqual(refusals(r.hidden), ["No such wall."], "a player's point on a wall they are not sent: the same refusal as for a bare point");
  assert.deepEqual(refusals(r.plain), ["No such wall."]);
  assert.equal(r.hidden.w.state.map.walls.some((x) => x.id === "dark"), false, "the unseen panel is gone in the world with the creature");
  assert.equal(r.plain.w.state.map.walls.some((x) => x.id === "dark"), true);
});
test("hitWall: a creature the party does not know of breaks a panel in sight; the players are told of the removal as the DM's own is, and nothing of the attacker", () => {
  const r = twinRun({ ...HITWALL(), steps: [
    { by: "dm", act: (w) => hitFrom(w, 20, { type: "mapEdit", ops: [{ op: "unwall", id: "seen" }] }) },
    say,
  ] }, { hide: (w) => skulk(w, { q: 3, r: 0 }), plain: (w) => burn(w, { q: 3, r: 0 }) });
  if (r.diffs.length) assert.fail(describe(r.diffs));
  for (const world of [r.hidden, r.plain]) assert.equal(world.w.state.map.walls.some((x) => x.id === "seen"), false, "the panel in sight is gone in both");
  assert.ok(!JSON.stringify(r.hidden.raw.Pat).includes("Skulker"), "the players were told nothing of the attacker");
});
test("hitWall: the same attacker, known to the party and visible, is told as any attack is (the attack and the note), and the panel's Hit Points and AC are never sent", () => {
  const r = twinRun({ ...HITWALL(), steps: [
    { by: "Pat", act: { type: "hitWall", actor: "fighter", at: { x: 20, y: 0 }, attack: "longsword" } },
  ] }, { hide: () => {}, plain: () => {} });
  const sent = JSON.stringify(r.plain.raw.Pat);
  assert.ok(/"wall":true/.test(sent) && /hits the wall|does nothing|Longsword/.test(sent), "the player is told of their own attack");
  assert.ok(!/"maxHp":1,"ac":5/.test(sent) && !/"ac":5/.test(sent), "never the panel's Hit Points or AC");
});

// ---- #1006 (W86 a, and the hidden-object half of b): what stops a player's attack at a wall the party is not sent is not told ----
// World A has a wall between the fighter and the panel in a stretch the party is not sent; world B has a secret door filling a hex of that stretch. The player's attack is accepted in both and stopped, and every
// player is sent the same: one event of fixed words that names neither wall, door nor kind. (Before #1006 a wall refused with "Another wall is in the way." and an unseen object let the attack through.)
test("hitWall: an unseen wall and an unseen sight-blocking object on the line are told the same: the attack is stopped by something in the way, naming neither", () => {
  const r = twinRun({ ...HITWALL(), setup(w) {
    HITWALL().setup(w);
    w.must({ type: "place", actor: "fighter", to: { q: 0, r: 0 } });
    Object.assign(w.state.map.walls.find((x) => x.id === "seen"), { hp: 500, maxHp: 500 });                  // the panel stands, so no map edit is made
    Object.assign(w.state.entities.fighter.attacks.find((x) => x.id === "javelin-thrown"), { bonus: 100, damage: "+7" });
    const hexes = []; for (const q of [1, 2]) for (let rr = -4; rr <= 4; rr++) if (w.state.map.levels[0].tiles[`${q},${rr}`]) hexes.push(`${q},${rr}`);
    w.state.map.regions.push({ id: "dark", name: "Dark", level: "ground", hexes, revealed: false });         // the stretch between is not sent, in both worlds
  }, steps: [
    { by: "Pat", act: { type: "hitWall", actor: "fighter", at: { x: 20, y: 0 }, attack: "javelin-thrown" } },
    say,
  ] }, { hide: (w) => w.state.map.walls.push({ id: "mid", level: "ground", kind: "wall", a: [7.5, -5], b: [7.5, 5] }),
    plain: (w) => w.state.map.objects.push({ id: "sec", def: "secret-door", level: "ground", at: { q: 1, r: 0 }, state: "secret" }) });
  if (r.diffs.length) assert.fail(describe(r.diffs));
  for (const world of [r.hidden, r.plain]) {
    const sent = JSON.stringify(world.raw.Pat);
    assert.ok(sent.includes("is stopped by something in the way."), "the player was told the attack was stopped");
    assert.ok(!sent.includes("Another wall"), "and not refused");
    assert.ok(!/"mid"|"sec"|secret-door/.test(sent), "naming neither");
    assert.ok(!sent.includes('"wall":true'), "and nothing was rolled at the wall");
  }
});

// ---- #993: a lasting effect remembers whose turn it began on (`until.turn`); that may be a creature the party does not know of ----
test("until turn: a party effect begun on the turn of a creature the party does not know of is sent the same as one begun on a turn of a creature that is not there (`until.turn` is never sent)", () => {
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 }, name: "Seen" });
      Object.assign(byName(w, "Seen"), { hp: 500, maxHp: 500 });
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 });
      w.putIn();
    },
    steps: [
      { by: "Pat", act: { type: "say", as: "fighter", text: "Ready." } },
      { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
      { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
    ],
  }, {
    // The effect is begun, by `startEffect`, while the turn is the creature's (the creature is outside the arena: a hidden one that joined the fight would be revealed).
    hide: (w) => {
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost", hidden: true });
      const ghost = byName(w, "Ghost").id, enc = w.state.encounter, was = enc.order[enc.turn].id;
      enc.order[enc.turn].id = ghost;
      const fx = startEffect(w.state, { name: "Ward", spell: "ward", source: "fighter", duration: "1 minute" });
      enc.order[enc.turn].id = was;
      fx.parts.push({ target: "fighter", modifier: { on: "attack", op: "advantage" } });
      assert.equal(fx.until.turn, ghost);
    },
    plain: (w) => {
      burn(w, { q: 5, r: 0 });
      const enc = w.state.encounter, was = enc.order[enc.turn].id;
      enc.order[enc.turn].id = `e${w.state.seq}`;
      const fx = startEffect(w.state, { name: "Ward", spell: "ward", source: "fighter", duration: "1 minute" });
      enc.order[enc.turn].id = was;
      fx.parts.push({ target: "fighter", modifier: { on: "attack", op: "advantage" } });
    },
  });
});

// ---- A spell's later action (`again`, #1009; docs/specs/rules-expansion.md, "A spell's later action (`again`)") ----
// A hidden DM caster has a Call Lightning running in one world and not in the other. A player's `again` that names that effect's id is answered as an id that names nothing, as `endEffect` does,
// and the DM's own `again` by the hidden caster, at a point nobody stands, tells the players nothing.
const STORM = (steps) => GLYPH(steps, { setup: (w) => { Object.assign(byName(w, "Caster"), { hp: 900, maxHp: 900 }); } });
const stormPair = {
  hide: (w) => {
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 9, r: 3 }, name: "Stormcaller", hidden: true });
    const c = byName(w, "Stormcaller");
    Object.assign(c, { spells: ["call-lightning"], slots: { 3: 1 }, slotsMax: { 3: 1 }, level: 5 });
    startEffect(w.state, { name: "Call Lightning", spell: "call-lightning", source: c.id, conc: true, duration: "10 minutes", level: 3 });
  },
  plain: (w) => { burn(w, { q: 9, r: 3 }); w.state.seq += 1; },
};
test("again (twin 1): a player's `again` that names a hidden caster's lasting effect is answered as an id that names nothing, and the hidden caster's own is told to nobody", () => {
  twin(STORM([
    { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: w.state.effects.find((x) => x.spell === "call-lightning")?.id ?? "fx999", hex: { q: 1, r: 1 } }), allowError: true },
    { by: "Pat", act: { type: "again", actor: "wizard", effect: "fx999", hex: { q: 1, r: 1 } }, allowError: true },
    { by: "dm", act: (w) => ({ type: "again", actor: byName(w, "Stormcaller")?.id ?? "nobody", effect: w.state.effects.find((x) => x.spell === "call-lightning")?.id ?? "fx999", hex: { q: 12, r: 3 } }), allowError: true },
    { by: "Pat", act: { type: "move", actor: "wizard", to: { q: 1, r: 0 } } },
  ]), stormPair);
});

// Heat Metal's repeat on a holder the DM has hidden since the cast (#1009; DEBT W76 (3), Symbol's precedent): the holder takes the steps, is neither refused nor revealed, and no player is told where it stands. World A: the holder is hidden where it was;
// world B: hidden and moved elsewhere on the map (out of range and out of sight). Every player is sent the same bytes.
const HOLDER = (far, end) => (w) => {
  Object.assign(w.state.entities.wizard, { spells: [...w.state.entities.wizard.spells, "heat-metal"] });
  const c = byName(w, "Caster"); Object.assign(c, { hp: 900, maxHp: 900, saveBonus: { con: -100 } });
  w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 });
  turnOf(w, "wizard");
  w.must({ type: "cast", actor: "wizard", spell: "heat-metal", slot: 2, target: c.id });
  w.must({ type: "endEncounter" });
  w.must({ type: "reveal", actor: c.id, hidden: true });
  if (far) c.pos = { ...c.pos, q: 14, r: 6 };
  if (end === "dead") { c.hp = 0; c.dead = true; }
  if (end === "removed") delete w.state.entities[c.id];
};
test("again (twin 2): a repeat on a holder the DM hid since the cast, in place or moved far off, is sent the same and reveals nothing", () => {
  twin(GLYPH([
    { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: w.state.effects.find((x) => x.spell === "heat-metal")?.id ?? "fx999" }), allowError: true },
    { by: "Pat", act: { type: "move", actor: "wizard", to: { q: 1, r: 0 } } },
  ]), { hide: HOLDER(false), plain: HOLDER(true) });
});

// The same, with the hidden holder alive, dead, or taken off the map by the DM: a player's repeat is accepted in all three and sent the same bytes (a refusal for the dead or the removed would tell the player what became of it).
test("again (twin 3): a repeat on a hidden holder that is alive, dead or removed from the map is sent the same", () => {
  const steps = [
    { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: w.state.effects.find((x) => x.spell === "heat-metal")?.id ?? "fx999" }), allowError: true },
    { by: "Pat", act: { type: "move", actor: "wizard", to: { q: 1, r: 0 } } },
  ];
  for (const end of ["dead", "removed"]) twin(GLYPH(steps), { hide: HOLDER(false, undefined), plain: HOLDER(false, end) });
});

// A Hit Point maximum drained (`maxHp` step, #1015): a Wight drains a second creature, then the DM hides both and the party does not know of either. In one world
// the hidden creature carries the drain (`maxLost`, a lowered maximum, or dead at a maximum of 0); in the other it was never drained. The fight itself is in both
// worlds (a creature in a fight is seen), so the hidden thing is the state of the creature, and what is sent about it, not a counter. Every player is sent the same bytes.
const DRAIN_SCRIPT = {
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -2, 0], ["cleric", -2, 1], ["wizard", -2, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
    w.must({ type: "spawn", monster: "wight", at: { q: 3, r: 0 }, name: "Drainer" });
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 0 }, name: "Drained" });
    const wight = byName(w, "Drainer"), foe = byName(w, "Drained");
    Object.assign(foe, { hp: 40, maxHp: 40 });
    foe.abil.con = -100;
    w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 });
    turnOf(w, wight.id);
    w.must({ type: "act", actor: wight.id, action: "life-drain", target: foe.id });
    assert.ok(foe.maxLost > 0, "the drain landed");
    w.must({ type: "endEncounter" });
    w.must({ type: "reveal", actor: wight.id, hidden: true });
    w.must({ type: "reveal", actor: foe.id, hidden: true });
    w.putIn();
  },
  steps: [
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 1, r: 0 } } },
    { by: "dm", act: (w) => ({ type: "harm", actor: byName(w, "Drained").id, amount: 1, dtype: "fire" }), allowError: true },      // refused for the dead one, in both worlds alike
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 0, r: 0 } } },
  ],
};
// `drained`: how the hidden creature stands in the world that has the drain; the other world has the creature as it was before the drain.
const UNDRAINED = (w) => { const foe = byName(w, "Drained"); foe.maxHp += foe.maxLost; foe.hp = 40; delete foe.maxLost; };
test("maxHp drain (twin): a hidden creature whose maximum was lowered is sent the same as one that was never drained", () => {
  twin(DRAIN_SCRIPT, { hide: () => {}, plain: UNDRAINED });
});
test("maxHp drain (twin 2): a hidden creature drained to a maximum of 0 (dead) is sent the same as one that died undrained", () => {
  const dead = (lost) => (w) => { const foe = byName(w, "Drained"); UNDRAINED(w); if (lost) { foe.maxLost = foe.maxHp; foe.maxHp = 0; } foe.hp = 0; foe.dead = true; };
  twin(DRAIN_SCRIPT, { hide: dead(true), plain: dead(false) });
});

// A zone spell's later action (`again.move`, #1017): Pat's own Moonbeam, and a creature in a region the party has not explored in one world, none there in the other. A player may put the
// area only where the party has seen, so the move toward that creature (onto it, and beside it with the area's edge reaching in) is refused in both worlds with the same words, nothing is
// rolled for it, and the dice the next check rolls are the same. Without that refusal the creature saved and was hurt outside a fight, and the next roll differed.
const BEAM_SCRIPT = {
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -2, 0], ["rogue", -2, 1], ["cleric", -2, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "moonbeam"], slots: { 2: 3 }, slotsMax: { 2: 3 } });
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Seen" });
    w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 6 });
    turnOf(w, "wizard");
    w.must({ type: "cast", actor: "wizard", spell: "moonbeam", hex: { q: 6, r: -3 } });
    w.must({ type: "endEncounter" });
    s.map.regions.push({ id: "r1", name: "Hid", level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= 9), revealed: false });
    w.putIn();
  },
  steps: [
    { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: w.state.effects.find((x) => x.spell === "moonbeam")?.id ?? "fx999", hex: { q: 10, r: -3 } }), allowError: true },
    { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: w.state.effects.find((x) => x.spell === "moonbeam")?.id ?? "fx999", hex: { q: 8, r: -3 } }), allowError: true },
    { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: w.state.effects.find((x) => x.spell === "moonbeam")?.id ?? "fx999", hex: { q: 7, r: -3 } }), allowError: true },
    { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
  ],
};
test("again.move (twin): a player's Moonbeam moved toward a creature in an unexplored region is refused the same as with none there, and no die is rolled for it", () => {
  const lurk = (q, r) => (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q, r }, name: "Lurker" }); assert.ok(w.state.effects.some((x) => x.spell === "moonbeam"), "the beam runs"); };
  for (const [q, r] of [[10, -3], [9, -3]]) twin(BEAM_SCRIPT, { hide: lurk(q, r), plain: (w) => burn(w, { q, r }) });
});

// Storm's Thunder (Giant Ancestry, docs/specs/species.md S10): a party Goliath with the boon set to always or ask takes damage from a creature the party does not know of. The Reaction
// answers a creature "within 60 feet", but never one the party does not know of (`unknown`): it is not asked, spends no use and no Reaction, and runs nothing. In one world the unseen
// source is within 60 feet (where the boon would answer it), in the other beyond (where it never could); every player is sent the same bytes. The mark of a rider on a hit
// (`dhit:`) is put in the same state: a Goliath with no rider has none, and one that has it never has its target's id in what a player is sent (view test in view.test.js).
const STORMS_T = "species-storm-storms-thunder";
const STORM_SCRIPT = (how) => ({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    w.must({ type: "loadMap", map: newMap({ id: "flat", name: "Flat", starts: [{ q: 0, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles: Object.fromEntries(H.range({ q: 0, r: 0 }, 20).map((h) => [H.col(h), { t: "grass" }])) }] }) });
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -3, 0], ["rogue", -5, 0], ["cleric", -5, 1], ["wizard", -5, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
    const sheet = { name: "Brann", class: "fighter", level: 5, subclass: "champion", abilities: { str: 18, dex: 12, con: 14, int: 10, wis: 12, cha: 8 }, skills: ["athletics", "perception"],
      choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"], species: { id: "goliath", lineage: "storm" } };
    const g = makeEntity(derive(sheet).record, { id: "fighter", kind: "pc", side: "party", pos: { ...s.entities.fighter.pos } });
    Object.assign(g, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500, abil: { ...g.abil, dex: -100 } });
    s.entities.fighter = g;
    w.must({ type: "reactions", actor: "fighter", set: { [STORMS_T]: how } });
    w.putIn();
  },
  steps: [
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -1, r: 0 } } },     // into the hidden caster's Moonbeam: its damage is the Goliath's, and the caster's
    (w) => { const f = w.state.entities.fighter; assert.ok(f.hp < 500, "the zone hurt the Goliath"); },
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -3, r: 0 } } },
  ],
});
// A Moonbeam of a creature the party does not know of, over the hexes round (-1, 0). The caster stands at `q`: within 60 feet (12 hexes) of the Goliath, or beyond.
const STORM_GHOST = (q) => (w) => {
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q, r: 0 }, name: "Ghost", hidden: true });
  const g = byName(w, "Ghost");
  Object.assign(g, { hp: 500, maxHp: 500 });
  const fx = startEffect(w.state, { name: "Moonbeam", spell: "moonbeam", source: g.id, conc: true, duration: "1 minute", level: 2 });
  fx.zone = { on: ["enter", "turnEnd"], spare: [], steps: [{ save: "dex", dc: 30, half: false, onFail: [{ damage: "4", type: "radiant" }] }], src: { name: "Moonbeam", dc: 30, range: 60 }, last: {},
    area: { shape: "cylinder", size: 5, height: 40 }, hexes: H.range({ q: -1, r: 0 }, 0).map(H.col), origin: { q: -1, r: 0, z: 0 } };
};
for (const how of ["always", "ask"]) {
  test(`storm's thunder (twin, ${how}): damage from a creature the party does not know of, within 60 feet or beyond, answers nothing and is sent the same`, () => {
    twin(STORM_SCRIPT(how), { hide: STORM_GHOST(5), plain: STORM_GHOST(16) });
  });
}

// Hellish Rebuke through a feature's free cast (#1046, DEBT T127 (1)): a party Tiefling with the spell from its lineage, set to always or ask, takes damage from a creature the party does not
// know of. The free cast is a use of the feature and no slot, but what it tells is what a slot's cast tells: the creature is within the spell's 60 feet (12 hexes) in one world, where it could be
// answered, and beyond in the other, where it never could; the use, the Reaction and the question are the party's own, and every player is sent the same bytes.
const REBUKE_SCRIPT = (how) => ({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    w.must({ type: "loadMap", map: newMap({ id: "flat", name: "Flat", starts: [{ q: 0, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles: Object.fromEntries(H.range({ q: 0, r: 0 }, 20).map((h) => [H.col(h), { t: "grass" }])) }] }) });
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -3, 0], ["rogue", -5, 0], ["cleric", -5, 1], ["wizard", -5, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
    const sheet = { name: "Brann", class: "fighter", level: 5, subclass: "champion", abilities: { str: 18, dex: 12, con: 14, int: 10, wis: 12, cha: 14 }, skills: ["athletics", "perception"],
      choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"], species: { id: "tiefling", lineage: "infernal", ability: "cha" } };
    const g = makeEntity(derive(sheet).record, { id: "fighter", kind: "pc", side: "party", pos: { ...s.entities.fighter.pos } });
    Object.assign(g, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500, abil: { ...g.abil, dex: -100 }, slots: {}, slotsMax: {} });
    s.entities.fighter = g;
    assert.ok(g.feats.some((f) => f.freeCast?.spells?.includes("hellish-rebuke")), "the Tiefling has the free cast");
    w.must({ type: "reactions", actor: "fighter", set: { "hellish-rebuke": how } });
    w.putIn();
  },
  steps: [
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -1, r: 0 } } },
    (w) => { const f = w.state.entities.fighter; assert.ok(f.hp < 500, "the zone hurt the Tiefling"); },
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -3, r: 0 } } },
  ],
});
for (const how of ["always", "ask"]) {
  test(`hellish rebuke by a free cast (twin, ${how}): damage from a creature the party does not know of, within 60 feet or beyond, answers nothing and is sent the same`, () => {
    twin(REBUKE_SCRIPT(how), { hide: STORM_GHOST(5), plain: STORM_GHOST(16) });
  });
}

// Shield at its default (#1222): a claimed wizard that knows Shield and has set nothing is asked, so a hit on it stops to ask its player. A visible goblin hits the wizard; a creature the party does not know of
// stands beside the fight (alive, dead or taken off the map) while the question is built, asked and answered. Every player is sent the same bytes as with no such creature, and Sam is told only that the table waits.
const SHIELD_SCRIPT = (end, answer) => ({
  players: ["Pat", "Sam"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -8, 2], ["wizard", 0, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500, slots: { 1: 3 }, slotsMax: { 1: 3 } });
    s.entities.wizard.spells = [...new Set([...(s.entities.wizard.spells ?? []), "shield"])];
    delete s.entities.wizard.reactions;                      // nothing set: the default is the thing under test
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 }, name: "Seen" });
    Object.assign(byName(w, "Seen"), { hp: 500, maxHp: 500 });
    byName(w, "Seen").actions.find((a) => a.id === "scimitar").effects[0].bonus = 40;
    w.putIn();
    w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 4 });
    turnOf(w, byName(w, "Seen").id);
  },
  steps: [
    { by: "dm", act: (w) => ({ type: "act", actor: byName(w, "Seen").id, action: "scimitar", target: "wizard" }) },
    (w) => { assert.ok(w.state.pending, "the hit waits for the wizard's player (Shield asks by default)"); assert.equal(w.state.pending.ask.reactor, "wizard"); },
    (w) => {
      if (w.variant !== "hidden") return;
      const g = byName(w, "Lurker");
      if (end === "dead") { g.hp = 0; g.dead = true; } else if (end === "removed") delete w.state.entities[g.id];
    },
    { by: "Pat", act: (w) => ({ type: "react", prompt: w.state.pending.n, ...(answer === "take" ? { take: "shield", slot: 1 } : { decline: true }) }) },
  ],
});
for (const end of ["alive", "dead", "removed"]) for (const answer of ["take", "decline"]) {
  test(`shield at its default (twin, ${end}, ${answer}): a claimed wizard is asked about a hit, with a creature the party does not know of beside the fight, and every player is sent the same`, () => {
    const { plain } = twin(SHIELD_SCRIPT(end, answer), { hide: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -5, r: 2 }, name: "Lurker", hidden: true }); }, plain: burn });
    assert.ok(JSON.stringify(plain.raw.Pat).includes("reactionAsked") || JSON.stringify(plain.raw.Pat).includes("shield"), "Pat was asked about Shield");
    assert.ok(JSON.stringify(plain.raw.Sam).includes('"waiting":true'), "Sam was told only that the table waits");
    assert.ok(!JSON.stringify(plain.raw.Sam).includes("reactionAsked"), "and not the question");
  });
}

// Luck (SP6, #1032; docs/specs/species.md S11): a creature with `lucky` rolls a natural 1 on a d20 again and tells the roll in a `luck` list on the attack, save or check event. A Halfling the party does not
// know of rolls many d20s (the DM calls a saving throw from it and an ability check), and the seed is one on which natural 1s that Luck rerolled occur in both. (Its attack is not twinned: an attack outside a fight starts the fight, and a creature in a fight is seen, so no attack of an unseen creature is told to anyone.) (the
// script checks, in the hidden world, that the DM was told of them). The Halfling is then left alive, dead, or taken off the map, and the party moves. Every player is sent the same bytes as in a world with no such
// creature: no `luck` entry, no line of the log, no id. (A creature in a fight is seen, so the rolls are out of one, and nothing the party rolls comes after them: their dice would shift.)
const LUCK_SEED = 1;
const LUCK_N = 14;
const LUCK_SCRIPT = (end) => ({
  players: ["Pat"],
  seed: LUCK_SEED,
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
    w.putIn();
  },
  steps: [
    ...Array.from({ length: LUCK_N }, () => ({ by: "dm", act: (w) => { const g = byName(w, "Ghost"); return g ? { type: "save", who: [g.id], ability: "dex", dc: 10 } : { type: "setting", key: "autoEngage", value: false }; } })),
    ...Array.from({ length: LUCK_N }, () => ({ by: "dm", act: (w) => { const g = byName(w, "Ghost"); return g ? { type: "check", actor: g.id, skill: "stealth" } : { type: "setting", key: "autoEngage", value: false }; } })),
    (w) => {
      if (w.variant !== "hidden") return;
      const evs = w.raw.dm.filter((m) => m.t === "update").flatMap((m) => m.events ?? []);
      for (const type of ["save", "check"]) assert.ok(evs.some((e) => e.type === type && e.luck?.some((l) => l.was === 1)), `the dice gave the hidden Halfling a natural 1 that Luck rerolled in a ${type}`);
      const g = byName(w, "Ghost");
      if (end === "dead") { g.hp = 0; g.dead = true; } else if (end === "removed") delete w.state.entities[g.id];
    },
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -1, r: 0 } } },
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 0, r: 0 } } },
  ],
});
const LUCK_GHOST = (w) => {
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 2 }, name: "Ghost", hidden: true });
  Object.assign(byName(w, "Ghost"), { hp: 500, maxHp: 500, size: "small", feats: [{ id: "luck", name: "Luck", lucky: true }] });
};
for (const end of ["alive", "dead", "removed"]) {
  test(`luck (twin, ${end}): a natural 1 rerolled by a Halfling the party does not know of, in a save and a check, is sent the same as with no such creature`, () => {
    twin(LUCK_SCRIPT(end), { hide: LUCK_GHOST, plain: burn });
  });
}

// ---- imbue with extra dice and uses (#1048): a creature the party does not know of, with Flame Arrows on its bow ----
// A creature in a fight is seen, so the archer shoots in the setup of both worlds, a visible fight; then the fight ends and it is hidden. The hidden thing is what it keeps: its bow imbued with uses
// left (in the other world the effect is gone), or the archer dead with whatever the engine leaves of the effect. Every player is sent the same bytes.
const ARCHER = { name: "Archer", class: "paladin", level: 9, subclass: "devotion", abilities: { str: 16, dex: 14, con: 14, int: 8, wis: 12, cha: 16 }, skills: ["athletics", "religion"],
  choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword", "longbow"] };
const FLAME_ARROWS = { ...structuredClone(CONTENT.spells["magic-weapon"]), id: "twin-flame-arrows", name: "Twin Flame Arrows", level: 3, classes: ["paladin"], range: "touch", duration: "1 hour", concentration: false, tier: "auto", checked: false,
  effects: [{ imbue: { weapons: ["longbow"], extra: "1d6", extraType: "fire", uses: 3, per: "attack" } }] };
delete FLAME_ARROWS.higher;
const flameScript = (dies) => ({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    SPELLS[FLAME_ARROWS.id] = spellProfile(FLAME_ARROWS);
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -2, 0], ["cleric", -2, 1], ["wizard", -2, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
    const archer = s.entities.archer = makeEntity(derive(ARCHER).record, { id: "archer", kind: "monster", side: "foe", pos: { q: 6, r: 0, z: 0 } });
    archer.spells.push(FLAME_ARROWS.id);
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 9, r: 0 }, name: "Mark" });
    Object.assign(byName(w, "Mark"), { hp: 900, maxHp: 900, ac: 1 });
    w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 });
    turnOf(w, "archer");
    w.must({ type: "cast", actor: "archer", spell: FLAME_ARROWS.id, target: "archer", weapon: "longbow", slot: 3 });
    w.must({ type: "attack", actor: "archer", target: byName(w, "Mark").id, attack: "longbow" });
    assert.ok(s.effects.some((fx) => fx.parts.some((p) => p.imbue && !p.ended)), "the imbue is on");
    if (dies) w.must({ type: "harm", actor: "archer", amount: 9999, dtype: "force" });
    w.must({ type: "endEncounter" });
    w.must({ type: "reveal", actor: "archer", hidden: true });
    w.must({ type: "reveal", actor: byName(w, "Mark").id, hidden: true });
    w.putIn();
  },
  steps: [
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 1, r: 0 } } },
    { by: "dm", act: { type: "harm", actor: "archer", amount: 1, dtype: "fire" }, allowError: true },
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 0, r: 0 } } },
  ],
});
const noFlame = (w) => { w.state.effects = (w.state.effects ?? []).filter((fx) => !fx.parts.some((p) => p.imbue)); };
test("imbue extra dice (twin 1): a hidden archer with Flame Arrows on its bow, uses left, is sent the same as one whose effect is gone", () => {
  twin(flameScript(false), { hide: () => {}, plain: noFlame });
});
test("imbue extra dice (twin 2): a hidden archer that died with Flame Arrows on its bow is sent the same as one that died without", () => {
  twin(flameScript(true), { hide: () => {}, plain: noFlame });
});

// ---- Haste's extra action (#1066): a hidden hasted monster the party does not know of ----
// A hidden creature that is in the fight is revealed by design (it takes a place in the turn order, which a patch sends), so it cannot take a turn here without
// the two worlds differing for that reason; it stays outside the arena, as in the Regenerate test above. This pins that the hasted part, and the budget flag, send nothing.
test("haste: a hidden hasted monster outside the arena, with the fight's turns going round, is sent the same as with no monster there", () => {
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
      w.putIn();
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 });
    },
    steps: [
      { by: "Pat", act: (w) => ({ type: "dash", actor: current(w.state) }), allowError: true },
      { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
      { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
      { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
    ],
  }, {
    hide: (w) => {
      w.must({ type: "spawn", monster: "zombie", at: { q: 5, r: 0 }, name: "Ghost", hidden: true });
      const g = byName(w, "Ghost");
      startEffect(w.state, { name: "Haste", spell: "haste", source: g.id, duration: "1 minute" }).parts.push({ target: g.id, extra: ["attack", "dash", "disengage", "hide", "utilize"] });
    },
    plain: (w) => { burn(w, { q: 5, r: 0 }); w.state.seq++; },
  });
});

// ---- Dispel at zones and changed ground (#1091): Dispel Magic named at a place, Daylight over a Darkness ----
// A lasting spell of a creature the party does not know of, whose changed ground (no zone, nothing the players are sent) covers the place Pat's wizard names. Ending it, or leaving it for a check, must tell
// the players what a bare cast says and nothing more: no "1 spell ends", no check roll (a die only this world would spend), no count. What the DM is told may differ.
const DISPEL_FIELD = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -2, 0], ["rogue", -2, 1], ["cleric", -2, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "dispel-magic", "daylight"], slots: { 3: 3 }, slotsMax: { 3: 3 } });
};
const DISPEL_AT = (spell, hex) => ({
  players: ["Pat"], setup: DISPEL_FIELD,
  steps: [
    { by: "Pat", act: { type: "cast", actor: "wizard", spell, hex, slot: 3 } },
    { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    { by: "dm", act: { type: "advanceTime", minutes: 1 } },
    { by: "Pat", act: { type: "say", as: "fighter", text: "Anything?" } },
  ],
});
// A hidden goblin, with a lasting spell of `level` on the ground round (4,0): difficult ground (not sent to a player), or a Darkness the engine kept an area for, or one that kept none.
const LURK = (name, spell, level, shape, state = "alive") => (w) => {
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -6, r: 8 }, name: "Lurker", hidden: true });
  const g = byName(w, "Lurker");
  Object.assign(g, { hp: 500, maxHp: 500 });
  const fx = startEffect(w.state, { name, spell, source: g.id, conc: false, duration: "10 minutes", level });
  if (shape === "ground") {
    const hexes = []; for (let q = 2; q <= 6; q++) for (let r = -3; r <= 3; r++) hexes.push(`${q},${r}`);
    fx.terrain = { area: { shape: "sphere", size: 20 }, hexes, origin: { q: 4, r: 0, z: 0 }, difficult: true };
  }
  if (state === "dead") { g.hp = 0; g.dead = true; }
  if (state === "gone") delete w.state.entities[g.id];
};
const TWIN_LEVELS = [["a 1st-level spell: ended outright", 1], ["a 4th-level spell: a check Dispel Magic would roll, handed to the DM alone", 4]];
for (const [what, level] of TWIN_LEVELS) for (const state of ["alive", "dead", "gone"]) {
  test(`dispel at a place (twin): changed ground of a caster the party does not know of (${state}), ${what}, is sent the same as with none there`, () => {
    const r = twin(DISPEL_AT("dispel-magic", { q: 4, r: 0 }), { hide: LURK("Grease", "grease", level, "ground", state), plain: (w) => burn(w, { q: -6, r: 8 }) });
    const sent = JSON.stringify(r.hidden.raw.Pat);
    assert.ok(!sent.includes('"name":"Grease"') && !sent.includes("Lurker"), "Pat is told nothing of it");
    assert.ok(!sent.includes('"type":"check","id":"wizard","ability"') || r.plain.raw.Pat.length === r.hidden.raw.Pat.length, "no check roll that only one world made");
  });
}
test("dispel at a place (twin): the spell really ends in the hidden world (the DM's record), and the guard is what keeps the players' bytes equal", () => {
  const r = twin(DISPEL_AT("dispel-magic", { q: 4, r: 0 }), { hide: (w) => { LURK("Grease", "grease", 1, "ground")(w); assert.ok(w.state.effects.some((x) => x.spell === "grease"), "the spell is there"); }, plain: (w) => burn(w, { q: -6, r: 8 }) });
  assert.ok(r.hidden.raw.dm.some((m) => JSON.stringify(m).includes("effectEnd") && JSON.stringify(m).includes("Grease")), "the DM sees it end");
});
for (const shape of ["area", "none"]) for (const state of ["alive", "gone"]) {
  test(`daylight over a Darkness of a caster the party does not know of (twin, ${shape === "area" ? "its area kept" : "no area kept"}, ${state}): sent the same as with none there`, () => {
    const r = twin(DISPEL_AT("daylight", { q: 6, r: 0 }), { hide: LURK("Darkness", "darkness", 2, shape === "area" ? "ground" : "none", state), plain: (w) => { burn(w, { q: -6, r: 8 }); w.state.seq++; } });      // the hidden world's effect takes a number from the counter Daylight's own effect comes from (T11)
    const sent = JSON.stringify(r.hidden.raw.Pat);
    assert.ok(!sent.includes('"name":"Darkness"') && !sent.includes("Lurker"), "Pat is told nothing of it");
  });
}

// ---- Darkness keeps its area (#1095): a hidden creature's Darkness, in and out of the party's sight ----
// The sphere is Heavily Obscured and dark, which changes what a party creature sees of the cells in it. Out of the party's sight (a wall between) nothing it sees changes, so the
// players are sent the same bytes whether the Darkness is there or not; in plain sight the cells in it go dark and are not made out, which anyone looking sees (and a twin
// would fail: the Darkness is not hidden, though its caster is).
const DARK_FIELD = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.walls.push({ id: "dark-wall", level: s.map.levels[0].id, a: [1.25, -100], b: [1.25, 100], kind: "wall" });       // a north-south wall just east of hex 0,0: nothing beyond it is in the party's sight
  w.must({ type: "setting", key: "autoEngage", value: false });
  w.must({ type: "setting", key: "sight", value: "light" });
  for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -4, 0], ["cleric", -4, 1], ["wizard", -2, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
};
const DARK_SCRIPT = { players: ["Pat"], setup: DARK_FIELD, steps: [
  { by: "dm", act: { type: "advanceTime", minutes: 1 } },
  { by: "Pat", act: { type: "say", as: "fighter", text: "Anything there?" } },
  { by: "dm", act: { type: "advanceTime", minutes: 1 } },
] };
// A hidden goblin that casts Darkness (the DM's own cast for it) at `hex`; then the goblin is as the state says.
const DARK_LURK = (at, hex, state = "alive") => (w) => {
  w.must({ type: "spawn", monster: "goblin-warrior", at, name: "Lurker", hidden: true });
  const g = byName(w, "Lurker");
  Object.assign(g, { hp: 500, maxHp: 500, spells: ["darkness"], slots: { 2: 1 }, slotsMax: { 2: 1 } });
  const r = apply(w.state, { type: "cast", actor: g.id, spell: "darkness", hex, slot: 2 }, { role: "dm", userId: "dm" });
  assert.ok(r.ok, r.error);
  assert.ok(w.state.effects.some((x) => x.spell === "darkness" && x.terrain?.dark), "the hidden world has its Darkness");
  g.hidden = true;                                      // the cast showed it (a creature that acts is no longer one the DM keeps hidden): hidden again, as a creature the party has never heard of
  if (state === "dead") { g.hp = 0; g.dead = true; }
  if (state === "gone") delete w.state.entities[g.id];
};
// What this guards: a sphere behind a wall changes no light memory and no creature's visibility for the party (`lightAt`, `seesPlace`, the view's seen cells), whatever the hidden caster's state.
for (const state of ["alive", "dead", "gone"]) {
  test(`darkness of a hidden creature out of the party's sight (twin, ${state}): sent the same as with none there`, () => {
    const r = twin(DARK_SCRIPT, { hide: DARK_LURK({ q: 9, r: 2 }, { q: 10, r: 0 }, state), plain: (w) => { burn(w, { q: 9, r: 2 }); w.state.seq++; } });
    const sent = JSON.stringify(r.hidden.raw.Pat);
    assert.ok(!sent.includes("Lurker") && !sent.includes('"name":"Darkness"'), "Pat is told nothing of it");
  });
}
test("darkness of a hidden creature in the party's sight: its area shows (the cells go dark), so the worlds differ", () => {
  const r = twinRun(DARK_SCRIPT, { hide: DARK_LURK({ q: -4, r: 6 }, { q: -2, r: 3 }), plain: (w) => { burn(w, { q: -4, r: 6 }); w.state.seq++; } });
  assert.ok(r.diffs.length > 0, "an observable Darkness is observed");
});
// Daylight, cast by the party over a Darkness a hidden creature really cast (the engine keeps its area, #1095): it ends, and the players are told what a bare cast says and nothing more.
for (const state of ["alive", "gone"]) {
  test(`daylight over a real Darkness of a caster the party does not know of (twin, ${state}): the Darkness ends, and the players are sent the same as with none there`, () => {
    const r = twin(DISPEL_AT("daylight", { q: 6, r: 0 }), { hide: (w) => { DARK_LURK({ q: 9, r: 2 }, { q: 10, r: 0 }, state)(w); }, plain: (w) => { burn(w, { q: 9, r: 2 }); w.state.seq++; } });
    const sent = JSON.stringify(r.hidden.raw.Pat);
    assert.ok(!sent.includes('"name":"Darkness"') && !sent.includes("Lurker"), "Pat is told nothing of it");
    assert.ok(r.hidden.raw.dm.some((m) => JSON.stringify(m).includes("effectEnd") && JSON.stringify(m).includes("Darkness")), "the DM sees it end");
  });
}

// ---- Area spells reach map objects (#1093): a Fireball over an object the party has not found. The hidden thing is the object itself (its state `hidden`, with a burning state a lit torch would take): the spell sets
// alight what has one, and leaves a torch that is not found as it is, so the players are sent the same as with none there (a lit torch would show itself, its light and its line in the log). ----
const HIDDEN_TORCH = { id: "twin-hidden-torch", name: "Torch", kind: "thing", source: "Hextable", tier: "auto", checked: false, initial: "hidden", find: { to: "out" }, use: [], text: "A torch the party has not found.",
  states: { hidden: { name: "unnoticed", blocks: [], hidden: true }, out: { name: "out", blocks: [] }, lit: { name: "burning", blocks: [], light: { bright: 20, dim: 20 } } } };
test("area objects: a Fireball over an unfound torch (and over a brazier the party can see) is sent the same as with only the brazier, and the torch stays unfound", () => {
  CONTENT.objects[HIDDEN_TORCH.id] = HIDDEN_TORCH;
  try {
    const brazier = (w) => { w.state.map.objects.push({ id: "br1", def: "brazier", level: w.state.map.levels[0].id, at: { q: 4, r: -1 }, state: "out" }); w.must({ type: "setting", key: "engageRange", value: 30 }); };
    const { hidden, plain } = twin({
      players: ["Pat"],
      setup(w) {
        const s = w.state;
        for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
        for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
        w.must({ type: "setting", key: "autoEngage", value: false });
        for (const [id, q, r] of [["fighter", -3, 0], ["rogue", -3, 1], ["cleric", -4, 0], ["wizard", -3, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
        Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "fireball"], slots: { ...s.entities.wizard.slots, 3: 2 }, slotsMax: { ...s.entities.wizard.slotsMax, 3: 2 }, hp: 900, maxHp: 900 });
        w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Seen" });
        Object.assign(byName(w, "Seen"), { hp: 900, maxHp: 900, saveBonus: { dex: 100 } });
        w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 });
        turnOf(w, "wizard");
      },
      steps: [
        { by: "Pat", act: { type: "cast", actor: "wizard", spell: "fireball", slot: 3, hex: { q: 4, r: 0 } } },
        (w) => assert.equal(w.state.map.objects.find((o) => o.id === "br1").state, "lit", "the brazier the party can see was lit, in both worlds"),
        (w) => { const t = w.state.map.objects.find((o) => o.id === "ht"); if (t) assert.equal(t.state, "hidden", "the torch nobody found was left as it was"); },
      ],
    }, {
      hide: (w) => { brazier(w); w.state.map.objects.push({ id: "ht", def: HIDDEN_TORCH.id, level: w.state.map.levels[0].id, at: { q: 4, r: 1 }, state: "hidden" }); },
      plain: brazier,
    });
    assert.equal(hidden.w.state.map.objects.find((o) => o.id === "ht")?.state, "hidden", "the hidden case happened");
    assert.equal(plain.w.state.map.objects.find((o) => o.id === "ht"), undefined);
  } finally { delete CONTENT.objects[HIDDEN_TORCH.id]; }
});

// ---- Area spells reach map objects, part 1 (#1256): a Shatter over a crate the party has not found. Its state is `hidden`, it has Hit Points and breaks into a state anyone sees: damaged, it would show itself
// (a new state in the map patch, a line in the log). The spell leaves it alone and tells the DM, so the players are sent the same as with none there. ----
const HIDDEN_CRATE = { id: "twin-hidden-crate", name: "Crate", kind: "thing", source: "Hextable", tier: "auto", checked: false, initial: "hidden", find: { to: "there" }, hp: 1, breaks: "smashed", use: [], text: "A crate the party has not found.",
  states: { hidden: { name: "unnoticed", blocks: [], hidden: true }, there: { name: "there", blocks: [] }, smashed: { name: "smashed", blocks: [] } } };
const HIDDEN_VAULT = { ...HIDDEN_CRATE, id: "twin-hidden-vault", name: "Vault", hp: 1000 };      // too sturdy to break: only the guard on a hidden state keeps it whole
test("area objects: a Shatter over an unfound crate and vault (and over a chest the party can see) is sent the same as with only the chest, and they stay unfound", () => {
  CONTENT.objects[HIDDEN_CRATE.id] = HIDDEN_CRATE; CONTENT.objects[HIDDEN_VAULT.id] = HIDDEN_VAULT;
  try {
    const chest = (w) => { w.state.map.objects.push({ id: "ch1", def: "chest", level: w.state.map.levels[0].id, at: { q: 4, r: -1 }, state: "closed", hp: 1 }); w.must({ type: "setting", key: "engageRange", value: 30 }); };
    const { hidden, plain } = twin({
      players: ["Pat"],
      setup(w) {
        const s = w.state;
        for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
        for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
        w.must({ type: "setting", key: "autoEngage", value: false });
        for (const [id, q, r] of [["fighter", -3, 0], ["rogue", -3, 1], ["cleric", -4, 0], ["wizard", -3, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
        Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "shatter"], slots: { ...s.entities.wizard.slots, 2: 2 }, slotsMax: { ...s.entities.wizard.slotsMax, 2: 2 }, hp: 900, maxHp: 900 });
        w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Seen" });
        Object.assign(byName(w, "Seen"), { hp: 900, maxHp: 900, saveBonus: { con: 100 } });
        w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 });
        turnOf(w, "wizard");
      },
      steps: [
        { by: "Pat", act: { type: "cast", actor: "wizard", spell: "shatter", slot: 2, hex: { q: 4, r: 0 } } },
        (w) => assert.equal(w.state.map.objects.find((o) => o.id === "ch1").state, "broken", "the chest the party can see broke, in both worlds"),
        (w) => { for (const id of ["hc", "hv"]) { const t = w.state.map.objects.find((o) => o.id === id); if (t) { assert.equal(t.state, "hidden", `${id} was left as it was`); assert.equal(t.hp, undefined, `${id} took no damage`); } } },
      ],
    }, {
      hide: (w) => { chest(w); w.state.map.objects.push({ id: "hc", def: HIDDEN_CRATE.id, level: w.state.map.levels[0].id, at: { q: 4, r: 1 }, state: "hidden" }); w.state.map.objects.push({ id: "hv", def: HIDDEN_VAULT.id, level: w.state.map.levels[0].id, at: { q: 3, r: 1 }, state: "hidden" }); },
      plain: chest,
    });
    assert.equal(hidden.w.state.map.objects.find((o) => o.id === "hc")?.state, "hidden", "the hidden case happened");
    assert.equal(plain.w.state.map.objects.find((o) => o.id === "hc"), undefined);
    assert.equal(hidden.w.state.map.objects.find((o) => o.id === "hv")?.state, "hidden");
  } finally { delete CONTENT.objects[HIDDEN_CRATE.id]; delete CONTENT.objects[HIDDEN_VAULT.id]; }
});

// ---- Area spells reach map objects, part 4a (#1265): a Faerie Fire over a crate the party has not found. An outlined object sheds light, which would show the crate's cell and so that something is there: the spell leaves an
// object in a `hidden` state unmarked (the DM alone is told), and the party's chest beside it is outlined, in both worlds. Ending the spell (the caster lets go of Concentration) takes the mark off the chest and is told alike. ----
const faerieTwin = (extra = () => {}, stale = false) => {
  CONTENT.objects[HIDDEN_CRATE.id] = HIDDEN_CRATE;
  try {
    const chest = (w) => { w.state.map.objects.push({ id: "ch1", def: "chest", level: w.state.map.levels[0].id, at: { q: 4, r: -1 }, state: "closed" }); w.must({ type: "setting", key: "engageRange", value: 30 }); };
    const { hidden, plain } = twin({
      players: ["Pat"],
      setup(w) {
        const s = w.state;
        for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
        for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
        w.must({ type: "setting", key: "autoEngage", value: false });
        extra(w);
        for (const [id, q, r] of [["fighter", -3, 0], ["rogue", -3, 1], ["cleric", -4, 0], ["wizard", -3, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
        Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "faerie-fire"], slots: { ...s.entities.wizard.slots, 1: 2 }, slotsMax: { ...s.entities.wizard.slotsMax, 1: 2 }, hp: 900, maxHp: 900 });
        w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Seen" });
        Object.assign(byName(w, "Seen"), { hp: 900, maxHp: 900 });
        w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 });
        turnOf(w, "wizard");
      },
      steps: [
        { by: "Pat", act: { type: "cast", actor: "wizard", spell: "faerie-fire", slot: 1, hex: { q: 4, r: 0 } } },
        (w) => assert.ok(w.state.map.objects.find((o) => o.id === "ch1").outlined, "the chest the party can see was outlined, in both worlds"),
        (w) => { const t = w.state.map.objects.find((o) => o.id === "hc"); if (t) { assert.equal(t.state, "hidden", "the crate was left as it was"); assert.equal(t.outlined, undefined, "and unmarked: its light would show it"); } },
        // An object outlined while it could be seen and put into a hidden state since keeps its mark: its light must not show it (sight.js `lightSources`).
        (w) => { const t = w.state.map.objects.find((o) => o.id === "hc"); if (stale && t) t.outlined = { colour: "blue", dim: 10, fx: [w.state.effects.find((x) => x.spell === "faerie-fire").id] }; },
        (w) => w.must({ type: "setting", key: "engageRange", value: 30 }),
        { by: "Pat", act: (w) => ({ type: "endEffect", effect: w.state.effects.find((x) => x.spell === "faerie-fire").id }) },
        (w) => assert.equal(w.state.map.objects.find((o) => o.id === "ch1").outlined, undefined, "the mark came off when the spell ended"),
      ],
    }, {
      hide: (w) => { chest(w); w.state.map.objects.push({ id: "hc", def: HIDDEN_CRATE.id, level: w.state.map.levels[0].id, at: { q: 4, r: 1 }, state: "hidden" }); },
      plain: chest,
    });
    assert.equal(hidden.w.state.map.objects.find((o) => o.id === "hc")?.state, "hidden", "the hidden case happened");
    assert.equal(plain.w.state.map.objects.find((o) => o.id === "hc"), undefined);
  } finally { delete CONTENT.objects[HIDDEN_CRATE.id]; }
};
test("area objects: a Faerie Fire over an unfound crate (and over a chest the party can see) is sent the same as with only the chest, the crate stays unmarked, and ending it is sent the same", () => faerieTwin());
// The light leg: in the dark under the `light` sight rule an outlined chest lights the cells round it for the party. An outlined crate the party has not found would light its own, so the party would be sent lit cells
// that only a crate there explains: the spell leaves it unmarked, and both worlds are sent the same light.
test("area objects: under the light rule in the dark, a Faerie Fire's outlined chest lights the same cells with an unfound crate beside it as without", () => faerieTwin((w) => { w.must({ type: "setting", key: "sight", value: "light" }); w.state.map.levels[0].light = "dark"; }));
test("area objects: a mark left on an object that is hidden now (outlined, then put away) lights nothing: the light twin is the same", () => faerieTwin((w) => { w.must({ type: "setting", key: "sight", value: "light" }); w.state.map.levels[0].light = "dark"; }, true));

// ---- Area spells reach map objects, part 4b (#1271): a party Flaming Sphere is cast and rolled along a row. On its way lie (1) a brazier in a `hidden` state (an object the party has not found: lighting it would show it, and its light the cell), and (2) a
// brazier in a room the party has not explored, beside a brazier in view. The hidden-state one is left as it was (the DM alone is told); the unexplored one burns, which nothing the players are sent tells. Both worlds are sent the same bytes. The light
// leg runs it in the dark under the `light` sight rule: the sphere's own light is the same in both worlds, and an unfound brazier that was lit would add its own. ----
const HIDDEN_BRAZIER = { id: "twin-hidden-brazier", name: "Brazier", kind: "thing", source: "Hextable", tier: "auto", checked: false, initial: "hidden", find: { to: "out" }, use: [], text: "A brazier the party has not found.",
  states: { hidden: { name: "unnoticed", blocks: [], hidden: true }, out: { name: "out", blocks: [] }, lit: { name: "burning", blocks: [], light: { bright: 20, dim: 20 } } } };
const sphereTwin = (extra = () => {}, room = true) => {
  CONTENT.objects[HIDDEN_BRAZIER.id] = HIDDEN_BRAZIER;
  try {
    const seen = (w) => { w.state.map.objects.push({ id: "vb", def: "brazier", level: w.state.map.levels[0].id, at: { q: 4, r: 0 }, state: "out" }); w.must({ type: "setting", key: "engageRange", value: 30 }); extra(w); };
    const { hidden, plain } = twin({
      players: ["Pat"],
      setup(w) {
        const s = w.state;
        for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
        for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
        w.must({ type: "setting", key: "autoEngage", value: false });
        for (const [id, q, r] of [["fighter", -3, 0], ["rogue", -3, 1], ["cleric", -4, 0], ["wizard", 0, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
        Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "flaming-sphere"], slots: { ...s.entities.wizard.slots, 2: 2 }, slotsMax: { ...s.entities.wizard.slotsMax, 2: 2 }, hp: 900, maxHp: 900 });
        s.map.regions.push({ id: "r1", name: "Hid", level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= 7), revealed: false });
        w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -6, r: 5 }, name: "Far" });
        Object.assign(byName(w, "Far"), { hp: 900, maxHp: 900 });
        w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 });
        turnOf(w, "wizard");
      },
      steps: [
        { by: "Pat", act: { type: "cast", actor: "wizard", spell: "flaming-sphere", slot: 2, hex: { q: 3, r: 0 } } },
        // The DM rolls it (#1373): a player may roll it only over ground the party has seen, and this roll ends in the unexplored room. What players are sent is still the test.
        { by: "dm", act: { type: "moveZone", actor: "wizard", to: { q: 8, r: 0 } }, allowError: true },
      ],
    }, {
      hide: (w) => { seen(w); w.state.map.objects.push({ id: "hb", def: HIDDEN_BRAZIER.id, level: w.state.map.levels[0].id, at: { q: 5, r: 0 }, state: "hidden" }, ...(room ? [{ id: "ub", def: "brazier", level: w.state.map.levels[0].id, at: { q: 7, r: 0 }, state: "out" }] : [])); },
      plain: seen,
    });
    const o = (world, id) => world.w.state.map.objects.find((x) => x.id === id);
    assert.equal(o(hidden, "hb")?.state, "hidden", "the hidden case happened: the brazier the party has not found was left as it was");
    if (room) assert.equal(o(hidden, "ub")?.state, "lit", "and the brazier in the unexplored room burned");
    assert.equal(o(plain, "vb")?.state, "lit", "the brazier in view burned, in both worlds");
    assert.equal(o(hidden, "vb")?.state, "lit");
    assert.equal(o(plain, "hb"), undefined);
  } finally { delete CONTENT.objects[HIDDEN_BRAZIER.id]; }
};
test("area objects: a Flaming Sphere cast and rolled past an unfound brazier and a brazier in an unexplored room (and one in view) is sent the same as with only the one in view", () => sphereTwin());
test("area objects: under the light rule in the dark, a Flaming Sphere's own light, and the unfound brazier it leaves unlit, are sent the same as with only the brazier in view", () => sphereTwin((w) => { w.must({ type: "setting", key: "sight", value: "light" }); w.state.map.levels[0].light = "dark"; }, false));

// A brazier in a part of the map the party has not explored, in the cone of a party Burning Hands: the object is not hidden, but the party has not seen its room, so what they are sent must not tell it was there or lit.
// The rooms rule (the default) is where an unexplored room is told by the DM's regions; under `los` and `light` the cone simply sees it (no wall), so there is no unseen cell to test.
test("area objects: a brazier in an unexplored room, in a party's Burning Hands cone, is sent the same as with none", () => {
  const explored = (w) => { w.must({ type: "setting", key: "engageRange", value: 30 }); };
  const { hidden, plain } = twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", -3, 0], ["rogue", -3, 1], ["cleric", -4, 0], ["wizard", 0, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "burning-hands"], slots: { ...s.entities.wizard.slots, 1: 3 }, slotsMax: { ...s.entities.wizard.slotsMax, 1: 3 }, hp: 900, maxHp: 900 });
      const keys = Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= 2);
      s.map.regions.push({ id: "r1", name: "Hid", level: s.map.levels[0].id, hexes: keys, revealed: false });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -6, r: 5 }, name: "Far" });
      Object.assign(byName(w, "Far"), { hp: 900, maxHp: 900 });
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 });
      turnOf(w, "wizard");
    },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "burning-hands", slot: 1, hex: { q: 3, r: 0 } }, allowError: true },
    ],
  }, {
    hide: (w) => { w.state.map.objects.push({ id: "br9", def: "brazier", level: w.state.map.levels[0].id, at: { q: 2, r: 0 }, state: "out" }); explored(w); },
    plain: explored,
  });
  const cast = (world) => world.w.state.entities.wizard.slots[1];
  assert.equal(cast(hidden), cast(plain));
  assert.equal(hidden.w.state.map.objects.find((o) => o.id === "br9")?.state, "lit", "the brazier in the room the party has not seen was lit: the burning is the world's, and nothing the players are sent tells it");
  assert.equal(hidden.w.state.map.regions[0].revealed, false, "the room stays unexplored in both worlds");
  assert.equal(plain.w.state.map.regions[0].revealed, false);
  assert.equal(cast(hidden), 2, "and the cast happened");
});

// ---- Area spells reach map objects, part 2 (#1258): a Thunderwave pushes the loose objects of its cube. (1) A loose crate the party has not found (a hidden state) sits in the cube beside a chest in view: the engine leaves
// it where it is, so a `moved` line is never sent for it; (2) a chest in a room the party has not explored is pushed inside that room: both ends are unseen, so nothing is sent. Each fails without its guard. ----
const HIDDEN_LOOSE = { id: "twin-hidden-loose", name: "Crate", kind: "thing", source: "Hextable", tier: "auto", checked: false, initial: "hidden", find: { to: "there" }, loose: true, use: [], text: "A loose crate the party has not found.",
  states: { hidden: { name: "unnoticed", blocks: [], hidden: true }, there: { name: "there", blocks: [] } } };
function pushWorld(w, region, from = 2, at = { q: 0, r: 0 }, fight = true) {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of (at.q > 5 ? [["fighter", at.q + 1, at.r + 2], ["rogue", at.q + 1, at.r + 3], ["cleric", at.q, at.r + 3], ["wizard", at.q, at.r]] : [["fighter", at.q - 3, at.r], ["rogue", at.q - 3, at.r + 1], ["cleric", at.q - 4, at.r], ["wizard", at.q, at.r]])) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "thunderwave"], slots: { ...s.entities.wizard.slots, 1: 3 }, slotsMax: { ...s.entities.wizard.slotsMax, 1: 3 }, hp: 900, maxHp: 900 });
  if (region) s.map.regions.push({ id: "r1", name: "Hid", level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= from && (at.q < 5 || Number(k.split(",")[0]) <= 7)), revealed: false });
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: at.q > 5 ? at.q + 2 : at.q - 2, r: at.r + 2 }, name: "Far" });
  Object.assign(byName(w, "Far"), { hp: 900, maxHp: 900 });
  if (fight) pushFight(w, at);
}
const pushFight = (w, at, radius = 10) => { w.must({ type: "startEncounter", center: at, radius }); turnOf(w, "wizard"); };
const WAVE = { by: "Pat", act: { type: "cast", actor: "wizard", spell: "thunderwave", slot: 1, hex: { q: 1, r: 0 } } };
test("area objects: a Thunderwave over an unfound loose crate (and a chest in view) is sent the same as with only the chest", () => {
  CONTENT.objects[HIDDEN_LOOSE.id] = HIDDEN_LOOSE;
  try {
    const chest = (w) => { w.state.map.objects.push({ id: "ch1", def: "chest", level: w.state.map.levels[0].id, at: { q: 1, r: 0 }, state: "closed" }); w.must({ type: "setting", key: "engageRange", value: 30 }); };
    const { hidden, plain } = twin({
      players: ["Pat"],
      setup: (w) => pushWorld(w, false),
      steps: [WAVE, (w) => assert.deepEqual(w.state.map.objects.find((o) => o.id === "ch1").at, { q: 3, r: 0 }, "the chest in view was pushed, in both worlds")],
    }, {
      hide: (w) => { chest(w); w.state.map.objects.push({ id: "hc", def: HIDDEN_LOOSE.id, level: w.state.map.levels[0].id, at: { q: 2, r: 0 }, state: "hidden" }); },
      plain: chest,
    });
    assert.deepEqual(hidden.w.state.map.objects.find((o) => o.id === "hc")?.at, { q: 2, r: 0 }, "the hidden case happened: the crate was left where it was");
    assert.equal(plain.w.state.map.objects.find((o) => o.id === "hc"), undefined);
  } finally { delete CONTENT.objects[HIDDEN_LOOSE.id]; }
});
test("area objects: a chest pushed inside a room the party has not explored (both ends unseen) is sent the same as with none", () => {
  const room = (w) => { w.must({ type: "setting", key: "engageRange", value: 30 }); };
  const { hidden, plain } = twin({
    players: ["Pat"],
    setup: (w) => pushWorld(w, true),
    steps: [WAVE],
  }, {
    hide: (w) => { w.state.map.objects.push({ id: "br9", def: "chest", level: w.state.map.levels[0].id, at: { q: 2, r: 0 }, state: "closed" }); room(w); },
    plain: room,
  });
  assert.deepEqual(hidden.w.state.map.objects.find((o) => o.id === "br9")?.at, { q: 4, r: 0 }, "the chest in the unexplored room was pushed: the push is the world's, and nothing the players are sent tells it");
  assert.equal(hidden.w.state.map.regions[0].revealed, false);
  assert.equal(hidden.w.state.entities.wizard.slots[1], 2, "and the cast happened");
});

// A creature the party does not know of stands where the pushed chest lands (alive, dead or gone; hidden, or in a place the party has not explored): the chest goes on in both worlds, as with no creature there.
const pushedOver = (state, region) => {
  const chest = (w) => { w.state.map.objects.push({ id: "ch1", def: "chest", level: w.state.map.levels[0].id, at: { q: 2, r: 0 }, state: "closed" }); w.must({ type: "setting", key: "engageRange", value: 30 }); };
  const { hidden, plain } = twin({ players: ["Pat"], setup: (w) => pushWorld(w, region, 4, { q: 0, r: 0 }, false), steps: [WAVE] }, {
    hide: (w) => {
      chest(w);
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 0 }, name: "Burnt", ...(region ? {} : { hidden: true }) });
      const g = byName(w, "Burnt");
      if (state === "dead") Object.assign(g, { hp: 0, dead: true });
      if (state === "gone") delete w.state.entities[g.id];
      pushFight(w, { q: 0, r: 0 }, 3);
    },
    plain: (w) => { chest(w); burn(w, { q: 4, r: 0 }); pushFight(w, { q: 0, r: 0 }, 3); },
  });
  assert.deepEqual(hidden.w.state.map.objects.find((o) => o.id === "ch1").at, { q: 4, r: 0 }, "the chest passed where the creature stood");
  assert.deepEqual(plain.w.state.map.objects.find((o) => o.id === "ch1").at, { q: 4, r: 0 });
  assert.equal(!!byName(hidden.w, "Burnt"), state !== "gone", "the hidden case happened");
};
for (const state of ["alive", "dead", "gone"]) {
  test(`area objects: a pushed chest lands where a hidden creature (${state}) stands, sent the same as with none there`, () => pushedOver(state, false));
  test(`area objects: a pushed chest lands where a creature (${state}) in a place the party has not explored stands, sent the same as with none there`, () => pushedOver(state, true));
}
// A push out of view must not tell where it stopped: a seen chest pushed into the unexplored room stops short at the same cell or not, because of a blocker the party cannot see; only where it was is sent.
test("area objects: a seen chest pushed into an unexplored room is sent only where it was, whatever stops it there", () => {
  const chest = (w) => { w.state.map.objects.push({ id: "ch1", def: "chest", level: w.state.map.levels[0].id, at: { q: 2, r: 0 }, state: "closed" }); w.must({ type: "setting", key: "engageRange", value: 30 }); };
  const { hidden, plain } = twin({ players: ["Pat"], setup: (w) => pushWorld(w, true, 3), steps: [WAVE] }, {
    hide: (w) => { chest(w); w.state.map.objects.push({ id: "blk", def: "chest", level: w.state.map.levels[0].id, at: { q: 4, r: 0 }, state: "closed", loose: false }); },
    plain: chest,
  });
  assert.deepEqual(hidden.w.state.map.objects.find((o) => o.id === "ch1").at, { q: 3, r: 0 }, "the hidden case happened: the unseen blocker stopped it a cell short");
  assert.deepEqual(plain.w.state.map.objects.find((o) => o.id === "ch1").at, { q: 4, r: 0 });
});
// The other way: a chest in an unexplored room pushed out into view appears; an unfound loose crate beside it in the room (left where it is) adds nothing.
test("area objects: a chest pushed out of an unexplored room into view, beside an unfound loose crate, is sent the same as with only the chest", () => {
  CONTENT.objects[HIDDEN_LOOSE.id] = HIDDEN_LOOSE;
  try {
    const chest = (w) => { w.state.map.objects.push({ id: "ch1", def: "chest", level: w.state.map.levels[0].id, at: { q: 6, r: 0 }, state: "closed" }); w.must({ type: "setting", key: "engageRange", value: 30 }); };
    const { hidden, plain } = twin({ players: ["Pat"], setup: (w) => pushWorld(w, true, 5, { q: 9, r: 0 }), steps: [{ by: "Pat", act: { type: "cast", actor: "wizard", spell: "thunderwave", slot: 1, hex: { q: 8, r: 0 } } }] }, {
      hide: (w) => { chest(w); w.state.map.objects.push({ id: "hc", def: HIDDEN_LOOSE.id, level: w.state.map.levels[0].id, at: { q: 7, r: 0 }, state: "hidden" }); },
      plain: chest,
    });
    assert.deepEqual(hidden.w.state.map.objects.find((o) => o.id === "ch1").at, { q: 4, r: 0 }, "it came out into view");
    assert.deepEqual(hidden.w.state.map.objects.find((o) => o.id === "hc").at, { q: 7, r: 0 });
  } finally { delete CONTENT.objects[HIDDEN_LOOSE.id]; }
});

// ---- Fire Shield (#1132): an attacker the party cannot know of hits the caster in melee and takes the shield's damage ----
// The attacker is hiding and attacks with Stealth Attack (Cunning Strike `keepHidden`), so the attack does not unhide it. (A creature in a region the party has not revealed is outside the fight and cannot attack: engine "is outside the battle".)
// Both worlds have it and a seen goblin ("Far"); what differs is what the shield does to the attacker: it survives, it is killed by it,
// or it concentrates on a spell with an effect on a party creature (which the damage may end). The players must be sent the same bytes in each.
function shielded(w) {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["fighter", -4, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", 0, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", ac: 1, hp: 900, maxHp: 900, spells: [...s.entities.wizard.spells, "fire-shield"], slots: { ...s.entities.wizard.slots, 4: 2 }, slotsMax: { ...s.entities.wizard.slotsMax, 4: 2 } });
  w.must({ type: "cast", actor: "wizard", spell: "fire-shield", choice: "cold", slot: 4 });
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 }, name: "Ghost" });
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -6, r: 6 }, name: "Far" });
  const g = byName(w, "Ghost");
  Object.assign(g, { hp: 900, maxHp: 900, hiding: { dc: 30 }, actions: [], attacks: [structuredClone(s.entities.wizard.attacks[0])], features: { sneak: "3d6" },
    feats: [{ id: "sa", name: "Stealth Attack", cunning: { options: [{ id: "stealth-attack", name: "Stealth Attack", cost: 1, keepHidden: true }] } }] });
  Object.assign(byName(w, "Far"), { hp: 900, maxHp: 900 });
  w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 });
}
const shieldSteps = [
  (w) => { turnOf(w, byName(w, "Ghost").id); },
  { by: "dm", act: (w) => ({ type: "attack", actor: byName(w, "Ghost").id, attack: "dagger", target: "wizard", cunning: ["stealth-attack"] }) },
  (w) => assert.ok(byName(w, "Ghost").hiding, "it is still hiding after its attack"),
];
// The effect the attacker concentrates on, holding the fighter, in both worlds. `con` is its Constitution save bonus: +100 holds the spell whatever the damage (only dropping to 0 ends it), -100 fails it.
const holdFor = (w, hp, con = 100) => {
  const by = byName(w, "Ghost"), fx = startEffect(w.state, { name: "Hold", spell: "hold-person", source: by.id, conc: true, duration: "1 minute" });
  fx.parts.push({ target: "fighter", cond: "restrained" });
  w.state.entities.fighter.cond.restrained = { source: by.id, effect: fx.id };
  Object.assign(by, { hp, saveBonus: { con } });
};
const shieldCase = (label, hide, plain, todo = false, steps = shieldSteps, also = () => {}) => test(`fire shield: a hiding attacker that ${label} and hits the caster in melee with Stealth Attack is sent the same as when it was not`, todo ? { todo } : {}, () => {
  const { hidden, plain: pl } = twin({ players: ["Pat"], seed: 7, setup: shielded, steps }, { hide, plain });
  const g = byName(hidden.w, "Ghost");
  assert.ok(g.hp < 900 || g.dead, "the hidden case happened: the shield's damage was dealt to it");
  assert.ok(!JSON.stringify(hidden.raw.Pat).includes("erupts"), "the shield's note names the attacker as its actor, so a player is not told it went off at a creature they cannot see");
  assert.ok(!JSON.stringify(hidden.raw.Pat).includes('"dtype":"fire"'), "nor the damage the shield dealt it");
  also(hidden, pl);
});
// Without `actor` on the shield's note (engine/resolve.js `retort`) the first two fail: the note names the caster and tells the party something hit it from a creature they cannot see.
shieldCase("survives the shield", (w) => { byName(w, "Ghost").hp = 800; }, (w) => { byName(w, "Ghost").hp = 900; });
shieldCase("the shield kills", (w) => { byName(w, "Ghost").hp = 1; }, (w) => { byName(w, "Ghost").hp = 900; });

// #1133: a hidden creature concentrating on a spell that holds a party creature. The party is meant to see the hold end (that is the rules,
// and a player must notice it), at the same point and in the same words, whether the hidden creature was killed by the shield or lived
// and lost Concentration on a failed save: nothing of it (its id, its name, how it came to lose the spell) may be told. A world where
// the hold does not end cannot be the twin of one where it does, so these two are each other's. The killed one rolls no save, so the
// script burns the die in it that the other's save rolls, or the dice after it would differ and tell the worlds apart.
const holdSteps = [(w) => { if (byName(w, "Ghost").hp <= 1) rand(w.state); }, ...shieldSteps];
const holdEnded = (hidden, plain) => {
  for (const world of [hidden, plain]) {
    assert.ok(!world.w.state.entities.fighter.cond.restrained, "the hold on the fighter ended in the world");
    const ghost = byName(world.w, "Ghost");
    const told = world.raw.Pat.flatMap((m) => (m.events ?? []).filter((e) => e.type === "condEnd" || e.type === "effectEnd"));      // (the party was told of the creature when it was added, before it hid: only these events are in question)
    assert.deepEqual(told.map((e) => e.type), ["condEnd", "effectEnd"], "the party is told the hold ended, once");
    for (const secret of [ghost.id, "Ghost", "lost Concentration", "died"]) assert.ok(!JSON.stringify(told).includes(secret), `and not ${secret}`);
  }
  assert.ok(byName(hidden.w, "Ghost").dead && !byName(plain.w, "Ghost").dead, "one world's concentrator died, the other's lived");
};
shieldCase("concentrates on a spell holding the fighter, and dies or loses it", (w) => holdFor(w, 1), (w) => holdFor(w, 900, -100), false, holdSteps, holdEnded);

// ---- Warding Bond (#1148): a caster the party cannot know of shares the damage a party creature takes ----
// The fighter is warded by a spell of "Ghost", a creature the DM has hidden: the bond is on the party's creature (its Resistance and the effect are the party's to see), but the caster is not. The fighter takes damage;
// what differs between the worlds is what the share does to the Ghost (it takes it, it is immune, it is killed by it, or it is beyond 60 feet and the bond ends before it). The players must be sent the same bytes.
function bonded(w) {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (let q = -12; q <= 24; q++) for (let r = -8; r <= 8; r++) s.map.levels[0].tiles[`${q},${r}`] = { t: "grass" };
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -4, 0], ["cleric", -4, 1], ["wizard", -4, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 }, name: "Ghost", hidden: true });
  const g = byName(w, "Ghost");
  Object.assign(g, { hp: 900, maxHp: 900 });
  const fx = startEffect(s, { name: "Warding Bond", spell: "warding-bond", source: g.id, duration: "1 hour" });
  fx.parts.push({ target: "fighter", modifier: { on: "damage.taken", op: "mirror", within: 60 } }, { target: "fighter", modifier: { on: "damage.taken", op: "resist" } });
  Object.assign(s.entities.fighter, { hp: 500, maxHp: 500 });
}
const bondSteps = [{ by: "dm", act: { type: "harm", actor: "fighter", amount: 40, dtype: "fire" } }];
const bondCase = (label, hide, plain, check = () => {}) => test(`warding bond: a hidden caster that ${label} is sent the same as when it was not`, () => {
  const { hidden, plain: pl } = twin({ players: ["Pat"], seed: 7, setup: bonded, steps: bondSteps }, { hide, plain });
  assert.equal(byName(hidden.w, "Ghost").hp === 900, false, "the hidden case happened: the share was dealt to the Ghost");
  assert.ok(!JSON.stringify(hidden.raw.Pat).includes("takes the same damage"), "the share's note names the caster as its id, so a player is not told of it");
  check(hidden, pl);
});
bondCase("takes the share", (w) => {}, (w) => { byName(w, "Ghost").hp = 900; byName(w, "Ghost").immune = ["fire"]; });
// The caster is killed by the share, in both worlds (1 Hit Point against 5; the share is 20): the bond ends in both, at the same moment, and the party is told only that its creature's spell ended.
bondCase("is killed by the share (1 hp or 5 hp, dead in both worlds)", (w) => { byName(w, "Ghost").hp = 1; }, (w) => { byName(w, "Ghost").hp = 5; }, (hidden, plain) => {
  for (const world of [hidden, plain]) {
    assert.ok(byName(world.w, "Ghost").hp <= 0 && !world.w.state.effects.some((x) => x.spell === "warding-bond"), "the caster is down and the bond has ended");
    const told = world.raw.Pat.flatMap((m) => (m.events ?? []).filter((e) => e.type === "effectEnd"));
    assert.equal(told.length, 1, "the party is told its creature lost the spell");
    assert.ok(!JSON.stringify(world.raw.Pat).includes("Ghost"), "and nothing names the caster");
  }
});
// The caster is more than 60 feet away in both worlds (placed by hand, so nothing has settled it): the bond ends at the damage, before any Resistance, in both, and nothing is shared. With the range checks gone the 1-Hit-Point Ghost is killed by a share and the 900-Hit-Point one is not.
const farGhost = (hp) => (w) => { Object.assign(byName(w, "Ghost"), { hp, pos: { q: 20, r: 0 } }); };
test("warding bond: a hidden caster beyond 60 feet (1 hp or 900 hp) is sent the same as when it was not, and the bond has ended in both", () => {
  const { hidden, plain } = twin({ players: ["Pat"], seed: 7, setup: bonded, steps: bondSteps }, { hide: farGhost(1), plain: farGhost(900) });
  for (const world of [hidden, plain]) {
    assert.ok(!world.w.state.effects.some((x) => x.spell === "warding-bond"), "the bond ended at the damage");
    assert.equal(world.w.state.entities.fighter.hp, 460, "no Resistance: the bond was over before the damage was worked out");
  }
  assert.equal(byName(hidden.w, "Ghost").hp, 1, "nothing was shared with it");
});

// ---- Dissonant Whispers (#1149): a caster the party cannot know of makes a party creature run from it ----
// "Ghost" (or "Other": another kind, name, id and Hit Points), an Invisible creature the party does not know of, casts Dissonant Whispers at the party's fighter, which fails its save and runs from it on its Reaction. The caster
// is in the same place in both worlds: the direction of the run is the rules' own consequence (it shows where the caster is, as Command's Flee does). What the party must not learn is who the caster is, how many Hit Points it has,
// or whether it lived: in one world it is killed after the cast. The `note` to the fighter's player says "runs from the caster" and names neither; the DM's `manual` carries the name and is not sent to a player.
const DMX = { role: "dm", userId: "dm" };
function whisperedField(w) {
  const s = w.state;
  s.map.levels[0].tiles = {};
  for (let q = -14; q <= 24; q++) s.map.levels[0].tiles[`${q},0`] = { t: "grass" };            // one row of ground: the only way to run from the east is west
  w.must({ type: "setting", key: "autoEngage", value: false });
  w.must({ type: "setting", key: "sight", value: "light" });
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -1, 0], ["cleric", -2, 0], ["wizard", -3, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.fighter, { hp: 500, maxHp: 500, owner: w.ids.Pat, ownerName: "Pat" });
  s.entities.fighter.abil.wis = -20;
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Decoy" });       // a foe in the fight
  w.putIn();                                                                                      // the caster is in before the fight starts, outside it
  w.must({ type: "startEncounter", center: { q: -1, r: 0 }, radius: 10 });
}
const whisperCaster = (name, monster, hp, burnt) => (w) => {
  if (burnt) { const b = apply(w.state, { type: "spawn", monster: "goblin-warrior", at: { q: -12, r: 0 }, name: "Burnt" }, DMX); assert.ok(b.ok, b.error); delete w.state.entities[byName(w, "Burnt").id]; }       // the ids come from one counter
  const r = apply(w.state, { type: "spawn", monster, at: { q: 8, r: 0 }, name }, DMX); assert.ok(r.ok, r.error);
  const c = apply(w.state, { type: "condition", actor: byName(w, name).id, condition: "invisible" }, DMX); assert.ok(c.ok, c.error);       // unseen, as the party cannot know of it, but in the fight
  Object.assign(byName(w, name), { hp, maxHp: 900, spells: ["dissonant-whispers"], slots: { 1: 4 }, slotsMax: { 1: 4 }, castAbil: "cha", prof: 2 });
  byName(w, name).abil.cha = 16;                                                                 // the same save DC: it is in the save the party is sent
};
const whisperSteps = [
  (w) => { turnOf(w, (byName(w, "Ghost") ?? byName(w, "Other")).id); },
  (w) => { w.must({ type: "cast", actor: (byName(w, "Ghost") ?? byName(w, "Other")).id, spell: "dissonant-whispers", target: "fighter", slot: 1 }); },
  (w) => { const g = byName(w, "Ghost") ?? byName(w, "Other"); if (g.hp < 100) w.must({ type: "harm", actor: g.id, amount: 50, dtype: "fire" }); },
];
test("dissonant whispers: a hidden caster (another name, kind, id, Hit Points, alive or dead after) makes the fighter run, and the party is sent the same bytes", () => {
  const r = twin({ players: ["Pat"], seed: 7, setup: whisperedField, steps: whisperSteps }, {
    hide: whisperCaster("Ghost", "goblin-warrior", 900),
    plain: whisperCaster("Other", "wolf", 1, true),
  });
  for (const world of [r.hidden, r.plain]) {
    const f = world.w.state.entities.fighter;
    assert.equal(f.reactionUsed, true, "the hidden case happened: the fighter spent its Reaction on the run");
    assert.ok(f.pos.q < 0, `and ran west, away from the caster (${f.pos.q},${f.pos.r})`);
    assert.ok(world.raw.Pat.some((m) => (m.events ?? []).some((e) => e.type === "note" && e.id === "fighter" && /runs from the caster/.test(e.text))), "the fighter's player was told it runs");
    const told = JSON.stringify(world.raw.Pat);
    for (const secret of ["Ghost", "Other", "as far from the caster"]) assert.ok(!told.includes(secret), `nothing of: ${secret}`);
  }
  assert.ok(!byName(r.hidden.w, "Ghost").dead && byName(r.plain.w, "Other").dead, "one world's caster lived, the other's died");
});

// ---- Conjure Fey (#1155): a command that teleports the spirit onto the space where a creature the party does not know of stands ----
// The hidden creature alive, dead or gone (review of #1155).
const feyGhost = (state) => (w) => {
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost", hidden: true });
  const g = byName(w, "Ghost");
  if (state === "dead") { g.hp = 0; g.dead = true; } else if (state === "gone") delete w.state.entities[g.id];
};
test("conjure fey: a teleport command onto the space of a hidden creature (alive, dead or gone) is accepted and sent as it is onto an empty space", () => {
  for (const state of ["alive", "dead", "gone"]) {
  const r = twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -2, 0], ["rogue", -4, 4], ["cleric", -3, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", slots: { 6: 1 }, slotsMax: { 6: 1 } });
      s.entities.wizard.spells.push("conjure-fey");
      w.putIn();                                                  // the hidden creature exists before the spirit does
    },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "conjure-fey", slot: 6, summon: { at: [{ q: 2, r: 0 }] } } },
      (w) => { w.spirit = Object.values(w.state.entities).find((e) => e.bond?.teleport).id; },
      { by: "Pat", act: (w) => ({ type: "command", actor: "wizard", ids: [w.spirit], to: { q: 5, r: 0 } }) },
    ],
  }, {
    hide: feyGhost(state),
    plain: burn,
  });
  for (const world of [r.hidden, r.plain]) {
    const sp = Object.values(world.w.state.entities).find((e) => e.bond?.teleport);
    assert.deepEqual([sp.pos.q, sp.pos.r], [5, 0], `${state}: the spirit went where it was told in both worlds`);
  }
  if (state !== "gone") assert.ok(byName(r.hidden.w, "Ghost"), `${state}: the hidden case happened: a creature stood in the space`);
  }
});
// In a fight (review of #1155): `bond.commanded.first` is set only in one. A hidden creature the fight takes in, or one spawned into it, is revealed by design, and a teleport may not leave the locked
// arena, so in a fight the spirit cannot land on a hidden creature; this twin holds the rest: the hidden creature (alive, dead or gone) stands just outside the arena (radius 4), the command on the
// turn the spirit appeared is refused, and on the wizard's next turn it teleports to the space beside the hidden one. The fight starts after the hidden creature is put in.
const feyFight = (state) => ({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -2, 0], ["rogue", -3, 3], ["cleric", -3, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", slots: { 6: 1 }, slotsMax: { 6: 1 } });
    s.entities.wizard.spells.push("conjure-fey");
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -2, r: 3 }, name: "Seen" });
    w.putIn();
  },
  steps: [
    { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 4 } },
    (w) => turnOf(w, "wizard"),
    { by: "Pat", act: { type: "cast", actor: "wizard", spell: "conjure-fey", slot: 6, summon: { at: [{ q: 2, r: 0 }] } } },
    (w) => { w.spirit = Object.values(w.state.entities).find((e) => e.bond?.teleport).id; },
    { by: "Pat", act: (w) => ({ type: "command", actor: "wizard", ids: [w.spirit], to: { q: 4, r: 0 } }), allowError: true },   // refused: the turn it appeared
    { by: "Pat", act: { type: "endTurn", actor: "wizard" } },
    (w) => turnOf(w, "wizard"),
    { by: "Pat", act: (w) => ({ type: "command", actor: "wizard", ids: [w.spirit], to: { q: 4, r: 0 } }) },
  ],
});
test("conjure fey in a fight: refused on the turn the spirit appeared, then a teleport beside a hidden creature outside the arena (alive, dead or gone), sent the same in both worlds", () => {
  for (const state of ["alive", "dead", "gone"]) {
    const r = twin(feyFight(state), { hide: feyGhost(state), plain: burn });
    for (const world of [r.hidden, r.plain]) {
      const sp = world.w.state.entities[world.w.spirit];
      assert.deepEqual([sp.pos.q, sp.pos.r], [4, 0], `${state}: the spirit went where it was told in both worlds`);
      assert.ok(world.raw.Pat.some((m) => m.t === "error" && /only just appeared/.test(m.error)), `${state}: the command on the turn it appeared was refused`);
    }
    if (state !== "gone") assert.ok(byName(r.hidden.w, "Ghost"), `${state}: the hidden case happened`);
  }
});


// ---- #1158: an ability score drained by a creature the party does not know of (the Shadow's Draining Swipe) ----
const swipeCaster = (name, hp, burnt) => (w) => {
  if (burnt) { const b = apply(w.state, { type: "spawn", monster: "goblin-warrior", at: { q: -12, r: 0 }, name: "Burnt" }, DMX); assert.ok(b.ok, b.error); delete w.state.entities[byName(w, "Burnt").id]; }       // the ids come from one counter
  const r = apply(w.state, { type: "spawn", monster: "shadow", at: { q: 1, r: 0 }, name }, DMX); assert.ok(r.ok, r.error);
  const c = apply(w.state, { type: "condition", actor: byName(w, name).id, condition: "invisible" }, DMX); assert.ok(c.ok, c.error);       // unseen, as the party cannot know of it, but in the fight
  Object.assign(byName(w, name), { hp, maxHp: 900 });
};
const swipeField = (w) => {
  whisperedField(w);
  Object.assign(w.state.entities.fighter, { ac: -50 }); w.state.entities.fighter.abil.str = 18;
};
const swiper = (w) => byName(w, "Ghost") ?? byName(w, "Other");
const swipeSteps = [
  (w) => { turnOf(w, swiper(w).id); },
  (w) => { w.must({ type: "act", actor: swiper(w).id, action: "draining-swipe", target: "fighter" }); },
  (w) => { const g = swiper(w); if (g.hp < 100) w.must({ type: "harm", actor: g.id, amount: 50, dtype: "fire" }); },
];
test("draining swipe: a hidden Shadow (another name, Hit Points, alive or dead after) lowers the fighter's Strength, and the fighter's player is sent the same bytes", () => {
  const r = twin({ players: ["Pat"], seed: 7, setup: swipeField, steps: swipeSteps }, {
    hide: swipeCaster("Ghost", 900),
    plain: swipeCaster("Other", 1, true),
  });
  for (const world of [r.hidden, r.plain]) {
    const f = world.w.state.entities.fighter;
    assert.ok(f.abilLost?.str >= 1 && f.abil.str === 18 - f.abilLost.str, "the hidden case happened: the Swipe lowered the fighter's Strength");
    const told = JSON.stringify(world.raw.Pat);
    assert.ok(told.includes('"abilLost"'), "the fighter's player was sent the reduction with the fighter (state), the event type itself is not one a player gets (view.js)");
    for (const secret of ["Ghost", "Other", "Shadow"]) assert.ok(!told.includes(secret), `nothing of: ${secret}`);
  }
  assert.ok(!byName(r.hidden.w, "Ghost").dead && byName(r.plain.w, "Other").dead, "one world's Shadow lived, the other's died");
});

test("draining swipe: the hidden Shadow gone from the game after the swipe (removed) is sent the same bytes as one still there", () => {
  const away = (w) => { const g = byName(w, "Other"); if (g) delete w.state.entities[g.id]; };
  const r = twin({ players: ["Pat"], seed: 7, setup: swipeField, steps: [...swipeSteps.slice(0, 2), away] }, {
    hide: swipeCaster("Ghost", 900),
    plain: swipeCaster("Other", 900, true),
  });
  assert.ok(byName(r.hidden.w, "Ghost") && !byName(r.plain.w, "Other"), "one world's Shadow stayed, the other's is gone");
  for (const world of [r.hidden, r.plain]) assert.ok(world.w.state.entities.fighter.abilLost?.str >= 1, "the hidden case happened");
});

// ---- a condition held by two lasting effects (T158 (5), #1181): a hidden caster's hold beside a party caster's on one party creature ----
// The fighter is Blinded in both worlds, by a real Blindness/Deafness cast of the party's wizard. In the hidden world a creature the party does not know of also holds the Blinded (a second part, as
// `condition()` makes it); in the plain world the same hold is by a creature that is dead. The DM then ends the wizard's effect: in the hidden world `endPart` points the condition at
// the hidden caster's effect (the re-point), in the plain one it is pointed at the dead caster's effect the same way. Players are sent the same bytes: `cond.effect` and `cond.source` are not told of an effect they do not know.
const holdField = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["fighter", -3, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", 0, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500, slots: { 2: 3 }, slotsMax: { 2: 3 } });
  s.entities.wizard.abil.int = 30; s.entities.wizard.abil.dex = 40; s.entities.wizard.spells.push("blindness-deafness");
  Object.assign(s.entities.fighter, { saveBonus: { con: -100 } });
};
const holdGhost = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 8, r: -6 }, name: "Ghost", hidden: true }); return byName(w, "Ghost"); };
// The second hold is an effect of a caster (`source`); only the caster differs: a creature the party does not know of, alive in one world and dead in the other.
const holdSecond = (w, source) => {
  const f = w.state.entities.fighter, mine = w.state.effects.find((x) => x.spell === "blindness-deafness");
  const fx = startEffect(w.state, { name: "Blindness/Deafness", spell: "blindness-deafness", source, duration: "1 hour" });
  fx.parts.push({ target: f.id, cond: "blinded" });
  assert.equal(f.cond.blinded.effect, mine.id, "the wizard's effect is the one it names");
};
const holdHide = (w) => holdSecond(w, holdGhost(w).id);
const holdPlain = (w) => { const g = holdGhost(w); g.dead = true; g.hp = 0; holdSecond(w, g.id); };
test("two holders: a hidden caster's second hold on a party creature, and the re-point when the first ends, send the same bytes as none", () => {
  const r = twin({ players: ["Pat"], seed: 7, setup: holdField, steps: [
    (w) => { w.must({ type: "startEncounter", center: { q: -3, r: 0 }, radius: 5 }); assert.equal(current(w.state), "wizard", "the wizard goes first"); w.must({ type: "cast", actor: "wizard", spell: "blindness-deafness", target: "fighter", slot: 2, choice: "blinded" }); if (w.state.encounter) w.must({ type: "endEncounter" }); },
    { at: 0, by: "Pat", send: { t: "sync" } },
    (w) => { const fx = w.state.effects.find((x) => x.spell === "blindness-deafness" && x.source === "wizard"); w.must({ type: "endEffect", effect: fx.id }); },
  ] }, { at: 1, hide: holdHide, plain: holdPlain });
  const f = r.hidden.w.state.entities.fighter;
  assert.ok(f.cond.blinded && r.hidden.w.state.effects.some((x) => x.id === f.cond.blinded.effect && x.source === byName(r.hidden.w, "Ghost").id), "the hidden case happened: the condition names the hidden caster's effect");
  assert.equal(r.plain.w.state.entities.fighter.cond.blinded.effect, r.hidden.w.state.entities.fighter.cond.blinded.effect, "the same effect id in both");
});

// A grapple's tied Restrained and a hidden caster's Web on one party creature (#1185): the fighter is held by a visible grappler, whose hold the Restrained is tied to (`grapples`); a hidden caster's Web also holds the Restrained (a part, as
// `condition()` makes it). The grapple ends: `endHold` points the Restrained at the Web instead of ending it, so a condition `effect` and `source` of a caster the party does not know of lands on a party creature. Players are sent the same bytes.
const gripField = (w) => {
  holdField(w);
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -2, r: 0 }, name: "Grip" });
  const f = w.state.entities.fighter, g = byName(w, "Grip");
  f.cond.grappled = { source: g.id, holds: [{ by: g.id, with: "grab", escape: 15, range: 5 }] };
  f.cond.restrained = { source: g.id, grapples: [g.id] };
};
const gripWeb = (w, source) => {
  const f = w.state.entities.fighter;
  const fx = startEffect(w.state, { name: "Web", spell: "web", source, duration: "1 hour" });
  fx.parts.push({ target: f.id, cond: "restrained" });
  assert.deepEqual(f.cond.restrained.grapples, [byName(w, "Grip").id], "the grapple's tie is what it names");
};
const gripHide = (w) => gripWeb(w, holdGhost(w).id);
const gripPlain = (w) => { const g = holdGhost(w); g.dead = true; g.hp = 0; gripWeb(w, g.id); };
test("two holders: a grapple's tied Restrained handed to a hidden caster's Web when the grapple ends sends the same bytes as none", () => {
  const r = twin({ players: ["Pat"], seed: 7, setup: gripField, steps: [
    (w) => { assert.ok(w.state.entities.fighter.cond.restrained.grapples); },
    { at: 0, by: "Pat", send: { t: "sync" } },
    (w) => { w.must({ type: "letGo", actor: byName(w, "Grip").id, target: "fighter" }); },
  ] }, { at: 1, hide: gripHide, plain: gripPlain });
  const f = r.hidden.w.state.entities.fighter;
  assert.equal(f.cond.grappled, undefined, "the grapple ended");
  assert.ok(f.cond.restrained && r.hidden.w.state.effects.some((x) => x.id === f.cond.restrained.effect && x.source === byName(r.hidden.w, "Ghost").id), "the hidden case happened: the Restrained names the hidden caster's Web");
  assert.equal(r.plain.w.state.entities.fighter.cond.restrained.effect, f.cond.restrained.effect, "the same effect id in both");
});

test("two holders: the same, the hidden caster of the Web gone from the game (#1185, #1182)", () => {
  twin({ players: ["Pat"], seed: 7, setup: gripField, steps: [
    (w) => { assert.ok(w.state.entities.fighter.cond.restrained.grapples); },
    { at: 0, by: "Pat", send: { t: "sync" } },
    (w) => { w.must({ type: "letGo", actor: byName(w, "Grip").id, target: "fighter" }); },
  ] }, { at: 1, hide: gripHide, plain: (w) => { const g = holdGhost(w); delete w.state.entities[g.id]; gripWeb(w, g.id); } });
});

// The same, the hidden caster gone from the game in the plain world: the condition's `source` is then sent as the raw id before #1182 (found here): it did not reproduce on main. It leaks only because the re-point can put a gone caster's id into `cond.source`, and is reachable only if a caster is deleted by hand while its effect is live (leaving play normally ends its effects first).
test("two holders: a hidden caster gone from the game (#1182)", () => {
  twin({ players: ["Pat"], seed: 7, setup: holdField, steps: [
    (w) => { w.must({ type: "startEncounter", center: { q: -3, r: 0 }, radius: 5 }); w.must({ type: "cast", actor: "wizard", spell: "blindness-deafness", target: "fighter", slot: 2, choice: "blinded" }); if (w.state.encounter) w.must({ type: "endEncounter" }); },
    { at: 0, by: "Pat", send: { t: "sync" } },
    (w) => { const fx = w.state.effects.find((x) => x.spell === "blindness-deafness" && x.source === "wizard"); w.must({ type: "endEffect", effect: fx.id }); },
  ] }, { at: 1, hide: holdHide, plain: (w) => { const g = holdGhost(w); delete w.state.entities[g.id]; holdSecond(w, g.id); } });
});

// A grapple recorded beside a spell's hold (#1192): the fighter is Restrained by the wizard's Web (`effect`), and a grappler the party does not know of also holds it (`grapples`, a hold in `grappled`). The Web ends:
// the condition stays, `source` is now the grappler. Players are sent the same bytes whether that grappler is hidden and alive, dead, or gone from the game (the view scrubs `grapples` and `source` alike).
const webField = (w) => {
  holdField(w);
  const f = w.state.entities.fighter;
  const fx = startEffect(w.state, { name: "Web", spell: "web", source: "wizard", duration: "1 hour" });
  fx.parts.push({ target: f.id, cond: "restrained" });
  f.cond.restrained = { source: "wizard", effect: fx.id };
};
const webGrab = (w, g) => {
  const f = w.state.entities.fighter;
  f.cond.grappled = { source: g.id, holds: [{ by: g.id, with: "grab", escape: 15, range: 5 }] };
  f.cond.restrained.grapples = [g.id];
};
const webSteps = [
  (w) => { assert.ok(w.state.entities.fighter.cond.restrained.effect); },
  { at: 0, by: "Pat", send: { t: "sync" } },
  (w) => { assert.ok(w.state.entities.fighter.cond.restrained.grapples); w.must({ type: "endEffect", effect: w.state.entities.fighter.cond.restrained.effect }); },
];
// The grappler stays in play, hidden and in reach, in both worlds (a dead or removed one would end its hold at once, `settleHolds`, and the end would say so: not what is tested here); the worlds differ in which it is, where it stands and its name.
const webGhost = (w, name, at, monster) => { w.must({ type: "spawn", monster, at, name, hidden: true }); return byName(w, name); };
test("two holders: a hidden grappler recorded beside a Web's hold, the Web ends, sends the same bytes whichever grappler it is", () => {
  const r = twin({ players: ["Pat"], seed: 7, setup: webField, steps: webSteps }, { at: 1, hide: (w) => webGrab(w, webGhost(w, "Ghost", { q: -2, r: 0 }, "goblin-warrior")), plain: (w) => webGrab(w, webGhost(w, "Other", { q: -4, r: 0 }, "goblin-boss")) });
  const f = r.hidden.w.state.entities.fighter;
  assert.deepEqual(f.cond.restrained.grapples, [byName(r.hidden.w, "Ghost").id], "the hidden case happened: the hidden grappler holds the Restrained after the Web");
  assert.equal(f.cond.restrained.effect, undefined, "the Web's end left the grapple the only holder");
  assert.equal(f.cond.restrained.source, byName(r.hidden.w, "Ghost").id);
});

// ---- Storm of Vengeance's six bolts (#1198; docs/specs/rules-expansion.md, "Build notes: #1198, Storm of Vengeance") ----
// The party's wizard casts the storm; at its third turn it may call bolts on creatures under the cloud (`again` with `targets`). A creature the DM hid (the "Ghost", under the cloud in one world and in none in the other)
// may not be named by a player: the refusal is the one an id that is nothing gets, so nothing says whether a creature stands there; and the bolts on creatures the party knows of are sent the same.
const stormAt3 = (w) => {
  for (let i = 0; i < 60 && !(w.state.effects.find((x) => x.spell === "storm-of-vengeance")?.zone.turn >= 3 && current(w.state) === "wizard"); i++) w.must({ type: "endTurn", actor: current(w.state) });
};
const stormFx = (w) => w.state.effects.find((x) => x.spell === "storm-of-vengeance")?.id ?? "fx999";
const STORM_BOLTS = (steps) => GLYPH(steps, {
  setup: (w) => {
    const c = byName(w, "Caster");
    for (const e of Object.values(w.state.entities)) { e.hp = e.maxHp = 900; e.saveBonus = { str: -50, dex: -50, con: -50, int: -50, wis: -50, cha: -50 }; }
    w.state.entities.wizard.saveBonus = { str: 50, dex: 50, con: 50, int: 50, wis: 50, cha: 50 };
    Object.assign(w.state.entities.wizard, { slots: { 9: 2 }, slotsMax: { 9: 2 }, spells: [...w.state.entities.wizard.spells, "storm-of-vengeance"] });
    w.must({ type: "setting", key: "strikeFirst", value: "all" });
    ghostFar(w);
    assert.ok(c);
  },
});
// Both worlds have the hidden Ghost from the start, 66 hexes out (past the cloud's 60, and outside the fight's arena, so it does not join and is not revealed); when the storm's third turn comes the hidden world moves it under the cloud (the plain one leaves it).
const ghostFar = (w) => {
  for (let q = -3; q <= 70; q++) for (let r = -3; r <= 3; r++) w.state.map.levels[0].tiles[`${q},${r}`] ??= { t: "grass" };
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 66, r: 0 }, name: "Ghost", hidden: true }); Object.assign(byName(w, "Ghost"), { hp: 900, maxHp: 900, saveBonus: { dex: -50 } });
};
test("storm of vengeance (twin): a player's bolts naming a creature the DM hid under the cloud are refused as an id that is nothing, and the bolts on the known are sent the same", () => {
  const r = twin(STORM_BOLTS([
    { by: "Pat", act: { type: "cast", actor: "wizard", spell: "storm-of-vengeance", slot: 9, hex: { q: 0, r: 0 } } },
    (w) => stormAt3(w),
    { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: stormFx(w), targets: [byName(w, "Ghost")?.id ?? "m999"] }), allowError: true },
    { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: stormFx(w), targets: ["fighter", "rogue"] }) },
    { by: "Pat", act: (w) => ({ type: "again", actor: "wizard", effect: stormFx(w), targets: ["cleric"] }), allowError: true },
    { by: "Pat", act: { type: "endTurn", actor: "wizard" } },
    (w) => { for (let i = 0; i < 60 && !(w.state.effects.find((x) => x.spell === "storm-of-vengeance")?.zone.turn >= 5 && current(w.state) === "wizard"); i++) w.must({ type: "endTurn", actor: current(w.state) }); },
    { by: "Pat", act: { type: "move", actor: "wizard", to: { q: 1, r: 0 } }, allowError: true },
  ]), { hide: (w) => { byName(w, "Ghost").pos = { q: 30, r: 0, z: 0 }; }, plain: () => {}, at: 2 });
  const g = byName(r.hidden.w, "Ghost");
  assert.ok(g.hp < 900, "the hidden case happened: the Ghost was under the cloud and took its damage");
  assert.ok(!JSON.stringify(r.hidden.raw.Pat).includes("Ghost"));
});

// The DM names the hidden Ghost for the party's caster's bolts (#1198): in the hidden world it stands under the cloud and is struck (alive, or dead: a dead creature is refused for a known one but the DM's call on a hidden one differs
// only for the DM); in the plain world the call is refused. The players are sent the same bytes: no act event, no window flag. `fate`: what happens to the Ghost in the hidden world.
for (const fate of ["alive", "dead", "gone"]) {
  test(`storm of vengeance (twin, DM): the DM's bolts naming only a hidden creature under the cloud (${fate}) tell the players nothing`, () => {
    const place = (w) => { const g = byName(w, "Ghost"); g.pos = { q: 30, r: 0, z: 0 }; if (fate === "dead") { g.hp = 0; g.dead = true; } if (fate === "gone") delete w.state.entities[g.id]; };
    const r = twin(STORM_BOLTS([
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "storm-of-vengeance", slot: 9, hex: { q: 0, r: 0 } } },
      (w) => stormAt3(w),
      { by: "dm", act: (w) => ({ type: "again", actor: "wizard", effect: stormFx(w), targets: [byName(w, "Ghost")?.id ?? w.ghostId ?? "m999"] }), allowError: true },
      // (nothing rolls after it: the bolt's dice, drawn in the hidden world only, would move every later roll; that is the DM's own call and the seed's, as for Heat Metal's repeat)
    ]), { hide: place, plain: () => {}, at: 2 });
    if (fate === "alive") assert.ok(byName(r.hidden.w, "Ghost").hp < 900);
  });
}

// ---- Area spells reach map objects, part 3 (#1263): Disintegrate aimed at a map object. (1) A player names a crate the party has not found (a hidden state): the refusal is the one for an object that is not there, so
// the table is sent the same as with no crate (the guard is `objectOf`'s, which `aimObject` uses); a chest in view is disintegrated after it, in both worlds. (2) A magical chest and a Huge one are both left standing: what
// the players are sent does not tell which. (3) A crate in a room the party has not explored is disintegrated by the DM's cast while, in the other world, a magical one there is left: the players are sent the same. ----
const HIDDEN_DIS = { ...HIDDEN_CRATE, id: "twin-hidden-dis", name: "Crate" };
function disWorld(w, region = false) {
  pushWorld(w, region, 3, { q: 0, r: 0 }, false);
  Object.assign(w.state.entities.wizard, { spells: [...w.state.entities.wizard.spells, "disintegrate"], slots: { ...w.state.entities.wizard.slots, 6: 3 }, slotsMax: { ...w.state.entities.wizard.slotsMax, 6: 3 } });
}
const ZAP = (object, by = "Pat") => ({ by, act: { type: "cast", actor: "wizard", spell: "disintegrate", slot: 6, object } });
test("area objects: Disintegrate named at an unfound crate is refused as for an object that is not there; a chest in view goes", () => {
  CONTENT.objects[HIDDEN_DIS.id] = HIDDEN_DIS;
  try {
    const chest = (w) => { w.state.map.objects.push({ id: "ch1", def: "chest", level: w.state.map.levels[0].id, at: { q: 4, r: 0 }, state: "closed" }); w.must({ type: "setting", key: "engageRange", value: 30 }); };
    const { hidden, plain } = twin({
      players: ["Pat"],
      setup: (w) => disWorld(w),
      steps: [ZAP("hc"), (w) => assert.equal(w.state.entities.wizard.slots[6], 3, "nothing was spent"), ZAP("ch1"), (w) => assert.equal(w.state.map.objects.find((o) => o.id === "ch1"), undefined, "the chest in view was disintegrated, in both worlds")],
    }, {
      hide: (w) => { chest(w); w.state.map.objects.push({ id: "hc", def: HIDDEN_DIS.id, level: w.state.map.levels[0].id, at: { q: 3, r: 0 }, state: "hidden" }); },
      plain: chest,
    });
    assert.equal(hidden.w.state.map.objects.find((o) => o.id === "hc")?.state, "hidden", "the hidden case happened: the crate was not disintegrated");
    assert.equal(plain.w.state.map.objects.find((o) => o.id === "hc"), undefined);
  } finally { delete CONTENT.objects[HIDDEN_DIS.id]; }
});
test("area objects: a magical chest and a Huge one are both left by a Disintegrate, and the players are sent the same", () => {
  const chest = (more) => (w) => { w.state.map.objects.push({ id: "ch1", def: "chest", level: w.state.map.levels[0].id, at: { q: 4, r: 0 }, state: "closed", ...more }); w.must({ type: "setting", key: "engageRange", value: 30 }); };
  const { hidden, plain } = twin({
    players: ["Pat"],
    setup: (w) => disWorld(w),
    steps: [ZAP("ch1"), (w) => assert.ok(w.state.map.objects.find((o) => o.id === "ch1"), "left standing, in both worlds"), (w) => assert.equal(w.state.entities.wizard.slots[6], 2, "the cast was made")],
  }, { hide: chest({ magical: true }), plain: chest({ size: "huge" }) });
  assert.equal(hidden.w.state.map.objects.find((o) => o.id === "ch1").magical, true, "the hidden case happened");
  assert.equal(plain.w.state.map.objects.find((o) => o.id === "ch1").size, "huge");
});
test("area objects: the DM's Disintegrate on a crate in a room the party has not explored is sent the same as one that left a magical crate there", () => {
  const crate = (more) => (w) => { w.state.map.objects.push({ id: "cr9", def: "crate", level: w.state.map.levels[0].id, at: { q: 4, r: 0 }, state: "standing", ...more }); w.must({ type: "setting", key: "engageRange", value: 30 }); };
  const { hidden, plain } = twin({
    players: ["Pat"],
    setup: (w) => disWorld(w, true),
    steps: [{ by: "dm", act: { type: "cast", actor: "wizard", spell: "disintegrate", slot: 6, object: "cr9" } }, (w) => assert.equal(w.state.map.regions[0].revealed, false)],
  }, { hide: crate({}), plain: crate({ magical: true }) });
  assert.equal(hidden.w.state.map.objects.find((o) => o.id === "cr9"), undefined, "the hidden case happened: the crate in the unexplored room is gone");
  assert.ok(plain.w.state.map.objects.find((o) => o.id === "cr9"));
});

// The DM names a crate in a hidden state (the party has not found it): Disintegrate leaves it in place and tells the DM. The other world holds a magical crate in the same state, which it leaves too (a cast at no object at all would
// be refused, and the players would be sent no cast). The DM then sets the crate's state: it is there to be set only if the cast left it. Without the guard the crate is gone and the DM's step is refused. ----
test("area objects: the DM's Disintegrate on a crate the party has not found leaves it in place, sent the same as on a magical one in that state", () => {
  CONTENT.objects[HIDDEN_DIS.id] = HIDDEN_DIS;
  try {
    const crate = (more) => (w) => { w.state.map.objects.push({ id: "hc", def: HIDDEN_DIS.id, level: w.state.map.levels[0].id, at: { q: 3, r: 0 }, state: "hidden", ...more }); w.must({ type: "setting", key: "engageRange", value: 30 }); };
    const { hidden, plain } = twin({
      players: ["Pat"],
      setup: (w) => disWorld(w),
      steps: [{ by: "dm", act: { type: "cast", actor: "wizard", spell: "disintegrate", slot: 6, object: "hc" } }, (w) => assert.equal(w.state.map.objects.find((o) => o.id === "hc")?.state, "hidden", "left in place"), { by: "dm", act: { type: "setObject", object: "hc", state: "there" } }],
    }, { hide: crate({}), plain: crate({ magical: true }) });
    assert.equal(hidden.w.state.map.objects.find((o) => o.id === "hc").state, "there", "the hidden case happened");
    assert.equal(hidden.w.state.entities.wizard.slots[6], 2);
  } finally { delete CONTENT.objects[HIDDEN_DIS.id]; }
});

// ---- desks: a DM whose desk owns a second table (DM desks, step 2, docs/specs/dm-desks.md) ----
// Plain world: the table nobody owns (an old table). Hidden world: the table has an owner, and its DM's desk owns a second table, which the DM opens
// in another window. Players are sent the same bytes in both: no `owner`, no desk id, no sign of another table. A second DM window on the shared
// table makes the server send every player a fresh lobby, so a lobby that carried `owner` would show. Without the guard (the owner put into the
// lobby message, or into the welcome or the view) the hidden world's players are sent a field the plain world's are not, and this test fails.
test("desks: a DM whose desk owns a second table is sent to players the same as a DM with no desk", () => {
  const sink = (w) => (m) => { (w.windows ??= []).push(m); };
  const { hidden, plain } = twin({
    players: ["Pat", "Sam"],
    mask: (w) => [w.last("dm", "welcome").desk],       // the desk's id is random in each world; only whether it is sent matters
    tables: () => ({ desks: createDesks({ dir: (() => { const d = mkdtempSync(join(tmpdir(), "hextable-twin-desks-")); dirs.push(d); return d; })(), log() {} }) }),
    steps: [
      { by: "Pat", send: { t: "sync" } },
      (w) => { w.tables.connect({ addr: "10.1.1.1", send: sink(w) }).receive({ t: "resume", code: w.code, token: w.last("dm", "welcome").token }); },   // a second DM window on this table: everyone's lobby is sent again
      { by: "Sam", send: { t: "history", limit: 20 } },
      // A player's second window resumes with their own token: that welcome, and the lobby and view after it, are recorded in Pat's stream and compared too.
      (w) => {
        const token = w.last("Pat", "welcome").token;
        w.tables.connect({ addr: "10.1.1.4", send: (m) => { const text = JSON.stringify(m); w.streams.Pat.push({ text, step: { label: "Pat's second window" } }); w.raw.Pat.push(JSON.parse(text)); } }).receive({ t: "resume", code: w.code, token });
      },
      (w) => { if (w.second) w.tables.connect({ addr: "10.1.1.3", send: sink(w) }).receive({ t: "open", code: w.second, key: w.last("dm", "welcome").deskKey }); },   // hidden world: the second table, opened
      { by: "Pat", send: { t: "sync" } },
    ],
  }, {
    hide: (w) => {
      const got = [];
      w.tables.connect({ addr: "10.1.1.2", send: (m) => got.push(m) }).receive({ t: "host", name: "Dana", key: w.last("dm", "welcome").deskKey });
      w.second = got.find((m) => m.t === "welcome").code;
    },
    plain: (w) => { delete w.t.owner; },
  });
  assert.ok(hidden.w.t.owner, "the hidden case happened: the table has an owner");
  assert.equal(hidden.w.tables.get(hidden.w.second).owner, hidden.w.t.owner, "and its desk owns a second table");
  assert.equal(plain.w.t.owner, undefined);
  assert.equal(plain.w.second, undefined);
});

// ---- desks: a DM pairs a second device (DM desks, step 4) ----
// Plain world: the DM only resumes by token. Hidden world: the DM, seated at the table with both players, asks for a pairing code ON ITS OWN SEATED
// CONNECTION and lists devices there, while a new device types the code, another is signed out, a local rescue connection makes a second code, and the
// new device opens this table with its device key. Players' lobby, welcome, update and error frames are compared throughout. Without the guard (a
// device or desk field put into the lobby, the welcome or the view) the hidden world's players are sent a field the plain world's are not, and this fails.
test("desks: players are sent the same bytes while the seated DM pairs a device and opens the table with it", () => {
  const { hidden, plain } = twin({
    players: ["Pat", "Sam"],
    mask: (w) => [w.last("dm", "welcome").desk],
    tables: () => ({ desks: createDesks({ dir: (() => { const d = mkdtempSync(join(tmpdir(), "hextable-twin-desks-")); dirs.push(d); return d; })(), log() {} }) }),
    steps: [
      { by: "Pat", send: { t: "sync" } },
      (w) => { if (w.pairing) w.say("dm", { t: "pair", key: w.last("dm", "welcome").deskKey }); },      // from the seated DM's own connection
      { by: "Sam", send: { t: "history", limit: 20 } },
      (w) => {
        const sink = () => { /* the DM's second window; players' streams are what is compared */ };
        const token = w.last("dm", "welcome").token;
        if (w.deviceKey) w.tables.connect({ addr: "10.2.2.5", send: sink }).receive({ t: "open", code: w.code, key: w.deviceKey });
        else w.tables.connect({ addr: "10.2.2.5", send: sink }).receive({ t: "resume", code: w.code, token });
      },
      (w) => { if (w.pairing) w.say("dm", { t: "devices", key: w.last("dm", "welcome").deskKey }); },
      // A player's second window resumes with their own token: that welcome, and the lobby and view after it, are recorded in Pat's stream and compared too.
      (w) => {
        const token = w.last("Pat", "welcome").token;
        w.tables.connect({ addr: "10.2.2.4", send: (m) => { const text = JSON.stringify(m); w.streams.Pat.push({ text, step: { label: "Pat's second window" } }); w.raw.Pat.push(JSON.parse(text)); } }).receive({ t: "resume", code: w.code, token });
      },
      { by: "Pat", send: { t: "sync" } },
    ],
  }, {
    hide: (w) => {
      w.pairing = true;
      const ask = (msg, opts = {}) => { const got = []; w.tables.connect({ addr: opts.addr ?? "10.2.2.1", ...(opts.rescue && { rescue: true }), send: (m) => got.push(m) }).receive(msg); return got; };
      const deskKey = w.last("dm", "welcome").deskKey;
      const code = ask({ t: "pair", key: deskKey }).find((m) => m.t === "pair").code;
      const first = ask({ t: "pairUse", code, label: "Laptop" }).find((m) => m.t === "paired").key;
      ask({ t: "pairUse", code: "000000" });                                   // a refused code, too
      ask({ t: "devices", key: first });
      const rescued = ask({ t: "rescue" }, { rescue: true });                 // the local last resort lists the desks and makes a code
      const rc = ask({ t: "rescue", desk: rescued.find((m) => m.t === "rescue").desks[0].desk }, { rescue: true }).find((m) => m.t === "pair").code;
      w.deviceKey = ask({ t: "pairUse", code: rc, label: "Phone" }).find((m) => m.t === "paired").key;
      // The other devices end and this one keeps working. Asked on the seated DM's own connection: from another connection it would also close the DM's
      // table socket (step 5), and the players would then see the DM go offline, as they do whenever a DM disconnects (desks-reseat.test.js covers that).
      w.say("dm", { t: "signOut", key: w.deviceKey });
    },
  });
  assert.ok(hidden.w.deviceKey, "the hidden case happened: a device was paired by rescue");
  const listed = []; hidden.w.tables.connect({ addr: "10.2.2.9", send: (m) => listed.push(m) }).receive({ t: "devices", key: hidden.w.deviceKey });
  assert.equal(listed.find((m) => m.t === "devices").devices.length, 1, "and the others were signed out");
  assert.equal(plain.w.deviceKey, undefined);
});

// ---- desks: the DM reseats a member (DM desks, step 5) ----
// A third member, Lee, is at the table in both worlds and moves to a new device in both. Plain world: Lee resumes with their own token on the new
// device, and the old socket closes afterwards. Hidden world: the DM gives Lee a seat code (twice: the second replaces the first), a stranger
// guesses wrong, and Lee reseats with the code; the old token is rotated and the old socket is closed by the server. Pat and Sam are sent the same
// bytes in both: no code, no new token, no notice, the same lobby frames and the same count. Without the guard (the "seat moved" notice told to
// the old sockets alone: sent to the whole table instead) the hidden world's players are sent an error frame the plain world's are not.
test("desks: players are sent the same bytes while the DM reseats a member", () => {
  let n = 0;
  const { hidden, plain } = twin({
    players: ["Pat", "Sam"],
    mask: (w) => [w.lee.id],
    tables: () => ({ desks: createDesks({ dir: (() => { const d = mkdtempSync(join(tmpdir(), "hextable-twin-desks-")); dirs.push(d); return d; })(), log() {} }) }),
    setup: (w) => {
      w.mk = () => { const c = { got: [], closed: false }; c.session = w.tables.connect({ addr: `10.4.4.${++n}`, close() { c.closed = true; }, send: (m) => c.got.push(JSON.parse(JSON.stringify(m))) }); return c; };
      const old = w.mk();
      old.session.receive({ t: "join", code: w.code, name: "Lee" });
      const wl = old.got.find((m) => m.t === "welcome");
      w.say("dm", { t: "approve", userId: wl.userId, ok: true });
      w.lee = { id: wl.userId, token: wl.token, old };
    },
    steps: [
      { by: "Pat", send: { t: "sync" } },
      (w) => { w.lee.old.session.disconnect(); w.lee.old.session.receive({ t: "sync" }); },      // the old socket's close arrives, as the real server's does; what it sends after is ignored
      { by: "Sam", send: { t: "history", limit: 20 } },
      (w) => {
        const token = w.last("Pat", "welcome").token;
        w.tables.connect({ addr: "10.4.4.99", send: (m) => { const text = JSON.stringify(m); w.streams.Pat.push({ text, step: { label: "Pat's second window" } }); w.raw.Pat.push(JSON.parse(text)); } }).receive({ t: "resume", code: w.code, token });
      },
      { by: "Pat", send: { t: "sync" } },
    ],
  }, {
    hide: (w) => {
      w.say("dm", { t: "reseatCode", userId: w.lee.id });
      const first = w.last("dm", "reseatCode").code;
      w.say("dm", { t: "reseatCode", userId: w.lee.id });
      const code = w.last("dm", "reseatCode").code;
      assert.notEqual(first, code);
      const stranger = w.mk(); stranger.session.receive({ t: "reseat", code: w.code, reseat: "ABCDEFGH" });
      const refused = w.mk(); refused.session.receive({ t: "reseat", code: w.code, reseat: first });
      assert.equal(refused.got.at(-1).error, "That seat code did not work.");
      w.lee.now = w.mk(); w.lee.now.session.receive({ t: "reseat", code: w.code, reseat: code });
      w.lee.reseated = w.lee.now.got.find((m) => m.t === "welcome");
    },
    plain: (w) => {
      w.lee.now = w.mk(); w.lee.now.session.receive({ t: "resume", code: w.code, token: w.lee.token });
    },
  });
  assert.ok(hidden.w.lee.reseated, "the hidden case happened: Lee was reseated");
  assert.equal(hidden.w.lee.reseated.userId, hidden.w.lee.id);
  assert.notEqual(hidden.w.lee.reseated.token, hidden.w.lee.token, "with a new token");
  assert.equal(hidden.w.lee.old.closed, true, "and the old socket was closed");
  assert.equal(plain.w.lee.reseated, undefined);
});

// ---- T169: donning armour takes the SRD time outside a fight; a creature the party does not know of moves the clock as anyone does (as a long cast does, #1266) ----
// Two worlds: a hidden creature with a sheet dons a carried suit of chain mail (10 minutes), and the DM moves the clock by the same 10 minutes. Every player is sent the same bytes; the DM alone is told why.
test("armour time: a hidden creature that dons a suit is sent to players as the DM's advanceTime of the same minutes is, and the DM alone is told why", () => {
  let ghost = null, clock0 = null;
  const r = twinRun({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r2] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -6, 0], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r: r2 } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Ghost", hidden: true });
      ghost = Object.values(s.entities).find((e) => e.name === "Ghost").id;
      s.entities[ghost].kind = "pc"; s.entities[ghost].sheet = { ...structuredClone(s.entities.fighter.sheet), armour: undefined, armourCarried: "chain-mail" };      // a creature with a sheet the party does not know of
      Object.assign(s.entities.rogue, { hp: 0, dying: true }); s.entities.rogue.cond.unconscious = true;
    },
    steps: [
      (w) => { clock0 = w.state.clock; },
      { by: "dm", act: { type: "setting", key: "autoEngage", value: false } },
      (w) => { assert.equal(w.state.clock, clock0 + 10, "ten minutes passed in both worlds"); },
    ],
  }, {
    at: 1,
    hide: (w) => {
      assert.ok(unknown(w.state, w.state.entities[ghost]), "the party does not know of the Ghost");
      const err = w.act("dm", { type: "equip", actor: ghost, item: "chain-mail" });
      assert.equal(err, undefined, `the hidden equip was refused: ${err}`);
      const told = w.raw.dm.flatMap((m) => (m.t === "update" ? m.events ?? [] : [])).find((e) => e.type === "manual" && e.partial === true && e.actor === ghost && /moved the clock/.test(e.text));
      assert.ok(told, "the DM was told why the clock moved");
    },
    plain: (w) => { w.must({ type: "advanceTime", minutes: 10 }); },
  });
  if (r.diffs.length) assert.fail(describe(r.diffs));
  assert.ok(!JSON.stringify(r.hidden.raw.Pat).includes("Ghost"), "the player was told nothing of the creature");
});

// ---- Heroic Inspiration (#1309): the DM gives it to a creature the party does not know of; no player is sent a byte of it ----
// The foe is made after step 1 in the hidden world (the plain one burns the same id and has none); the DM then gives it Heroic Inspiration, the foe goes down, and is removed.
test("inspire: a hidden foe given Heroic Inspiration (alive, then dead, then gone) is told to no player, by event, view or patch", () => {
  const ghost = (w) => byName(w, "Ghost")?.id ?? "nobody";
  const { plain, hidden } = twin({ players: ["Pat", "Sam"],
    setup(w) { for (const id of Object.keys(w.state.entities)) if (w.state.entities[id].side !== "party") delete w.state.entities[id]; Object.assign(w.state.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat" }); },
    steps: [{ by: "Pat", act: { type: "move", actor: "wizard", to: { q: -7, r: 3 } }, allowError: true },
      { by: "dm", act: { type: "inspire", actor: "wizard", on: true } },
      { by: "dm", act: (w) => ({ type: "inspire", actor: ghost(w), on: true }), allowError: true },
      { by: "dm", act: (w) => ({ type: "setHp", actor: ghost(w), hp: 0 }), allowError: true },
      { by: "dm", act: (w) => ({ type: "inspire", actor: ghost(w), on: false }), allowError: true },
      { by: "dm", act: (w) => ({ type: "remove", actor: ghost(w) }), allowError: true }] },
  { at: 2,
    hide: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 8, r: -6 }, name: "Ghost", hidden: true }); },
    plain: (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 8, r: -6 }, name: "Ghost", hidden: true }); delete w.state.entities[byName(w, "Ghost").id]; } });
  const given = (r) => (JSON.stringify(r.raw.dm).match(/"inspired":true|"type":"inspired"/g) ?? []).length;      // the DM stream carries the foe (patch) and the events
  assert.ok(given(hidden) > given(plain), "the hidden case happened: the DM's inspire on the hidden foe was done in the hidden world");
  assert.ok(hidden.raw.Pat.some((m) => JSON.stringify(m).includes('"inspired"')), "Pat is sent her own wizard's");
  for (const who of ["Pat", "Sam"]) assert.ok(!JSON.stringify(hidden.raw[who]).includes("Ghost"), `${who} was told of the foe`);
});

// A foe the party can see: the DM gives it Heroic Inspiration in one world, and in the other it has it already (so the DM's give is refused). No player is sent the event or the flag.
test("inspire: a foe the party sees, given Heroic Inspiration, is told to no player (by event, view or patch)", () => {
  const foe = (w) => byName(w, "Seen");
  twin({ players: ["Pat", "Sam"],
    setup(w) { for (const id of Object.keys(w.state.entities)) if (w.state.entities[id].side !== "party") delete w.state.entities[id]; Object.assign(w.state.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat" }); w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -5, r: 3 }, name: "Seen" }); },
    steps: [{ by: "Pat", act: { type: "move", actor: "wizard", to: { q: -7, r: 3 } }, allowError: true },
      { by: "dm", act: (w) => ({ type: "inspire", actor: foe(w).id, on: true }), allowError: true }] },
  { hide: () => {}, plain: (w) => { foe(w).inspired = true; } });
});

// ---- Heroic Inspiration, part 2 (#1312): a hidden foe's offer to reroll goes to the DM, and no player is sent a byte of it ----
// Both worlds have the hidden goblin "Ghost", far from the party. In the hidden one it has Heroic Inspiration and its instruction is `ask`, so a failed save (DC 40, called by the DM) stops to
// ask the DM (`askDM`); the DM answers in both (refused in the plain world, which has no question). Players are sent no question and no "the table waits": the question names the
// creature that failed the save, which the party does not know of (view.js, `perceived`, the `reroll` trigger).
test("reroll: a hidden foe with Heroic Inspiration set to ask, on a save it fails, asks the DM and no player is sent a byte of it", () => {
  const { plain, hidden } = twin({ players: ["Pat", "Sam"],
    setup(w) {
      for (const id of Object.keys(w.state.entities)) if (w.state.entities[id].side !== "party") delete w.state.entities[id];
      Object.assign(w.state.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat" });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 8, r: -6 }, name: "Ghost", hidden: true });
      w.putIn();
    },
    steps: [{ by: "dm", act: (w) => ({ type: "save", who: [byName(w, "Ghost").id], ability: "wis", dc: 40 }) },
      { by: "dm", act: (w) => ({ type: "react", prompt: w.state.pending?.n ?? 0, take: "heroic-inspiration" }), allowError: true },
      { by: "Pat", send: { type: "sync" } }] },
  (w) => { const g = byName(w, "Ghost"); g.inspired = true; g.reactions = { "heroic-inspiration": "ask" }; });
  const asked = (r) => (JSON.stringify(r.raw.dm).match(/"type":"reactionAsked"/g) ?? []).length;
  assert.ok(asked(hidden) > asked(plain), "the hidden case happened: the DM was asked about the hidden foe's reroll");
  assert.ok(!byName(hidden.w, "Ghost").inspired, "and the DM's answer spent it");
  for (const who of ["Pat", "Sam"]) { const raw = JSON.stringify(hidden.raw[who]); for (const bad of ["Ghost", "heroic-inspiration", "reactionAsked", "\"waiting\":true", "reroll"]) assert.ok(!raw.includes(bad), `${who} was sent ${bad}`); }
});

// ---- adventure modules (docs/specs/adventure-module.md, Decisions 3 and 8; stage A2): an encounter staged and not revealed ----
// Both worlds hold the same module in the campaign (the table's `campaign { add }`, outside any player's reach). In the hidden world the DM stages
// one of its encounters, a hidden goblin far from the party, alive or dead; in the plain one the DM adds a hidden goblin and it is taken away again
// (a burn: one action, the same id spent, nothing left, and nothing of a module). Players guess at the encounter and at the creature, the DM edits
// the encounter and retires the module and brings it back: every player is sent the same bytes. (The `staged` event and the step's label are the
// DM's: with either sent to players, this fails.)
const MODULE = { alias: "mill", id: "mill", version: 1, hash: `sha256:${"0".repeat(64)}`, title: "The Mill", by: "Tests", licence: { name: "CC0-1.0", attribution: "Tests." } };
const AMBUSH = { type: "stage", encounter: "mill/ambush", name: "The ambush", creatures: [{ monster: "goblin-warrior", at: { q: 8, r: -6 }, hidden: true }] };
const staged = (state) => twin({
  players: ["Pat", "Sam"],
  setup(w) {
    const s = w.state;
    const r = apply(s, { type: "campaign", add: MODULE }, { role: "dm", server: true });
    assert.ok(r.ok, r.error);
    w.must({ type: "setting", key: "autoEngage", value: false });
    Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
    Object.assign(s.entities.rogue, { owner: w.ids.Sam, ownerName: "Sam" });
  },
  steps: [
    { by: "Pat", act: { ...AMBUSH, again: true } },                                                        // a player cannot stage: the same words
    { by: "Pat", act: { type: "attack", actor: "fighter", target: "m11" } },                               // a staged goblin's id, guessed
    { by: "Sam", act: { type: "prep", module: "mill", item: "encounters/ambush", set: { tactics: "x" } } },
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -5, r: 2 } } },
    { by: "dm", act: { type: "prep", module: "mill", item: "encounters/ambush", set: { tactics: "They wait for nightfall." } } },
    { by: "dm", act: { type: "retire", module: "mill" } },
    { by: "dm", act: { type: "retire", module: "mill", back: true } },
    { by: "dm", send: { t: "undo" } },
  ],
}, {
  hide: (w) => {
    w.must(AMBUSH);
    const gobs = Object.values(w.state.entities).filter((e) => e.enc === "mill/ambush");
    assert.equal(gobs.length, 1);
    assert.ok(gobs.every((g) => unknown(w.state, g)), "the staged goblin is unknown to the party");
    if (state === "dead") for (const g of gobs) Object.assign(g, { hp: 0, dead: true });
  },
  plain: (w) => burn(w),
});
test("adventure: an encounter of a module staged and not revealed (alive) is sent to players the same as none", () => { staged("alive"); });
test("adventure: an encounter of a module staged and not revealed (dead) is sent to players the same as none", () => { staged("dead"); });

// ---- adventure modules that carry packs and heroes (#1727; docs/specs/adventure-module.md, "Build notes: A18"): Begin with the module's heroes ----
// Both worlds add the same module through the table's own path and Begin with its heroes: the starters go, the module's two come, a player claims one, the
// door and the clock are the module's, and the DM undoes it and does it again. The hidden world's module carries more that no player may be sent: a monster in
// its pack (a pack's monsters are the DM's), an encounter the DM has not staged (with a canary in its name and its tactics) and a note. The pack goes on the
// table with the module (tables.js, `addModule`).
const GATE_DIRS = [];
after(() => { for (const d of GATE_DIRS) rmSync(d, { recursive: true, force: true }); });
const gateTables = () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-twin-gate-"));
  GATE_DIRS.push(dir);
  const assets = createAssets({ dir: join(dir, "assets") });
  return { moduleFiles: createModuleFiles({ dir }), moduleAssets: moduleAssets(() => assets) };
};
const GATE_CANARY = "CANARY-gate-91c2";
function gateModule(secret) {
  const r = readAdventureJson(readFileSync(new URL("../../rules/test/fixtures/adventure-flooded-mill.json", import.meta.url), "utf8"));
  assert.ok(r.ok, r.problems.join("; "));
  const { manifest, data } = r.unpacked;
  manifest.module.content = "private"; manifest.module.licence = { name: "CC0-1.0", attribution: "Written for a test." };
  const spell = { id: "hb-gatehouse-cinder-lash", name: "Cinder Lash", source: "homebrew:gatehouse", level: 1, school: "evocation", classes: ["wizard"], time: "action", range: 60,
    components: ["v", "s"], duration: "instant", concentration: false, ritual: false, target: { creature: { count: 1 } },
    effects: [{ save: "dex", half: true, onFail: [{ damage: "3d6", type: "fire" }] }], tier: "auto", checked: false, text: "A lash of embers." };
  const door = { id: "hb-gatehouse-sluice", name: "Sluice gate", kind: "door", source: "homebrew:gatehouse", tier: "auto", checked: false,
    states: { shut: { name: "shut", blocks: ["move"] }, open: { name: "open", blocks: [] } }, initial: "shut", use: [{ id: "wind", name: "Wind it open", from: ["shut"], to: "open", time: "action" }], text: "A wooden gate." };
  const pack = { format: "hextable-pack", v: 1, pack: { id: "gatehouse", name: "The gatehouse pack", version: 1, license: "CC0, by the author", attribution: "Written for a test." }, spells: [spell], objects: [door] };
  if (secret) pack.monsters = [{ ...structuredClone(CONTENT.monsters["goblin-warrior"]), id: "hb-gatehouse-lurker", name: `${GATE_CANARY} lurker`, source: "homebrew:gatehouse", checked: false, text: `${GATE_CANARY} text` }];
  manifest.needs.homebrew = [{ id: "gatehouse", version: 1, hash: hashOf(pack) }];
  data.homebrew = [pack];
  data.maps.mill.objects.push({ id: "gate", def: "hb-gatehouse-sluice", level: "ground", at: { q: 1, r: 0 }, edge: 0, state: "shut" });
  data.start.objects = { gate: "open" };
  data.start.clock = 1200;
  data.pregens = [{ id: "brannoch", sheet: { ...structuredClone(PREGEN_SHEETS.fighter), name: "Brannoch" } },
    { id: "isolt", sheet: { ...structuredClone(PREGEN_SHEETS.wizard), name: "Isolt", spells: [...PREGEN_SHEETS.wizard.spells, spell.id] } }];
  if (secret) {
    data.encounters.push({ id: "gate-lurker", name: `${GATE_CANARY} encounter`, map: "mill", tactics: `${GATE_CANARY} tactics`, stage: "dm", creatures: [{ monster: "hb-gatehouse-lurker", at: { q: 3, r: 1 }, hidden: true }] });
    data.notes.push({ id: "n-gate", at: { map: "mill", region: "loft" }, title: `${GATE_CANARY} note`, dm: `${GATE_CANARY} secret` });
  }
  const unpacked = { manifest, data, found: ["a-gate", "a-oswin"] };
  const lint = lintAdventure(unpacked, { found: unpacked.found });
  assert.deepEqual(lint.problems, []);
  return { unpacked, read: { found: [], pictures: {} }, lint, hash: `sha256:${hashOf(unpacked)}`, pack };
}
const gateAdd = (secret) => (w) => {
  const p = gateModule(secret);
  const r = w.tables.addModule(w.code, w.last("dm", "welcome").token, p, {});
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(r.body.packs, { added: ["gatehouse"], reused: [] });
};
test("adventure: Begin with a module's heroes, packs and start state is sent to players the same whether the module holds more (a pack's monster, an unstaged encounter, a note) or not", () => {
  const seen = {};
  const hero = (w, name) => Object.values(w.state.entities).find((e) => e.name === name)?.id;
  twin({
    players: ["Pat", "Sam"],
    tables: gateTables,
    steps: [
      { by: "Pat", act: { type: "stage", begin: "flooded-mill", party: "pregens" } },                          // a player cannot: the same words
      { by: "dm", act: { type: "stage", begin: "flooded-mill", party: "pregens" } },
      { by: "Pat", act: (w) => ({ type: "claim", entity: hero(w, "Brannoch"), user: w.ids.Pat, userName: "Pat" }) },
      { by: "Sam", act: (w) => ({ type: "claim", entity: hero(w, "Brannoch"), user: w.ids.Sam, userName: "Sam" }), allowError: true },   // taken: the same words
      { by: "Sam", act: (w) => ({ type: "claim", entity: hero(w, "Isolt"), user: w.ids.Sam, userName: "Sam" }) },
      { by: "Pat", act: (w) => ({ type: "move", actor: hero(w, "Brannoch"), to: { q: 2, r: 1 } }), allowError: true },
      { by: "dm", send: { t: "undo" } },
      { by: "dm", send: { t: "redo" } },
      { by: "dm", act: { type: "stage", encounter: "flooded-mill/gate-lurker" }, allowError: true },       // the hidden world's only: refused in the plain one (and not sent in either)
      { by: "Pat", send: { t: "history", limit: 200 } },
      { by: "Sam", send: { t: "sync" } },
      (w) => { if (w.variant === "hidden") { seen.dm = JSON.stringify(w.raw.dm); seen.state = w.state; } },
    ],
  }, { hide: gateAdd(true), plain: gateAdd(false) });
  assert.ok(seen.dm.includes(GATE_CANARY), "the hidden world's DM was sent the module with its canary");
  assert.deepEqual(Object.values(seen.state.entities).filter((e) => e.side === "party").map((e) => e.name).sort(), ["Brannoch", "Isolt"], "the module's heroes are the party");
  assert.equal(seen.state.clock, 1200);
  const lurker = Object.values(seen.state.entities).filter((e) => e.tpl === "hb-gatehouse-lurker");
  assert.ok(lurker.length === 1 && lurker[0].hidden, "the pack's monster was staged, hidden, in the hidden world: the hidden thing happened");
});

// ---- Calm Emotions (#1340; docs/specs/rules-expansion.md, "Build notes: Calm Emotions"): a Humanoid the party does not know of, in the Sphere, fails its save ----
// It stands in a region the party has not explored. Cast for immunity it carries two parts of the spell's effect; cast for indifference the DM is told of it by name (a `named` manual line, which is the DM's
// alone: sent to players, this fails). Alive, dead before the cast (caught by nothing), and taken out of the game by the DM while the spell lasts (`gone`); `ends`: the caster then ends the spell itself.
// Two leaks found here were older than the spell and not its own (view.js and engine/dm.js): #1345 and #1346, fixed; their twins are below.
const calmEmotions = (choice, state, ends = false) => twin({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    s.map.regions.push({ id: "vault", name: "The vault", level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= 5), revealed: false });
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -1, 0], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
    const c = s.entities.cleric;
    Object.assign(c, { owner: w.ids.Pat, ownerName: "Pat", spells: [...c.spells, "calm-emotions"], slots: { ...c.slots, 2: 2 }, slotsMax: { ...c.slotsMax, 2: 2 } });
    c.abil.wis = 30;                                             // a save DC no creature with Charisma 1 can meet: whatever is rolled, the hidden one fails
    w.putIn();
    w.must({ type: "startEncounter", center: { q: -1, r: 0 }, radius: 3 });
    turnOf(w, "cleric");
  },
  steps: [
    { by: "Pat", act: { type: "cast", actor: "cleric", spell: "calm-emotions", slot: 2, hex: { q: 4, r: 0 }, choice } },
    (w) => {                                                     // in the world with the creature, alive: it really was caught and failed, so the twin is not vacuous
      const g = byName(w, "Ghost"), fx = w.state.effects.find((x) => x.spell === "calm-emotions");
      assert.ok(fx, "the spell lasts in both worlds");
      if (!g || g.dead) return assert.equal(fx.parts.filter((p) => p.modifier).length, 0);
      assert.equal(fx.parts.filter((p) => p.target === g.id && p.modifier?.on === "condition" && p.modifier.op === "immune").length, choice === "immunity" ? 2 : 0);
    },
    ...(state === "gone" ? [{ by: "dm", act: (w) => ({ type: "remove", actor: byName(w, "Ghost")?.id ?? "nobody" }), allowError: true }] : []),
    { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
    { by: "Pat", act: (w) => ({ type: "endTurn", actor: current(w.state) }), allowError: true },
    ...(ends ? [{ by: "Pat", act: (w) => ({ type: "endEffect", actor: "cleric", effect: w.state.effects.find((x) => x.spell === "calm-emotions")?.id }), allowError: true }] : []),
  ],
}, {
  hide: (w) => {
    w.must({ type: "spawn", monster: "bandit", at: { q: 6, r: 0 }, name: "Ghost" });
    const g = byName(w, "Ghost");
    g.abil.cha = 1;
    if (state === "dead") Object.assign(g, { hp: 0, dead: true });
  },
  plain: (w) => { burn(w, { q: 6, r: 0 }); },
});
const calmChecked = (choice, state, ends) => {
  const { plain, hidden } = calmEmotions(choice, state, ends);
  const told = (r) => (JSON.stringify(r.raw.dm).match(/Ghost: failed its save against Calm Emotions/g) ?? []).length;
  assert.equal(told(plain), 0);
  if (choice === "indifference" && state !== "dead") assert.ok(told(hidden) >= 1, "the hidden case happened: the DM was told of the hidden Humanoid by name");
  else assert.equal(told(hidden), 0);
  assert.ok(!JSON.stringify(hidden.raw.Pat).includes("Ghost"), "Pat was sent nothing of it");
};
for (const choice of ["immunity", "indifference"]) for (const state of ["alive", "dead"]) {
  test(`calm emotions (${choice}): a Humanoid in a region the party has not explored (${state}), in the Sphere, changes nothing a player is sent`, () => { calmChecked(choice, state); });
}
// Cast for indifference the hidden one carries no part of the effect, so its leaving and the caster's own ending of the spell are sent the same.
test("calm emotions (indifference): the hidden Humanoid is taken out of the game by the DM while the spell lasts, and the caster ends the spell: sent the same as with nobody there", () => { calmChecked("indifference", "gone", true); });
test("calm emotions (indifference): the caster ends the spell that named a hidden Humanoid to the DM: sent the same as with nobody there", () => { calmChecked("indifference", "alive", true); });
test("calm emotions (immunity): the caster ends the spell that had parts on a hidden Humanoid: sent the same as with nobody there", () => { calmChecked("immunity", "alive", true); });
test("calm emotions (immunity): the hidden Humanoid that carries its parts is taken out of the game by the DM: sent the same as with nobody there", () => { calmChecked("immunity", "gone"); });

// ---- Wind Wall (#1355): a wall binds all its cells whoever cast it, so what the players are sent does not depend on the caster ----
// The wall stands in a region nobody has explored, between the party's archer and its target. A shot across it is deflected, and the players are told so: the wall's name, never the caster's. The caster is the one thing that differs:
// hidden (against a caster who is gone), and known and then hidden (against a caster who is gone by then). Were the wall's binding to follow what the party knows of its caster, the hidden worlds would roll the shot and the
// plain ones would deflect it. (The cast of a hidden creature is laid by hand: a harmful cast is not a thing the DM can make for it, it would start the fight and show it.)
const windField = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.regions.push({ id: "vault", name: "The vault", level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => Math.abs(Number(k.split(",")[0])) <= 1), revealed: false });
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["rogue", -3, 0], ["fighter", -6, 3], ["cleric", -6, 4], ["wizard", -6, 5]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.rogue, { owner: w.ids.Pat, ownerName: "Pat" });
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Gob" });
  Object.assign(byName(w, "Gob"), { hp: 900, maxHp: 900 });
};
// The caster, spawned (hidden or in plain sight) with the wall laid by hand as the cast lays it: the zone, ten spaces at q = 0.
const windCaster = (hidden) => (w) => {
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 12, r: 0 }, name: "Ghost", ...(hidden ? { hidden: true } : {}) });
  const g = byName(w, "Ghost"), sp = SPELLS["wind-wall"].def, s = w.state;
  Object.assign(g, { hp: 500, maxHp: 500 });
  const fx = startEffect(s, { name: "Wind Wall", spell: "wind-wall", source: g.id, conc: true, duration: "1 minute", level: 3 });
  fx.parts.push({ target: g.id, ends: { on: "concentration" } });
  const path = Array.from({ length: 10 }, (_, i) => ({ q: 0, r: i - 5 }));
  fx.zone = { area: { ...sp.target.area, wind: true }, on: [], hexes: path.map(H.col), origin: { q: 0, r: -5, z: 0 }, spare: [], steps: structuredClone(sp.effects), src: { name: "Wind Wall" }, last: {} };
};
const goneCaster = (w) => { delete w.state.entities[byName(w, "Ghost").id]; };      // the wall stays; its caster is not in the game
const windShot = [
  { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
  (w) => { while (current(w.state) !== "rogue") w.must({ type: "endTurn", actor: current(w.state) }); },
  { by: "Pat", act: (w) => ({ type: "attack", actor: "rogue", target: byName(w, "Gob").id, attack: "shortbow" }) },
  { by: "Pat", act: { type: "say", as: "rogue", text: "Anything?" } },
];
const windSeen = (r) => {
  const sent = JSON.stringify(r.hidden.raw.Pat).replace(/\\+"/g, '"');
  assert.ok(!sent.includes("Ghost"), "Pat was sent nothing of the caster");
  assert.ok(sent.includes("deflected upward by Wind Wall"), "Pat was told the shot was deflected, by the wall");
  assert.ok(!sent.includes('"type":"attack","why":[]'), "and it was not rolled as with no wall");
};
test("wind wall: a party archer shooting across the wall of a hidden caster, in a region nobody has explored, is sent the same as with the caster gone", () => {
  const r = twin({
    players: ["Pat"],
    setup(w) { windField(w); w.putIn(); },
    steps: windShot,
  }, { hide: windCaster(true), plain: (w) => { windCaster(true)(w); goneCaster(w); } });
  windSeen(r);
});
test("wind wall: a caster the party knew of that hides after the wall is up changes nothing of what a player is sent, against a caster who is gone by then", () => {
  const r = twin({
    players: ["Pat"],
    setup(w) { windField(w); windCaster(false)(w); w.putIn(); },
    steps: [
      { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
      (w) => { while (current(w.state) !== "rogue") w.must({ type: "endTurn", actor: current(w.state) }); },
      { by: "Pat", act: (w) => ({ type: "attack", actor: "rogue", target: byName(w, "Gob").id, attack: "shortbow" }) },
      (w) => { w.must({ type: "endTurn", actor: "rogue" }); },
      (w) => { while (current(w.state) !== "rogue") w.must({ type: "endTurn", actor: current(w.state) }); },
      { by: "Pat", act: (w) => ({ type: "attack", actor: "rogue", target: byName(w, "Gob").id, attack: "shortbow" }) },
      { by: "Pat", act: { type: "say", as: "rogue", text: "Anything?" } },
    ],
  }, { hide: (w) => { byName(w, "Ghost").hidden = true; }, plain: goneCaster, at: 3 });
  const sent = JSON.stringify(r.hidden.raw.Pat).replace(/\\+"/g, '"');
  assert.ok(sent.split("deflected upward by Wind Wall").length - 1 >= 2, "both shots were deflected, by the wall: the one with its caster in plain sight and the one after it hid");
  assert.ok(!sent.includes('"type":"attack","why":[]'), "neither was rolled as with no wall");
});

// ---- Wind Wall keeps gases at bay (#1364): a cloud has no effect in a space of a wall, so a creature standing in the wall's spaces is not caught by a Cloudkill cast over it ----
// The wall (laid by hand, as the cast lays it, by the party's cleric) stands in a region nobody has explored. A hidden creature stands in one of its spaces, and the Cloudkill is cast at that space: a hidden creature the cloud catches is
// revealed, but this one is in the wall, so it is not caught, not made to save and not revealed. The creature is the one thing that differs: hidden (alive, dead, or taken out of the game), against none. Were the cloud to catch it, the
// worlds would differ in the save, the reveal and the damage the players are sent. (Tried: with the cast's catch not leaving out the wall's spaces, the alive case is sent a `revealed` event and the plain world is not.)
const windGas = (state) => ({
  hide: (w) => {
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 0, r: 0 }, name: "Shade", hidden: true });
    const g = byName(w, "Shade");
    Object.assign(g, { hp: 900, maxHp: 900 });
    if (state === "dead") Object.assign(g, { hp: 0, dead: true });
    if (state === "gone") delete w.state.entities[g.id];
  },
  plain: (w) => { burn(w, { q: 0, r: 0 }); },
});
const windGasRun = (state) => {
  const r = twin({
    players: ["Pat"],
    setup(w) {
      windField(w);
      const s = w.state, sp = SPELLS["wind-wall"].def;
      Object.assign(s.entities.wizard, { slots: { 5: 2 }, slotsMax: { 5: 2 } });
      s.entities.wizard.spells.push("cloudkill");
      const fx = startEffect(s, { name: "Wind Wall", spell: "wind-wall", source: "cleric", conc: true, duration: "1 minute", level: 3 });
      fx.parts.push({ target: "cleric", ends: { on: "concentration" } });
      const path = Array.from({ length: 10 }, (_, i) => ({ q: 0, r: i - 5 }));
      fx.zone = { area: { ...sp.target.area, wind: true }, on: [], hexes: path.map(H.col), origin: { q: 0, r: -5, z: 0 }, spare: [], steps: structuredClone(sp.effects), src: { name: "Wind Wall" }, last: {} };
      w.putIn();
    },
    steps: [
      { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
      (w) => { while (current(w.state) !== "wizard") w.must({ type: "endTurn", actor: current(w.state) }); },
      { by: "dm", act: { type: "cast", actor: "wizard", spell: "cloudkill", slot: 5, hex: { q: 0, r: 0 } } },
      (w) => { const g = byName(w, "Shade"); if (g && !g.dead) assert.equal(g.hidden, true, "a hidden creature in a wall space is not caught by the cloud, so it is not revealed"); },
      { by: "Pat", act: { type: "say", as: "rogue", text: "Anything?" } },
    ],
  }, windGas(state));
  const sent = JSON.stringify(r.hidden.raw.Pat);
  assert.ok(!sent.includes("Shade"), "Pat was sent nothing of it");
  return r;
};
for (const state of ["alive", "dead", "gone"]) {
  test(`wind wall (gas): a creature ${state === "gone" ? "taken out of the game" : state}, hidden in a space of the wall, is not caught by a Cloudkill cast over it: changes nothing a player is sent`, () => { windGasRun(state); });
}

// ---- Hunter's Mark's Advantage to find its target (#1358; docs/specs/rules-expansion.md, "Build notes: Hunter's Mark finds, Faerie Fire's colour"). The caster's Search counts the higher of its two d20s against the marked
// creature. A marked creature the party has lost (it hides) is hiding within the caster's sight in one world, unfound even by the higher d20, and in the other is dead or gone from the game: the search's check,
// with the mark's pair in it, is sent the same, for it is told of whenever the caster holds the mark and never of where the marked creature is. (Tried: with the pair told only when the
// marked creature is among those searched for, both twins fail at `events[0].find`.) ----
const markField = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -2, 0], ["rogue", -4, 4], ["cleric", -1, 1]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat" });
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Quarry" });
  // The mark, laid by hand as the cast lays it (out of a fight a cast at a foe would start one): the caster's two parts, held against the quarry.
  const q = byName(w, "Quarry"), fx = startEffect(s, { name: "Hunter's Mark", spell: "hunters-mark", source: "wizard", conc: true, duration: "1 hour", level: 1 });
  for (const st of SPELLS["hunters-mark"].def.effects) { const { against, ...modifier } = structuredClone(st.modifier); assert.equal(against, "target"); fx.parts.push({ target: "wizard", modifier, against: q.id }); }
  fx.aimed = [q.id];
};
for (const state of ["dead", "gone"]) {
  test(`hunter's mark: the caster's search with its marked quarry hiding in sight and unfound is sent the same as with the quarry ${state}`, () => {
    const elsewhere = (w) => {
      const g = byName(w, "Quarry");
      if (state === "dead") Object.assign(g, { hp: 0, dead: true });
      else delete w.state.entities[g.id];
    };
    const r = twin({
      players: ["Pat"],
      setup: markField,
      steps: [
        (w) => { byName(w, "Quarry").hiding = { dc: 99 }; },      // the party loses it, in both worlds
        { by: "Pat", act: { type: "search", actor: "wizard" } },
        { by: "Pat", act: { type: "search", actor: "wizard" } },
        { by: "Pat", act: { type: "say", as: "wizard", text: "Nothing." } },
      ],
    }, { hide: () => {}, plain: elsewhere, at: 1 });
    const q = byName(r.hidden.w, "Quarry");
    assert.ok(q?.hiding && !q.dead && q.pos.q === 3, "the hidden case happened: the quarry is still hiding where the caster could see it but for its hiding");
    const sent = JSON.stringify(r.hidden.raw.Pat).replace(/\\+"/g, '"');
    assert.ok(/"find":\{[^}]*"why":\["Hunter's Mark"\]/.test(sent), "Pat was sent the mark's pair with the check");
    assert.ok(/"mode":"adv"/.test(sent.match(/"find":\{[^}]*\}/)[0]), "made with Advantage");
    assert.ok(!sent.includes(q.id + '"') || !/"unhidden"/.test(sent), "and nothing found it");
  });
}

// ---- Heroic Inspiration on the marked searcher's Search (#1371; docs/specs/rules-expansion.md, "Build notes: Heroic Inspiration and the find pair"). The caster of the mark has Heroic Inspiration: its Search stops
// to ask, and the question offers both d20s it rolled, the second being the one that counts only against the marked creature. The marked quarry is hiding within the caster's sight, unfound, in one world, and dead or gone
// from the game in the other: the question (its two options and their words), the answer, the check with the new pair and everything after are sent the same, for the second d20 is offered whenever the caster holds the
// mark and never by where the marked creature is. (Tried: with the second d20 offered only while a marked creature is alive in play, all four twins fail at the `reactionAsked` event's `ask.options[0].name`.) ----
for (const state of ["dead", "gone"]) for (const [die, take] of [["second", "heroic-inspiration:1"], ["first", "heroic-inspiration:0"]]) {
  test(`hunter's mark and heroic inspiration: the caster's search, its ${die} d20 rerolled, with the marked quarry hiding in sight and unfound is sent the same as with the quarry ${state}`, () => {
    const elsewhere = (w) => {
      const g = byName(w, "Quarry");
      if (state === "dead") Object.assign(g, { hp: 0, dead: true });
      else delete w.state.entities[g.id];
    };
    const r = twin({
      players: ["Pat"],
      setup: (w) => { markField(w); w.state.entities.wizard.inspired = true; },
      steps: [
        (w) => { byName(w, "Quarry").hiding = { dc: 99 }; },      // the party loses it, in both worlds
        { by: "Pat", act: { type: "search", actor: "wizard" } },      // the table waits on Pat's answer
        { by: "Pat", act: (w) => ({ type: "react", prompt: w.state.pending.n, take }) },
        { by: "Pat", act: { type: "search", actor: "wizard" } },      // Heroic Inspiration is spent: no question now
        { by: "Pat", act: { type: "say", as: "wizard", text: "Nothing." } },
      ],
    }, { hide: () => {}, plain: elsewhere, at: 1 });
    const q = byName(r.hidden.w, "Quarry");
    assert.ok(q?.hiding && !q.dead && q.pos.q === 3, "the hidden case happened: the quarry is still hiding where the caster could see it but for its hiding");
    for (const w of [r.hidden.w, r.plain.w]) assert.equal(w.state.entities.wizard.inspired, undefined, "the reroll was taken and Heroic Inspiration spent");
    const sent = JSON.stringify(r.hidden.raw.Pat).replace(/\\+"/g, '"');
    assert.ok(/"prompt":\{[^\]]*"reaction":"heroic-inspiration:0","name":"Reroll the \d+ \(the check's own d20\)"/.test(sent), "Pat was asked about the check's own d20");
    assert.ok(/"prompt":\{[^\]]*"reaction":"heroic-inspiration:1","name":"Reroll the \d+ \(the second d20, for Hunter's Mark: it counts to find the marked creature\)"/.test(sent), "and about the second, in words");
    assert.ok((die === "second" ? /"why":"rerolled the second d20 of an ability check \(Hunter's Mark\): \d+, now \d+"/ : /"why":"rerolled an ability check: \d+, now \d+"/).test(sent), "Pat's answer was taken and told");
    assert.ok(/"find":\{[^}]*"rolls":\[\d+,\d+\][^}]*"why":\["Hunter's Mark"\]/.test(sent), "Pat was sent the mark's pair with the check");
    const since = sent.slice(sent.indexOf('"reactionAsked"') - 400);      // from the message that asks: the quarry was in plain view before it hid, so earlier messages name it
    assert.ok(since.includes('"reactionAsked"') && !since.includes(`"${q.id}"`) && !/"unhidden"/.test(sent), "and from the question on nothing named or found the quarry");
  });
}

// ---- Wall of Fire's burning band (#1360; docs/specs/rules-expansion.md, "Build notes: Wall of Fire's hot side"). A player is sent the band's cells (`zone.band`, view.js `zoneRecord`) cut as the
// wall's own cells are: only those sent of the map, and only with a wall that is sent. (a) The party's own wall, its band running into a region nobody has explored, with a creature the party does
// not know of standing in the band there: alive, against dead or gone (the band does not hang on any creature, so these hold whatever the cut). (b) A hidden caster's wall wholly in the unexplored
// region, its band reaching ground the party sees, against no wall at all. (c) A hidden caster's wall on ground the party sees, between two strips nobody has explored: the side that burns, left
// against right. (Tried: with the band sent whole, (c) fails at the zone's `band`; with a band sent for a wall none of whose cells is sent, (b) fails at `effects`.) ----
import { bandOf, wallWay } from "../../rules/src/zones.js";
// Open grass; the cells for which `vault(q, r)` holds are a region nobody has explored.
const fireField = (vault) => (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.regions.push({ id: "vault", name: "The vault", level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => vault(...k.split(",").map(Number))), revealed: false });
  w.must({ type: "setting", key: "autoEngage", value: false });
};
// A wall of fire laid by hand as the cast lays it (a hidden creature's harmful cast would start the fight and show it): twelve spaces at q = `q` from r = -6, running south, the band on `side`.
const handWall = (q, side) => (w) => {
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 9, r: -6 }, name: "Ghost", hidden: true });
  const g = byName(w, "Ghost"), sp = SPELLS["wall-of-fire"].def, s = w.state;
  const fx = startEffect(s, { name: "Wall of Fire", spell: "wall-of-fire", source: g.id, conc: true, duration: "1 minute", level: 4 });
  fx.parts.push({ target: g.id, ends: { on: "concentration" } });
  const hexes = Array.from({ length: 12 }, (_, i) => ({ q, r: i - 6 })), at = { q, r: -6, z: 0 };
  const { ring, ...area } = sp.target.area;
  fx.zone = { area: { ...area, side, band: bandOf(s, hexes, sp.zone.side, side, { at, dir: wallWay(s, g.pos, at, { q, r: -5 }) }) }, on: [...sp.zone.on], once: sp.zone.once, hexes: hexes.map(H.col), origin: at, spare: [],
    steps: structuredClone(sp.zone.effects), src: { name: "Wall of Fire" }, last: {} };
};
for (const state of ["dead", "gone"]) {
  test(`wall of fire: the party's wall, its band running into a region nobody has explored with a creature the party does not know of standing in it, is sent the same as with that creature ${state}`, () => {
    const r = twin({
      players: ["Pat"],
      setup(w) {
        fireField((q, r) => q >= 2 && r >= -4)(w);
        const s = w.state;
        for (const [id, q, r] of [["wizard", -2, -3], ["fighter", 2, -6], ["rogue", -6, 4], ["cleric", -6, 5]]) w.must({ type: "place", actor: id, to: { q, r } });
        Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", slots: { ...s.entities.wizard.slots, 4: 3 }, slotsMax: { ...s.entities.wizard.slotsMax, 4: 3 } });
        s.entities.wizard.spells.push("wall-of-fire");
        Object.assign(s.entities.fighter, { hp: 400, maxHp: 400 });
        w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -2, r: -1 }, name: "Gob" });
        w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: -2 }, name: "Ghost", hidden: true });      // in the band's unexplored part, outside the arena
        w.putIn();
      },
      steps: [
        { by: "dm", act: { type: "startEncounter", center: { q: 0, r: -3 }, radius: 3 } },
        (w) => { turnOf(w, "wizard"); },
        { by: "Pat", act: { type: "cast", actor: "wizard", spell: "wall-of-fire", slot: 4, hex: { q: 1, r: -6 }, toward: { q: 1, r: -5 }, choice: "left" } },
        { by: "Pat", act: { type: "endTurn", actor: "wizard" } },
        (w) => { turnOf(w, "fighter"); w.must({ type: "endTurn", actor: "fighter" }); },      // the fighter ends its turn in the band, where the party sees it, and burns
        { by: "Pat", act: { type: "say", as: "wizard", text: "Which side?" } },
      ],
    }, { hide: () => {}, plain: (w) => { const g = byName(w, "Ghost"); if (state === "dead") Object.assign(g, { hp: 0, dead: true }); else delete w.state.entities[g.id]; } });
    const s = r.hidden.w.state, fx = s.effects.find((x) => x.spell === "wall-of-fire"), g = byName(r.hidden.w, "Ghost");
    assert.ok(fx && g && !g.dead && g.hidden && fx.zone.area.band.includes("3,-2") && g.pos.q === 3 && g.pos.r === -2, "the hidden case happened: the creature stands alive and unknown in the band");
    assert.ok(s.encounter && !JSON.stringify(s.encounter.order ?? []).includes(`"${g.id}"`), "outside the fight");
    const sent = playerView(s).effects.find((x) => x.zone && x.spell === "wall-of-fire")?.zone;
    assert.ok(sent?.band?.length && sent.band.length < fx.zone.area.band.length, "Pat was sent the band, cut");
    assert.ok(sent.band.every((k) => { const [q, rr] = k.split(",").map(Number); return !(q >= 2 && rr >= -4); }), "and none of its cells in the unexplored region");
    const raw = JSON.stringify(r.hidden.raw.Pat).replace(/\\+"/g, '"');
    assert.ok(/"type":"damage"[^}]*"target":"fighter"[^}]*"dtype":"fire"|"dtype":"fire"[^}]*"target":"fighter"/.test(raw), "the fighter burnt in the band");
    assert.ok(!raw.includes("Ghost") && !raw.includes(`"${g.id}"`), "Pat was sent nothing of the creature");
  });
}
test("wall of fire: a hidden caster's wall wholly in a region nobody has explored, its band reaching ground the party sees, is sent the same as no wall at all", () => {
  const r = twin({
    players: ["Pat"],
    setup(w) {
      fireField((q) => q >= 2)(w);
      for (const [id, q, r] of [["wizard", -4, 0], ["fighter", -5, 0], ["rogue", -6, 4], ["cleric", -6, 5]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(w.state.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat" });
      w.putIn();
    },
    steps: [{ by: "Pat", act: { type: "say", as: "wizard", text: "Is it warm?" } }, { by: "Pat", act: { type: "move", actor: "wizard", to: { q: -3, r: 0 } } }],
  }, { hide: handWall(3, "right"), plain: (w) => { handWall(3, "right")(w); delete w.state.entities[byName(w, "Ghost").id]; w.state.effects = w.state.effects.filter((fx) => fx.spell !== "wall-of-fire"); } });
  const fx = r.hidden.w.state.effects.find((x) => x.spell === "wall-of-fire");
  assert.ok(fx.zone.area.band.some((k) => Number(k.split(",")[0]) < 2), "the hidden case happened: the band reaches cells the party sees");
  assert.equal(playerView(r.hidden.w.state).effects.find((x) => x.spell === "wall-of-fire"), undefined, "the wall is not sent, nor its band");
  // Not vacuous: once the region is explored, the wall and the band are sent.
  r.hidden.w.state.map.regions.find((g) => g.id === "vault").revealed = true;
  assert.equal(playerView(r.hidden.w.state).effects.find((x) => x.spell === "wall-of-fire")?.zone.band?.length, fx.zone.area.band.length, "explored, the band is sent whole");
});
test("wall of fire: a hidden caster's wall on ground the party sees, its band all in regions nobody has explored, is sent the same whichever side burns", () => {
  const r = twin({
    players: ["Pat"],
    setup(w) {
      fireField((q) => q >= -1 && q <= 3 && q !== 1)(w);
      for (const [id, q, r] of [["wizard", -5, 0], ["fighter", -6, 0], ["rogue", -6, 4], ["cleric", -6, 5]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(w.state.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat" });
      w.putIn();
    },
    steps: [{ by: "Pat", act: { type: "say", as: "wizard", text: "Which side burns?" } }, { by: "Pat", act: { type: "move", actor: "wizard", to: { q: -4, r: 0 } } }],
  }, { hide: handWall(1, "left"), plain: handWall(1, "right") });
  const fx = r.hidden.w.state.effects.find((x) => x.spell === "wall-of-fire"), sent = playerView(r.hidden.w.state).effects.find((x) => x.spell === "wall-of-fire")?.zone;
  assert.ok(fx.zone.area.band.length > 20 && fx.zone.area.side === "left", "the hidden case happened: a band on its side");
  assert.equal(sent?.hexes.length, 12, "the wall itself is sent whole");
  assert.equal(sent.band, undefined, "and no cell of its band");
  // Not vacuous: once the strips are explored, the band is sent, on its side.
  r.hidden.w.state.map.regions.find((g) => g.id === "vault").revealed = true;
  assert.deepEqual(playerView(r.hidden.w.state).effects.find((x) => x.spell === "wall-of-fire")?.zone.band, fx.zone.area.band, "explored, the band is sent whole");
});

// ---- Beacon of Hope (#1367): healing at its highest on a creature the party does not know of ----
// A hidden creature of the DM's (a built character, so that it carries a Potion of Healing) is under a Beacon of Hope of its own and drinks the potion: the healing counts its dice at their
// highest, and a note says so in words. In the other world the creature and its Beacon of Hope are gone (the DM's `use` is refused). The heal and the note name only a creature the party
// does not know of, so every player is sent the same bytes. (A cast at a hidden creature would show it, by the rule for targets: the potion keeps it hidden.)
const hopeful = (w) => {
  const s = w.state, x = structuredClone(s.entities.rogue);
  delete x.owner; delete x.ownerName;
  Object.assign(x, { id: "ward", name: "Ward", side: "foe", kind: "npc", hidden: true, pos: { q: 10, r: 3, z: 0 }, hp: 1, maxHp: 500 });
  x.sheet.items = [{ id: "p1", item: "potion-of-healing" }];
  s.entities.ward = x;
  const fx = startEffect(s, { name: "Beacon of Hope", spell: "beacon-of-hope", source: "ward", conc: true, duration: "1 minute", level: 3 });
  for (const on of ["save.wis", "save.death", "healing"]) fx.parts.push({ target: "ward", modifier: on === "healing" ? { on, op: "max" } : { on, op: "advantage" } });
};
const hopeless = (w) => { hopeful(w); delete w.state.entities.ward; w.state.effects = w.state.effects.filter((fx) => fx.spell !== "beacon-of-hope"); };
test("beacon of hope (twin): a hidden creature's healing at its highest under its own Beacon of Hope is sent the same as no such creature", () => {
  const r = twin(GLYPH([
    { by: "dm", act: { type: "use", actor: "ward", item: "p1" }, allowError: true },
    { by: "Pat", act: { type: "move", actor: "wizard", to: { q: 1, r: 0 } } },
  ]), { hide: hopeful, plain: hopeless });
  const ward = r.hidden.w.state.entities.ward;
  assert.equal(ward.hp, 1 + 10, "the hidden case happened: the potion healed 2d4 + 2 at its highest");
  assert.ok(ward.hidden, "and the creature is still unknown to the party");
  assert.ok(!JSON.stringify(r.hidden.raw.Pat).includes("at its highest"), "no player is told of it");
});

// ---- shops under watching off (#1379, code review B1): a shop of the place in play, shown to all or to the parked player alone, is in nothing a
// player whose characters are all parked is sent while the table rule `watching` is off. The server once laid the shops over the shared view
// without the off-watcher test `view()` has, and sent them.
for (const to of ["all", "sam"]) {
  test(`travel: under watching off, a shop of the place in play shown to ${to === "all" ? "all" : "the parked player"} is in nothing the parked player is sent`, () => {
    const dir = mkdtempSync(join(tmpdir(), "hextable-twin-"));
    dirs.push(dir);
    const store = (w) => w.state.shops.find((x) => x.name === "TAVERN-STORE").id;
    const { plain, hidden } = twin({
      players: ["Sam"],
      tables: () => worldAssets(() => createAssets({ dir })),
      mask: (w) => Object.values(w.t.world?.assets ?? {}).map((a) => a.id),
      setup(w) {
        w.dm.say({ t: "world", pack: riverPack() });
        assert.equal(w.last("dm", "error")?.error, undefined);
        for (const id of ["cleric", "wizard"]) w.state.entities[id].owner = w.ids.Sam;
        w.must({ type: "loadMap", node: "keep", entry: "gate" });
        w.must({ type: "loadMap", node: "tavern", entry: "door", who: ["fighter", "rogue"] });       // the cleric and the wizard stay at the keep
        w.must({ type: "setting", key: "watching", value: "off" });
        w.must({ type: "market", add: market(false) });
        w.must({ type: "openShop", kind: "store", market: "port-goods", template: "outfitter", name: "TAVERN-STORE" });
      },
      steps: [
        { by: "dm", act: { type: "advanceTime", minutes: 5 } },
        { by: "dm", act: { type: "give", actor: "fighter", coins: { gp: 5 } } },
        { by: "dm", act: (w) => ({ type: "buy", actor: "fighter", shop: store(w), line: "rope" }) },
        { by: "Sam", send: { t: "sync" } },
        { by: "Sam", act: { type: "say", as: null, text: "Anything new?" } },
      ],
    }, (w) => w.must({ type: "showShop", shop: store(w), to: to === "all" ? "all" : [w.ids.Sam] }));
    // The hidden case happened: the shop is shown to Sam by its own rule, and only the table rule keeps it from him.
    const ctx = { role: "player", userId: hidden.w.ids.Sam };
    assert.deepEqual(viewShops(hidden.w.state, ctx).map((x) => x.name), ["TAVERN-STORE"], "the shop is shown to the parked player");
    assert.deepEqual(viewShops(plain.w.state, ctx), [], "and in the plain world to nobody");
    assert.equal(hidden.raw.Sam.findLast((m) => m.t === "update" && m.state)?.state.watching.mode, "off", "Sam watches, with the rule off");
    assert.ok(!JSON.stringify(hidden.raw.Sam).includes("TAVERN-STORE"), "its name reaches him in nothing");
  });
}

// ---- Earthquake's fissures (#1403; docs/specs/rules-expansion.md, "Build notes: #1403, Earthquake's fissures"): a creature the party does not know of on a fissure ----
// The caster names a fissure on the cast; at the end of that turn the ground of its band drops, and whoever stands on it saves or falls in. Both worlds hold the same Invisible creature inside
// the circle (so the tremor rolls the same dice in both); in one it stands on the fissure. There it saves after everybody the party knows of, and falls in (or keeps its feet and steps to the
// edge, or is a body that drops with the ground): a player is sent the same bytes either way. The ground itself is sent to everyone, the same in both.
{
  const ABIL = ["str", "dex", "con", "int", "wis", "cha"];
  const saves = (e, n) => { e.saveBonus = Object.fromEntries(ABIL.map((k) => [k, n])); };
  // `first`: the creature is put before every other in the game's own order of creatures (as a creature of an earlier fight would be), so only the engine's own ordering keeps its dice last.
  const ghostAt = (at, state, first = false) => (w) => {
    // Put in on the state itself, not through the table (a spawn is sent before the creature can be made Invisible), as twin-caster-turn.test.js does.
    const DM = { role: "dm", userId: "dm" }, made = apply(w.state, { type: "spawn", monster: "goblin-warrior", at, name: "Ghost" }, DM);
    assert.ok(made.ok, made.error);
    const g = byName(w, "Ghost");
    Object.assign(g, { hp: 500, maxHp: 500 }); saves(g, state === "saves" ? 50 : -50);
    const c = apply(w.state, { type: "condition", actor: g.id, condition: "invisible" }, DM);
    assert.ok(c.ok, c.error);
    if (state === "dead") Object.assign(g, { hp: 0, dead: true });
    if (first) { const { [g.id]: me, ...rest } = w.state.entities; w.state.entities = { [g.id]: me, ...rest }; assert.equal(Object.keys(w.state.entities)[0], g.id); }
  };
  // The fissure runs along the row r = 0 from one edge of the area to the other: the valley is smaller than the circle, so the area's edge there is the map's (the last cell of the row each way).
  const rowEnd = (w, way) => { let q = 0; while (Math.abs(q + way) <= 20 && w.state.map.levels[0].tiles[`${q + way},0`]) q += way; return { q, r: 0 }; };
  const scenario = (fighterSaves = -50, { sight = "light", early = true } = {}) => ({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      w.must({ type: "setting", key: "sight", value: sight });
      for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -8, 2], ["wizard", -8, 3]]) w.must({ type: "place", actor: id, to: { q, r } });
      for (const id of ["fighter", "wizard"]) Object.assign(s.entities[id], { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
      saves(s.entities.fighter, fighterSaves); saves(s.entities.wizard, 50);
      Object.assign(s.entities.wizard, { slots: { ...s.entities.wizard.slots, 8: 1 }, slotsMax: { ...s.entities.wizard.slotsMax, 8: 1 }, spells: [...s.entities.wizard.spells, "earthquake"] });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -12, r: 3 }, name: "Decoy" });      // a foe the party sees, so there is a fight
      Object.assign(byName(w, "Decoy"), { hp: 500, maxHp: 500 });
      if (early) w.putIn();
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 });
      for (let i = 0; i < 30 && current(w.state) !== "wizard"; i++) w.must({ type: "endTurn", actor: current(w.state) });
      assert.equal(current(w.state), "wizard");
    },
    steps: [
      { by: "Pat", act: (w) => ({ type: "cast", actor: "wizard", spell: "earthquake", slot: 8, hex: { q: 0, r: 0 }, fissures: [{ from: rowEnd(w, -1), to: rowEnd(w, 1) }] }) },
      { by: "Pat", act: { type: "endTurn", actor: "wizard" } },
    ],
  });
  for (const state of ["fails", "saves", "dead"]) {
    test(`earthquake's fissures: a creature the party does not know of on a fissure (${state === "fails" ? "it falls in" : state === "saves" ? "it keeps its feet and steps to the edge" : "a body, which drops with the ground"}) is sent the same as one standing clear of it`, () => {
      const r = twin(scenario(), { hide: ghostAt({ q: 5, r: 0 }, state), plain: ghostAt({ q: 5, r: 5 }, state) });
      const tileAt = (w, q, r0) => w.state.map.levels[0].tiles[`${q},${r0}`], depth = -tileAt(r.hidden.w, 0, 0).h;
      assert.ok(depth >= 10, "the fissure opened");
      assert.equal(tileAt(r.plain.w, 0, 0).h, -depth, "the same in both worlds");
      assert.equal(r.hidden.w.state.entities.fighter.pos.z, -depth, "the party's fighter fell in");
      const g = byName(r.hidden.w, "Ghost"), p = byName(r.plain.w, "Ghost");
      assert.ok(unknown(r.hidden.w.state, g), "the party does not know of the creature");
      if (state === "saves") { assert.equal(g.pos.z, 0); assert.ok(!(g.pos.q === 5 && g.pos.r === 0) && tileAt(r.hidden.w, g.pos.q, g.pos.r).h === undefined, "the hidden case happened: it stepped off the fissure to the edge"); }
      else assert.equal(g.pos.z, -depth, "the hidden case happened: it is at the bottom of the fissure");
      assert.deepEqual(p.pos, { q: 5, r: 5, z: 0 }, "and in the plain world it stands where it stood");
      assert.ok(!JSON.stringify(r.hidden.raw.Pat).includes(`"${g.id}"`), "its id reaches the player in nothing");
    });
  }
  // The same, with the unknown creature first in the game's order of creatures: it still saves after everyone the party knows of. (Without that order in `openFissures` these two fail: the
  // fighter's save is rolled after the creature's in one world and not in the other.)
  for (const state of ["fails", "saves"]) {
    test(`earthquake's fissures: a creature the party does not know of that comes first in the order of creatures, on a fissure (${state === "fails" ? "it falls in" : "it steps to the edge"}), still saves last: sent the same as one standing clear`, () => {
      const r = twin(scenario(), { hide: ghostAt({ q: 5, r: 0 }, state, true), plain: ghostAt({ q: 5, r: 5 }, state, true) });
      const tileAt = (w, q, r0) => w.state.map.levels[0].tiles[`${q},${r0}`], depth = -tileAt(r.hidden.w, 0, 0).h, g = byName(r.hidden.w, "Ghost");
      assert.ok(depth >= 10, "the fissure opened");
      assert.equal(Object.keys(r.hidden.w.state.entities)[0], g.id, "the creature is the first of the game's creatures");
      assert.ok(unknown(r.hidden.w.state, g), "and the party does not know of it");
      assert.equal(r.hidden.w.state.entities.fighter.pos.z, -depth, "the party's fighter fell in");
      if (state === "saves") assert.ok(g.pos.z === 0 && !(g.pos.q === 5 && g.pos.r === 0), "the hidden case happened: it stepped off the fissure");
      else assert.equal(g.pos.z, -depth, "the hidden case happened: it is at the bottom of the fissure");
      assert.deepEqual(byName(r.plain.w, "Ghost").pos, { q: 5, r: 5, z: 0 });
    });
  }
  // The landing: the party's fighter keeps its feet and steps back to the nearest free space beside the fissure. In one world a creature the DM keeps hidden stands on that very space (off
  // the fissure, so it rolls nothing more than in the other; put in after the cast, since a cast shows whom it catches, and the start of a fight whoever is in its arena). The fighter lands
  // there all the same: where it lands says nothing of who is there. (Without `edgeSpot`'s blindness it lands elsewhere, and this fails.)
  test("earthquake's fissures: a hidden creature on the space a saver steps back to: the saver lands there all the same, sent the same as with the space empty", () => {
    const spot = { q: -7, r: -2 };
    // Put in on the state itself and then hidden by the DM's flag: a creature spawned into the arena of a fight through the table is shown as it joins.
    const lurk = (at) => (w) => {
      const made = apply(w.state, { type: "spawn", monster: "goblin-warrior", at, name: "Ghost" }, { role: "dm", userId: "dm" });
      assert.ok(made.ok, made.error);
      const g = byName(w, "Ghost");
      Object.assign(g, { hp: 500, maxHp: 500, hidden: true }); saves(g, -50);
    };
    const r = twin(scenario(50, { early: false }), { hide: lurk(spot), plain: lurk({ q: 5, r: 5 }), at: 1 });
    const f = r.hidden.w.state.entities.fighter.pos, g = byName(r.hidden.w, "Ghost");
    assert.ok(r.hidden.w.state.map.levels[0].tiles["0,0"].h <= -10, "the fissure opened");
    assert.deepEqual(r.plain.w.state.entities.fighter.pos, { ...spot, z: 0 }, "the fighter stepped back to that space");
    assert.deepEqual(f, { ...spot, z: 0 }, "and in the hidden world too");
    assert.deepEqual(g.pos, { ...spot, z: 0 }, "the hidden case happened: the creature stands on it");
    assert.ok(g.hidden && unknown(r.hidden.w.state, g), "and the party still does not know of it");
    assert.ok(r.hidden.raw.dm.some((m) => (m.events ?? []).some((e) => e.type === "manual" && /into the space where Ghost stands/.test(e.text ?? ""))), "the DM is told");
    assert.ok(!JSON.stringify(r.hidden.raw.Pat).includes(`"${g.id}"`), "its id reaches the player in nothing");
  });
  // Unexplored ground: a region nobody has explored lies east of q = 5, inside the circle. The hidden thing is its shape: in one world the cell just beyond the last explored cell of the row
  // has no ground. A player names an end on unexplored ground (refused, the same words in both) and then the last explored cell (taken in both: to a player the area ends where explored
  // ground does). Judged on the area's real cells, the second cast would be refused in one world and taken in the other.
  test("earthquake's fissures: what a player may name as a fissure's end does not hang on the shape of ground nobody has explored", () => {
    const base = scenario(-50, { sight: "rooms" });      // (under the los and light rules a region in plain sight is explored at once: here ground is explored when the DM reveals it)
    const r = twin({
      ...base,
      setup(w) {
        const s = w.state, level = s.map.levels[0];
        s.map.regions = [{ id: "vault", name: "The vault", level: level.id, hexes: Object.keys(level.tiles).filter((k) => Number(k.split(",")[0]) >= 6), revealed: false }];
        base.setup(w);
      },
      steps: [
        { by: "Pat", act: { type: "cast", actor: "wizard", spell: "earthquake", slot: 8, hex: { q: 0, r: 0 }, fissures: [{ from: { q: -8, r: 0 }, to: { q: 7, r: 0 } }] } },
        { by: "Pat", act: (w) => ({ type: "cast", actor: "wizard", spell: "earthquake", slot: 8, hex: { q: 0, r: 0 }, fissures: [{ from: rowEnd(w, -1), to: { q: 5, r: 0 } }] }) },
        { by: "Pat", act: { type: "endTurn", actor: "wizard" } },
      ],
    }, (w) => {
      const s = w.state;
      for (const k of ["6,0", "6,-1"]) delete s.map.levels[0].tiles[k];      // the two cells beyond (5,0): no ground there in this world
      s.map.regions[0].hexes = s.map.regions[0].hexes.filter((k) => k !== "6,0" && k !== "6,-1");
    });
    const errors = r.hidden.raw.Pat.filter((m) => m.t === "error").map((m) => m.error);
    assert.ok(errors.some((e) => /Pick places the party has explored/.test(e)), "the end on unexplored ground was refused");
    assert.equal(errors.filter((e) => /fissure/i.test(e)).length, 1, "and the end on the last explored cell was taken");
    assert.equal(r.hidden.w.state.map.levels[0].tiles["6,0"], undefined, "the hidden case happened: no ground beyond the end");
    assert.ok(r.plain.w.state.map.levels[0].tiles["6,0"], "and in the plain world there is");
    for (const w of [r.hidden.w, r.plain.w]) assert.ok(w.state.map.levels[0].tiles["5,0"].h <= -10, "the fissure opened to the end named");
  });
  // Two levels: the ground the party knows at a fissure's end lies 5 feet down, and a second level, in a region nobody has explored, holds one tile nearer the height of the circle. In one
  // world that tile is in the end's own column; in the other it is elsewhere. The end is explored ground in both (a tile of its column is sent), so the cast is taken in both. Judged by the
  // surface nearest the circle's height among all levels, the hidden tile would be the one asked, and the cast refused in that world alone.
  test("earthquake's fissures: a tile of a level nobody has explored, in the column of a player's end, changes nothing of what the player may name", () => {
    const base = scenario(-50, { sight: "rooms", early: false }), endKey = (w) => { const e = rowEnd(w, -1); return `${e.q},${e.r}`; };
    // The second level and its one tile, in a region nobody has explored (made whole in each world: `regionAt` keeps an index by the regions' sizes, which a cell swapped in place would not renew).
    const vault = (w, key) => { const m = w.state.map; m.levels.push({ id: "vault", name: "The vault", z: 0, tiles: { [key]: { t: "stone", h: 2.5 } } }); m.regions.push({ id: "vault", name: "The vault", level: "vault", hexes: [key], revealed: false }); };
    const r = twin({
      ...base,
      setup(w) {
        base.setup(w);
        const s = w.state, k = endKey(w);
        s.map.levels[0].tiles[k] = { t: "grass", h: -5 };      // the ground the party knows there, below the circle's 5-foot height: it is not cut in either world
      },
    }, { hide: (w) => vault(w, endKey(w)), plain: (w) => vault(w, "0,5") });
    const k = endKey(r.hidden.w), vaultOf = (w) => w.state.map.levels.find((l) => l.id === "vault");
    assert.ok(vaultOf(r.hidden.w).tiles[k] && !vaultOf(r.plain.w).tiles[k], "the hidden case happened: the unexplored tile is in the end's column");
    assert.deepEqual(r.hidden.raw.Pat.filter((m) => m.t === "error"), [], "the player's cast was taken");
    for (const w of [r.hidden.w, r.plain.w]) { assert.ok(w.state.map.levels[0].tiles["0,0"].h <= -10, "the fissure opened"); assert.equal(w.state.map.levels[0].tiles[k].h, -5, "the low ground at its end is as it was"); }
    assert.ok(!JSON.stringify(r.hidden.raw.Pat).includes("The vault"), "nothing of the vault reaches the player");
  });
  // Leak 2 of #1404 (DEBT T184 (3)). A floor of a level nobody has explored lies 5 feet under the ground the party sees, in a fissure's path: under the column of the fighter (who fails its save and falls in)
  // and under the column of the cast's own point. In one world those floors are under the fissure; in the other they are elsewhere. A fissure that left the ground the party sees whole over a floor it
  // does not know of told the party that a floor is there; and a creature that fell would stop on it. The ground goes down in both, the floor with it, and the fighter falls the same depth in both.
  test("earthquake's fissures: a floor of a level nobody has explored under ground the party is sent changes nothing it is sent: the ground is cut all the same, and a creature falls as far (#1404)", () => {
    const base = scenario(-50, { sight: "rooms", early: false });
    const cols = (w, keys) => { const m = w.state.map; m.levels.push({ id: "vault", name: "The vault", z: -5, tiles: Object.fromEntries(keys.map((k) => [k, { t: "stone" }])) }); m.regions.push({ id: "vault", name: "The vault", level: "vault", hexes: keys, revealed: false }); };
    const under = ["-8,0", "0,0"], apart = ["6,5", "7,5"];
    const r = twin(base, { hide: (w) => cols(w, under), plain: (w) => cols(w, apart), at: 1 });
    const A = (w, k) => w.state.map.levels[0].tiles[k], V = (w, k) => w.state.map.levels.find((l) => l.id === "vault").tiles[k];
    const depth = -A(r.hidden.w, "0,0").h;
    assert.ok(depth >= 10, "the fissure opened");
    for (const w of [r.hidden.w, r.plain.w]) { assert.equal(A(w, "-8,0").h, -depth, "the ground the party is sent is cut"); assert.equal(w.state.entities.fighter.pos.z, -depth, "and the fighter fell the whole depth"); }
    assert.equal(V(r.hidden.w, "0,0").h, -depth, "the hidden case happened: the floor under the ground went down with it");
    assert.equal(V(r.plain.w, "7,5").h, undefined, "and in the plain world it is where it was");
    assert.ok(r.hidden.raw.dm.some((m) => (m.events ?? []).some((e) => e.type === "manual" && /has not explored lay within/.test(e.text ?? ""))), "the DM is told");
    assert.ok(!JSON.stringify(r.hidden.raw.Pat).includes("The vault"), "nothing of the vault reaches the player");
  });
  // Leak 1 of #1404. Under the light rule a creature shares a space with an Invisible one it cannot see (a landing is chosen blind): `sees` took "Blindsight, Truesight or Darkvision of range 0 or
  // more" as a sense of range 0 for a creature with none, so the one standing in the space "saw" it, and the party was told of the creature: its tremor save, then its record in every view.
  // Both worlds hold the same Invisible creature in the circle; in one it stands where the fighter keeps its feet and steps back to (the fighter lands on it all the same).
  for (const name of ["a landing", "standing in the space"]) test(`an Invisible creature the party does not know of that shares a space with a party creature (${name}) is sent the same as one standing elsewhere (#1404)`, () => {
    const spot = { q: -7, r: -2 };
    const lurk = (at) => ghostAt(at, "fails");
    const sit = (on) => (w) => { ghostAt({ q: 5, r: 5 }, "fails")(w); if (on) byName(w, "Ghost").pos = { ...w.state.entities.fighter.pos }; };
    const base = scenario(50, { early: false });
    const r = name === "a landing"
      ? twin(base, { hide: lurk(spot), plain: lurk({ q: 5, r: 5 }), at: 1 })
      : twin({ ...base, steps: [{ by: "Pat", act: { type: "cast", actor: "wizard", spell: "earthquake", slot: 8, hex: { q: 0, r: 0 } } }, { by: "Pat", act: { type: "endTurn", actor: "wizard" } }] }, { hide: sit(true), plain: sit(false), at: 1 });
    const g = byName(r.hidden.w, "Ghost"), f = r.hidden.w.state.entities.fighter;
    assert.deepEqual(g.pos, f.pos, "the hidden case happened: the creature and the fighter share a space");
    assert.ok(unknown(r.hidden.w.state, g), "and the party does not know of it");
    assert.ok(r.hidden.raw.Pat.some((m) => (m.events ?? []).some((e) => e.type === "cast")), "the cast was sent");
    assert.ok(!JSON.stringify(r.hidden.raw.Pat).includes(`"${g.id}"`), "its id reaches the player in nothing");
  });
}

// ---- a hidden creature's fall the dice refuse (#1422, DEBT T189; before it #1418, T186 (2)) ----
// `gravity` deals every creature's fall after every action, a hidden one's too. A modifier whose dice `roll` refuses (a record that skipped the checker) used to make the settle
// phase refuse the player's action, in a neutral sentence: the words told nothing, the refusal did (the twin here compared two worlds that both refused). Now that fall is left to
// the DM (a `manual` event, the DM's alone) and the action stands, so the hidden world is compared with one that has no such creature at all. Whatever the record's dice, and
// for a creature that is dead (a body is put down with no fall to roll: nothing is handed to the DM).
for (const [state, dice] of [["alive", "1d5000"], ["alive", "9999d6"], ["alive", "1d0"], ["dead", "1d5000"]]) {
  test(`settle phase: a hidden creature (${state}) whose fall meets dice \`roll\` refuses (${dice}) changes nothing a player is sent: the action stands, as with no such creature`, () => {
    const r = twin({
      players: ["Pat"],
      setup(w) {
        const s = w.state;
        for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
        for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
        w.must({ type: "setting", key: "autoEngage", value: false });
        Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat" });
        w.putIn();
      },
      steps: [
        { by: "Pat", act: { type: "search", actor: "wizard" } },
        { by: "Pat", act: (w) => ({ type: "move", actor: "wizard", to: { q: w.state.entities.wizard.pos.q + 1, r: w.state.entities.wizard.pos.r } }) },
        { by: "Pat", act: { type: "say", as: "wizard", text: "Hm." } },
        { by: "dm", act: { type: "setting", key: "passiveFind", value: "all" } },
        { by: "Pat", act: { type: "search", actor: "wizard" } },
      ],
    }, {
      // The record is broken and the creature lifted by hand: no action is run between, so the first fall the settle phase deals it is the one after the player's search.
      hide(w) {
        w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost", hidden: true });
        const g = byName(w, "Ghost");
        g.feats = [{ name: "Warding", modifiers: [{ on: "damage.taken", op: "add", value: dice }] }];
        if (state === "dead") Object.assign(g, { dead: true, hp: 0 });
        g.pos = { ...g.pos, z: 30 };
      },
      plain: (w) => burn(w, { q: 5, r: 0 }),               // the world without it: one made and dropped, for the id counter both worlds share (T11)
    });
    const g = byName(r.hidden.w, "Ghost"), manual = (m) => (m.events ?? []).some((e) => e.type === "manual" && /Ghost fell 30 feet/.test(e.text ?? ""));
    assert.ok(g && unknown(r.hidden.w.state, g), "the hidden case happened: the party does not know of the creature");
    assert.equal(g.pos.z, 0, "and it came down");
    if (state === "alive") {
      assert.equal(g.hp, g.maxHp, "unhurt: the fall was not dealt");
      assert.equal(r.hidden.raw.dm.filter(manual).length, 1, "the DM was handed the fall, once");
      assert.ok(r.hidden.raw.dm.some((m) => (m.events ?? []).some((e) => e.type === "manual" && e.text.includes(`"${dice}"`))), "in the dice's own words");
    } else assert.equal(r.hidden.raw.dm.filter(manual).length, 0, "a body has no fall to roll");
    const told = JSON.stringify(r.hidden.raw.Pat);
    assert.ok(r.hidden.raw.Pat.some((m) => (m.events ?? []).some((e) => e.type === "check" && e.search === true)), "the player's search was made, not refused");
    assert.ok(!/could not settle|could not roll|Ghost|Falling|Warding/.test(told), "nothing of the fall or of a refusal reaches the player");
    assert.ok(!/1d5000|9999d6|1d0|5,000 sides|9,999 dice/.test(told), "nor anything of the record's dice");
  });
}

// ---- a hidden caster's save spell on a party creature (#1597, DEBT T332) ----
// The DC of a save is the caster's own spell save DC. The save of a party creature is sent with it, but not when the creature it is the DC of is one the party does not know of: two such casters, one the
// better, would be told apart by it. The DM casts Sacred Flame (a Dexterity save) from a creature in the dark that the party does not know of, at the party's wizard, who fails it whatever is rolled.
// Hidden world: a caster with Wisdom 16 (DC 13); plain world: one with Wisdom 8 (DC 9) in the same place and under the same name, or (dead, gone) nobody. The save is the same roll and the same failure in both,
// and only its DC differs. Without the `by` guard of `view-events.js` `save` the alive case fails on the save's `dc` (DEBT T333: the save step of `effects.js` names its caster in `by`).
for (const who of ["alive", "dead", "gone"]) {
  test(`a save a hidden caster makes a party creature roll (${who}): its DC is not sent, the same bytes whoever the caster is`, () => {
    const caster = (wis) => (w) => {
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost" });
      const g = byName(w, "Ghost");
      Object.assign(g, { spells: ["sacred-flame"], level: 5, castAbil: "wis", slots: {}, slotsMax: {}, abil: { ...g.abil, wis }, hp: 500, maxHp: 500 });
      if (who === "dead") Object.assign(g, { dead: true, hp: 0 });
      if (who === "gone") delete w.state.entities[g.id];
    };
    const res = twin({
      players: ["Pat"],
      setup(w) {
        const s = w.state;
        for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
        for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
        w.must({ type: "setting", key: "autoEngage", value: false });
        w.must({ type: "setting", key: "sight", value: "light" }); s.map.levels[0].light = "dark";      // not the rooms rule: in the dark the party makes out no creature far off (a DM-hidden creature that casts is shown)
        for (const [id, q, r] of [["wizard", -2, 0], ["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -8, 2]]) { w.must({ type: "place", actor: id, to: { q, r } }); Object.assign(s.entities[id], { owner: w.ids.Pat, ownerName: "Pat" }); }
        Object.assign(s.entities.wizard, { hp: 500, maxHp: 500, saveBonus: { dex: -100 } });
      },
      steps: [
        { by: "dm", act: { type: "startEncounter", center: { q: 1, r: 0 }, radius: 8 } },
        (w) => { const g = byName(w, "Ghost"); if (g && !g.dead) turnOf(w, g.id); },
        { by: "dm", allowError: true, act: (w) => ({ type: "cast", actor: byName(w, "Ghost")?.id ?? "nobody", spell: "sacred-flame", target: "wizard" }) },
      ],
    }, who === "alive" ? { hide: caster(16), plain: caster(8), at: 0 } : { hide: caster(16), plain: burn, at: 0 });
    const saves = (raw) => raw.flatMap((m) => m.events ?? []).filter((e) => e.type === "save" && e.id === "wizard");
    const dm = saves(res.hidden.raw.dm), pat = saves(res.hidden.raw.Pat);
    const g = byName(res.hidden.w, "Ghost");
    if (who !== "alive") { assert.ok(!g || g.dead, "the hidden case: nobody casts"); assert.equal(dm.length, 0, "no save was rolled"); return; }
    assert.ok(unknown(res.hidden.w.state, g), "the party does not know of the caster");
    assert.equal(dm.length, 1, "the save was rolled");
    assert.equal(typeof dm[0].dc, "number", "the DM is told its DC");
    assert.equal(pat.length, 1, "Pat is told of the save");
    assert.ok(!("dc" in pat[0]), "without the DC");
  });
}

// ---- the saves that name no source (#1602, DEBT T334): a hidden caster's no-cast save and a lasting zone's fissure save ----
// As the save of an ordinary spell above: the DC is the caster's own spell save DC, so the save of a party creature is sent without it when the creature it is the DC of is one the party does not know of.
// Befuddlement bars the wizard from casting and repeats its Intelligence save every 30 days (`engine/casting.js` `noCast`): that save named no one, so a hidden caster's DC went to Pat with it. The hidden world has
// a caster with Intelligence 20, the plain world one with Intelligence 8, in the same place and under the same name, or (dead, gone) nobody. The bar's save now names the caster (`fx.dcBy`, effects.js `noCast`).
// The bar is also a part on a lasting effect on the wizard, and the part's own `noCast.dc` (like every part's `dc`) was sent to Pat in the state (`patch.effects[0].parts[0].noCast.dc`, 15 against 9): `view-zones.js`
// `viewEffects` leaves a part's DCs out when the effect's caster is one the party does not know of (DEBT T342, #1603), so the case also compares every state and patch Pat is sent. The save event is covered in
// packages/rules/test/save-source.test.js.
for (const who of ["alive", "dead", "gone"]) {
  test(`a bar on casting a hidden caster laid on a party creature repeats its save (${who}): its DC is not sent, the same bytes whoever the caster is`, () => {
    const caster = (int) => (w) => {
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost" });
      const g = byName(w, "Ghost");
      Object.assign(g, { spells: ["befuddlement"], level: 17, castAbil: "int", slots: { 8: 1 }, slotsMax: { 8: 1 }, abil: { ...g.abil, int }, hp: 500, maxHp: 500 });
      if (who === "dead") Object.assign(g, { dead: true, hp: 0 });
      if (who === "gone") delete w.state.entities[g.id];
    };
    const res = twin({
      players: ["Pat"],
      setup(w) {
        const s = w.state;
        for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
        for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
        w.must({ type: "setting", key: "autoEngage", value: false });
        w.must({ type: "setting", key: "sight", value: "light" }); s.map.levels[0].light = "dark";
        for (const [id, q, r] of [["wizard", -2, 0], ["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -8, 2]]) { w.must({ type: "place", actor: id, to: { q, r } }); Object.assign(s.entities[id], { owner: w.ids.Pat, ownerName: "Pat" }); }
        Object.assign(s.entities.wizard, { hp: 500, maxHp: 500, saveBonus: { int: -100 } });
      },
      steps: [
        { by: "dm", act: { type: "startEncounter", center: { q: 1, r: 0 }, radius: 8 } },
        (w) => { const g = byName(w, "Ghost"); if (g && !g.dead) turnOf(w, g.id); },
        { by: "dm", allowError: true, act: (w) => ({ type: "cast", actor: byName(w, "Ghost")?.id ?? "nobody", spell: "befuddlement", target: "wizard", slot: 8 }) },
        { by: "dm", act: { type: "endEncounter" }, allowError: true },
        { by: "dm", act: { type: "advanceTime", minutes: 30 * 1440 } },
      ],
    }, who === "alive" ? { hide: caster(20), plain: caster(8), at: 0 } : { hide: caster(20), plain: burn, at: 0 });
    const bar = (raw) => raw.flatMap((m) => m.events ?? []).filter((e) => e.type === "save" && e.id === "wizard" && e.against === "Befuddlement");
    const dm = bar(res.hidden.raw.dm), pat = bar(res.hidden.raw.Pat);
    const g = byName(res.hidden.w, "Ghost");
    if (who !== "alive") { assert.ok(!g || g.dead, "the hidden case: nobody casts"); assert.equal(dm.length, 0, "no bar, no save"); return; }
    assert.ok(unknown(res.hidden.w.state, g), "the party does not know of the caster");
    assert.equal(dm.length >= 1, true, "the bar's save was rolled");
    assert.equal(typeof dm[0].dc, "number", "the DM is told its DC");
    assert.equal(pat.length, dm.length, "Pat is told of the save");
    assert.ok(!("dc" in pat[0]), "without the DC");
    assert.ok(!("by" in pat[0]), "or whose it is");
  });
}

// The cure save (DEBT T343 (5), #1603; `engine/rolls.js` `cureHolds`). A hidden caster's Contagion poisons the party's wizard; the party's cleric then casts Lesser Restoration on it, which must first beat the Contagion's
// Constitution save (`cureSave`), against the Contagion's own DC: the caster's. That save names the caster (`by`, from `savedBy`), so a player is not sent a hidden creature's DC with it. The hidden world has a caster
// with Intelligence 20, the plain world one with Intelligence 8, in the same place and under the same name, or (dead, gone) nobody. The wizard fails every Constitution save. Without `by` on the cure save the alive case
// fails on the save's `dc` (the part's `cdc` in the state is covered by DEBT T342's guard in `view-zones.js`).
for (const who of ["alive", "dead", "gone"]) {
  test(`the cure save of a hidden caster's Contagion on a party creature (${who}): its DC is not sent, the same bytes whoever the caster is`, () => {
    const caster = (int) => (w) => {
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -1, r: 0 }, name: "Ghost" });
      const g = byName(w, "Ghost");
      Object.assign(g, { spells: ["contagion"], level: 17, castAbil: "int", slots: { 5: 1 }, slotsMax: { 5: 1 }, abil: { ...g.abil, int }, hp: 500, maxHp: 500 });
      if (who === "dead") Object.assign(g, { dead: true, hp: 0 });
      if (who === "gone") delete w.state.entities[g.id];
    };
    const res = twin({
      players: ["Pat"],
      setup(w) {
        const s = w.state;
        for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
        for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
        w.must({ type: "setting", key: "autoEngage", value: false });
        w.must({ type: "setting", key: "sight", value: "light" }); s.map.levels[0].light = "dark";
        for (const [id, q, r] of [["wizard", -2, 0], ["cleric", -3, 0], ["fighter", -8, 0], ["rogue", -8, 1]]) { w.must({ type: "place", actor: id, to: { q, r } }); Object.assign(s.entities[id], { owner: w.ids.Pat, ownerName: "Pat" }); }
        Object.assign(s.entities.wizard, { hp: 500, maxHp: 500, saveBonus: { con: -100 } });
        Object.assign(s.entities.cleric, { spells: [...s.entities.cleric.spells, "lesser-restoration"], slots: { 2: 2 }, slotsMax: { 2: 2 } });
      },
      steps: [
        { by: "dm", act: { type: "startEncounter", center: { q: -2, r: 0 }, radius: 8 } },
        (w) => { const g = byName(w, "Ghost"); if (g && !g.dead) turnOf(w, g.id); },
        { by: "dm", allowError: true, act: (w) => ({ type: "cast", actor: byName(w, "Ghost")?.id ?? "nobody", spell: "contagion", target: "wizard", slot: 5, choice: "wis" }) },
        (w) => { if (byName(w, "Ghost") && !byName(w, "Ghost").dead) turnOf(w, "cleric"); },
        { by: "dm", allowError: true, act: (w) => (byName(w, "Ghost") && !byName(w, "Ghost").dead ? { type: "cast", actor: "cleric", spell: "lesser-restoration", target: "wizard", slot: 2, choice: "poisoned" } : { type: "endEncounter" }) },
      ],
    }, who === "alive" ? { hide: caster(20), plain: caster(8), at: 0 } : { hide: caster(20), plain: burn, at: 0 });
    const cure = (raw) => raw.flatMap((m) => m.events ?? []).filter((e) => e.type === "save" && e.id === "wizard" && e.against === "Contagion");
    const dm = cure(res.hidden.raw.dm), pat = cure(res.hidden.raw.Pat);
    const g = byName(res.hidden.w, "Ghost");
    if (who !== "alive") { assert.ok(!g || g.dead, "the hidden case: nobody casts"); assert.equal(dm.length, 0, "no Contagion, no save"); return; }
    assert.ok(unknown(res.hidden.w.state, g), "the party does not know of the caster");
    assert.ok(res.hidden.w.state.effects.some((fx) => fx.name === "Contagion"), "the hidden case happened: the Contagion is on the wizard");
    assert.ok(dm.length >= 1, "the cure save was rolled");
    assert.equal(typeof dm[dm.length - 1].dc, "number", "the DM is told its DC");
    assert.equal(pat.length, dm.length, "Pat is told of the save");
    for (const e of pat) assert.ok(!("dc" in e) && !("by" in e), "without the DC or whose it is");
  });
}

// A hidden caster's Earthquake opens a fissure under the party's fighter (`engine/casting.js`, the fissure save): the save is rolled against the spell's DC, which is the caster's own. Hidden world: a caster with
// Intelligence 20; plain world: one with Intelligence 8, in the same place and under the same name, or (dead, gone) nobody. The fighter fails the save whatever is rolled and falls in, in both worlds.
// Without `by` on the fissure save (DEBT T334) the alive case fails on the save's `dc`.
for (const who of ["alive", "dead", "gone"]) {
  test(`a fissure a hidden caster's Earthquake opens under a party creature (${who}): the save's DC is not sent, the same bytes whoever the caster is`, () => {
    const caster = (int) => (w) => {
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 0, r: -15 }, name: "Ghost" });
      const g = byName(w, "Ghost");
      Object.assign(g, { spells: ["earthquake"], level: 17, castAbil: "int", slots: { 8: 1 }, slotsMax: { 8: 1 }, abil: { ...g.abil, int }, hp: 900, maxHp: 900, saveBonus: { dex: 50, con: 50 } });
      if (who === "dead") Object.assign(g, { dead: true, hp: 0 });
      if (who === "gone") delete w.state.entities[g.id];
    };
    const res = twin({
      players: ["Pat"],
      setup(w) {
        const s = w.state;
        for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
        const tiles = {};      // a field the circle of the spell (20 cells) is whole on
        for (let q = -30; q <= 30; q++) for (let r = -30; r <= 30; r++) if (Math.abs(q + r) <= 30) tiles[`${q},${r}`] = { t: "grass" };
        const level = s.map.levels[0];
        s.map = { ...s.map, levels: [{ id: level.id, name: level.name, z: 0, tiles }], walls: [], objects: [], regions: [], starts: [] };
        delete s.map.entries; delete s.map.areas; delete s.map.seen;
        w.must({ type: "setting", key: "autoEngage", value: false });
        w.must({ type: "setting", key: "sight", value: "light" }); s.map.levels[0].light = "dark";
        for (const [id, q, r] of [["wizard", -2, 3], ["fighter", 5, 0], ["rogue", -8, 5], ["cleric", -8, 6]]) { w.must({ type: "place", actor: id, to: { q, r } }); Object.assign(s.entities[id], { owner: w.ids.Pat, ownerName: "Pat" }); }
        for (const id of ["wizard", "fighter", "rogue", "cleric"]) Object.assign(s.entities[id], { hp: 900, maxHp: 900, saveBonus: { dex: -100 } });
      },
      steps: [
        { by: "dm", act: { type: "startEncounter", center: { q: 0, r: -5 }, radius: 25 } },
        (w) => { const g = byName(w, "Ghost"); if (g && !g.dead) turnOf(w, g.id); },
        { by: "dm", allowError: true, act: (w) => ({ type: "cast", actor: byName(w, "Ghost")?.id ?? "nobody", spell: "earthquake", slot: 8, hex: { q: 0, r: 0 }, fissures: [{ from: { q: -20, r: 0 }, to: { q: 20, r: 0 } }] }) },
        { by: "dm", allowError: true, act: (w) => ({ type: "endTurn", actor: byName(w, "Ghost")?.id ?? "nobody" }) },
      ],
    }, who === "alive" ? { hide: caster(20), plain: caster(8), at: 0 } : { hide: caster(20), plain: burn, at: 0 });
    const fissure = (raw) => raw.flatMap((m) => m.events ?? []).filter((e) => e.type === "save" && e.id === "fighter" && e.against === "Earthquake");
    const dm = fissure(res.hidden.raw.dm), pat = fissure(res.hidden.raw.Pat);
    const g = byName(res.hidden.w, "Ghost");
    if (who !== "alive") { assert.ok(!g || g.dead, "the hidden case: nobody casts"); assert.equal(dm.length, 0, "no fissure, no save"); return; }
    assert.ok(unknown(res.hidden.w.state, g), "the party does not know of the caster");
    assert.equal(dm.length, 1, "the fissure's save was rolled");
    assert.equal(typeof dm[0].dc, "number", "the DM is told its DC");
    assert.equal(pat.length, 1, "Pat is told of the save");
    assert.ok(!("dc" in pat[0]), "without the DC");
  });
}

// ---- why a move is "Too far" (#1742, playtest PK1): the reason names only what players are sent ----
// A stone floor 6 hexes round 0,0, Pat's fighter at 0,0 on its turn in a fight. The refusal of a place a wall or a door puts out of reach says so, and how long the way round is; it is worked
// out on the players' map (world.js `knownMap`, `barredWay`), so it is the same whatever the players are not sent. Each twin fails if the reason is read on the map as it is.
const tooFarScene = (walls, vault) => (w) => {
  const s = w.state, tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: "stone" }]));
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  w.must({ type: "loadMap", map: newMap({ id: "hall", name: "Hall", starts: [{ q: -2, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }], walls: walls.map((x, i) => ({ id: `k${i}`, level: "ground", kind: "wall", a: x[0], b: x[1] })),
    regions: vault ? [{ id: "vault", name: "Vault", level: "ground", hexes: H.range({ q: 0, r: 0 }, 6).filter((h) => h.r >= 1).map(H.col), revealed: false }] : [] }) });
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -3, 0], ["cleric", -3, -1], ["wizard", -4, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 4, r: -5 }, name: "Foe" });
  w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 });
  turnOf(w, "fighter");
  for (const g of w.state.map.regions) g.revealed = false;      // the fight's start showed the room: it is one the party has not explored
  w.putIn();      // after that: a wall put in the room is then on ground the players are not sent
};
const tooFarSteps = (to, feet) => [
  (w) => { if (feet !== undefined) w.state.encounter.budget.move = feet; },
  { by: "Pat", act: { type: "move", actor: "fighter", to }, allowError: true },
  { by: "Pat", act: { type: "say", as: "fighter", text: "Hm." } },
  { by: "Pat", act: { type: "endTurn", actor: "fighter" } },
];
const errorsTo = (raw) => raw.filter((m) => m.type === "error" || m.error).map((m) => m.error ?? m.message ?? JSON.stringify(m));

// The 3 ft between 0,0 and 1,0 in a wall that crosses the whole floor: a secret door nobody has found in one world, a piece of wall in the other. Players are sent a wall in both, and told a wall is in the way.
test("too far (twin): a place behind a secret door nobody has found is refused in the same words as one behind a wall, and no door is named", () => {
  const GAP = [[1.25, -1.5], [1.25, 1.5]];
  const r = twin({ players: ["Pat", "Sam"], setup: tooFarScene([[[1.25, -100], [1.25, -1.5]], [[1.25, 1.5], [1.25, 100]]], false), steps: tooFarSteps({ q: 1, r: 0 }) }, {
    hide: (w) => { w.state.map.objects.push({ id: "sd", def: "secret-door", level: "ground", at: { q: 0, r: 0 }, seg: { a: GAP[0], b: GAP[1] }, state: "secret" }); },
    plain: (w) => { w.state.map.walls.push({ id: "mid", level: "ground", kind: "wall", a: GAP[0], b: GAP[1] }); },
  });
  assert.equal(r.hidden.w.state.map.objects.find((o) => o.id === "sd")?.state, "secret", "the hidden case happened: the door is there and nobody has found it");
  assert.deepEqual(r.hidden.w.state.entities.fighter.pos, { q: 0, r: 0, z: 0 }, "and the move was refused");
  const told = JSON.stringify(r.hidden.raw.Pat);
  assert.ok(told.includes("Too far. Brenna has 30 ft of movement left. A wall is in the way."), "Pat is told a wall is in the way");
  assert.ok(!/door/i.test(errorsTo(r.hidden.raw.Pat).join(" ")), "and of no door");
});

// A wall the players are sent stands between the fighter (15 ft left) and a place 10 ft off; the way round it that they are sent is 30 ft, by the north. South of the fighter's row is a room the party has
// not explored, through which the way is 20 ft in the plain world; in the hidden one a wall in that room closes it. The move is refused in both, and the way round is the 30 ft of the players' map in both.
test("too far (twin): the way round a wall is the one on the players' map, whether a room not explored holds a shorter way or a wall across it", () => {
  const r = twin({ players: ["Pat", "Sam"], setup: tooFarScene([[[1.25, -10], [1.25, 2.2]]], true), steps: tooFarSteps({ q: 2, r: 0 }, 15) }, {
    hide: (w) => { w.state.map.walls.push({ id: "hw", level: "ground", kind: "wall", a: [0, 3.5], b: [0, 100] }); },
    plain: () => {},
  });
  assert.ok(r.hidden.w.state.map.walls.some((x) => x.id === "hw") && !r.hidden.w.state.map.regions[0].revealed, "the hidden case happened: the room not explored holds a wall");
  for (const world of [r.plain, r.hidden]) assert.deepEqual(world.w.state.entities.fighter.pos, { q: 0, r: 0, z: 0 }, "the move was refused in both worlds");
  assert.ok(JSON.stringify(r.hidden.raw.Pat).includes("Too far. Brenna has 15 ft of movement left. A wall is in the way: the way round it is 30 ft."), "Pat is told the way round that the players' map shows");
  // What differs is real: the DM, asking the same, is told 20 ft in the plain world and 30 ft in the hidden one (packages/rules/test/movement-reason.test.js).
});

// ---- a door's name (#1749, playtest E1): the name a door was given is told to players only once the rooms on both sides of it are shown ----
// A map's maker names a door for the room behind it ("Great hall doors", "Vault door"), and a door is sent as soon as a cell on one side of it is. A hall with a locked door in its east wall; the room
// behind it is not revealed. In the hidden world the door is named for that room and the room has its name; in the plain one the door has no name and the room another. Pat's heroes try it, unlock it,
// lock it, pick it, and light it, without ever opening it. Every line and refusal about it names it "Wooden door" in both worlds. Fails if view-map.js sends the name, if view-events.js leaves it in
// a line, or if a refusal (engine/features.js `use`) says it.
const doorNameScene = (rule) => (w) => {
  const s = w.state, cells = H.range({ q: 0, r: 0 }, 6), tiles = Object.fromEntries(cells.map((h) => [H.col(h), { t: "stone" }]));
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  // The east wall of the hall: every side between a cell of column 0 and one of column 1, but the side the door stands on.
  const walls = cells.filter((h) => h.q === 0).flatMap((h) => [0, 1].filter((edge) => !(h.r === 0 && edge === 0)).map((edge) => gridOf({ grid: "hex" }).edgeSegment(h, edge))).map((seg, i) => ({ id: `e${i}`, level: "ground", kind: "wall", a: seg[0], b: seg[1] }));
  w.must({ type: "loadMap", map: newMap({ id: "hall", name: "Hall", starts: [{ q: -2, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }], walls,
    objects: [{ id: "dx", def: "door-wooden", level: "ground", at: { q: 0, r: 0 }, edge: 0, state: "locked", key: "Iron key" }],
    regions: [{ id: "east", name: "A room", level: "ground", hexes: cells.filter((h) => h.q >= 1).map(H.col), revealed: false }] }) });
  if (rule !== "rooms") w.must({ type: "setting", key: "sight", value: rule });
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["rogue", 0, 0], ["fighter", -4, 0], ["cleric", -1, 0], ["wizard", -2, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
  for (const id of ["rogue", "fighter", "cleric", "wizard"]) Object.assign(s.entities[id], { owner: w.ids.Pat, ownerName: "Pat" });
  for (const g of ["Iron key", "Thieves' Tools"]) if (!s.entities.rogue.gear.includes(g)) s.entities.rogue.gear.push(g);
  if (!s.entities.cleric.spells.includes("light")) s.entities.cleric.spells.push("light");
  w.putIn();
};
const doorNameSteps = [
  { by: "Pat", act: { type: "use", actor: "rogue", object: "dx", verb: "open" } },          // refused: it is locked
  { by: "Pat", act: { type: "use", actor: "fighter", object: "dx", verb: "force" } },       // refused: too far from it
  { by: "Pat", act: { type: "use", actor: "rogue", object: "dx", verb: "unlock" } },        // with the key: a line about the door
  { by: "Pat", act: { type: "use", actor: "rogue", object: "dx", verb: "lock" } },
  { by: "Pat", act: { type: "use", actor: "rogue", object: "dx", verb: "pick" } },          // a check that says what it was made at
  { by: "Pat", act: { type: "use", actor: "rogue", object: "dx", verb: "lock" } },          // locked again if the pick worked, refused if not
  { by: "Pat", act: { type: "cast", actor: "cleric", spell: "light", object: "dx" } },      // "the wooden door sheds light"
  { by: "Pat", act: { type: "say", as: "rogue", text: "Locked." } },
];
for (const rule of ["rooms", "los"]) {
  test(`a door's name (twin, ${rule}): a door named for the room behind it, that room not revealed, is sent and told as a door with no name is`, () => {
    const r = twin({ players: ["Pat", "Sam"], setup: doorNameScene(rule), steps: doorNameSteps }, {
      hide: (w) => { w.state.map.objects.find((o) => o.id === "dx").name = "Treasury door"; w.state.map.regions[0].name = "The treasury"; },
      plain: () => {},
    });
    const hs = r.hidden.w.state, door = hs.map.objects.find((o) => o.id === "dx");
    assert.ok(door.name === "Treasury door" && !hs.map.regions[0].revealed && door.state !== "open", "the hidden case happened: the door has its name and the room behind it is still not revealed");
    const pat = JSON.stringify(r.hidden.raw.Pat), dm = JSON.stringify(r.hidden.raw.dm);
    assert.ok(r.hidden.raw.Pat.findLast((m) => m.state)?.state.map.objects.some((o) => o.id === "dx" && o.name === undefined), "Pat is sent the door, with no name");
    assert.ok(!/treasur/i.test(pat) && !/treasur/i.test(JSON.stringify(r.hidden.raw.Sam)), "and no player is sent the word, in a view, a line, the record or a refusal");
    for (const said of ["The wooden door is locked.", "is too far from the wooden door.", "Wooden door", "the wooden door sheds light"]) assert.ok(pat.includes(said), `Pat is told "${said}"`);
    assert.ok(pat.includes("\"what\":\"Pick the lock: Wooden door\""), "the check says what it was made at by the name players are told");
    assert.ok(dm.includes("Treasury door") && dm.includes("\"what\":\"Pick the lock: Treasury door\""), "the DM's lines keep the name the door was given");
  });
}

// ---- initiative with every foe unshown (#1749, playtest E1): the foes are in the order, and the players are not told who ----
// The DM calls for initiative with the party in a hall and the only foe on a ledge the party has not been shown. By the rules it rolls Initiative with everyone else, so it is in the order (engine/resolve.js
// `startEncounter`); the fight used to start with the heroes alone. The worlds differ in who it is: an Ogre called the Warden, or a goblin called the rat-catcher, at another cell of the ledge (both made to
// roll Initiative alike, as the legendary twin above does: the place of "someone" in the order is the one thing a roll would tell). Two rounds go by; on its turns the DM walks it a step on the ledge.
// Players are sent the fight, the heroes' order and "someone" acting, the same bytes in both. Fails if the call shows the place or the creature instead (tried: revealing the ledge at the call).
test("initiative with every foe unshown (twin): the foe on ground not shown is in the order, and players are sent the same whoever it is", () => {
  const LEDGE = H.range({ q: 0, r: 0 }, 7).filter((h) => h.q >= 4).map(H.col);
  const putIn = (monster, at, name) => (w) => {
    w.must({ type: "spawn", monster, at, name });
    const e = byName(w, name);
    e.abil = { ...e.abil, dex: 12 }; e.initBonus = 1;
  };
  const foeOf = (w) => Object.values(w.state.entities).find((e) => e.side !== "party");
  const r = twin({
    setup(w) {
      const s = w.state, tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 7).map((h) => [H.col(h), { t: "stone" }]));
      for (const [n, id] of [["Pat", "fighter"], ["Sam", "cleric"]]) s.entities[id].owner = w.ids[n];
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      w.must({ type: "loadMap", map: newMap({ id: "hall", name: "Hall", starts: [{ q: -3, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }],
        regions: [{ id: "ledge", name: "The altar ledge", level: "ground", hexes: LEDGE, revealed: false }] }) });
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", -2, 0], ["cleric", -3, 0], ["rogue", -2, 1], ["wizard", -3, 1]]) w.must({ type: "place", actor: id, to: { q, r } });
      w.putIn();
    },
    steps: [
      { by: "dm", act: { type: "startEncounter", center: { q: 1, r: 0 }, radius: 8 } },
      (w) => {
        for (let i = 0; i < 10; i++) {
          const id = current(w.state), e = w.state.entities[id];
          if (e.side !== "party") w.must({ type: "move", actor: id, to: { q: e.pos.q, r: e.pos.r + (i < 5 ? 1 : -1) } });      // a step on the ledge, where nobody sees it
          w.must({ type: "endTurn", actor: id });
        }
      },
      { by: "Pat", act: { type: "say", as: "fighter", text: "Who is there?" } },
      { by: "Pat", send: { t: "history", limit: 200 } },
    ],
  }, { hide: putIn("ogre", { q: 5, r: 0 }, "The Warden"), plain: putIn("goblin-warrior", { q: 6, r: -2 }, "The rat-catcher") });
  for (const world of [r.plain, r.hidden]) {
    const s = world.w.state, foe = foeOf(world.w);
    assert.ok(s.encounter && s.encounter.round >= 2, "the fight was not won at the first turn's end: it is still on, two rounds in");
    assert.ok(s.encounter.order.some((o) => o.id === foe.id), "the hidden case happened: the foe on the ledge is in the initiative order");
    assert.equal(s.map.regions[0].revealed, false, "and the ledge is still not shown");
    assert.ok(JSON.stringify(world.raw.dm).includes("Every foe of this fight stands where the party has not been shown."), "the DM is told");
  }
  assert.notEqual(foeOf(r.hidden.w).name, foeOf(r.plain.w).name);
  for (const n of ["Pat", "Sam"]) {
    const raw = JSON.stringify(r.hidden.raw[n]);
    assert.ok(raw.includes('"someone":true'), `${n} is told that someone they cannot see acts`);
    for (const bad of ["Warden", "Ogre", "ogre", "altar ledge", "where the party has not been shown"]) assert.ok(!raw.includes(bad), `${n} was sent "${bad}"`);
    assert.ok(!r.hidden.raw[n].some((m) => (m.state ?? m.patch)?.entities?.[foeOf(r.hidden.w).id]), `${n} is sent no record of it`);
  }
});

// ---- following: why a follower is left behind (#1766) ----
// A wall keeps the rogue back, so it is told it was too far to keep up. A trap nobody has found, on the way between the rogue and the one in front, must change nothing of that: not the
// words, and not a `hazard` naming it ("the way is perilous" is for a hazard the party knows of). `peril` (world.js) leaves a hidden trap out, and `hazardName` names a known one only to
// players who are told of its object.
const keepUpRow = (w, trap) => {
  const tiles = {};
  for (let q = -12; q <= 12; q++) tiles[`${q},0`] = { t: "stone" };
  w.must({ type: "loadMap", map: newMap({ id: "row", name: "Row", starts: [{ q: -12, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }],
    walls: [{ id: "w", level: "ground", a: [1.25, -100], b: [1.25, 100], kind: "wall" }], objects: trap ? [trap] : [] }) });
  w.must({ type: "setting", key: "autoEngage", value: false });
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (id !== "fighter" && id !== "rogue") delete s.entities[id];
  Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", pos: { q: 2, r: 0, z: 0 } });
  s.entities.rogue.pos = { q: -1, r: 0, z: 0 };
  w.must({ type: "follow", actor: "rogue", leader: "fighter" });
};
for (const state of ["hidden"]) test(`following: a follower left behind is sent the same words with and without a ${state} trap on the way back to its leader`, () => {
  const { plain, hidden } = twin({
    players: ["Pat"],
    setup: (w) => keepUpRow(w, null),
    steps: [{ by: "Pat", act: { type: "move", actor: "fighter", to: { q: 5, r: 0 } } }],
  }, { hide: (w) => { w.state.map.objects.push({ id: "ghostplate", def: "pit-trap", level: "ground", at: { q: 0, r: 0 }, state }); }, plain: () => {} });
  for (const world of [plain, hidden]) assert.equal(world.w.state.entities.rogue.follow, undefined, "it was left behind");
  assert.equal(hidden.w.state.map.objects[0].state, state, "nobody found the trap, so the two worlds must look the same");
  assert.ok(JSON.stringify(hidden.raw.Pat).includes("too far to keep up"), "and the words are the too-far ones");
  assert.ok(!JSON.stringify(hidden.raw.Pat).includes("hazard"), "no hazard is named");
});

// ---- How far a faller falls, asked of Feather Fall (#1910) ----
// Pat's fighter walks into a sprung pit; Sam's wizard, who sees it, is asked whether to cast Feather Fall. The room at the bottom is a region the players are not sent, and it lies 30 feet down in one world and
// 50 in the other: the question must not say how far (it says "falling", as before), nor anything else that depends on the depth, to either player, nor the table's wait to Pat.
const pitDepth = (depth) => (w) => {
  const m = w.state.map;
  m.levels.find((l) => l.id === "cellar").z = -depth;
  m.objects.find((o) => o.id === "pit").fall = depth;
};
test("feather fall: the question about a fall into a room the players are not sent does not say how far (#1910)", () => {
  const r = twin({
    seed: 7,
    setup(w) {
      for (const [n, id] of [["Pat", "fighter"], ["Sam", "wizard"]]) w.state.entities[id].owner = w.ids[n];
      const tiles = (z) => Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: "stone" }]));
      w.must({ type: "loadMap", map: newMap({ id: "p", name: "Pits", starts: [{ q: -4, r: 0 }],
        levels: [{ id: "ground", name: "Ground", z: 0, tiles: tiles() }, { id: "cellar", name: "Cellar", z: -30, tiles: tiles() }],
        regions: [{ id: "below", name: "Below", level: "cellar", hexes: Object.keys(tiles()), revealed: false }],
        objects: [{ id: "pit", def: "pit-trap", level: "ground", at: { q: 1, r: 0 }, state: "found", fall: 30 }] }) });
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const id of Object.keys(w.state.entities)) if (w.state.entities[id].side === "foe") delete w.state.entities[id];
      w.must({ type: "place", actor: "fighter", to: { q: -2, r: 0 } });
      w.must({ type: "place", actor: "wizard", to: { q: -3, r: 0 } });
      const c = w.state.entities.wizard;
      Object.assign(c, { slots: { 1: 4 }, slotsMax: { 1: 4 } });
      if (!c.spells.includes("feather-fall")) c.spells.push("feather-fall");
      c.reactions = { "feather-fall": "ask" };
    },
    steps: [
      { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 1, r: 0 } } },
      { by: "Sam", send: { t: "sync" } },
      { by: "Pat", send: { t: "sync" } },
    ],
  }, { hide: pitDepth(50), plain: pitDepth(30) });
  const pending = r.hidden.w.state.pending;
  assert.ok(pending && pending.ask.trigger === "fall", "the question waits in the hidden world");
  assert.equal(pending.ask.feet, undefined, "and it was asked without the feet");
  assert.ok(!JSON.stringify(r.hidden.raw.Sam).includes("\"feet\""), "Sam is sent no feet");
  assert.ok(JSON.stringify(r.hidden.raw.Sam).includes("\"trigger\":\"fall\""), "but the question itself");
});

// ---- hands (docs/specs/hands.md, stage R10a, #1987): what a creature the party does not know of holds, and that it drew or stowed a weapon ----
// The hidden thing is a character built from a sheet, on the foe's side, that the party does not know of. The DM draws and stows its weapons (outside a fight, free) and a player names it in a `wield` of their own, which is refused in
// the words any creature that is not there gets. In the other world the creature is not there. Each state of it: alive, dead (the DM's `free` still changes what it holds), gone (taken off the map after).
const SHARP = { name: "Vex", class: "rogue", level: 3, subclass: "thief", abilities: { str: 10, dex: 16, con: 12, int: 10, wis: 12, cha: 10 }, skills: ["stealth", "acrobatics", "perception", "sleight-of-hand"], expertise: ["stealth", "acrobatics"], weapons: ["shortsword", "shortbow"] };
const handsTwin = (kind) => {
  const ghost = (w) => w.state.entities.ghost;
  const r = twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r2] of [["fighter", 0, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r: r2 } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
      w.putIn();
    },
    steps: [
      (w) => {
        const g = ghost(w);
        if (!g) return;
        assert.deepEqual(g.hands, ["shortsword"], "it holds its first weapon");
        w.must({ type: "wield", actor: "ghost", stow: "shortsword" });
        w.must({ type: "wield", actor: "ghost", draw: "shortbow" });
        assert.deepEqual(g.hands, ["shortbow"], "the DM changed what it holds, and the hidden case happened");
      },
      { by: "Pat", act: { type: "wield", actor: "ghost", draw: "shortsword" } },                   // refused in the words of a creature that is not there, in both worlds
      { by: "Pat", act: { type: "wield", actor: "fighter", stow: "longsword" } },                  // a player's own, seen by all
      (w) => {
        const g = ghost(w);
        if (!g) return;
        if (kind === "dead") { Object.assign(g, { hp: 0, dead: true }); w.must({ type: "wield", actor: "ghost", draw: "shortsword", free: true }); assert.deepEqual(g.hands, ["shortbow", "shortsword"]); }
        if (kind === "gone") { w.must({ type: "wield", actor: "ghost", draw: "shortsword" }); delete w.state.entities.ghost; }
      },
      { by: "Pat", send: { type: "sync" } },
    ],
  }, {
    hide: (w) => {
      const e = makeEntity(derive(SHARP).record, { id: "ghost", kind: "pc", side: "foe", pos: { q: 5, r: 0, z: 0 } });
      w.state.entities.ghost = Object.assign(e, { sheet: structuredClone(SHARP), hidden: true });
    },
    plain: () => {},
  });
  if (kind === "gone") assert.equal(r.hidden.w.state.entities.ghost, undefined, "and it is gone at the end");
};
test("hands: a creature the party does not know of that draws and stows weapons changes nothing a player is sent (alive)", () => { handsTwin("alive"); });
test("hands: a dead one the DM still changes the hands of changes nothing a player is sent", () => { handsTwin("dead"); });
test("hands: one that drew a weapon and was then taken off the map changes nothing a player is sent", () => { handsTwin("gone"); });

// ---- hands, R10e (docs/specs/hands.md, Decision 5, #2006): a creature the party does not know of falls Unconscious and drops what it holds ----
// The same hidden character as above. The DM's tools put it at 0 Hit Points (it drops its shortbow where it stands: `loose`), a player names it in a `wield` to pick the weapon up (refused in the words of a creature that is not
// there), the DM drops its weapon by hand and picks it up again, and, in the last state, takes it off the map with a weapon lying (a card for the DM alone). Each state of it: alive (and woken), dead, gone. The party's own fighter
// falls too in both worlds, so what is told of a creature they know goes on being told: the players are sent the same bytes in both worlds, message for message.
const handsFallTwin = (kind) => {
  const ghost = (w) => w.state.entities.ghost;
  let happened = false;
  const r = twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r2] of [["fighter", 0, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r: r2 } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
      w.putIn();
    },
    steps: [
      (w) => {
        const g = ghost(w);
        if (!g) return;
        w.must({ type: "wield", actor: "ghost", stow: "shortsword" });
        w.must({ type: "wield", actor: "ghost", draw: "shortbow" });
        w.must({ type: "setHp", actor: "ghost", hp: 0 });
        assert.deepEqual(g.hands, [], "it fell and dropped what it held");
        assert.deepEqual(g.loose.map((l) => l.key), ["shortbow"], "and the hidden case happened: its bow lies where it fell");
        happened = true;
      },
      { by: "Pat", act: { type: "wield", actor: "ghost", draw: "shortbow" } },                     // refused in the words of a creature that is not there, in both worlds
      { by: "Pat", act: { type: "wield", actor: "ghost", drop: "shortbow" } },
      { by: "Pat", send: { type: "sync" } },
      (w) => {                                                                                     // the party's own, which they see in full, falls in both worlds
        w.must({ type: "setHp", actor: "fighter", hp: 0 });
        assert.deepEqual(w.state.entities.fighter.loose.map((l) => l.key), ["longsword"]);
      },
      (w) => {
        const g = ghost(w);
        if (!g) return;
        if (kind === "alive") {
          w.must({ type: "setHp", actor: "ghost", hp: 4 });
          w.must({ type: "wield", actor: "ghost", draw: "shortbow", free: true });
          assert.deepEqual(g.hands, ["shortbow"]);
          assert.equal(g.loose, undefined);
          w.must({ type: "wield", actor: "ghost", drop: "shortbow" });
          assert.deepEqual(g.loose.map((l) => l.key), ["shortbow"], "the DM dropped it again");
        }
        if (kind === "dead") Object.assign(g, { hp: 0, dead: true });
        if (kind === "gone") { w.must({ type: "remove", actor: "ghost" }); assert.ok(w.state.entities.ghost === undefined); }
      },
      { by: "Pat", send: { type: "sync" } },
    ],
  }, {
    hide: (w) => {
      const e = makeEntity(derive(SHARP).record, { id: "ghost", kind: "pc", side: "foe", pos: { q: 5, r: 0, z: 0 } });
      w.state.entities.ghost = Object.assign(e, { sheet: structuredClone(SHARP), hidden: true });
    },
    plain: () => {},
  });
  assert.ok(happened, "the hidden fall happened in the hidden world");
  if (kind === "gone") assert.equal(r.hidden.w.state.entities.ghost, undefined, "and it is gone at the end");
  else assert.deepEqual(r.hidden.w.state.entities.ghost.loose.map((l) => l.key), ["shortbow"], "its weapon lies on the ground at the end");
};
test("hands: a creature the party does not know of that falls Unconscious and drops its weapon changes nothing a player is sent (alive)", () => { handsFallTwin("alive"); });
test("hands: one that fell and is dead changes nothing a player is sent", () => { handsFallTwin("dead"); });
test("hands: one that fell and was taken off the map with its weapon lying changes nothing a player is sent", () => { handsFallTwin("gone"); });

// ---- KT50 (#2053): the DM's Undo of a step the players were sent nothing of ----
// A player is told of an Undo only if they were sent events of the step it takes back. Here a creature the party does not know of is moved by the DM and the move undone (and done again, and undone): the
// players are sent the same bytes as where there is no creature and no step. The control, in both worlds: the undone move of a hero is told to them.
const undoneUnseen = (kind) => {
  let happened = false;
  const r = twin({
    setup(w) { w.state.entities.fighter.owner = w.ids.Pat; w.state.entities.cleric.owner = w.ids.Sam; w.must({ type: "setting", key: "autoEngage", value: false }); },
    steps: [
      { by: "dm", act: (w) => ({ type: "move", actor: "fighter", to: { q: w.state.entities.fighter.pos.q + 1, r: w.state.entities.fighter.pos.r } }) },
      { by: "dm", send: { t: "undo" } },
      (w) => {
        const g = byName(w, "Ghost");
        if (!g) return;
        const was = w.raw.dm.length;
        if (kind === "dead") w.must({ type: "harm", actor: g.id, amount: 500 });
        else w.must({ type: "move", actor: g.id, to: { q: g.pos.q + 1, r: g.pos.r } });
        for (const t of ["undo", "redo", "undo"]) w.say("dm", { t });
        happened = w.raw.dm.slice(was).flatMap((m) => m.events ?? []).some((e) => e.type === "undone");
      },
    ],
  }, { hide: (w) => w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 9, r: -6 }, name: "Ghost", hidden: true }), plain: (w) => burn(w, { q: 9, r: -6 }) });
  assert.ok(happened, "the DM took the hidden creature's step back");
  for (const who of ["Pat", "Sam"]) {
    const told = r.hidden.raw[who].flatMap((m) => m.events ?? []).filter((e) => e.type === "undone");
    assert.equal(told.length, 1, `${who} is told of the hero's step and of no other`);
    assert.match(told[0].label, /moved$/);
  }
};
test("undo (twin): the DM's move of a creature the party does not know of, undone, is sent to the players the same as no creature there", () => { undoneUnseen("alive"); });
test("undo (twin): the DM's damage to a creature the party does not know of, undone, is sent to the players the same as no creature there", () => { undoneUnseen("dead"); });

// ---- shops (#2122, docs/specs/shops.md, Decision 3): a special the DM keeps hidden pays nobody, and putting one there tells nobody ----
const stallTwin = (steps) => twin({
  players: ["Pat"],
  setup(w) {
    const s = w.state, f = s.entities.fighter;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    s.map.areas = [{ id: "stall", name: "Stall", level: s.map.levels[0].id, hexes: [H.key(f.pos)] }];
    Object.assign(f, { owner: w.ids.Pat, ownerName: "Pat", gear: ["Silver Idol"] });
    w.must({ type: "openShop", kind: "store", name: "Stall", at: { area: "stall" } });
    w.must({ type: "showShop", shop: w.state.shops[0].id, to: "all" });
  },
  steps,
}, {
  hide: (w) => w.must({ type: "shopEdit", shop: w.state.shops[0].id, add: [{ id: "idol", name: "Silver Idol", price: "200 GP", kind: "valuable", hidden: true }] }),
  plain: (w) => w.must({ type: "shopEdit", shop: w.state.shops[0].id, set: { notes: "nothing there" } }),
});

test("shops (twin): a player selling a thing that only a hidden special names is sent the same as with no such special", () => {
  const said = [];
  stallTwin([(w) => { said.push(w.act("Pat", { type: "sell", actor: "fighter", shop: "sh1", item: "Silver Idol" })); }]);
  assert.equal(said.length, 2);
  for (const e of said) assert.match(String(e), /makes no offer/);
});

test("shops (twin): adding, changing and removing a hidden special sends a player what a change to the DM's notes does", () => {
  stallTwin([
    (w) => w.must(w.variant === "hidden" ? { type: "shopEdit", shop: w.state.shops[0].id, override: { idol: { price: "300 GP" } } } : { type: "shopEdit", shop: w.state.shops[0].id, set: { notes: "still nothing" } }),
    (w) => w.must(w.variant === "hidden" ? { type: "shopEdit", shop: w.state.shops[0].id, remove: ["idol"] } : { type: "shopEdit", shop: w.state.shops[0].id, set: { notes: null } }),
  ]);
});

// ---- the wait after a failed haggle (#2435) ----
const waitScenario = {
  setup(w) {
    const s = w.state;
    s.entities.fighter.owner = w.ids.Pat; s.entities.rogue.owner = w.ids.Sam;
    w.must({ type: "market", add: market(true) });
    w.must({ type: "openShop", kind: "store", market: "port-goods", template: "outfitter", name: "Outfitter" });
    w.must({ type: "showShop", shop: w.state.shops[0].id, to: "all" });
  },
  steps: [{ by: "dm", act: { type: "give", actor: "fighter", coins: { gp: 5 } } }],
};
const waiting = (...keys) => ({
  hide: (w) => { w.state.shops[0].waits = Object.fromEntries(keys.map((k) => [k, w.state.clock + 1440])); },
  plain: (w) => { w.state.shops[0].waits = {}; },
});
test("shops (twin): a haggle wait over a hidden line, or of a character no player plays, is in nothing a player is sent", () => {
  const { hidden } = twin(waitScenario, waiting("fighter:canary-orb", "rogue:canary-orb", "cleric:rope"));
  assert.equal(Object.keys(hidden.w.state.shops[0].waits).length, 3, "the waits are held");
});
test("shops (twin): a player's haggle wait is sent to that player and changes nothing another is sent", () => {
  const { diffs, hidden } = twinRun(waitScenario, waiting("rogue:rope"));
  assert.deepEqual(diffs.map((d) => d.who), ["Sam"], describe(diffs));
  assert.ok(JSON.stringify(hidden.raw.Sam).includes("mustWait"), "and it is the wait");
  assert.ok(!JSON.stringify(hidden.raw.Pat).includes("mustWait"));
});

// ---- AC3 (#2131): the casting AI's buffs and conditions (docs/specs/ai-casting.md, Decision 8 as amended) ----
// A creature the party does not know of, in the fight and nearer than the foe the party sees, changes nothing of what a caster chooses: a hero the AI plays (it would hold the hidden Humanoid) and a
// Cultist Fanatic the party sees (it would hold the hidden mage, worth more to it than any hero, or with a hidden knight at its side think a hold worth more). Players are sent the same bytes as at the table with nobody there.
const lastingTwin = (who, kind) => {
  const sent = [];
  const caster = (w) => (who === "cleric" ? "cleric" : byName(w, "Fanatic").id);
  // Put in by hand, in the fight and last in its order (neither a die nor an event tells of it), on a cell nobody has explored: the DM's `hidden` flag would keep it from the brain by itself.
  const ghost = (w) => {
    const tpl = { cleric: "bandit", fanatic: "archmage" }[who] ?? "knight", g = makeEntity(CONTENT.monsters[tpl], { id: "ghost", tpl, name: "Ghost", pos: { q: 2, r: 1, z: 0 } });
    if (who === "fanatic") Object.assign(g, { side: "keep", feats: [] });      // its attacks alone: a Counterspell of its own would show it
    if (kind === "dead") Object.assign(g, { hp: 0, dead: true });
    w.state.entities.ghost = g;
    w.state.encounter.order.push({ id: "ghost", init: -9, dex: 0 });
    assert.ok(unknown(w.state, g), "the party does not know of it");
  };
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      s.map.walls = []; s.map.objects = [];
      s.map.regions.push({ id: "nook", name: "Nook", level: s.map.levels[0].id, hexes: ["2,1"], revealed: false });
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["cleric", 0, 2], ["fighter", -1, 2], ["rogue", -1, 3], ["wizard", -2, 3]]) { w.must({ type: "place", actor: id, to: { q, r } }); s.entities[id].owner = w.ids.Pat; }
      Object.assign(s.entities.cleric, { spells: ["sacred-flame", "hold-person"], slots: { 1: 2, 2: 2 } });
      w.must({ type: "spawn", monster: who === "cleric" ? "bandit" : "cultist-fanatic", at: { q: 5, r: 2 }, name: who === "cleric" ? "Bandit" : "Fanatic" });
      if (who !== "cleric") for (const id of ["cleric", "fighter", "rogue", "wizard"]) for (const x of s.entities[id].attacks) x.damage = who === "fanatic" ? "8d8+5" : "6d8+2";
      w.must({ type: "startEncounter", center: { q: 1, r: 2 }, radius: 10 });
      for (let i = 0; i < 12 && current(s) !== caster(w); i++) w.must({ type: "endTurn", actor: current(s) });
    },
    steps: [
      (w) => {
        const g = byName(w, "Ghost"), a = aiStep(w.state, caster(w));
        sent.push(a);
        // With the ally it alone knows of, holding a hero would be worth the use; without it, it is not.
        if (who === "fanatic's ally") assert.notEqual(a.type, "cast", JSON.stringify(a));
        else assert.equal(a.spell, "hold-person", JSON.stringify(a));
        assert.ok(!g || a.target !== g.id);
        w.must(a);
      },
    ],
  }, { hide: ghost, plain: () => {} });
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], sent[1], "the same choice in both worlds");
};
for (const who of ["cleric", "fanatic", "fanatic's ally"]) for (const kind of ["alive", "dead"]) {
  test(`lasting spells (twin): a creature the party does not know of (${kind}) changes no choice of the caster the AI plays (${who}), and players are sent the same`, () => { lastingTwin(who, kind); });
}

// ---- spells on the sheet (#2126): the window a rest opens, a change in it, a swap at a level and the DM's correction, of a character the party does not know of ----
// Both worlds have the hidden character (added and hidden before the players are compared on anything). In one its window opens and it is used, its spells are corrected and it gains a level with a
// swap; in the other it has no window and nothing is done to it. The control, in both worlds: the cleric's own change of spells is told to both players.
const unseenSpells = (kind) => {
  let happened = 0;
  const bard = (level, spells) => ({ name: "Ghost", class: "bard", level, abilities: { str: 8, dex: 14, con: 12, int: 10, wis: 12, cha: 16 }, skills: ["arcana", "history", "insight"], ...(level > 1 ? { expertise: ["arcana", "history"] } : {}), spells });
  const cleric = (spells) => ({ ...structuredClone(PREGEN_SHEETS.cleric), name: "Ghost", spells });
  const r = twin({
    setup(w) {
      w.state.entities.cleric.owner = w.ids.Sam;
      w.must({ type: "setting", key: "autoEngage", value: false });
      w.must({ type: "setSheet", sheet: cleric(["light", "bless"]) });
      Object.assign(byName(w, "Ghost"), { side: "foe", hidden: true });          // (`reveal` hides no party member: one built from a sheet that is the DM's own and unseen)
    },
    steps: [
      { by: "dm", act: (w) => ({ type: "rest", ids: ["fighter", "rogue", "cleric", "wizard", byName(w, "Ghost").id] }) },
      (w) => {
        const g = () => byName(w, "Ghost");
        assert.deepEqual(g().respell, { after: "long", used: {} });
        if (w.variant !== "hidden") { delete g().respell; return; }
        const was = w.raw.dm.length;
        if (kind === "dead") w.must({ type: "harm", actor: g().id, amount: 500 });
        else {
          w.must({ type: "respell", actor: g().id, sheet: { ...g().sheet, spells: ["light", "bane"] } });
          w.must({ type: "respell", actor: g().id, done: true });
        }
        w.must({ type: "setSheet", actor: g().id, sheet: bard(1, ["light", "mending", "bane"]) });
        if (kind !== "dead") w.must({ type: "levelUp", actor: g().id, sheet: bard(2, ["light", "message", "bane"]) });
        happened = w.raw.dm.slice(was).flatMap((m) => m.events ?? []).filter((e) => e.type === "respell" || e.type === "corrected").length;
      },
      { by: "Sam", act: (w) => ({ type: "respell", actor: "cleric", sheet: { ...w.state.entities.cleric.sheet, spells: ["sacred-flame", "bane", "healing-word", "shield-of-faith"] } }) },
      { by: "Pat", act: (w) => ({ type: "respell", actor: byName(w, "Ghost").id, done: true }) },       // refused as an id that is nothing, window or none
      { by: "dm", act: (w) => ({ type: "shortRest", ids: ["cleric", "wizard", byName(w, "Ghost").id] }) },
    ],
  }, {});
  assert.equal(happened, kind === "dead" ? 1 : 4, "the DM was told of the hidden character's changes");
  for (const who of ["Pat", "Sam"]) {
    const told = r.hidden.raw[who].flatMap((m) => m.events ?? []).filter((e) => e.type === "respell" || e.type === "corrected");
    assert.deepEqual([...new Set(told.map((e) => e.id))], ["cleric"], `${who} is told of the cleric's change and of no other`);
  }
};
test("spells (twin): the window, changes and correction of a character the party does not know of are sent to the players the same as none", () => { unseenSpells("alive"); });
test("spells (twin): the same of one that died after the rest", () => { unseenSpells("dead"); });

// ---- the one question at a roll (docs/specs/prompts.md, "What each viewer is sent", point 3; stage P1, #2314) ----
// Whether a question is asked must not hang on anything hidden. Pat's fighter has Indomitable, a player's creature, so its failed save asks Pat. In the hidden world a
// fighter the party does not know of (it stands unseen in both) fails the same called save with Indomitable and a Bardic die (given by a bard the party does not know of either): set to `ask` it is the
// DM's creature, so nothing waits and the DM alone is told; left at the DM's defaults nothing is asked either. Pat is asked once in both worlds, about the fighter's own roll, and
// every player is sent the same bytes. (A dead creature refuses a called save for everyone named, so there is no dead or gone case of a roll.)
const unseenRoller = (how) => {
  let noted = 0, asked = 0;
  const sheet = (name, level) => ({ name, class: "fighter", level, subclass: "champion", abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 8, cha: 8 }, skills: ["athletics", "perception"],
    choices: { "fighting-style": "defense", "additional-fighting-style": "archery" }, armour: "chain-mail", weapons: ["longsword", "longbow"] });
  const bard = { name: "Whisper", class: "bard", level: 8, subclass: "lore", abilities: { str: 10, dex: 14, con: 12, int: 10, wis: 10, cha: 18 },
    skills: ["performance", "persuasion", "insight", "history", "arcana", "deception"], expertise: ["performance", "persuasion"], weapons: ["dagger"], spells: ["vicious-mockery"] };
  twin({
    setup(w) {
      w.state.entities.fighter.owner = w.ids.Pat;
      w.must({ type: "setting", key: "autoEngage", value: false });
      w.must({ type: "setSheet", actor: "fighter", sheet: sheet(w.state.entities.fighter.name, 9) });
      assert.ok(w.state.entities.fighter.feats.some((f) => f.reroll), "Pat's fighter has Indomitable");
      // Both worlds hold the two unseen creatures (a sheet's arrival is told to the table, so they are made before anyone looks, as the unseen caster above is); what differs is the unseen roll and its choices.
      w.must({ type: "setSheet", sheet: sheet("Ghost", 9) });
      w.must({ type: "setSheet", sheet: bard });
      for (const n of ["Ghost", "Whisper"]) Object.assign(byName(w, n), { side: "foe", hidden: true });
    },
    steps: [
      { by: "dm", act: (w) => ({ type: "save", who: ["fighter", ...(w.variant === "hidden" ? [byName(w, "Ghost").id] : [])], ability: "wis", dc: 30 }) },
      (w) => { assert.equal(w.state.pending?.ask.reactor, "fighter"); assert.equal(w.state.pending.ask.trigger, "reroll"); assert.deepEqual(w.state.pending.ask.options.map((o) => o.reaction), ["indomitable"]); asked++; },
      { by: "Pat", act: (w) => ({ type: "react", prompt: w.state.pending.n, take: "indomitable" }) },
      (w) => {
        assert.equal(w.state.pending, undefined, "nothing waits after Pat's answer, in either world");
        if (w.variant === "hidden") {
          const g = byName(w, "Ghost"), told = w.raw.dm.map((m) => JSON.stringify(m)).join("\n");
          assert.ok(unknown(w.state, g), "the party does not know of it");
          assert.equal(g.uses.indomitable, 1, "its Indomitable was not used");
          if (how === "ask") { assert.match(told, /Ghost failed a saving throw and could use Indomitable or its Bardic Inspiration die; its instruction is to ask, but it is the DM's creature/); noted++; }
        }
        w.state.rng = 4242;      // the unseen save drew dice of its own: the same dice from here on in both worlds
      },
      { by: "Pat", act: { type: "check", actor: "fighter", skill: "perception" }, allowError: true },
    ],
  }, (w) => {
    w.must({ type: "feature", actor: byName(w, "Whisper").id, feature: "bardic-inspiration", target: byName(w, "Ghost").id });
    if (how === "ask") w.must({ type: "reactions", actor: byName(w, "Ghost").id, set: { indomitable: "ask", "bardic-die": "ask" } });
  });
  assert.equal(asked, 2, "Pat was asked in both worlds");
  if (how === "ask") assert.equal(noted, 1, "the hidden case happened: the DM was told of the unseen fighter's choices");
};
test("the question at a roll (twin): an unseen creature set to ask about its own failed save asks nobody, and Pat is asked the same about the fighter's", () => { unseenRoller("ask"); });
test("the question at a roll (twin): the same with the unseen creature at the DM's defaults", () => { unseenRoller("default"); });

// ---- who is choosing (#2338): the others' waiting notice names a player's creature. A creature of the DM's that the party does not know of, asking the DM, is as if nothing were asked ----
test("who is choosing (twin): a creature the party does not know of, asking the DM, makes no waiting notice and names nobody", () => {
  let asked = 0;
  const ghost = { name: "Ghost", class: "fighter", level: 9, subclass: "champion", abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 8, cha: 8 }, skills: ["athletics", "perception"],
    choices: { "fighting-style": "defense", "additional-fighting-style": "archery" }, armour: "chain-mail", weapons: ["longsword"] };
  twin({
    setup(w) {
      w.state.entities.fighter.owner = w.ids.Pat;
      w.must({ type: "setting", key: "autoEngage", value: false });
      w.must({ type: "setSheet", sheet: ghost });
      Object.assign(byName(w, "Ghost"), { side: "foe", hidden: true });
      w.must({ type: "inspire", actor: byName(w, "Ghost").id, on: true });
    },
    steps: [
      { by: "dm", act: (w) => ({ type: "save", who: [byName(w, "Ghost").id], ability: "wis", dc: 30 }) },
      (w) => {
        assert.ok(unknown(w.state, byName(w, "Ghost")), "the party does not know of it");
        if (w.variant !== "hidden") return assert.equal(w.state.pending, undefined, "nobody is asked in the other world");
        assert.equal(w.state.pending?.ask.reactor, byName(w, "Ghost").id, "the DM is asked about the unseen creature's die");
        asked++;
      },
      { by: "dm", act: (w) => ({ type: "react", prompt: w.state.pending?.n ?? 0, take: null }), allowError: true },
      (w) => { assert.equal(w.state.pending, undefined); w.state.rng = 4242; },
      { by: "Pat", act: { type: "check", actor: "fighter", skill: "perception" }, allowError: true },
    ],
  }, (w) => w.must({ type: "reactions", actor: byName(w, "Ghost").id, set: { "heroic-inspiration": "ask" } }));
  assert.equal(asked, 1);
});

// The attack's card says whether the roll hits (#2338) only with a target the party knows of: at one it does not know of, a hit and a miss are the same question to its player.
test("who is choosing (twin): at a target the party does not know of, the attack's card says neither whom nor whether it hits", () => {
  let asked = 0;
  twin({
    setup(w) {
      w.state.entities.fighter.owner = w.ids.Pat;
      w.must({ type: "setting", key: "autoEngage", value: false });
      const foe = Object.values(w.state.entities).find((e) => e.side === "foe");
      Object.assign(foe, { hidden: true, ac: 1, hp: 500, maxHp: 500 });
      w.must({ type: "place", actor: foe.id, to: { q: w.state.entities.fighter.pos.q + 1, r: w.state.entities.fighter.pos.r } });
      w.foe = foe.id;
      w.must({ type: "startEncounter", center: w.state.entities.fighter.pos, radius: 8 });
      for (let i = 0; i < 30 && w.state.encounter.order[w.state.encounter.turn].id !== "fighter"; i++) w.must({ type: "endTurn", actor: w.state.encounter.order[w.state.encounter.turn].id });
      w.state.entities[foe.id].hidden = true;      // (a fight's start shows who is in it)
      w.must({ type: "inspire", actor: "fighter", on: true });
    },
    steps: [
      { by: "dm", act: (w) => ({ type: "attack", actor: "fighter", target: w.foe, attack: "longsword" }) },
      (w) => {
        assert.equal(w.state.pending?.ask.reactor, "fighter", "Pat is asked about the roll");
        assert.ok(unknown(w.state, w.state.entities[w.foe]));
        assert.equal(w.state.pending.ask.hit, w.variant !== "hidden", "one world's roll hits and the other's misses");
        asked++;
      },
    ],
  }, (w) => { w.state.entities[w.foe].ac = 40; });
  assert.equal(asked, 2);
});

// What a loot package took from the form is kept for the DM's card (`conclusion.packed`, #2388). The same coins, packaged as other
// lines, look the same to a player, before the rewards are shown and after.
test("packaged loot: the DM's record of the lines that went into a package is sent to no player, and the same package from other lines is sent the same", () => {
  const add = (...names) => ({ by: "dm", act: { type: "conclusion", edit: { loot: { add: names.map((name) => ({ name })) } } } });
  const lines = (w) => (w.variant === "hidden" ? ["7 gp", "8 gp"] : ["10 gp", "5 gp"]);
  twin({
    setup(w) {
      const at = w.state.entities.fighter.pos;
      w.must({ type: "startEncounter", center: { q: at.q, r: at.r } });
      w.must({ type: "endEncounter" });
    },
    steps: [
      (w) => w.must(add(...lines(w)).act),
      { by: "dm", act: { type: "conclusion", package: {} } },
      (w) => assert.deepEqual(w.state.conclusion.packed.map((l) => l.name), lines(w)),
      { by: "dm", act: { type: "conclusion", publish: true } },
    ],
  }, () => {});
});

// A loot package is numbered only against packages its viewers are shown (#2388).
test("loot packages: a hidden package of the same name changes nothing a player is sent when another is made and shown", () => {
  twin({
    setup(w) {
      const at = w.state.entities.fighter.pos;
      w.must({ type: "startEncounter", center: { q: at.q, r: at.r } });
      w.must({ type: "endEncounter" });
    },
    steps: [
      { by: "dm", act: { type: "conclusion", edit: { loot: { add: [{ name: "A silver locket" }] } } } },
      { by: "dm", act: { type: "conclusion", package: {} } },
      (w) => assert.equal(w.state.shops.at(-1).name, "Spoils"),
    ],
  }, (w) => w.must({ type: "openShop", kind: "loot", name: "Spoils" }));
});

// A take of a line that is not there (#2388): one the DM keeps off the shelf, and one that never was, are refused alike.
test("loot packages: taking a line kept off the shelf is answered the same as taking one that never was", () => {
  const kept = (id) => (w) => w.must({ type: "shopEdit", shop: w.state.shops[0].id, add: [{ id, name: "A ring", kind: "gear", qty: 1 }], override: { [id]: { gone: true } } });
  twin({
    setup(w) {
      Object.assign(w.state.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
      w.must({ type: "openShop", kind: "loot", name: "Box" });
      w.must({ type: "showShop", shop: w.state.shops[0].id, to: "all" });
    },
    steps: [
      { by: "Pat", act: (w) => ({ type: "take", actor: "fighter", shop: viewShops(w.state, { role: "player", userId: w.ids.Pat })[0].id, line: "own-kept" }) },
      (w) => assert.equal(w.last("Pat", "error")?.error, "No such item."),
    ],
  }, { hide: kept("own-kept"), plain: kept("own-other") });
});

// ---- the Help action of a creature the party does not know of (#2445) ----
// In one world a hiding goblin distracts Pat's fighter (Help: the goblin's ally would have Advantage against him); in the other it takes the Dodge action. Both are a hidden creature's turn: the players are sent the
// same, while the effect stands, when a player guesses its id and when it ends at that goblin's next turn.
test("help: a hiding creature's Help against a party member is sent to nobody, standing or ended", () => {
  const lurker = (w) => byName(w, "Lurker").id;
  twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -6, 0], ["cleric", -6, 1], ["wizard", -6, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 }, name: "Lurker" });
      Object.assign(byName(w, "Lurker"), { hiding: { dc: 30 } });
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 30 });
      turnOf(w, lurker(w));
      w.putIn();
    },
    steps: [
      { by: "Pat", send: { type: "sync" } },
      { by: "Pat", act: (w) => ({ type: "endEffect", effect: `help:${lurker(w)}` }) },
      (w) => { w.must({ type: "endTurn", actor: lurker(w) }); turnOf(w, lurker(w)); assert.ok(!(w.state.effects ?? []).some((fx) => fx.help), "the Help ended at the goblin's next turn"); },
      { by: "Pat", send: { type: "sync" } },
    ],
  }, {
    hide: (w) => { w.must({ type: "help", actor: lurker(w), target: "fighter" }); assert.ok(w.state.effects.some((fx) => fx.help === "attack"), "the hidden case happened"); },
    plain: (w) => { w.must({ type: "dodge", actor: lurker(w) }); },
  });
});
