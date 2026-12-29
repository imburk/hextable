// Teleport and Word of Recall across the world (docs/specs/travel.md, Decision 9; #2207): the place named, familiarity, the 1d100 and its outcomes, who goes, a fight they leave, the sanctuary, refusals, undo and the DM's three actions.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { apply } from "../src/engine.js";
import { TELEPORT_TABLE } from "../src/effects.js";
import { familiarityOf } from "../src/engine/teleports.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { playerEntry, playerNode } from "../src/known.js";
import { migrate } from "../src/migrate.js";
import { roll } from "../src/rng.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";
import { indexOf, loadWorld, nodeMapOf, storedWorld } from "../src/worldpack.js";
import { gridOf } from "../src/grid.js";
import { riverPack } from "./fixtures/world-pack.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const json = (x) => JSON.stringify(x);
const PARTY = ["fighter", "rogue", "cleric", "wizard"];
function pack() {
  const p = riverPack(), m = p.maps["tavern-map"], at = m.starts[0];
  m.objects.push({ id: "ring", def: "teleportation-circle", at: { q: at.q, r: at.r }, level: "ground", state: "inscribed" });
  m.entries.push({ id: "circle", name: "The circle", kind: "circle", object: "ring", sigil: "Sun over wave" });
  m.starts.push({ q: at.q, r: at.r, level: "ground", entry: "circle" });
  return p;
}
const P = pack(), W = loadWorld(P), STORED = storedWorld(W.pack, {});
// The party at the keep (in the open, the wizard and the cleric Pat's), and nobody has been to the tavern.
function game(seed = 3) {
  assert.ok(W.ok, W.problems?.join(" | "));
  const s = newGame(seed);
  ok(apply(s, { type: "worldIndex", index: indexOf(STORED, W.hash) }, DM));
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  ok(apply(s, { type: "loadMap", node: "keep", entry: "gate", map: structuredClone(P.maps["keep-map"]) }, DM));
  for (const id of ["wizard", "cleric"]) s.entities[id].owner = "pat";
  Object.assign(s.entities.wizard, { slots: { 7: 2 }, slotsMax: { 7: 2 }, spells: ["teleport"] });
  Object.assign(s.entities.cleric, { slots: { 6: 3 }, slotsMax: { 6: 3 }, spells: ["word-of-recall"] });
  const w = s.entities.wizard.pos;
  PARTY.filter((id) => id !== "wizard").forEach((id, i) => { s.entities[id].pos = near(s, w, i); });
  return s;
}
const near = (s, p, i) => ({ ...gridOf(s.map).range(p, 1).filter((h) => gridOf(s.map).dist(h, p) === 1)[i], z: p.z });
const lend = (s, ctx = DM) => ({ ...ctx, nodeMap: (id) => nodeMapOf(s, id, STORED) });
const know = (s, level, node = "tavern", who = "wizard") => ok(apply(s, { type: "atlasEdit", op: "known", do: "level", who, node, level }, DM));
const tele = (s, extra = {}, ctx = DM) => apply(s, { type: "cast", actor: "wizard", spell: "teleport", slot: 7, node: "tavern", ...extra }, lend(s, ctx));
const bad = (s, extra, re, ctx = DM) => { const before = json(s), r = tele(s, extra, ctx); assert.equal(r.ok, false, "refused"); assert.match(r.error, re); assert.equal(json(s), before, "and nothing changed"); };
const told = (r) => r.events.filter((e) => e.type === "manual" && e.partial).map((e) => e.text).join(" | ");
// The first seed whose cast has this outcome, played from a fresh game.
function until(re, make, cast) {
  for (let seed = 1; seed < 400; seed++) { const s = make(seed), r = ok(cast(s)); if (re.test(told(r))) return { s, r, seed }; }
  assert.fail(`no seed gives ${re}`);
}

test("the entries: Teleport may name a place, Word of Recall goes to the sanctuary; the linter holds both shapes", () => {
  assert.equal(SPELLS.teleport.def.effects[0].node, true);
  assert.deepEqual(SPELLS["word-of-recall"].def.effects[0], { teleport: "sanctuary", bring: { count: 5, within: 5 } });
  assert.deepEqual(SPELLS["word-of-recall"].recall, { bring: { count: 5, within: 5 } });
  assert.equal(SPELLS["word-of-recall"].teleport, undefined);
  const lint = (id, step) => { const d = structuredClone(SPELLS[id].def); Object.assign(d.effects[0], step); return lintEntry("spells", d, { strict: false }); };
  assert.deepEqual(lint("teleport", {}), []); assert.deepEqual(lint("word-of-recall", {}), []);
  assert.ok(lint("teleport", { node: 1 }).length); assert.ok(lint("word-of-recall", { see: true }).length); assert.ok(lint("word-of-recall", { teleport: "home" }).length);
  assert.ok(lint("dimension-door", { node: true }).length, "a place wants a familiarity");
});

