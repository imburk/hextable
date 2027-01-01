// The foes the DM placed at a spot come along to the fight (`take`, #2405; docs/specs/travel.md, Decision 7).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { indexOf, fillMap, nodeMapOf } from "../src/worldpack.js";
import { newGame } from "../src/scenario.js";
import { pinOf } from "../src/places.js";
import { view } from "../src/view.js";
import { riverPack } from "./fixtures/world-pack.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" }, PARTY = ["fighter", "rogue", "cleric", "wizard"];
const json = (x) => JSON.stringify(x);
const of = (ev, type) => ev.filter((e) => e.type === type);
function table(edit = () => {}) {
  const pack = riverPack();
  edit(pack);
  const s = newGame(5);
  for (const e of Object.values(s.entities)) if (e.side !== "party") delete s.entities[e.id];
  s.world = indexOf(pack); s.place = null; s.parked = {}; s.journey = null;
  for (const id of PARTY) s.entities[id].owner = "pat";
  const run = (action, ctx = DM) => apply(s, fillMap(s, action, pack, ctx.role), { ...ctx, nodeMap: (id) => nodeMapOf(s, id, pack) });
  const ok = (action, ctx) => { const r = run(action, ctx); assert.ok(r.ok, `${json(action).slice(0, 200)}: ${r.error}`); return r.events; };
  const no = (action, words, ctx) => { const before = json(s), r = run(action, ctx); assert.equal(r.ok, false, `${json(action).slice(0, 200)} should be refused`); assert.match(r.error, words); assert.equal(json(s), before, "a refused action changes nothing"); };
  // A creature added where the table is, as the DM's Add does it.
  const add = (monster, more = {}) => { const id = of(ok({ type: "spawn", monster, at: { q: 0, r: more.row ?? 3 + Object.keys(s.entities).length }, ...(more.hidden ? { hidden: true } : {}) }), "spawned")[0].id; return s.entities[id]; };
  return { s, pack, ok, no, add };
}
const SITE = { type: "nodeAdd", node: { site: true }, stock: "tavern" };
const atPort = (g) => { g.ok({ type: "loadMap", node: "port" }); g.ok({ type: "place", who: PARTY, node: "port", pin: "p-tavern" }); return g; };
const kept = (e) => ({ id: e.id, name: e.name, hp: e.hp, cond: Object.keys(e.cond), hidden: !!e.hidden });

test("those taken along are set down at the far end as they were, and one left behind is parked with the place", () => {
  const g = atPort(table()), { s, ok, add } = g;
  const a = add("goblin-warrior"), b = add("goblin-warrior", { hidden: true }), c = add("wolf");
  a.hp = 3; ok({ type: "condition", actor: a.id, condition: "prone", on: true });
  const was = [kept(s.entities[a.id]), kept(s.entities[b.id])];
  const ev = ok({ ...SITE, take: [a.id, b.id] });
  assert.deepEqual([kept(s.entities[a.id]), kept(s.entities[b.id])], was);
  assert.ok(!s.entities[c.id] && s.parked.port.entities[c.id], "the one not taken stays");
  assert.ok(!s.parked.port.entities[a.id]);
  assert.deepEqual(of(ev, "foesPlaced")[0].ids, [a.id, b.id]); assert.equal(of(ev, "spawned").length, 0);
  assert.deepEqual(of(ev, "arrived")[0].ids.sort(), [...PARTY].sort());
  const G = s.entities[a.id].pos;
  assert.ok(Math.abs(G.q - s.entities.fighter.pos.q) + Math.abs(G.r - s.entities.fighter.pos.r) > 4, "at the far end");
  assert.ok(s.encounter.order.some((o) => o.id === a.id), "they fight");
  assert.equal(s.world.at?.[a.id], undefined);
});

test("only hidden foes taken: they are set down, no fight starts and the DM is told; nothing is shown", () => {
  const { s, ok, add } = atPort(table());
  const b = add("goblin-warrior", { hidden: true });
  const ev = ok({ ...SITE, take: [b.id] });
  assert.equal(s.encounter, null); assert.ok(s.entities[b.id].hidden);
  assert.ok(of(ev, "manual").some((e) => e.partial && /all the foes here are hidden/.test(e.text)));
});

