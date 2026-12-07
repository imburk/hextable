// #1438 (DEBT T198): every reader of "is it in the area" stops at a floor between a place and the area's point of origin, read on the real map. A level the players are not sent (a loft in a room the DM has not
// revealed) can be that floor. Here Pat's wizard lays Darkness at a point 8 feet over ground the players are sent; in the hidden world that point is on a loft not revealed, in the plain world it is in the air.
// The fighter stands on the ground under the point, and Pat then aims Dispel Magic at the ground there. Whatever the floor does to the Darkness (the ground under it lit or dark, the Dispel reaching it or not)
// must be sent the same in both worlds. On the base of #1438 it was: Dispel Magic judged columns only. With #1438's floor test read on the real map, the hidden world's Darkness was left and the plain world's
// ended (the test fails at the dispel step without `dispelArea`'s `sentGround`); now a player's dispel reads the floor on the ground players are sent, and the DM alone is told.
import assert from "node:assert/strict";
import { test } from "node:test";
import { current } from "../../rules/src/engine.js";
import { unknown } from "../../rules/src/vision.js";
import { view } from "../../rules/src/view.js";
import { twin } from "./twin.js";

const SLOTS = { 1: 4, 2: 4, 3: 4, 4: 4, 5: 4 };
const around = (q, r) => [[q, r], [q + 1, r], [q - 1, r], [q, r + 1], [q, r - 1], [q + 1, r - 1], [q - 1, r + 1]];
const field = (w, sight = null) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [];
  s.map.objects = [];
  s.map.regions.push({ id: "far", name: "Far", level: lv.id, hexes: ["-8,8"], revealed: true });
  w.must({ type: "setting", key: "autoEngage", value: false });
  if (sight) w.must({ type: "setting", key: "sight", value: sight });
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", 5, 5], ["rogue", -4, 4], ["cleric", -3, 1]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", level: 17, spells: [...s.entities.wizard.spells, "darkness", "dispel-magic"], slots: { ...SLOTS }, slotsMax: { ...SLOTS }, hp: 300, maxHp: 300 });
};
const loft = (w) => {
  const s = w.state, tiles = {};
  for (const [q, r] of around(5, 0)) tiles[`${q},${r}`] = { t: "stone" };
  s.map.levels.push({ id: "loft", name: "Loft", z: 8, tiles });
  s.map.regions.push({ id: "loftroom", name: "Loft", level: "loft", hexes: Object.keys(tiles), revealed: false });
};

test("Darkness laid at a point on a loft not revealed, and Dispel Magic aimed at the ground under it, are sent the same as the point in the air", () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); w.putIn(); },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "darkness", slot: 2, hex: { q: 5, r: 0, z: 8 } }, allowError: true },
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
      { by: "dm", act: { type: "place", actor: "fighter", to: { q: 5, r: 0 } } },
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "dispel-magic", slot: 3, hex: { q: 5, r: 0, z: 0 } }, allowError: true },
      { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } },
    ],
  }, { hide: loft, plain: () => {} });
  const s = res.hidden.w.state;
  assert.equal(s.map.levels[1]?.id, "loft", "the hidden case happened: the level is there");
  assert.equal(s.map.regions.find((r) => r.id === "loftroom").revealed, false, "and no player was sent it");
  assert.equal(res.plain.w.state.map.levels.length, 1, "the plain world has no such level");
  for (const world of [res.hidden, res.plain]) assert.ok(!world.w.state.effects.some((x) => x.spell === "darkness"), "the Darkness was laid and then dispelled in both worlds: a player's dispel is judged on the ground players are sent");
  assert.ok(res.hidden.raw.dm.some((m) => /a floor of a level the party has not made out/.test(JSON.stringify(m))), "the DM alone is told the floor should have kept it");
  assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes("has not made out"), "Pat is not");
});

