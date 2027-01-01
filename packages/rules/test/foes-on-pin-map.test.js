// "Fight here" on the pin's own battle map (`enter` with foes, #2412; docs/specs/travel.md, Decision 7): the foes named and those taken along are set down and the fight starts; who is there already stays.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { indexOf, fillMap, nodeMapOf } from "../src/worldpack.js";
import { newGame } from "../src/scenario.js";
import { key } from "../src/grid.js";
import { playerPin, showPlace } from "../src/known.js";
import { riverPack } from "./fixtures/world-pack.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" }, PARTY = ["fighter", "rogue", "cleric", "wizard"];
const json = (x) => JSON.stringify(x);
const of = (ev, type) => ev.filter((e) => e.type === type);
function table() {
  const pack = riverPack();
  const s = newGame(5);
  for (const e of Object.values(s.entities)) if (e.side !== "party") delete s.entities[e.id];
  s.world = indexOf(pack); s.place = null; s.parked = {}; s.journey = null;
  for (const id of PARTY) s.entities[id].owner = "pat";
  const run = (action, ctx = DM) => apply(s, fillMap(s, action, pack, ctx.role), { ...ctx, nodeMap: (id) => nodeMapOf(s, id, pack) });
  const ok = (action, ctx) => { const r = run(action, ctx); assert.ok(r.ok, `${json(action).slice(0, 200)}: ${r.error}`); return r.events; };
  const no = (action, words, ctx) => { const before = json(s), r = run(action, ctx); assert.equal(r.ok, false, `${json(action).slice(0, 200)} should be refused`); assert.match(r.error, words); assert.equal(json(s), before, "a refused action changes nothing"); };
  const add = (monster, more = {}) => { const id = of(ok({ type: "spawn", monster, at: more.at ?? { q: 0, r: 3 + Object.keys(s.entities).length }, ...(more.hidden ? { hidden: true } : {}) }), "spawned")[0].id; return s.entities[id]; };
  const g = { s, ok, no, add };
  ok({ type: "loadMap", node: "port" }); ok({ type: "place", who: PARTY, node: "port", pin: "p-tavern" });
  return g;
}
const ENTER = { type: "enter", pin: "p-tavern" };
const WOLVES = { foes: [{ monster: "wolf", count: 2 }] };
// The tavern, prepared with creatures of the DM's, and the party back at the pin outside it.
function prepared(...list) {
  const g = table();
  g.ok({ ...ENTER });
  const there = list.map(([monster, more]) => g.add(monster, more));
  g.ok({ type: "leave" });
  return { ...g, there };
}
const wolves = (s) => Object.values(s.entities).filter((e) => e.tpl === "wolf");

test("without the new fields enter is as it was: nothing is placed and no fight starts", () => {
  const { s, ok } = table();
  const ev = ok(ENTER);
  assert.equal(s.place, "tavern"); assert.ok(!s.encounter);
  assert.equal(of(ev, "foesPlaced").length + of(ev, "encounterStart").length, 0);
});

test("the foes named and those taken along are set down and the fight starts; who was there stays and joins", () => {
  const p = prepared(["goblin-warrior", { at: { q: 2, r: 0 } }]), { s, ok, add, there: [prep] } = p;
  const along = add("goblin-warrior"); along.hp = 3;
  const was = { ...s.parked.tavern.entities[prep.id].pos };
  const ev = ok({ ...ENTER, ...WOLVES, take: [along.id] });
  assert.equal(s.place, "tavern"); assert.equal(wolves(s).length, 2);
  assert.deepEqual(s.entities[prep.id].pos, was, "a prepared creature is not moved");
  assert.equal(s.entities[along.id].hp, 3);
  assert.deepEqual(of(ev, "foesPlaced")[0].ids.length, 3);
  const order = s.encounter.order.map((o) => o.id);
  for (const e of [prep, along, ...wolves(s)]) assert.ok(order.includes(e.id), e.name);
  assert.deepEqual(wolves(s).map((e) => e.name), ["Wolf 1", "Wolf 2"]);
  ok({ type: "endEncounter" }); ok({ type: "leave" });
  assert.ok(!s.entities[along.id] && s.parked.tavern.entities[along.id], "the place is kept, and they stay there");
});