test("named foes come with those taken, under their own names, and both count toward the forty", () => {
  const { s, ok, add } = atPort(table());
  const a = add("wolf"), b = add("wolf");
  ok({ type: "nodeAdd", node: { site: true }, stock: "tavern", take: [b.id], foes: [{ monster: "wolf", count: 2 }], start: false });
  const names = Object.values(s.entities).filter((e) => e.tpl === "wolf").map((e) => e.name).sort();
  assert.equal(new Set(names).size, 3, names.join()); assert.ok(names.includes(b.name)); assert.ok(!s.entities[a.id]);
  const h = atPort(table()), ids = [h.add("wolf").id, h.add("wolf").id];
  const ev = h.ok({ type: "nodeAdd", node: { site: true }, stock: "forest-road", take: ids, foes: [{ monster: "wolf", count: 20 }, { monster: "goblin-warrior", count: 20 }], start: false });
  assert.equal(of(ev, "foesPlaced")[0].ids.length, 40); assert.ok(of(ev, "manual").some((e) => e.name === "Foes left out"));
});

test("a bad id, one of the party, one that stands elsewhere or the dead are refused, and nothing changes", () => {
  const { s, ok, no, add } = atPort(table());
  const a = add("goblin-warrior"), d = add("goblin-warrior"); d.dead = true; d.hp = 0;
  no({ ...SITE, take: "all" }, /"take" is a list/); no({ ...SITE, take: [7] }, /"take" is a list/); no({ ...SITE, take: [a.id, a.id] }, /once/);
  for (const id of ["nobody", "constructor", "__proto__"]) no({ ...SITE, take: [id] }, /No such creature/);
  no({ ...SITE, take: ["fighter"] }, /of the party/); no({ ...SITE, take: [d.id] }, /is dead/);
  no({ ...SITE, take: [a.id] }, /no such place/, PAT);
  ok({ ...SITE, who: PARTY }); ok({ type: "leave" });
  ok({ type: "loadMap", node: "keep" }); const far = add("wolf", { row: 2 }); ok({ type: "loadMap", node: "port" });
  no({ ...SITE, take: [far.id] }, /does not stand here/);
  assert.ok(s.entities[a.id]);
});

const road = (p) => { Object.assign(p.routes[0], { terrain: "forest", road: true }); p.routes[0].encounters.roll = "dm"; };

test("on a journey, a creature of the road is taken to the fight beside it", () => {
  const { s, ok, no, add } = table(road);
  ok({ type: "loadMap", node: "keep" }); ok({ type: "journey", route: "road" });
  const a = add("goblin-warrior"), c = add("wolf");
  no({ type: "journeyFight", stock: "forest-road", take: ["fighter"] }, /of the party/);
  const ev = ok({ type: "journeyFight", stock: "forest-road", take: [a.id] });
  assert.ok(s.entities[a.id] && s.encounter.order.some((o) => o.id === a.id)); assert.ok(!s.entities[c.id]);
  assert.deepEqual(of(ev, "foesPlaced")[0].ids, [a.id]);
  const left = of(ev, "manual").find((e) => e.name === "Left on the road");
  assert.ok(left.text.includes(c.name) && !left.text.includes(a.name));
});

test("aboard, a fight on the deck takes nobody along: they are there already", () => {
  const { ok, no, add } = table((p) => {
    p.nodes.push({ id: "barge", kind: "vessel", scale: "tactical", parent: "continent", map: "tavern-map", vessel: "keelboat", name: "The barge" });
    delete p.routes[0].road; Object.assign(p.routes[0], { mode: "boat", aboard: "barge" });
  });
  ok({ type: "loadMap", node: "keep" }); ok({ type: "journey", route: "road" });
  const a = add("goblin-warrior", { row: 2 });
  no({ type: "journeyFight", take: [a.id] }, /on the vessel/);
});

const won = (g) => { if (g.s.encounter) g.ok({ type: "endEncounter" }); };