test("a circle whose sigil the caster knows never fails: the caster and those named arrive within 5 feet of it, the others stay, and one undo takes them back", () => {
  const s = game();
  ok(apply(s, { type: "sigil", who: "wizard", node: "tavern", entry: "circle" }, DM));
  const action = { type: "cast", actor: "wizard", spell: "teleport", slot: 7, node: "tavern", entry: "circle", targets: ["fighter", "cleric"] };
  const h = createHistory(), before = mark(s), was = json(s);
  const r = ok(apply(s, action, lend(s)));
  assert.equal(s.place, "tavern");
  assert.deepEqual(Object.keys(s.entities).sort(), ["cleric", "fighter", "wizard"]);
  assert.ok(s.parked.keep.entities.rogue, "who was not named stays, in the place they left");
  const ring = s.map.objects.find((o) => o.id === "ring");
  for (const e of Object.values(s.entities)) assert.ok(gridOf(s.map).dist(e.pos, ring.at) <= 1, e.id);
  assert.equal(s.entities.wizard.slots[7], 1);
  assert.equal(s.teleporting, undefined);
  assert.match(told(r), /permanent circle\): On Target/);
  assert.ok(!r.events.some((e) => e.type === "manual" && !e.partial), "nothing is left for the DM to do by hand");
  h.record(before, s, describeStep(action, r.events, before, s));
  h.undo(s);
  const back = JSON.parse(json(s)), then = JSON.parse(was);
  delete back.timeline; delete then.timeline;
  assert.deepEqual(back, then);
});

test("no entry named: the circle the caster knows there, else the place's own start; a pin of a navigation place", () => {
  const s = game();
  ok(apply(s, { type: "sigil", who: "wizard", node: "tavern", entry: "circle" }, DM));
  assert.equal(ok(tele(s)).events.find((e) => e.type === "arrived").entry, "circle");
  const { s: t } = until(/On Target/, (seed) => { const x = game(seed); know(x, "very", "port"); return x; }, (x) => tele(x, { node: "port", pin: "p-tavern", targets: ["rogue"] }));
  assert.equal(t.place, "port");
  assert.equal(t.world.at.wizard, "p-tavern"); assert.equal(t.world.at.rogue, "p-tavern");
});

test("familiarity: what the table keeps decides the row; the DM's word for one casting comes first", () => {
  const s = game(), w = s.entities.wizard, row = (entry) => familiarityOf(s, w, "tavern", entry);
  assert.equal(row(), null);
  bad(s, {}, /does not know that place/);
  know(s, "described"); assert.equal(row(), "viewed-once-or-described");
  assert.ok(playerNode(s, "tavern"), "a place a party creature is told of is on the players' atlas");
  assert.equal(familiarityOf(s, s.entities.rogue, "tavern"), "viewed-once-or-described", "and the others have had it described to them");
  know(s, "casual"); assert.equal(row(), "seen-casually");
  know(s, "very"); assert.equal(row(), "very-familiar");
  ok(apply(s, { type: "atlasEdit", op: "known", do: "link", who: "wizard", item: "A beer mat", node: "tavern" }, DM));
  assert.equal(row(), "linked-object");
  s.clock += 180 * 1440; assert.equal(row(), "linked-object");
  s.clock += 1; assert.equal(row(), "very-familiar", "six months are over");
  ok(apply(s, { type: "sigil", who: "wizard", node: "tavern", entry: "circle" }, DM));
  assert.equal(row(), "very-familiar"); assert.equal(row("circle"), "permanent-circle");
  ok(apply(s, { type: "atlasEdit", op: "known", do: "false", node: "tavern", false: true }, DM));
  assert.equal(row("circle"), "false-destination");
  assert.match(told(ok(tele(s, { choice: "permanent-circle" }))), /permanent circle\): On Target/);
});

test("arrivals are counted: once, then more than once; never more, and the DM's word stands", () => {
  const s = game(), of = (who, node) => s.world.familiar[who]?.[node];
  assert.equal(of("rogue", "keep"), "once");
  for (const n of ["port", "keep"]) ok(apply(s, { type: "loadMap", node: n }, DM));
  assert.equal(of("rogue", "keep"), "casual"); assert.equal(of("rogue", "port"), "once");
  for (const n of ["port", "keep"]) ok(apply(s, { type: "loadMap", node: n }, DM));
  assert.equal(of("rogue", "keep"), "casual");
  know(s, "very", "keep", "rogue");
  for (const n of ["port", "keep"]) ok(apply(s, { type: "loadMap", node: n }, DM));
  assert.equal(of("rogue", "keep"), "very");
  assert.equal(of("rogue", "continent"), undefined, "a place above one is not one they have been to");
});

