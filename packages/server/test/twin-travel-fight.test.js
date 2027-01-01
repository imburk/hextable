// Travel W7 (docs/specs/travel.md, Decisions 7 and 12; #2173): fights at any level in twin worlds. What an encounter check found, whom the DM set down hidden at the far end, and what is bound to a spot are in nothing a player is
// sent before the fight, and change none of it. Through the table server, which puts the pack's bound map in the action.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { riverPack } from "../../rules/test/fixtures/world-pack.js";
import { showPlace, showRoute } from "../../rules/src/known.js";
import { unknown } from "../../rules/src/vision.js";
import { createAssets } from "../src/assets.js";
import { worldAssets } from "../src/tables.js";
import { twin } from "./twin.js";

const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const dm = (act) => ({ by: "dm", act });
const events = (r, who, type) => r.raw[who].flatMap((m) => (m.events ?? []).filter((e) => e.type === type));
const base = ({ inPack = false, known = true, at = "keep", roll = "engine", edit = () => {} } = {}) => ({
  tables: () => { const dir = mkdtempSync(join(tmpdir(), "hextable-twin-fight-")); dirs.push(dir); return worldAssets(() => createAssets({ dir })); },
  mask: (w) => Object.values(w.t.world?.assets ?? {}).map((a) => a.id),
  setup(w) {
    const p = w.pack = riverPack();
    p.routes[0].terrain = "forest"; p.routes[0].encounters.roll = roll;
    p.tables[0].rows = [{ range: [1, 20] }];
    edit(p);
    if (inPack) w.putIn();
    w.dm.say({ t: "world", pack: p });
    assert.equal(w.last("dm", "error")?.error, undefined);
    for (const e of Object.values(w.state.entities)) if (e.side !== "party") delete w.state.entities[e.id];
    for (const id of ["fighter", "rogue"]) w.state.entities[id].owner = w.ids.Pat;
    for (const id of ["cleric", "wizard"]) w.state.entities[id].owner = w.ids.Sam;
    w.must({ type: "loadMap", node: at });
    if (at === "port") w.must({ type: "place", who: ["fighter", "rogue", "cleric", "wizard"], node: "port", pin: "p-tavern" });
    if (known) { assert.equal(showPlace(w.state, { node: "port", pin: "p-tavern" }), null); assert.equal(showRoute(w.state, { route: "road" }), null); }
  },
});
const pats = (act) => ({ by: "Pat", act, allowError: true });

// #2361: players are told that the road has stopped, and nothing of why: foes ahead read as any other stop the DM has not told (someone to meet, the DM's own check to roll), byte for byte.
const WOLVES = { range: [1, 20], text: "CANARY wolves on the road.", foes: [{ monster: "wolf", count: "1d4+1" }] };
const toldStopped = (r, who) => r.raw[who].some((m) => (m.patch ?? m.view ?? m.state)?.roadStopped === true);
// The pair, wherever a message carries the journey: `stopped` and `roadStopped` say the same, or one would tell a check from the day's end or the DM's word.
const pairs = (r, who) => { let now = {}; return r.raw[who].flatMap((m) => { const full = m.view ?? m.state, p = m.patch; if (full) now = { journey: full.journey, roadStopped: full.roadStopped }; else if (p) { for (const k of ["journey", "roadStopped"]) if (k in p) now[k] = p[k]; for (const k of p.gone ?? []) delete now[k]; } else return []; return now.journey ? [[now.journey.stopped, now.roadStopped === true]] : []; }); };
for (const known of [true, false]) for (const [what, other] of Object.entries({
  "someone to meet": (w) => { w.pack.tables[0].rows = [{ range: [1, 20], text: "CANARY merchant.", scene: true }]; },
  "a check the DM rolls": (w) => { w.pack.routes[0].encounters.roll = "dm"; },
})) {
  test(`a check in secret that finds foes reads to the players as ${what}: the road has stopped, on a route they ${known ? "know" : "do not know"} (twin)`, () => {
    const res = twin({ ...base({ known, inPack: true }), steps: [
      dm({ type: "journey", route: "road" }), dm({ type: "journeyStep", hours: 4 }), { by: "Sam", act: { type: "say", as: "cleric", text: "Quiet out here." } },
      pats({ type: "journeyFight", stock: "forest-road" }), pats({ type: "journeyResume" }), { by: "dm", send: { t: "undo" } }, { by: "dm", send: { t: "redo" } }, dm({ type: "journeyStep", hours: 1 }),
      { by: "Pat", send: { t: "history", types: ["encounterCheck", "manual", "journeyed"] } }, dm({ type: "journeyEnd", arrive: "now" }),
    ] }, { hide: (w) => { w.pack.tables[0].rows = [WOLVES]; w.pack.tables[0].name = "CANARY table"; }, plain: other });
    assert.equal(events(res.hidden, "dm", "encounterCheck")[0].stop, "fight", "the hidden case happened");
    if (what === "someone to meet") assert.equal(events(res.plain, "dm", "encounterCheck")[0].stop, "scene"); else assert.ok(events(res.plain, "dm", "manual").some((e) => /check falls here/.test(e.text)));
    for (const who of ["Pat", "Sam"]) {
      assert.ok(toldStopped(res.hidden, who), "they are told the road has stopped");
      const travelled = res.hidden.raw[who].find((m) => (m.events ?? []).some((e) => e.type === "journeyed" && e.minutes === 60));
      assert.ok(travelled.patch.gone?.includes("roadStopped"), "stopped until they travel on, and no longer then");
      for (const [stopped, road] of pairs(res.hidden, who)) assert.equal(stopped, road);
      if (known) assert.ok(pairs(res.hidden, who).some(([x]) => x === true));
      assert.ok(!/CANARY|"type":"encounterCheck"/.test(JSON.stringify(res.hidden.raw[who])));
    }
  });
}