// ---- #1440 (DEBT T200): a level players are not sent is no floor to what players are sent ----
// #1433 and #1438 read the floor between a place and a lasting area's point of origin on the real map, so a level players are not sent (a loft in a room the DM has not revealed) was a floor to a party creature
// and to ground they are sent on its other side: under the `light` sight rule the ground under a Darkness was lit and remembered in the hidden world and dark in the plain one (`patch.sight.now.ground`); under
// `rooms` a party creature under the loft was not made to save, not silenced, not slowed and not pricked. Now every reader (zones.js `holds`, `beside`, `inBody`; terrain.js `inside`; a Gust of Wind's band)
// reads the floor on the tiles players are sent (space.js `areaCut`), and the DM alone is told where the real map says otherwise. Each twin below fails with that reading taken out (terrain.js `inside` or
// zones.js `holds` asking `cutOff` on the real map again), at the step its name says.
// The hidden thing is the loft, with a creature the party does not know of on it (alive, dead) or nobody; the plain world has no loft and burns the creature's id (DEBT T11).
const turnOf = (w, id) => { for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); };
const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const FAR = { q: 8, r: -6 };      // outside the arena: a creature spawned there joins no fight
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: FAR, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };
const disc = (q, r, n) => { const out = []; for (let dq = -n; dq <= n; dq++) for (let dr = Math.max(-n, -dq - n); dr <= Math.min(n, -dq + n); dr++) out.push([q + dq, r + dr]); return out; };
// The field in a fight, the wizard's turn; Pat plays the wizard, the fighter and the cleric. `Seen` is a foe the party sees, far from everything.
const fightField = (w, sight, spells = []) => {
  field(w, sight);
  const s = w.state;
  for (const id of ["wizard", "cleric"]) Object.assign(s.entities[id], { owner: w.ids.Pat, ownerName: "Pat", spells: [...new Set([...s.entities[id].spells, ...spells])], slots: { ...SLOTS }, slotsMax: { ...SLOTS }, hp: 300, maxHp: 300 });
  Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 300, maxHp: 300 });
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 6 }, name: "Seen" });
  Object.assign(byName(w, "Seen"), { hp: 500, maxHp: 500 });
  w.must({ type: "startEncounter", center: { q: 2, r: 2 }, radius: 7 });
  turnOf(w, "wizard");
};
// A loft 8 feet up over `cells`, in a room not revealed, and on it at `at` a creature the party does not know of (`who`: "alive", "dead") or "nobody".
const loftWith = (cells, at, who) => (w) => {
  const s = w.state, tiles = {};
  for (const [q, r] of cells) tiles[`${q},${r}`] = { t: "stone" };
  s.map.levels.push({ id: "loft", name: "Loft", z: 8, tiles });
  s.map.regions.push({ id: "loftroom", name: "Loft", level: "loft", hexes: Object.keys(tiles), revealed: false });
  w.must({ type: "spawn", monster: "goblin-warrior", at: FAR, name: "Lurker", hidden: true });      // as `burn` spawns it, so the two worlds are sent the same of the spawn
  const foe = byName(w, "Lurker");
  foe.pos = { q: at.q, r: at.r, z: 8 };
  delete foe.hidden;      // the room not revealed is what hides it
  if (who === "dead") { foe.hp = 0; foe.dead = true; }
  if (who === "nobody") delete s.entities[foe.id];
  else assert.ok(unknown(s, foe), "the party does not know of it");
};
// What every twin here asserts of its two worlds: the loft is there in one and not in the other, nobody was sent it, and the creature on it is as it was put.
const happened = (res, who) => {
  const s = res.hidden.w.state;
  assert.equal(s.map.levels[1]?.id, "loft", "the hidden case happened: the level is there");
  assert.equal(s.map.regions.find((r) => r.id === "loftroom").revealed, false, "and no player was sent it");
  assert.equal(res.plain.w.state.map.levels.length, 1, "the plain world has no such level");
  const foe = byName(res.hidden.w, "Lurker");
  if (who === "nobody") assert.equal(foe, undefined);
  else assert.ok(foe && foe.pos.z === 8 && (who === "dead" ? foe.dead : foe.hp === foe.maxHp) && !s.encounter?.order?.includes(foe.id), "the creature is on the loft, untouched and in no fight");
  assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes("has not made out"), "Pat is told nothing of the level");
};
const events = (world, type) => world.raw.dm.flatMap((m) => (m.events ?? []).filter((e) => e.type === type));
const toldDm = (res, re) => events(res.hidden, "manual").filter((e) => e.partial && e.actor === null && re.test(e.text));
const check = { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } };
const POINT = { q: 5, r: 0, z: 8 };      // 8 feet over ground the players are sent
const OVER = around(5, 0);                // a loft the point is on
const BESIDE = around(3, 1);              // a loft beside the point, over the ground at 4,1 and 4,0
const WHO = ["alive", "dead", "nobody"];