test("a Mishap: 3d10 Force to each traveller, rolled for each, and the table is rolled again", () => {
  const { s, r } = until(/A Mishap first.*/, (seed) => { const x = game(seed); know(x, "very"); for (const e of Object.values(x.entities)) e.hp = e.maxHp = 200; return x; }, (x) => tele(x, { targets: ["fighter", "rogue", "cleric"] }));
  for (const id of PARTY) {
    const hits = r.events.filter((e) => e.type === "damage" && e.target === id);
    assert.equal(hits.length, 1, id); assert.equal(hits[0].dice.length, 3); assert.equal(hits[0].dtype ?? hits[0].dmgType ?? "force", "force");
  }
  assert.ok(new Set(PARTY.map((id) => json(r.events.find((e) => e.type === "damage" && e.target === id).dice))).size > 1);
  assert.equal(s.teleporting, undefined);
});

// A dice seed whose next 1d100 is `n`.
function seedFor(n) { for (let seed = 1; seed < 20000; seed++) if ((roll({ rng: seed }, "1d100").total || 100) === n) return seed; assert.fail(`no seed rolls ${n}`); }
test("the Teleportation Outcome table is the SRD's, read from its text, and each row's first and last number falls where it says", () => {
  const txt = readFileSync(new URL("../../../reference/srd52/srd52-flow.txt", import.meta.url), "utf8"), from = txt.indexOf("Teleportation Outcome\nMishap");
  assert.ok(from > 0);
  const words = txt.slice(from, txt.indexOf("System Reference Document", from)).split("\n").map((l) => l.trim()).filter(Boolean).join(" ");
  const ROWS = { "Permanent circle": "permanent-circle", "Linked object": "linked-object", "Very familiar": "very-familiar", "Seen casually": "seen-casually", "Viewed once or described": "viewed-once-or-described", "False destination": "false-destination" };
  const NAMES = ["mishap", "similar", "off", "on"], SAID = { similar: /Similar Area/, off: /Off Target/, on: /On Target/ };
  const s0 = game(); know(s0, "very"); for (const e of Object.values(s0.entities)) e.hp = e.maxHp = 2000;
  for (const [label, row] of Object.entries(ROWS)) {
    const cells = words.slice(words.indexOf(label) + label.length).match(/\d\d–\d\d|—/g).slice(0, 4), t = TELEPORT_TABLE[row];
    let next = 1;
    cells.forEach((c, i) => {
      if (c === "—") return;
      const [lo, hi] = c.split("–").map((x) => Number(x) || 100);
      assert.equal(lo, next, `${label}: no gap`); next = hi + 1;
      assert.deepEqual([i ? t[i - 1] + 1 : 1, t[i] ?? 100], [lo, hi], `${label}, ${NAMES[i]}`);
      for (const n of [lo, hi]) {
        const s = structuredClone(s0); s.rng = seedFor(n);
        const r = ok(tele(s, { choice: row }));
        if (NAMES[i] === "mishap") assert.match(told(r), /Mishap/, `${label} ${n}`); else { assert.match(told(r), SAID[NAMES[i]], `${label} ${n}`); assert.doesNotMatch(told(r), /Mishap/, `${label} ${n}`); }
      }
    });
    assert.equal(next, 101, label);
  }
});
test("Mishaps repeat: each one deals its own 3d10 to each traveller, until the table says something else", () => {
  const { s, r } = until(/[23456789] Mishaps first/, (seed) => { const x = game(seed); know(x, "once"); for (const e of Object.values(x.entities)) e.hp = e.maxHp = 900; return x; }, (x) => tele(x, { targets: ["rogue"] }));
  const n = Number(/(\d) Mishaps first/.exec(told(r))[1]);
  for (const id of ["wizard", "rogue"]) {
    const hits = r.events.filter((e) => e.type === "damage" && e.target === id);
    assert.equal(hits.length, n, id); assert.ok(hits.every((h) => h.dice.length === 3));
    const lost = 900 - Object.values(s.parked.tavern?.entities ?? {}).concat(Object.values(s.entities)).find((e) => e.id === id).hp;
    assert.ok(lost >= 3 * n && lost <= 30 * n, `${id} lost ${lost}`);
  }
});
test("a Mishap that brings the caster down stops nothing: it arrives, dying, with the others, and one undo takes all of it back", () => {
  const make = (seed) => { const x = game(seed); know(x, "very"); x.entities.wizard.hp = 1; return x; }, action = { type: "cast", actor: "wizard", spell: "teleport", slot: 7, node: "tavern", targets: ["rogue"] };
  const { seed } = until(/On Target\. A Mishap/, make, (x) => tele(x, { targets: ["rogue"] }));
  const s = make(seed), h = createHistory(), before = mark(s), was = JSON.parse(json(s)), r = ok(apply(s, action, lend(s)));
  assert.equal(s.place, "tavern"); assert.equal(s.entities.wizard.hp, 0); assert.ok(s.entities.rogue);
  h.record(before, s, describeStep(action, r.events, before, s)); h.undo(s);
  const back = JSON.parse(json(s)); delete back.timeline; delete was.timeline;
  assert.deepEqual(back, was);
});