test("a check rolled in the open tells its roll and words, and not that foes are behind them (twin)", () => {
  const steps = [dm({ type: "journey", route: "road" }), dm({ type: "journeyStep", hours: 4 })], text = "Howls in the night.";
  const res = twin({ ...base({ roll: "open" }), steps }, { at: 1, hide: (w) => { w.state.world.tables[0].rows = [{ range: [1, 20], text, foes: [{ monster: "wolf", count: 3 }] }]; }, plain: (w) => { w.state.world.tables[0].rows = [{ range: [1, 20], text, scene: true }]; } });
  assert.equal(events(res.hidden, "dm", "encounterCheck")[0].stop, "fight");
  for (const who of ["Pat", "Sam"]) { const got = events(res.hidden, who, "encounterCheck"); assert.equal(got.length, 1); assert.equal(got[0].text, text); assert.ok(toldStopped(res.hidden, who)); }
});

for (const where of ["the road", "the city plan"]) for (const state of ["alive", "dead", "gone"]) {
  test(`foes set down hidden (${state}) on a map fought on from ${where} are in nothing a player is sent, there or on the way back (twin)`, () => {
    const onRoad = where === "the road", go = (foes) => (w) => {
      w.must(onRoad ? { type: "journeyFight", bound: "forest-road", foes, hidden: true } : { type: "nodeAdd", node: { site: true }, bound: "tavern-map", foes, hidden: true });
      return Object.values(w.state.entities).filter((e) => e.tpl === "giant-spider");
    };
    let was = false;
    const res = twin({ ...base({ at: onRoad ? "keep" : "port" }), steps: [
      dm(onRoad ? { type: "journey", route: "road" } : { type: "advanceTime", minutes: 10 }), { by: "Sam", act: { type: "say", as: "cleric", text: "What was that?" } },
      dm({ type: "check", actor: "rogue", skill: "perception", dc: 10 }), pats({ type: "journeyResume" }), pats({ type: "leave" }), pats({ type: "leave", keep: true }),
      dm(onRoad ? { type: "journeyResume", keep: true } : { type: "leave", keep: true }), { by: "Pat", send: { t: "history", types: ["arrived", "foesPlaced", "spawned", "manual", "placeForgotten"] } },
    ] }, {
      at: 1,
      hide: (w) => { const list = go([{ monster: "giant-spider", count: 3 }])(w); assert.equal(list.length, 3); was = list.every((e) => e.hidden && unknown(w.state, e)); for (const e of list) { if (state === "dead") { e.hp = 0; e.dead = true; } if (state === "gone") delete w.state.entities[e.id]; } },
      plain: (w) => { go([])(w); },
    });
    assert.ok(was, "the hidden case happened");
    assert.equal(events(res.hidden, "dm", "foesPlaced")[0].ids.length, 3); assert.equal(events(res.plain, "dm", "foesPlaced").length, 0);
    for (const who of ["Pat", "Sam"]) { assert.ok(events(res.hidden, who, "arrived").length >= 1); assert.ok(!/giant.spider|"type":"foesPlaced"|far side/i.test(JSON.stringify(res.hidden.raw[who]))); }
  });
}