// The `light` sight rule: the party remembers the ground it sees lit, and magical Darkness lets nothing light the ground in it (terrain.js `darkAt`). The point is on the loft (the `todo` twin of #1438) or
// in the air beside it; in both the ground under the loft is in the Darkness as players see the place. Fails at the cast with `inside` on the real map.
for (const [where, cells, at] of [["on", OVER, { q: 5, r: 0 }], ["beside", BESIDE, { q: 3, r: 1 }]]) for (const who of WHO) {
  test(`Darkness at a point ${where} a loft not revealed (${who} on it), under the light sight rule: the ground under the loft is sent the same as with no loft`, () => {
    const res = twin({
      players: ["Pat"],
      setup(w) { field(w, "light"); w.putIn(); },
      steps: [
        { by: "Pat", act: { type: "cast", actor: "wizard", spell: "darkness", slot: 2, hex: POINT }, allowError: true },
        check,
      ],
    }, { hide: loftWith(cells, at, who), plain: burn });
    happened(res, who);
    for (const world of [res.hidden, res.plain]) assert.ok(world.w.state.effects.some((x) => x.spell === "darkness"), "the Darkness was laid in both worlds");
    assert.equal(toldDm(res, /^Darkness: part of its area lies under or over ground the party has not made out \(Loft\)/).length, 1, "the DM alone is told, once, at the cast");
    assert.equal(events(res.plain, "manual").filter((e) => e.partial).length, 0, "and nothing in the plain world");
  });
}

// `rooms`, a zone's save. Pat's wizard lays a Zone of Truth at the point; the fighter is then put on the ground under the loft, 5 feet from the point's column and within the Sphere, and its turn comes.
// The loft is beside the point, not under it (a zone whose point is on a level not sent was not drawn at all until #1441: the zone twins at the end). Fails with `holds` on the real map, where the fighter is
// put: the plain world's fighter saves and the hidden world's does not.
for (const who of WHO) {
  test(`a zone's save under rooms: a party creature under a loft not revealed (${who} on it), beside the point of a Zone of Truth, saves as with no loft`, () => {
    const res = twin({
      players: ["Pat"],
      setup(w) { fightField(w, null, ["zone-of-truth"]); w.putIn(); },
      steps: [
        { by: "Pat", act: { type: "cast", actor: "wizard", spell: "zone-of-truth", slot: 2, hex: POINT }, allowError: true },
        check,
        { by: "dm", act: { type: "place", actor: "fighter", to: { q: 4, r: 1 } } },
        check,
        (w) => turnOf(w, "fighter"),
        check,
        { by: "Pat", act: { type: "endTurn", actor: "fighter" } },
        check,
      ],
    }, { hide: loftWith(BESIDE, { q: 3, r: 1 }, who), plain: burn });
    happened(res, who);
    for (const world of [res.hidden, res.plain]) assert.ok(events(world, "save").some((e) => e.id === "fighter" && e.abil === "cha"), "the fighter was made to save in both worlds");
    assert.equal(toldDm(res, /^Zone of Truth: part of its area lies under or over ground the party has not made out \(Loft\)/).length, 1, "the DM alone is told at the cast");
    assert.ok(toldDm(res, /^Zone of Truth: a floor of a level the party has not made out lies between Brenna and the point/).length >= 1, "and each time the zone goes off on the fighter through the floor");
    assert.equal(events(res.plain, "manual").filter((e) => e.partial && /has not made out/.test(e.text)).length, 0);
  });
}