test("Off Target and Similar Area: nobody is moved, the DM is told where in words, the players only that it went astray", () => {
  const make = (seed) => { const x = game(seed); know(x, "casual"); return x; }, go = (x) => tele(x, { targets: ["rogue"] });
  const off = until(/Off Target/, make, go);
  assert.equal(off.s.place, "keep"); assert.equal(off.s.entities.wizard.slots[7], 1);
  assert.match(told(off.r), /They appear \d+ miles (north|south|east|west)\w* of it/);
  assert.match(told(off.r), /Nobody has been moved: send .* to where you say they are/);
  const seen = viewEvents(off.r.events, off.s, PAT);
  assert.ok(seen.some((e) => e.type === "note" && e.why === "teleport" && /goes astray/.test(e.text)), "with the mark the last-thing line reads");
  assert.ok(!/Off Target|miles|seen casually|1d100|tavern/i.test(json(seen)), "neither the row, the roll nor the distance");
  const similar = until(/Similar Area/, make, go);
  assert.equal(similar.s.place, "keep");
  const said = (x) => viewEvents(x.r.events, x.s, PAT).filter((e) => e.type === "note").map((e) => e.text).join();
  assert.equal(said(similar), said(off), "and the players cannot tell the two apart");
  // On a map with a scale the DM is shown what lies about there.
  const far = until(/Off Target/, (seed) => { const x = game(seed); know(x, "casual", "port"); return x; }, (x) => tele(x, { node: "port" }));
  assert.match(told(far.r), /On The continent the pins nearest that spot are The keep \(\d+ miles from it\)/);
});

test("a false destination is never reached, whatever the caster thinks it knows", () => {
  for (let seed = 1; seed < 25; seed++) {
    const s = game(seed); know(s, "very");
    ok(apply(s, { type: "atlasEdit", op: "known", do: "false", node: "tavern", false: true }, DM));
    for (const e of Object.values(s.entities)) e.hp = e.maxHp = 900;
    const r = ok(tele(s));
    assert.match(told(r), /false destination\): Similar Area/); assert.equal(s.place, "keep");
    assert.ok(!/false/i.test(json(viewEvents(r.events, s, PAT))));
  }
});

test("who goes: eight and no ninth, within 10 feet, willing; a companion counts with its master", () => {
  const s = game(); know(s, "very");
  const w = s.entities.wizard.pos, cells = gridOf(s.map).range(w, 2).filter((h) => s.map.levels[0].tiles[`${h.q},${h.r}`] && !Object.values(s.entities).some((e) => e.pos.q === h.q && e.pos.r === h.r));
  const ids = cells.slice(0, 6).map((h, i) => { const c = structuredClone(s.entities.rogue); Object.assign(c, { id: `x${i}`, name: `Friend ${i}`, pos: { ...h, z: w.z } }); s.entities[c.id] = c; return c.id; });
  bad(s, { targets: ["fighter", "rogue", "cleric", ...ids] }, /up to 8 creatures/);
  s.entities.x5.bond = { to: "rogue" };
  bad(s, { targets: ["fighter", "rogue", "cleric", ...ids.slice(0, 5)] }, /9 would go/);
  bad(s, { targets: ["wizard"] }, /without being named/);
  const spot = { ...s.entities.x4.pos }; delete s.entities.x4;
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: spot }, DM)).events[0].id;
  const pl = playerNode(s, "tavern");
  bad(s, { node: pl, targets: [g] }, /unless the DM says it is willing/, PAT);
  s.entities.fighter.hp = 0;
  bad(s, { node: pl, targets: ["fighter"] }, /cannot be willing/, PAT);
  s.entities.rogue.pos = { ...s.entities.rogue.pos, q: s.entities.rogue.pos.q + 9 };
  bad(s, { targets: ["rogue"] }, /away|reach|no clear|between/i);
  // Another player's character is of the party's side: it goes when it is named (Decision 9). The DM's own casting is the DM's word for the rest.
  s.entities.x0.owner = "sam";
  assert.ok(tele(s, { node: pl, targets: ["x0"] }, PAT).ok);
  const t = game(); know(t, "very");
  const h = ok(apply(t, { type: "spawn", monster: "goblin-warrior", at: near(t, t.entities.wizard.pos, 4) }, DM)).events[0].id;
  assert.ok(tele(t, { choice: "permanent-circle", targets: [h, "fighter"] }).ok);
  assert.equal(t.place, "tavern"); assert.ok(t.entities[h]);
});