for (const [what, row] of Object.entries({ foes: { range: [1, 20], text: "CANARY wolves.", foes: [{ monster: "wolf", count: 2 }] }, "a scene": { range: [1, 20], text: "CANARY merchant.", scene: true } })) {
  test(`a check in secret at the very end of the travel day that finds ${what}: the players are told the day has stopped them, as when it finds nothing (twin)`, () => {
    const stops = (r, who) => r.raw[who].flatMap((m) => [m.patch?.journey?.stopped, (m.view ?? m.state)?.journey?.stopped]).filter((x) => x !== undefined);
    const seen = [];
    const res = twin({ ...base({ inPack: true, edit: (p) => { p.routes[0].encounters.every = 480; } }), steps: [dm({ type: "journey", route: "road" }), dm({ type: "journeyStep" }), (w) => { seen.push([w.state.journey.stopped, w.state.journey.halt]); }, { by: "Pat", send: { t: "sync" } }, dm({ type: "rest" }), dm({ type: "journeyStep", hours: 1 })] },
      (w) => { w.pack.tables[0].rows = [row]; });
    assert.deepEqual(seen.map((x) => x[1]), ["day", "day"]); assert.deepEqual(seen.map((x) => x[0]).sort(), ["day", what === "foes" ? "fight" : "scene"].sort(), "the hidden case happened");
    for (const who of ["Pat", "Sam"]) { assert.ok(stops(res.hidden, who).includes(true), "they are told of the stop"); assert.ok(!/CANARY/.test(JSON.stringify(res.hidden.raw[who]))); }
  });
}

test("a fight called with foes nobody sees, on a vessel at the end of its day, does not take away that the day stopped them (twin)", () => {
  const edit = (p) => {
    p.nodes.push({ id: "barge", kind: "vessel", scale: "tactical", parent: "continent", map: "tavern-map", vessel: "keelboat", name: "The barge" });
    delete p.routes[0].encounters; delete p.routes[0].road; p.tables = []; Object.assign(p.routes[0], { mode: "boat", aboard: "barge" });
  };
  let halt = null;
  const res = twin({ ...base({ edit }), steps: [dm({ type: "journey", route: "road" }), dm({ type: "journeyStep" }), { by: "Sam", act: { type: "say", as: "cleric", text: "Night, then." } }, { by: "Pat", send: { t: "sync" } }] },
    { at: 2, hide: (w) => { w.must({ type: "journeyFight", foes: [{ monster: "giant-spider", count: 2 }], hidden: true }); halt = [w.state.journey.stopped, w.state.journey.halt]; }, plain: () => {} });
  assert.deepEqual(halt, ["fight", "day"], "the hidden case happened"); for (const who of ["Pat", "Sam"]) assert.ok(!/giant.spider/i.test(JSON.stringify(res.hidden.raw[who])));
});

for (const [what, more] of Object.entries({ "foes nobody sees": { foes: [{ monster: "giant-spider", count: 2 }] } })) {
  test(`aboard, a fight called with ${what} after a check found foes takes nothing from what players were told (twin)`, () => {
    const edit = (p) => {
      p.nodes.push({ id: "barge", kind: "vessel", scale: "tactical", parent: "continent", map: "tavern-map", vessel: "keelboat", name: "The barge" });
      delete p.routes[0].road; Object.assign(p.routes[0], { mode: "boat", aboard: "barge" }); p.tables[0].rows = [{ range: [1, 20], foes: [{ monster: "wolf", count: 2 }] }];
    };
    let seen = null;
    const res = twin({ ...base({ edit }), steps: [dm({ type: "journey", route: "road" }), dm({ type: "journeyStep" }), { by: "Sam", act: { type: "say", as: "cleric", text: "Still water." } }, { by: "Pat", send: { t: "sync" } }] },
      { at: 2, hide: (w) => { const before = w.state.journey.stopped; w.must({ type: "journeyFight", ...more, hidden: true, start: false }); seen = [before, w.state.journey.halt, Object.values(w.state.entities).filter((e) => e.tpl === "giant-spider" && e.hidden).length]; }, plain: () => {} });
    assert.deepEqual(seen, ["fight", null, 2], "the hidden case happened");
    for (const who of ["Pat", "Sam"]) { assert.ok(toldStopped(res.hidden, who)); assert.ok(!/giant.spider/i.test(JSON.stringify(res.hidden.raw[who]))); }
  });
}