// `rooms`, Silence. Pat's wizard lays Silence at the point and is then put on the ground under the loft; on its next turn a spell with a Verbal component is refused, as in a Sphere of Silence with no loft.
// Fails with `inside` on the real map: the hidden world's Fire Bolt is cast.
for (const who of WHO) {
  test(`Silence under rooms: a party caster under a loft not revealed (${who} on it), beside the point, is silenced as with no loft`, () => {
    const res = twin({
      players: ["Pat"],
      setup(w) { fightField(w, null, ["silence"]); w.putIn(); },
      steps: [
        { by: "Pat", act: { type: "cast", actor: "wizard", spell: "silence", slot: 2, hex: POINT }, allowError: true },
        check,
        { by: "dm", act: { type: "place", actor: "wizard", to: { q: 4, r: 1 } } },
        (w) => { turnOf(w, "fighter"); turnOf(w, "wizard"); },
        { by: "Pat", act: (w) => ({ type: "cast", actor: "wizard", spell: "fire-bolt", target: byName(w, "Seen").id }), allowError: true },
        check,
      ],
    }, { hide: loftWith(BESIDE, { q: 3, r: 1 }, who), plain: burn });
    happened(res, who);
    for (const world of [res.hidden, res.plain]) {
      assert.ok(world.w.state.effects.some((x) => x.spell === "silence"), "Silence was laid");
      assert.ok(world.raw.Pat.some((m) => m.t === "error" && /stands in a Sphere of Silence/.test(m.error)), "and the Fire Bolt was refused in both worlds");
    }
    assert.equal(toldDm(res, /^Silence: part of its area lies under or over ground the party has not made out \(Loft\)/).length, 1, "the DM alone is told at the cast");
  });
}

// `rooms`, Difficult Terrain. Pat's wizard lays Spike Growth at the point; the fighter is put on the ground under the loft and on its turn walks 5 feet there, still under the loft: the step costs what
// Difficult Terrain costs and the spikes prick it, as with no loft. Fails at the walk with `inside` on the real map (the feet the step cost) and with `holds` on the real map (the damage).
for (const who of WHO) {
  test(`Difficult Terrain under rooms: a party creature under a loft not revealed (${who} on it), beside the point of a Spike Growth, pays for its step and is pricked as with no loft`, () => {
    const res = twin({
      players: ["Pat"],
      setup(w) { fightField(w, null, ["spike-growth"]); w.putIn(); },
      steps: [
        { by: "Pat", act: { type: "cast", actor: "wizard", spell: "spike-growth", slot: 2, hex: POINT }, allowError: true },
        check,
        { by: "dm", act: { type: "place", actor: "fighter", to: { q: 4, r: 1 } } },
        (w) => turnOf(w, "fighter"),
        { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 4, r: 0 } }, allowError: true },
        check,
      ],
    }, { hide: loftWith(BESIDE, { q: 3, r: 1 }, who), plain: burn });
    happened(res, who);
    for (const world of [res.hidden, res.plain]) {
      const f = world.w.state.entities.fighter;
      assert.deepEqual([f.pos.q, f.pos.r, f.pos.z], [4, 0, 0], "the fighter walked");
      assert.ok(f.hp < 300, "and was pricked");
      assert.equal(world.w.state.encounter.budget.move, res.plain.w.state.encounter.budget.move, "at the same cost");
    }
    assert.ok(res.plain.w.state.encounter.budget.move <= res.plain.w.state.entities.fighter.speed - 10, "the step cost 10 feet: Difficult Terrain");
    assert.ok(toldDm(res, /^Spike Growth: a floor of a level the party has not made out lies between Brenna and the point/).length >= 1, "the DM alone is told the fighter was pricked through the floor");
  });
}