test("refusals change nothing and say only what the caster knows", () => {
  const s = game(); know(s, "very");
  bad(s, { hex: { q: 1, r: 1 } }, /not both/);
  bad(s, { node: "nowhere" }, /no place "nowhere"/);
  bad(s, { entry: "roof" }, /no entry/);
  bad(s, { pin: "p-keep" }, /not a navigation map/);
  bad(s, { node: "keep" }, /name a space on this map/);
  bad(s, { designate: true }, /makes no sanctuary/);
  bad(s, { node: "tavern" }, /There is no such place/, PAT);
  bad(s, { node: "pl9" }, /There is no such place/, PAT);
  const v = newGame(3); Object.assign(v.entities.wizard, { slots: { 7: 1 }, spells: ["teleport"] });
  assert.match(apply(v, { type: "cast", actor: "wizard", spell: "teleport", slot: 7, node: "x" }, DM).error, /has no world/);
  // No map of the place comes with the cast, and nobody has been there: the DM alone is told, and nobody moves.
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "teleport", slot: 7, node: "tavern", choice: "permanent-circle" }, DM));
  assert.match(told(r), /could not be taken to/); assert.equal(s.place, "keep");
  assert.ok(!viewEvents(r.events, s, PAT).some((e) => e.type === "manual"));
});

test("a player's cast: the ids they were given, no familiarity to choose, and nothing of the roll told", () => {
  const s = game(5); know(s, "very");
  const node = playerNode(s, "tavern");
  const r = ok(tele(s, { node, choice: "permanent-circle" }, PAT));
  assert.match(told(r), /very familiar\)/, "what the player says it knows is not read");
  const seen = json(viewEvents(r.events, s, PAT));
  assert.ok(!/familiar|permanent-circle|On Target/.test(seen), seen);
  const v = json(view(s, PAT));
  assert.ok(!/"familiar"|falsePlaces|"sanctuary"|"links"/.test(v));
});

test("from a Spell Scroll: a player names the place by the id they were given, as with a cast; the world's own id is no place", () => {
  const { s, r } = until(/On Target/, (seed) => { const x = game(seed); know(x, "very"); x.entities.wizard.level = 13; x.entities.wizard.sheet.items = [{ id: "sc", item: "spell-scroll", spell: "teleport" }]; return x; }, (x) => {
    const use = (node) => apply(x, { type: "use", actor: "wizard", item: "sc", node }, lend(x, PAT)), was = json(x);
    for (const node of ["tavern", "nowhere", "pl9"]) { const no = use(node); assert.equal(no.ok, false); assert.match(no.error, /There is no such place/); }
    assert.equal(json(x), was);
    return use(playerNode(x, "tavern"));
  });
  assert.equal(s.place, "tavern"); assert.ok(r.events.some((e) => e.type === "arrived"));
  assert.deepEqual(s.entities.wizard.sheet.items ?? [], []); assert.equal(s.entities.wizard.slots[7], 2);
});