// #2405: the foes the DM placed at the spot come along (`take`). A hidden one among them is in nothing a player is sent: not the arena, not a name's number, not the order, not a roll.
for (const where of ["the road", "the city plan"]) for (const other of ["left behind", "never there"]) {
  test(`a hidden creature taken along from ${where} into a fight that starts reads as one ${other} (twin)`, () => {
    const onRoad = where === "the road";
    let seen = null;
    const call = (taken) => (w) => {
      // (Four of a kind: enough that the hidden one would widen the arena.)
      const add = (monster, r, hidden) => { w.must({ type: "spawn", monster, at: { q: 0, r }, hidden }); return `m${w.state.seq}`; };
      const spider = add("giant-spider", 3, true), wolf = add("wolf", 5, false);
      if (!taken && other === "never there") delete w.state.entities[spider];
      const rest = { foes: [{ monster: "giant-spider", count: 4 }], take: taken ? [spider, wolf] : [wolf] };
      w.must(onRoad ? { type: "journeyFight", bound: "forest-road", ...rest } : { type: "nodeAdd", node: { site: true }, bound: "tavern-map", ...rest });
      const e = w.state.entities, enc = w.state.encounter;
      return { spider: e[spider], wolf, inOrder: enc.order.map((o) => o.id), id: spider };
    };
    const res = twin({ ...base({ at: onRoad ? "keep" : "port" }), steps: [
      dm(onRoad ? { type: "journey", route: "road" } : { type: "advanceTime", minutes: 10 }), { by: "Sam", act: { type: "say", as: "cleric", text: "To arms." } },
      (w) => { const o = w.state.encounter.order[w.state.encounter.turn]; w.act("dm", { type: "endTurn", actor: o.id }); }, dm({ type: "check", actor: "rogue", skill: "perception", dc: 10 }),
      dm({ type: "endEncounter" }), dm(onRoad ? { type: "journeyResume" } : { type: "leave" }), { by: "Pat", send: { t: "history", types: ["arrived", "foesPlaced", "spawned", "manual", "encounterStart", "revealed"] } },
    ] }, { at: 1, hide: (w) => { seen = call(true)(w); }, plain: (w) => { call(false)(w); } });
    assert.ok(seen.spider?.hidden && !seen.inOrder.includes(seen.id) && seen.inOrder.includes(seen.wolf), "the hidden case happened");
    assert.deepEqual(events(res.hidden, "dm", "foesPlaced")[0].ids.includes(seen.id), true);
    for (const who of ["Pat", "Sam"]) { assert.ok(events(res.hidden, who, "encounterStart").length >= 1); assert.ok(!JSON.stringify(res.hidden.raw[who]).includes(`"${seen.id}"`)); }
  });
}

// #2412: "Fight here" on the pin's own battle map (`enter` with foes). A hidden creature prepared there, on the very cell a foe would be set down on, or a hidden one taken along, is in nothing a player is sent.
for (const [what, states] of [["prepared there", ["alive", "dead"]], ["taken along", ["alive"]]]) for (const state of states) {
  test(`a hidden creature ${what} (${state}) on the pin's own map, in a fight that starts, reads as one never there (twin)`, () => {
    const prepared = what === "prepared there";
    let seen = null;
    const call = (there) => (w) => {
      const add = (monster, q, r, hidden) => { w.must({ type: "spawn", monster, at: { q, r }, hidden }); return `m${w.state.seq}`; };
      const drop = (id) => { delete w.state.entities[id]; if (w.state.world.at) delete w.state.world.at[id]; };
      w.must({ type: "enter", pin: "p-tavern" });
      const lurk = add("wolf", -16, 7, true);                  // where the first foe is set down
      if (!(prepared && there)) drop(lurk); else if (state === "dead") Object.assign(w.state.entities[lurk], { dead: true, hp: 0 });
      w.must({ type: "leave" });
      const spider = add("wolf", 0, 3, true), wolf = add("goblin-warrior", 0, 5, false);
      if (prepared || !there) drop(spider);
      w.must({ type: "enter", pin: "p-tavern", foes: [{ monster: "wolf", count: 4 }], take: !prepared && there ? [spider, wolf] : [wolf] });
      const id = prepared ? lurk : spider, enc = w.state.encounter;
      return { id, one: w.state.entities[id], inOrder: enc.order.map((o) => o.id), wolf };
    };
    const res = twin({ ...base({ at: "port" }), steps: [
      dm({ type: "advanceTime", minutes: 10 }), { by: "Sam", act: { type: "say", as: "cleric", text: "To arms." } },
      (w) => { const o = w.state.encounter.order[w.state.encounter.turn]; w.act("dm", { type: "endTurn", actor: o.id }); }, dm({ type: "check", actor: "rogue", skill: "perception", dc: 10 }),
      dm({ type: "endEncounter" }), dm({ type: "leave" }), { by: "Pat", send: { t: "history", types: ["arrived", "foesPlaced", "spawned", "manual", "encounterStart", "revealed"] } },
    ] }, { at: 1, hide: (w) => { seen = call(true)(w); }, plain: (w) => { call(false)(w); } });
    assert.ok(seen.one?.hidden && !seen.inOrder.includes(seen.id) && seen.inOrder.includes(seen.wolf), "the hidden case happened");
    const told = events(res.hidden, "dm", "manual");
    if (prepared && state === "alive") assert.ok(told.some((e) => /share a cell/.test(e.text)), "a foe was set down where the hidden one stands");
    for (const who of ["Pat", "Sam"]) { assert.ok(events(res.hidden, who, "encounterStart").length >= 1); assert.ok(!JSON.stringify(res.hidden.raw[who]).includes(`"${seen.id}"`)); }
  });
}