test("the site left: the living taken along are back where they stood, as they are now; the dead and the named go with it", () => {
  const g = atPort(table()), { s, ok, add } = g;
  const a = add("goblin-warrior"), b = add("goblin-warrior", { hidden: true }), d = add("wolf");
  const was = [a.id, b.id].map((id) => ({ ...s.entities[id].pos }));
  assert.equal(pinOf(s, a.id), "p-tavern"); delete s.world.at[b.id];          // one at a pin and one at none (#2409)
  ok({ ...SITE, take: [a.id, b.id, d.id], foes: [{ monster: "wolf" }] }); const site = s.place;
  won(g);
  s.entities[a.id].hp = 2; s.entities[d.id].hp = 0; s.entities[d.id].dead = true;
  assert.ok(s.world.nodes[site].took[a.id] && !json(view(s, PAT)).includes("took"));
  const ev = ok({ type: "leave" });
  assert.equal(s.place, "port"); assert.equal(s.world.nodes[site], undefined);
  assert.deepEqual(Object.values(s.entities).filter((e) => e.side !== "party").map((e) => e.id).sort(), [a.id, b.id].sort());
  assert.deepEqual([a.id, b.id].map((id) => s.entities[id].pos), was);
  assert.equal(s.entities[a.id].hp, 2); assert.ok(s.entities[b.id].hidden); assert.equal(pinOf(s, a.id), "p-tavern"); assert.equal(pinOf(s, b.id), null);
  assert.equal(of(ev, "manual").filter((e) => e.name === "Taken along").length, 0);
});

test("gone from the site another way they still go home; kept, they stay; an older site without the record is as before", () => {
  const g = atPort(table()), { s, ok, add } = g;
  const a = add("goblin-warrior");
  ok({ ...SITE, take: [a.id] }); let site = s.place; won(g);
  ok({ type: "loadMap", node: "keep" }); assert.ok(s.parked[site].entities[a.id]);
  ok({ type: "forgetPlace", node: site });
  assert.ok(s.parked.port.entities[a.id], "forgetting the site sends them home");
  ok({ type: "loadMap", node: "port" }); ok({ ...SITE, take: [a.id] }); site = s.place; won(g);
  ok({ type: "leave", keep: true });
  assert.ok(s.parked[site].entities[a.id]); assert.equal(s.world.nodes[site].took, undefined);
  const h = atPort(table()), b = h.add("goblin-warrior");
  h.ok({ ...SITE, take: [b.id] }); delete h.s.world.nodes[h.s.place].took; won(h); h.ok({ type: "leave" });
  assert.ok(!h.s.entities[b.id]);
});

test("off a fight by the road, those taken are back on it; teleported or forgotten away from it, the DM is told who is lost", () => {
  const { s, ok, add } = table(road);
  ok({ type: "loadMap", node: "keep" }); ok({ type: "journey", route: "road" });
  const a = add("goblin-warrior");
  ok({ type: "journeyFight", stock: "forest-road", take: [a.id] }); won({ s, ok });
  ok({ type: "journeyResume" });
  assert.ok(s.entities[a.id]); assert.equal(s.place, "@road");
  ok({ type: "journeyFight", stock: "forest-road", take: [a.id] }); const site = s.place; won({ s, ok });
  s.journey = null; ok({ type: "loadMap", node: "port" });                         // the journey closed under them, as a teleport off the road closes it
  const ev = ok({ type: "forgetPlace", node: site });
  assert.ok(of(ev, "manual").some((e) => e.partial && e.name === "Taken along" && e.text.includes(a.name)));
});

// #2409: a creature added on a navigation map stands at the party's pin, so it does not go with the party to every other one.
test("a creature added on a navigation map takes the pin all of the party there stand at; split or at none, none", () => {
  const { s, ok, add } = atPort(table());
  const here = add("goblin-warrior"), lurks = add("wolf", { hidden: true });
  assert.deepEqual([pinOf(s, here.id), pinOf(s, lurks.id)], ["p-tavern", "p-tavern"]);
  ok({ type: "place", who: ["rogue"], node: "port", pin: null });
  assert.equal(pinOf(s, add("goblin-warrior").id), null, "one hero at none: split");
  ok({ type: "place", who: PARTY, node: "port", pin: null });
  assert.equal(pinOf(s, add("goblin-warrior").id), null, "all at none");
  ok({ ...SITE }); assert.equal(pinOf(s, add("goblin-warrior").id), null, "a battle map has no pins");
});

test("a companion already dead stays where it lies when its master is taken along (#2409)", () => {
  const { s, ok, add } = atPort(table());
  const master = add("goblin-warrior"), pet = add("wolf"), live = add("wolf");
  for (const x of [pet, live]) x.bond = { to: master.id };
  pet.dead = true; pet.hp = 0;
  const was = { ...pet.pos };
  ok({ ...SITE, take: [master.id] });
  assert.ok(s.entities[master.id] && s.entities[live.id] && !s.entities[pet.id]);
  assert.deepEqual([s.parked.port.entities[pet.id].pos, pinOf(s, pet.id)], [was, "p-tavern"]);
});