// ---------- out of a fight ----------
const fight = (s) => {
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: near(s, s.entities.wizard.pos, 4) }, DM)).events[0].id;
  ok(apply(s, { type: "startEncounter", center: s.entities.wizard.pos }, DM));
  assert.ok(s.encounter.order.some((o) => o.id === g));
  for (let i = 0; i < 12 && s.encounter.order[s.encounter.turn].id !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }, DM));
  return g;
};
test("out of a fight, everyone: it ends, the foes stay behind with the place, and the table goes", () => {
  const s = game(); const g = fight(s);
  const r = ok(tele(s, { choice: "permanent-circle", targets: ["fighter", "rogue", "cleric"] }));
  assert.equal(s.encounter, null); assert.equal(s.place, "tavern");
  assert.ok(s.parked.keep.entities[g]);
  assert.ok(r.events.some((e) => e.type === "encounterEnd"));
});
test("out of a fight, some: they leave the order and are at the place, and the fight goes on with the next turn", () => {
  const s = game(); fight(s);
  const next = s.encounter.order[(s.encounter.turn + 1) % s.encounter.order.length].id === "cleric" ? null : s.encounter.order[(s.encounter.turn + 1) % s.encounter.order.length].id;
  const r = ok(tele(s, { choice: "permanent-circle", targets: ["cleric"] }));
  assert.equal(s.place, "keep"); assert.ok(s.encounter);
  assert.deepEqual(Object.keys(s.parked.tavern.entities).sort(), ["cleric", "wizard"]);
  assert.equal(s.parked.tavern.crossed, undefined, "a place the party has been to");
  assert.ok(!s.encounter.order.some((o) => ["wizard", "cleric"].includes(o.id)));
  if (next) assert.equal(s.encounter.order[s.encounter.turn].id, next);
  const seen = viewEvents(r.events, s, { role: "player", userId: "sam" });
  assert.ok(seen.some((e) => e.type === "cast" && e.actor === "wizard")); assert.ok(seen.some((e) => e.type === "arrived" && e.ids.includes("wizard")));
  // The fight won, the table goes to those who left.
  ok(apply(s, { type: "endEncounter" }, DM)); ok(apply(s, { type: "goTo", node: "tavern" }, DM));
  assert.ok(s.entities.wizard);
});
test("a foe the party sees teleports out of a fight: it is gone, and players are not told where", () => {
  const s = game(); const g = fight(s);
  Object.assign(s.entities[g], { spells: ["teleport"], slots: { 7: 1 }, slotsMax: { 7: 1 }, abil: { ...s.entities[g].abil }, prof: 4, castAbil: "int" });
  for (let i = 0; i < 12 && s.encounter.order[s.encounter.turn].id !== g; i++) ok(apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }, DM));
  const r = ok(apply(s, { type: "cast", actor: g, spell: "teleport", slot: 7, node: "tavern", choice: "permanent-circle" }, lend(s)));
  assert.equal(s.entities[g], undefined); assert.ok(s.parked.tavern.entities[g]);
  const seen = viewEvents(r.events, s, PAT);
  assert.ok(seen.some((e) => e.type === "vanished" && e.id === g)); assert.ok(!/tavern/i.test(json(seen)));
});

test("off a journey everyone goes together, and it is over", () => {
  const s = game(); know(s, "very");
  ok(apply(s, { type: "journey", route: "road" }, DM));
  bad(s, { targets: ["rogue"] }, /everyone goes together/);
  ok(tele(s, { choice: "permanent-circle", targets: ["fighter", "rogue", "cleric"] }));
  assert.equal(s.journey, null); assert.equal(s.place, "tavern");
});