// `rooms`, a strong wind and a cloud (zones.js `disperse`, `bandReaches`). Pat's wizard lays a Fog Cloud at the point, which is on a loft that covers every column of the cloud; Pat's cleric, on the ground
// under the loft's edge, then casts Gust of Wind along the ground under it. The Line's band and the cloud's centre have the loft between them in every column they share: on the real map the cloud is left,
// with no loft it is dispersed. Fails at the Gust with `bandFloors` taken out.
for (const who of WHO) {
  test(`Gust of Wind under rooms: a Line on the ground under a loft not revealed (${who} on it) disperses a Fog Cloud laid at a point on it, as with no loft`, () => {
    const res = twin({
      players: ["Pat"],
      setup(w) { fightField(w, null, ["fog-cloud", "gust-of-wind"]); w.putIn(); },
      steps: [
        { by: "Pat", act: { type: "cast", actor: "wizard", spell: "fog-cloud", slot: 1, hex: POINT }, allowError: true },
        check,
        { by: "dm", act: { type: "place", actor: "cleric", to: { q: 0, r: 2 } } },
        (w) => turnOf(w, "cleric"),
        { by: "Pat", act: { type: "cast", actor: "cleric", spell: "gust-of-wind", slot: 2, hex: { q: 6, r: 2 } }, allowError: true },
        check,
      ],
    }, { hide: loftWith(disc(5, 0, 5), { q: 5, r: 0 }, who), plain: burn });
    happened(res, who);
    for (const world of [res.hidden, res.plain]) {
      assert.ok(world.w.state.effects.some((x) => x.spell === "gust-of-wind"), "the Gust was cast");
      assert.ok(!world.w.state.effects.some((x) => x.spell === "fog-cloud"), "and the cloud was dispersed in both worlds");
    }
    assert.equal(toldDm(res, /^Gust of Wind dispersed Fog Cloud, though a floor of a level the party has not made out lies between the two/).length, 1, "the DM alone is told the floor should have kept the cloud");
  });
}

// ---- #1445 (DEBT T201): Globe of Invulnerability and Antilife Shell stop at a floor, as every other reader of an area ----
// terrain.js `inGlobe` and `inShell` judged no floor between a creature and where the area is laid out from. Pat's wizard stands under a loft that covers its column, in the hidden world a loft not revealed and
// in the plain world nothing; Pat's fighter hangs in the air over the loft, 10 feet up, within the Emanation's height. On the real map the loft is between them, so the fighter was in no area in the hidden world and
// in the area in the plain one: a Healing Word from outside the Globe healed the fighter in one world and not in the other, and the fighter's attack through the Shell was let through in one and refused in the other.
// Now both read the floor as players are sent the ground (space.js `areaCut`), and the DM alone is told where the real map says otherwise (the cast: zones.js `unsentFloors`). The creature on the loft (alive, dead or nobody)
// is in the room the players have not seen: it changes nothing they are sent. Each fails with `inGlobe` or `inShell` reading `cutOff` on the real map (the base reads no floor, and passes: it is the floor read on the real map that tells).
const UNDER = around(5, 0).concat(around(4, 0), around(6, 0));      // the loft over the wizard's column and the hexes about it
const hurt = (w, id, hp) => { w.state.entities[id].hp = hp; };