// #2405: one taken along goes back when the site is let go. A hidden one going back is in nothing a player is sent: it takes no spot from the party, there or on the road, and undo brings it to the site again.
for (const where of ["the road", "the city plan"]) {
  test(`a hidden creature going back to ${where} when the fight's place is let go reads as one never there (twin)`, () => {
    const onRoad = where === "the road", home = onRoad ? { type: "journeyResume" } : { type: "leave" };
    let id = null, back = null, site = null;
    const call = (taken) => (w) => {
      w.must({ type: "spawn", monster: "giant-spider", at: { q: 0, r: 8 }, hidden: true });
      const spider = `m${w.state.seq}`;
      // Where one of the party stands, so that on the way back it must not move them.
      if (!taken) delete w.state.entities[spider]; else { id = spider; w.state.entities[spider].pos = { ...w.state.entities.fighter.pos }; }
      w.must(onRoad ? { type: "journeyFight", bound: "forest-road", take: taken ? [spider] : [], start: false } : { type: "nodeAdd", node: { site: true }, bound: "tavern-map", take: taken ? [spider] : [], start: false });
    };
    const where2 = (w) => { if (w.state.entities[id]) back = { place: w.state.place, hidden: w.state.entities[id].hidden }; };
    const res = twin({ ...base({ at: onRoad ? "keep" : "port" }), steps: [
      dm(onRoad ? { type: "journey", route: "road" } : { type: "advanceTime", minutes: 10 }),
      dm(home), where2, { by: "dm", send: { t: "undo" } }, (w) => { if (w.state.entities[id]) site = w.state.place; }, { by: "dm", send: { t: "redo" } }, { by: "Sam", act: { type: "say", as: "cleric", text: "On." } },
      { by: "Pat", send: { t: "history", types: ["arrived", "manual", "placeForgotten", "spawned", "revealed"] } },
    ] }, { at: 1, hide: (w) => { call(true)(w); }, plain: (w) => { call(false)(w); } });
    assert.equal(back?.hidden, true, "it went back, hidden"); assert.ok(site && site !== back.place, "undo brought it to the site again");
    for (const who of ["Pat", "Sam"]) assert.ok(!/giant.spider|"took"/i.test(JSON.stringify(res.hidden.raw[who])));
  });
}

// #2409: a creature added on a navigation map takes the party's pin. Nothing a player is sent tells of a hidden one's.
for (const state of ["alive", "dead", "gone"]) {
  test(`the pin of a hidden creature added on a navigation map (${state}) is in nothing a player is sent, as the party comes and goes (twin)`, () => {
    let was = null;
    const add = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 0, r: 3 }, hidden: true }); return Object.values(w.state.entities).find((e) => e.tpl === "goblin-warrior"); };
    const drop = (w, id) => { delete w.state.entities[id]; delete w.state.world.at[id]; };
    const res = twin({ ...base({ at: "port", edit: (p) => p.nodes.find((n) => n.id === "port").pins.push({ id: "p-gate", at: [300, 300], name: "The gate" }) }), steps: [
      dm({ type: "jump", pin: "p-gate" }), { by: "Sam", act: { type: "say", as: "cleric", text: "On we go." } }, dm({ type: "jump", pin: "p-tavern" }),
      dm({ type: "advanceTime", minutes: 10 }), { by: "Pat", send: { t: "history", types: ["spawned", "arrived", "jumped", "manual"] } },
    ] }, {
      hide: (w) => { const e = add(w); was = w.state.world.at[e.id]; if (state === "dead") { e.hp = 0; e.dead = true; } if (state === "gone") drop(w, e.id); },
      plain: (w) => { drop(w, add(w).id); },
    });
    assert.equal(was, "p-tavern", "the hidden case happened: it was added at the party's pin");
    for (const who of ["Pat", "Sam"]) assert.ok(res.hidden.raw[who].some((m) => JSON.stringify(m).includes('"markers"')), "they were sent where the party is");
  });
}