// ---------- Word of Recall ----------
const recall = (s, extra = {}, ctx = DM) => apply(s, { type: "cast", actor: "cleric", spell: "word-of-recall", slot: 6, ...extra }, lend(s, ctx));
test("Word of Recall: with no sanctuary the slot is spent and nothing happens; cast there with designate it is made, and the next cast goes to the spot", () => {
  const s = game(), c = s.entities.cleric;
  let r = ok(recall(s, { targets: ["fighter"] }));
  assert.equal(c.slots[6], 2); assert.equal(s.place, "keep"); assert.ok(r.events.some((e) => e.type === "note" && /has no effect/.test(e.text)));
  ok(recall(s, { designate: true }, PAT));
  assert.equal(c.slots[6], 1); assert.equal(s.world.sanctuary.cleric.node, "keep");
  const spot = { ...c.pos };
  ok(apply(s, { type: "loadMap", node: "tavern", entry: "door", map: structuredClone(P.maps["tavern-map"]) }, DM));
  PARTY.filter((id) => id !== "cleric").forEach((id, i) => { s.entities[id].pos = near(s, s.entities.cleric.pos, i); });
  r = ok(recall(s, { targets: ["fighter", "wizard"] }, PAT));
  assert.equal(s.place, "keep"); assert.ok(s.parked.tavern.entities.rogue);
  assert.deepEqual([s.entities.cleric, s.entities.fighter, s.entities.wizard].map((e) => gridOf(s.map).dist(e.pos, spot)).sort(), [0, 1, 1]);
  assert.ok(!r.events.some((e) => e.type === "manual" && !e.partial));
});
test("Word of Recall within the sanctuary's own map moves them there, in a fight too; the sixth is refused", () => {
  const s = game(); ok(recall(s, { designate: true }));
  const at = { ...s.entities.cleric.pos }, G = gridOf(s.map);
  const cells = Object.keys(s.map.levels[0].tiles).map((k) => { const [q, r] = k.split(",").map(Number); return { q, r }; }).filter((h) => G.dist(h, at) >= 8);
  let there = null;
  for (const h of cells) { if (apply(s, { type: "place", actor: "cleric", to: h }, DM).ok) { there = h; break; } }
  assert.ok(there);
  ok(recall(s));
  assert.equal(G.dist(s.entities.cleric.pos, at), 0); assert.equal(s.place, "keep");
  assert.match(recall(s, { targets: ["fighter", "rogue", "wizard", "a", "b", "c"] }).error, /up to 5/);
});
// ---------- beyond the arena of a fight, on the same map ----------
// A fight at the keep whose arena is a few cells about the wizard, a free cell far outside it, and the turn the wizard's or the cleric's.
function lockedFight(seed, turn) {
  const s = game(seed); s.entities.cleric.spells = ["word-of-recall"];
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: near(s, s.entities.wizard.pos, 4) }, DM)).events[0].id;
  ok(apply(s, { type: "startEncounter", center: s.entities.wizard.pos }, DM));
  const G = gridOf(s.map), c = s.entities.wizard.pos;
  for (const k of Object.keys(s.encounter.arena)) { const [q, r] = k.split(",").map(Number); if (G.dist({ q, r }, c) > 2) delete s.encounter.arena[k]; }
  for (let i = 0; i < 12 && s.encounter.order[s.encounter.turn].id !== turn; i++) ok(apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }, DM));
  const busy = Object.values(s.entities).map((e) => `${e.pos.q},${e.pos.r}`);
  const far = Object.keys(s.map.levels[0].tiles).map((k) => { const [q, r] = k.split(",").map(Number); return { q, r }; })
    .filter((h) => G.dist(h, c) >= 6 && !busy.includes(`${h.q},${h.r}`));
  return { s, g, far };
}
const inOrder = (s) => s.encounter.order.map((o) => o.id);
test("Word of Recall on the same map, out of the arena: those who go leave the order, the fight goes on, and the arena does not hold them", () => {
  const { s, far } = lockedFight(3, "cleric"), at = far[0];
  s.world.sanctuary = { cleric: { node: "keep", at: { ...at, z: 0, level: s.map.levels[0].id } } };
  const r = ok(recall(s, { targets: ["fighter"] }, PAT));
  assert.ok(s.encounter); assert.ok(!inOrder(s).some((id) => ["cleric", "fighter"].includes(id))); assert.ok(inOrder(s).includes("rogue"));
  assert.ok(gridOf(s.map).dist(s.entities.cleric.pos, at) <= 1);
  assert.notEqual(s.encounter.order[s.encounter.turn]?.id, "cleric");
  const seen = json(viewEvents(r.events, s, PAT)); assert.match(seen, /arrive at the sanctuary of/); assert.match(seen, /out of the fight/);
  const G = gridOf(s.map), step = G.range(s.entities.cleric.pos, 1).find((h) => G.dist(h, s.entities.cleric.pos) === 1 && !s.encounter.arena[`${h.q},${h.r}`] && apply(structuredClone(s), { type: "move", actor: "cleric", to: h }, PAT).ok);
  assert.ok(step, "the cleric can walk");
});
test("Word of Recall on the same map with all of the party: the fight ends", () => {
  const { s, g, far } = lockedFight(3, "cleric"), at = far[0], c = s.entities.cleric.pos, room = [0, 1, 2, 3, 4, 5].map((i) => near(s, c, i)).filter((h) => h.q !== undefined);
  ["fighter", "rogue", "wizard"].forEach((id, i) => { s.entities[id].pos = { ...room[i], z: c.z }; });
  s.world.sanctuary = { cleric: { node: "keep", at: { ...at, z: 0, level: s.map.levels[0].id } } };
  const r = ok(recall(s, { targets: ["fighter", "rogue", "wizard"] }));
  assert.equal(s.encounter, null); assert.ok(s.entities[g]); assert.ok(r.events.some((e) => e.type === "encounterEnd" && e.result === "ended"));
});
test("Teleport to a space beyond the arena is refused, and nothing is spent: nobody is left in the order out there", () => {
  const { s, far } = lockedFight(3, "wizard");
  bad(s, { node: undefined, choice: "permanent-circle", hex: far[0] }, /The arena is locked until the fight ends/);
  bad(s, { node: undefined, choice: "permanent-circle", hex: far[0], targets: ["cleric"] }, /The arena is locked until the fight ends/);
});
test("one who is Stunned cannot be willing for a player's cast, across the world as within the map; the DM's cast is the DM's word", () => {
  const s = game(); know(s, "very"); s.entities.fighter.owner = "pat"; ok(apply(s, { type: "condition", actor: "fighter", condition: "stunned", on: true }, DM));
  for (const extra of [{ node: playerNode(s, "tavern") }, { node: undefined, choice: "very-familiar", hex: near(s, s.entities.wizard.pos, 5) }]) bad(s, { ...extra, targets: ["fighter"] }, /cannot be willing: it is unconscious or incapacitated/, PAT);
  assert.ok(tele(s, { choice: "permanent-circle", targets: ["fighter"] }).ok); assert.equal(s.place, "tavern");
});
test("an arrival that is refused: the players are told it has taken nobody anywhere yet, and not why", () => {
  const s = game(); know(s, "very");
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "teleport", slot: 7, node: "tavern", choice: "permanent-circle" }, DM)), seen = viewEvents(r.events, s, PAT);
  assert.equal(s.place, "keep"); assert.ok(seen.some((e) => e.type === "note" && /has not taken anyone anywhere yet: the DM settles it/.test(e.text))); assert.doesNotMatch(json(seen), /tavern|Kettle/i);
});
test("a homebrew teleport with a familiarity and no `node` still wants its choice, whatever place the cast names", () => {
  const def = { ...structuredClone(SPELLS.teleport.def), id: "hb-hop", name: "Hop", source: "Homebrew" }; delete def.effects[0].node;
  const s = game(); SPELLS["hb-hop"] = { ...SPELLS.teleport, id: "hb-hop", name: "Hop", def };
  try {
    s.entities.wizard.spells = ["hb-hop"];
    const r = apply(s, { type: "cast", actor: "wizard", spell: "hb-hop", slot: 7, node: "tavern" }, DM);
    assert.equal(r.ok, false); assert.match(r.error, /familiarity/i);
  } finally { delete SPELLS["hb-hop"]; }
});