for (const who of WHO) {
  test(`Globe of Invulnerability: a party creature in the air over a loft not revealed (${who} on it) is inside the Globe of a caster under it, as with no loft`, () => {
    const res = twin({
      players: ["Pat"],
      setup(w) {
        fightField(w, null, ["globe-of-invulnerability", "healing-word"]);
        Object.assign(w.state.entities.wizard, { slots: { ...SLOTS, 6: 4 }, slotsMax: { ...SLOTS, 6: 4 } });
        for (const id of ["fighter", "cleric"]) w.state.entities[id].speeds = { fly: 30 };      // they hang in the air
        w.putIn();
      },
      steps: [
        { by: "dm", act: { type: "place", actor: "wizard", to: { q: 5, r: 0 } } },
        { by: "Pat", act: { type: "cast", actor: "wizard", spell: "globe-of-invulnerability", slot: 6 }, allowError: true },
        check,
        (w) => turnOf(w, "cleric"),
        (w) => { hurt(w, "fighter", 100); w.state.entities.fighter.pos = { q: 6, r: 0, z: 10 }; w.state.entities.cleric.pos = { q: 9, r: 0, z: 10 }; },      // in the air, after the turns that would have dropped them
        { by: "Pat", act: { type: "cast", actor: "cleric", spell: "healing-word", slot: 1, target: "fighter" }, allowError: true },
        check,
      ],
    }, { hide: loftWith(around(5, 0).concat(around(6, 0), around(4, 0)), { q: 4, r: 0 }, who), plain: burn });
    happened(res, who);
    for (const world of [res.hidden, res.plain]) {
      assert.ok(world.w.state.effects.some((x) => x.spell === "globe-of-invulnerability"), "the Globe was laid in both worlds");
      assert.equal(world.w.state.entities.fighter.hp, 100, "and the Healing Word from outside it did not reach the fighter in both");
    }
    assert.equal(toldDm(res, /^Globe of Invulnerability: part of its area lies under or over ground the party has not made out \(Loft\)/).length, 1, "the DM alone is told at the cast");
  });
}

for (const who of WHO) {
  test(`Antilife Shell: a party creature in the air over a loft not revealed (${who} on it) is inside the Shell of a caster under it, and cannot reach a foe outside, as with no loft`, () => {
    const res = twin({
      players: ["Pat"],
      setup(w) { fightField(w, null, ["antilife-shell"]); for (const id of ["fighter", "Seen"]) (w.state.entities[id] ?? byName(w, id)).speeds = { fly: 30 }; w.putIn(); },      // they hang in the air
      steps: [
        { by: "dm", act: { type: "place", actor: "wizard", to: { q: 5, r: 0 } } },
        { by: "Pat", act: { type: "cast", actor: "wizard", spell: "antilife-shell", slot: 5 }, allowError: true },
        check,
        (w) => turnOf(w, "fighter"),
        (w) => { w.state.entities.fighter.pos = { q: 7, r: 0, z: 10 }; byName(w, "Seen").pos = { q: 8, r: 0, z: 10 }; },      // in the air, after the turns that would have dropped them
        { by: "Pat", act: (w) => ({ type: "attack", actor: "fighter", attack: "longsword", target: byName(w, "Seen").id }), allowError: true },
        check,
      ],
    }, { hide: loftWith(disc(5, 0, 2), { q: 4, r: 0 }, who), plain: burn });      // the foe's column is clear of the loft: a creature in the air over a room not revealed is not shown (not a reader this twin is about)
    happened(res, who);
    for (const world of [res.hidden, res.plain]) {
      assert.ok(world.w.state.effects.some((x) => x.spell === "antilife-shell"), "the Shell was laid in both worlds");
      assert.ok(world.raw.Pat.some((m) => m.t === "error" && /Antilife Shell keeps Brenna from reaching through it|keeps .* from reaching through it/.test(m.error)), "and the fighter's attack through it was refused in both");
    }
    assert.equal(toldDm(res, /^Antilife Shell: part of its area lies under or over ground the party has not made out \(Loft\)/).length, 1, "the DM alone is told at the cast");
  });
}