test("close stands them 30 feet off at most; let them talk and keep them hidden start nothing", () => {
  const near = table(); near.ok({ ...ENTER, ...WOLVES, close: true });
  assert.ok(near.s.encounter);
  for (const more of [{ start: false }, { hidden: true }]) {
    const { s, ok } = table(); ok({ ...ENTER, ...WOLVES, ...more });
    assert.ok(!s.encounter); assert.equal(wolves(s).length, 2); assert.equal(!!wolves(s)[0].hidden, !!more.hidden);
  }
});

test("a hidden creature there stays hidden and out of the fight, moves no seen foe and gives it no number", () => {
  const plain = prepared(); plain.ok({ ...ENTER, ...WOLVES });
  const spot = wolves(plain.s)[0].pos;
  for (const dead of [false, true]) {
    const g = prepared(["wolf", { hidden: true, at: { q: spot.q, r: spot.r } }]), { s, ok, there: [lurk] } = g;
    if (dead) Object.assign(s.parked.tavern.entities[lurk.id], { dead: true, hp: 0 });
    const ev = ok({ ...ENTER, ...WOLVES });
    const seen = wolves(s).filter((e) => e.id !== lurk.id);
    assert.deepEqual(seen.map((e) => [e.name, key(e.pos)]), wolves(plain.s).map((e) => [e.name, key(e.pos)]));
    assert.ok(s.entities[lurk.id].hidden && !s.encounter.order.some((o) => o.id === lurk.id));
    if (!dead) {
      assert.ok(of(ev, "manual").some((e) => e.partial && /share a cell/.test(e.text)));
      assert.ok(of(ev, "manual").some((e) => e.partial && /Still hidden and out of this fight/.test(e.text) && e.text.includes(lurk.name)));
    }
  }
});

test("a hidden one taken along alone starts no fight, and the DM is told without claiming all are hidden", () => {
  const p = prepared(["goblin-warrior", { at: { q: 2, r: 0 } }]), { s, ok, add } = p;
  const a = add("wolf", { hidden: true });
  const ev = ok({ ...ENTER, take: [a.id] });
  assert.ok(!s.encounter && s.entities[a.id].hidden);
  assert.ok(of(ev, "manual").some((e) => /those you brought are hidden/.test(e.text)));
});

test("a player, a bad field, and a pin that leads to no battle map are refused, and nothing changes", () => {
  const { s, ok, no, add } = table();
  const a = add("goblin-warrior");
  assert.equal(showPlace(s, { node: "port", pin: "p-tavern" }), null);
  const pin = playerPin(s, "port", "p-tavern");
  for (const more of [WOLVES, { take: [a.id] }, { start: true }, { hidden: false }, { close: true }, { take: [] }, { foes: null }]) no({ type: "enter", pin, ...more }, /Only the DM can set foes down/, PAT);
  no({ ...ENTER, foes: [{ monster: "nothing" }] }, /no monster/);
  no({ ...ENTER, ...WOLVES, hidden: true, start: true }, /does not start with foes nobody has seen/);
  no({ ...ENTER, take: ["fighter"] }, /of the party/);
  no({ ...ENTER, take: ["nobody"] }, /No such creature/);
  no({ ...ENTER, close: "yes" }, /true or false/);
  ok({ type: "loadMap", node: "continent" });
  no({ type: "enter", pin: "p-port", ...WOLVES }, /not a battle map: there is no fight to start there/);
  assert.equal(s.place, "continent");
});

test("a place left long ago asks first, with nothing placed; as they left it, the foes are set down", () => {
  const { s, ok, no } = prepared();
  s.parked.tavern.stale = 20;
  no({ ...ENTER, ...WOLVES }, /has been left for/);
  ok({ ...ENTER, ...WOLVES, stale: "keep" });
  assert.equal(wolves(s).length, 2); assert.ok(s.encounter);
});