test("the DM sets a sanctuary and takes it away; one at an entry or a pin; a table with no world keeps the spell by hand", () => {
  const s = game();
  ok(apply(s, { type: "atlasEdit", op: "known", do: "sanctuary", who: "cleric", node: "tavern", entry: "door" }, DM));
  assert.deepEqual(s.world.sanctuary.cleric, { node: "tavern", entry: "door" });
  assert.equal(apply(s, { type: "atlasEdit", op: "known", do: "sanctuary", who: "cleric", node: "tavern", entry: "roof" }, DM).ok, false);
  assert.equal(ok(recall(s)).events.find((e) => e.type === "arrived").entry, "door");
  ok(apply(s, { type: "atlasEdit", op: "known", do: "sanctuary", who: "cleric", take: true }, DM));
  assert.equal(s.world.sanctuary, undefined);
  for (const a of [{ type: "atlasEdit", op: "known", do: "sanctuary", who: "cleric", node: "keep" }, { type: "atlasEdit", op: "known", do: "level", who: "cleric", node: "keep", level: "very" }, { type: "atlasEdit", op: "known", do: "link", who: "cleric", node: "keep", item: "x" }]) assert.match(apply(s, a, PAT).error, /Only the DM/);
  const v = newGame(3); Object.assign(v.entities.cleric, { slots: { 6: 1 }, spells: ["word-of-recall"] });
  const r = ok(apply(v, { type: "cast", actor: "cleric", spell: "word-of-recall", slot: 6 }, DM));
  assert.ok(r.events.some((e) => e.type === "manual" && !e.partial && /DM moves the tokens/.test(e.text)));
});

test("what is known is kept through a new pack, but for places it lacks; a creature that is removed takes its own with it; an old save is brought up to date", () => {
  const s = game(); know(s, "very"); know(s, "very", "port", "rogue");
  ok(apply(s, { type: "atlasEdit", op: "known", do: "link", who: "rogue", item: "Mat", node: "tavern" }, DM)); ok(apply(s, { type: "atlasEdit", op: "known", do: "sanctuary", who: "cleric", node: "tavern" }, DM));
  const ix = structuredClone(indexOf(STORED, W.hash)); delete ix.nodes.tavern;
  ix.nodes.port.pins = []; ix.routes = [];
  const r = ok(apply(s, { type: "worldIndex", index: ix }, DM));
  assert.match(r.events.find((e) => e.type === "worldLoaded").text, /was dropped/);
  assert.equal(s.world.familiar.wizard.tavern, undefined); assert.equal(s.world.familiar.rogue.port, "very"); assert.equal(s.world.links, undefined); assert.equal(s.world.sanctuary, undefined);
  ok(apply(s, { type: "remove", actor: "rogue" }, DM));
  assert.equal(s.world.familiar.rogue, undefined); assert.ok(s.world.familiar.wizard);
  const old = game(); delete old.world.familiar; old.version = 37;
  migrate(old);
  assert.equal(old.version, 43); assert.equal(old.world.familiar.rogue.keep, "once");
});