// ---- #1441 (DEBT T202): what tells of a level players are not sent, past the readers of #1440 ----
// (1) A zone whose point of origin is ON a level players are not sent was not drawn for them at all: view-zones.js `zoneLevel` read the level under the origin on the real map (`under`), found the loft, and
// cut the zone's cells to the cells sent of that level, which are none; with no loft the level is the ground and the zone is drawn (`patch.effects[0].zone`, at the cast). Now the level is read on the tiles
// players are sent (space.js `sentUnder`), as the engine reads the zone's floors: the ground. Fails at the cast with `zoneLevel` back on `under`.
const PAT = (w) => ({ role: "player", userId: w.ids.Pat });
for (const who of WHO) {
  test(`a Zone of Truth at a point on a loft not revealed (${who} on it) is drawn for the players as at a point in the air`, () => {
    const res = twin({
      players: ["Pat"],
      setup(w) { fightField(w, null, ["zone-of-truth"]); w.putIn(); },
      steps: [
        { by: "Pat", act: { type: "cast", actor: "wizard", spell: "zone-of-truth", slot: 2, hex: POINT }, allowError: true },
        check,
      ],
    }, { hide: loftWith(OVER, { q: 5, r: 0 }, who), plain: burn });
    happened(res, who);
    for (const world of [res.hidden, res.plain]) {
      const zone = view(world.w.state, PAT(world.w)).effects.find((x) => x.spell === "zone-of-truth")?.zone;
      assert.ok(zone?.hexes.includes("5,0") && zone.hexes.includes("4,1"), "the zone is drawn on the ground under the point in both worlds");
    }
    assert.equal(toldDm(res, /^Zone of Truth: part of its area lies under or over ground the party has not made out \(Loft\)/).length, 1, "the DM alone is told, once, at the cast");
  });
}

// (2) Under the `light` sight rule with the ground dark and nobody carrying a light, Pat's wizard casts Daylight at the point. sight.js read the floor between a light and a place on the real map, so in the
// hidden world the ground under the loft was not lit by the Daylight and not made out (`map.seen`: 540 tiles against 547), and Pat was sent less of it: the twin first differed in the cells of the `cast`
// event Pat is sent (362 against 369, the loft's seven columns; the DM is sent 369 in both), then in the ground. Now a lit sphere of the party's reads the floor as players are sent the ground
// (sight.js `shine`, space.js `areaCut`). Fails at the cast without that reading.
for (const who of WHO) {
  test(`Daylight at a point on a loft not revealed (${who} on it), over dark ground under the light sight rule, is sent the same as at a point in the air`, () => {
    const res = twin({
      players: ["Pat"],
      setup(w) {
        field(w);
        const s = w.state;
        s.map.levels[0].light = "dark";
        w.must({ type: "setting", key: "sight", value: "light" });
        for (const id of ["wizard", "fighter", "rogue", "cleric"]) { delete s.entities[id].light; s.entities[id].senses = {}; }
        s.entities.wizard.spells.push("daylight");
        w.putIn();
      },
      steps: [
        { by: "Pat", act: { type: "cast", actor: "wizard", spell: "daylight", slot: 3, hex: POINT }, allowError: true },
        check,
      ],
    }, { hide: loftWith(OVER, { q: 5, r: 0 }, who), plain: burn });
    happened(res, who);
    for (const world of [res.hidden, res.plain]) {
      const s = world.w.state, ground = s.map.levels[0].id;
      assert.ok(s.effects.some((x) => x.spell === "daylight"), "the Daylight was laid");
      assert.ok(OVER.every(([q, r]) => s.map.seen.tiles[ground].includes(`${q},${r}`)), "and the ground under the point is lit and made out in both worlds");
    }
    assert.ok(!res.hidden.w.state.map.seen.tiles.loft, "the loft itself is never made out");
    // The DM alone is told at the cast (#1440 `unsentFloors`; it names the ground too, which under `light` is not made out round the point in either world: DEBT T204).
    assert.equal(toldDm(res, /^Daylight: part of its area lies under or over ground the party has not made out \(Ground, Loft\)/).length, 1, "the DM alone is told of the loft, once, at the cast");
  });
}
