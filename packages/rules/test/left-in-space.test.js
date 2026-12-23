// #1478 (DEBT T225 (1)(2), T227 (1)(2)): what #1458 and #1461 left. A creature the party knows of that a drag, a push or a pull leaves in the space of a creature the party does not know of stays there until
// the DM settles; this file probes what happens next, and holds the two things that were wrong.
// (1) Probes, no difference found: the moved creature's own next move, an area laid on the shared space, and what the hidden creature then does, for a party creature and for a foe the party sees, each
//     held to the same table with the hidden creature dead and with nobody there. Where players learn of the creature it is by a rule that tells of it wherever it stands (docs/specs/hidden-information.md,
//     section 5: an area that catches a creature the DM hid finds it; one the DM moves into an arena joins the fight, shown; a creature that took the Hide action and attacks is hiding no longer).
// (2) Fixed: the DM's note for a drag was told of any held creature standing in such a space, one the DM put there by hand included. Now only of one the walk's own pull left there.
// (3) Probed under `rooms` and `light`, and fixed where it differed: `push` asked once, at the start, whether the party knows of the creature it moves. A creature the party sees, pushed into a room not
//     revealed or into the dark, is moved all the way as if creatures the party does not know of were not there: the same bytes, kept as passing tests. The other way round differed: a creature in the dark
//     pulled into the light was moved on the real state, so a creature the DM hid in the light stopped it short and players were sent where. Now `passedOver` is asked the whole move. And a party creature
//     pushed into a room not revealed, or carrying its light into the dark, onto a creature the move's own end then shows, was left in its space with nobody told: the DM is told now.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../src/ai.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";
import { unknown } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const key = (h) => `${h.q},${h.r}`;
const hex = (k) => { const [q, r] = k.split(",").map(Number); return { q, r }; };
const turnOf = (s, id) => { for (let i = 0; i < 30 && current(s) !== id; i++) must(s, { type: "endTurn", actor: current(s) }); assert.equal(current(s), id); };
const PARTY = ["wizard", "fighter", "rogue", "cleric"];
const WHO = ["alive", "dead", "nobody"];

// Open grass, nothing on it but the party (wizard Tavin, fighter, rogue, cleric) at `party`, all Pat's. `rule`: "rooms" with a room not revealed over every cell from column `edge` on, or "light" with the
// level dark and nobody seeing in the dark.
function field(party, rule = null, edge = 4) {
  const s = newGame(5), lv = s.map.levels[0];
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  must(s, { type: "setting", key: "autoEngage", value: false });
  PARTY.forEach((id, i) => { must(s, { type: "place", actor: id, to: party[i] }); s.entities[id].owner = "pat"; });
  Object.assign(s.entities.wizard, { slots: { 1: 4, 2: 3, 3: 3 }, slotsMax: { 1: 4, 2: 3, 3: 3 } });
  s.entities.wizard.spells.push("thunderwave", "fireball", "shatter", "moonbeam", "web");
  if (rule === "rooms") {
    s.map.regions.push({ id: "yard", name: "Yard", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => hex(k).q < edge), revealed: true });
    s.map.regions.push({ id: "room", name: "Room", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => hex(k).q >= edge), revealed: false });
  }
  if (rule === "light") { s.settings.sight = "light"; lv.light = "dark"; for (const id of PARTY) s.entities[id].senses = {}; }
  return s;
}
// The creature the party does not know of, a goblin put on `at` by hand once the fight is on (so it is not in it). `who`: "alive", "dead", "nobody". `hid`: the DM hid it; otherwise it is unknown only for
// where it stands (a room not revealed, the dark).
function lurk(s, who, at, hid = true) {
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: -9, r: 0 }, name: "Lurker", ...(hid ? { hidden: true } : {}) });
  const l = byName(s, "Lurker");
  l.pos = { ...at, z: 0 };
  if (who === "dead") { l.hp = 0; l.dead = true; }
  if (who === "nobody") delete s.entities[l.id];
  else if (who === "alive") assert.ok(unknown(s, l) && !s.encounter?.order.some((o) => o.id === l.id), "the party does not know of it, and it is not in the fight");
}
// What Pat is sent of an action and what it left: the events as Pat is sent them, Pat's whole view, and the dice.
const sent = (s, r) => JSON.stringify({ ok: r.ok, error: r.error ?? null, events: r.ok ? viewEvents(r.events, s, PAT) : null, view: view(s, PAT), rng: s.rng });
// And then the next roll a player makes.
const after = (s, r) => { const out = sent(s, r); must(s, { type: "check", actor: "cleric", skill: "athletics" }); return out + s.rng; };
const notes = (r) => (r.events ?? []).filter((x) => x.type === "manual" && x.name !== "Cover" && /(does|did) not know of/.test(x.text ?? ""));
const pathOf = (r, id) => (r.events ?? []).filter((x) => x.type === "moved" && x.id === id).flatMap((x) => x.path).map(key);

// ---------- (1) what follows a shared space ----------
// Each leaves a creature the party knows of in the hidden goblin's space, the DM told: { s, moved, cell }.
const LEFT = {
  // The party's fighter shoves the party's wizard from 0,0 to -1,0.
  "a Shove leaves the party's wizard": (who, hid) => {
    const s = field([{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 6, r: 0 }, { q: 6, r: 2 }]);
    s.entities.wizard.saveBonus = { str: -40, dex: -40 };
    must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Foe" });
    must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
    turnOf(s, "fighter");
    hid(s, who, hex("-1,0"));
    const r = must(s, { type: "attack", actor: "fighter", attack: "unarmed-strike", option: "shove", shove: "push", target: "wizard" });
    return { s, r, moved: "wizard", cell: "-1,0" };
  },
  // The wizard's Thunderwave pushes `Seen`, a goblin the party sees, from 2,0 to 4,0.
  "Thunderwave leaves a goblin the party sees": (who, hid) => {
    const s = field([{ q: 0, r: 0 }, { q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }]);
    must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 }, name: "Seen" });
    const g = byName(s, "Seen"); g.hp = g.maxHp = 200; g.saveBonus = { con: -40, dex: -40 };
    must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
    turnOf(s, "wizard");
    hid(s, who, hex("4,0"));
    const r = must(s, { type: "cast", actor: "wizard", spell: "thunderwave", hex: { q: 1, r: 0 } });
    must(s, { type: "endTurn", actor: "wizard" });
    return { s, r, moved: g.id, cell: "4,0" };
  },
  // `Frog`, a Giant Frog the party sees, holds the wizard and drags it from 1,0 to -2,0.
  "a frog's drag leaves the party's wizard": (who, hid) => {
    const s = field([{ q: 1, r: 0 }, { q: 5, r: 1 }, { q: 4, r: 3 }, { q: 3, r: 4 }]);
    must(s, { type: "spawn", monster: "giant-frog", at: { q: 0, r: 0 }, name: "Frog" });
    const frog = byName(s, "Frog");
    s.entities.wizard.cond.grappled = { source: frog.id, holds: [{ by: frog.id, with: "bite", escape: 11, range: 5 }] };
    must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
    turnOf(s, frog.id);
    hid(s, who, hex("-2,0"));
    const r = must(s, { type: "move", actor: frog.id, to: hex("-3,0") });
    return { s, r, moved: "wizard", cell: "-2,0", held: true };
  },
};
const dmHid = (s, who, at) => lurk(s, who, at, true);
const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1], [2, 0], [-2, 0], [0, 2], [0, -2]];
const hexes = (cell) => AROUND.map(([q, r]) => ({ q: hex(cell).q + q, r: hex(cell).r + r }));

for (const [name, left] of Object.entries(LEFT)) {
  test(`${name} in a hidden creature's space: the DM is told, and its own next move tells players nothing`, () => {
    const a0 = left("alive", dmHid);
    assert.equal(key(a0.s.entities[a0.moved].pos), a0.cell, "the hidden case happened: it stands in the creature's space");
    assert.equal(notes(a0.r).length, 1, "and the DM was told");
    let went = 0;
    for (const to of hexes(a0.cell)) {
      const [a, d, n] = WHO.map((who) => {
        const x = left(who, dmHid), e = x.s.entities[x.moved];
        turnOf(x.s, x.moved);
        const r = apply(x.s, { type: "move", actor: x.moved, to }, e.side === "party" ? PAT : DM);
        return { ...x, r2: r, out: after(x.s, r) };
      });
      assert.equal(a.out, n.out, `to ${key(to)}: the same with the creature alive as with nobody there`);
      assert.equal(d.out, n.out, `to ${key(to)}: and with it dead`);
      assert.equal(notes(a.r2).length, 0, "the DM is told nothing more for leaving");
      if (n.r2.ok) { went++; assert.equal(key(n.s.entities[n.moved].pos), key(to)); } else assert.ok(a.held || /occupied/.test(n.r2.error), `refused only for the held wizard, or onto a cell where a creature the party sees stands: ${n.r2.error}`);
      const l = byName(a.s, "Lurker");
      assert.ok(unknown(a.s, l) && key(l.pos) === a.cell && l.hp === l.maxHp, "the creature is where it was, untouched and unknown");
    }
    assert.equal(went > 0, !a0.held, "it walked out of the space (the wizard the frog holds has Speed 0 in every world)");
  });
}

test("a goblin the party sees, left in a hidden creature's space: the brain's turn for it is the same as with nobody there", () => {
  const [a, d, n] = WHO.map((who) => {
    const x = LEFT["Thunderwave leaves a goblin the party sees"](who, dmHid);
    turnOf(x.s, x.moved);
    const act = aiStep(x.s, x.moved);
    return { ...x, act: JSON.stringify(act), out: after(x.s, must(x.s, act)) };
  });
  assert.equal(a.act, n.act, "the same action");
  assert.equal(d.act, n.act);
  assert.match(n.act, /"type":"move"/, "it moves out of the space");
  assert.equal(a.out, n.out);
  assert.equal(d.out, n.out);
});

// An area laid on the shared space. A creature the DM hid that an aimed area catches is found (hidden-information.md, section 5; DEBT T240 (1)): that is the engine's rule wherever it stands, so with it
// alive players are told of it, and of nothing else: what Pat is sent that is not about the creature found is what Pat is sent with nobody there. Dead, it is no creature: the same bytes.
const notAbout = (events, id) => events.filter((e) => e.id !== id && e.target !== id && e.actor !== id).map((e) => (Array.isArray(e.targets) ? { ...e, targets: e.targets.filter((x) => x !== id) } : e));
for (const [name, left] of Object.entries(LEFT)) for (const spell of ["fireball", "shatter", "moonbeam"]) {
  test(`${name} in a hidden creature's space, and ${spell} is laid on it: the area finds the creature as it does anywhere, and tells nothing else`, () => {
    const [a, d, n] = WHO.map((who) => {
      const x = left(who, dmHid);
      if (current(x.s) === "wizard") must(x.s, { type: "endTurn", actor: "wizard" });
      turnOf(x.s, "wizard");
      x.s.entities.wizard.cond = {};                                       // the frog's hold is let go, so that the wizard casts in every world alike
      const r = apply(x.s, { type: "cast", actor: "wizard", spell, hex: hex(x.cell), slot: 3 }, PAT);
      assert.ok(r.ok, r.error);
      return { ...x, r2: r, pat: viewEvents(r.events, x.s, PAT), out: sent(x.s, r) };
    });
    assert.equal(d.out, n.out, "dead, it is no creature: the same bytes");
    const l = byName(a.s, "Lurker");
    assert.ok(!unknown(a.s, l), "the hidden case happened: the area caught the creature and found it");
    assert.equal(a.pat[0].type, "revealed");
    assert.equal(a.pat[0].id, l.id);
    assert.ok(n.pat.some((e) => e.type === "cast" && e.targets.includes(n.moved)), "the creature left there is caught in every world");
    // The dice the creature found draws come after the others', so what is not about it is the same to the die.
    // #2057: a foe hurt and still standing holds a won fight open, in its order or not. Where the spell kills the last foe of the fight, the creature found and hurt is such a foe: no end of the fight with it alive.
    const open = l.hp > 0 && l.hp < l.maxHp && n.pat.some((e) => e.type === "encounterEnd");
    if (open) assert.ok(a.s.encounter && !a.pat.some((e) => e.type === "encounterEnd"), "the fight goes on");
    const others = open ? n.pat.filter((e) => e.type !== "encounterEnd") : n.pat;
    assert.equal(JSON.stringify(notAbout(a.pat, l.id).map((e) => e.type)), JSON.stringify(others.map((e) => e.type)), "the same events but the creature's own");
    assert.equal(JSON.stringify(notAbout(a.pat, l.id).filter((e) => e.type === "cast")), JSON.stringify(n.pat.filter((e) => e.type === "cast")), "the same area, and the same others caught");
  });
}

// A lasting area that catches nobody as it is laid (Web: a creature in it saves at the start of its turn) says nothing of the creature, which has no turn.
for (const [name, left] of Object.entries(LEFT)) test(`${name} in a hidden creature's space, and Web is laid on it: the same bytes with the creature alive, dead and gone`, () => {
  const [a, d, n] = WHO.map((who) => {
    const x = left(who, dmHid);
    if (current(x.s) === "wizard") must(x.s, { type: "endTurn", actor: "wizard" });
    turnOf(x.s, "wizard");
    x.s.entities.wizard.cond = {};
    const r = apply(x.s, { type: "cast", actor: "wizard", spell: "web", hex: hex(x.cell), slot: 2 }, PAT);
    assert.ok(r.ok, r.error);
    let out = sent(x.s, r);
    for (let i = 0; i < 8; i++) { const id = current(x.s), act = (x.s.entities[id].side === "party" ? null : aiStep(x.s, id)) ?? { type: "endTurn", actor: id }; const t = apply(x.s, act, DM); out += sent(x.s, t.ok ? t : must(x.s, { type: "endTurn", actor: id })); }
    return { ...x, out: out + after(x.s, { ok: true, events: [] }) };
  });
  assert.equal(a.out, n.out);
  assert.equal(d.out, n.out);
  const l = byName(a.s, "Lurker");
  assert.ok(unknown(a.s, l) && l.hp === l.maxHp, "the creature is still unknown and untouched");
});

// The hidden creature's own turn. One the DM hid is in no fight and has no turn; what the DM does with it by hand is the DM's: moved in the arena it joins the fight, shown (section 5: "One that only
// moves stays hidden unless it walks into an arena"), from the shared space as from a cell of its own.
test("the DM moves the creature it hid out of the shared space: it joins the fight, shown, as it does from a cell of its own", () => {
  const types = (free) => {
    const x = LEFT["a Shove leaves the party's wizard"]("alive", (s, who, at) => lurk(s, who, free ? hex("-3,2") : at, true)), l = byName(x.s, "Lurker");
    const r = must(x.s, { type: "move", actor: l.id, to: { q: l.pos.q, r: l.pos.r + 1 } });
    assert.ok(!unknown(x.s, l) && x.s.encounter.order.some((o) => o.id === l.id));
    return JSON.stringify(viewEvents(r.events, x.s, PAT).map((e) => e.type));
  };
  assert.equal(types(false), JSON.stringify(["revealed", "moved", "joined"]));
  assert.equal(types(true), types(false));
});
// One that takes turns and that the party does not know of took the Hide action. A twin cannot vary a creature that takes turns (DEBT T240 (2)), so it is held to the same table with the creature hiding
// somewhere else: its step out of the shared space and the end of its turn are the same bytes; an attack from there ends its hiding, as an attack does from anywhere.
test("a creature that took the Hide action shares the wizard's space: its step away and its end of turn tell players nothing; its attack ends its hiding", () => {
  const table = (at, what) => {
    const s = field([{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 6, r: 0 }, { q: 6, r: 2 }]);
    s.entities.wizard.saveBonus = { str: -40, dex: -40 };
    must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Foe" });
    must(s, { type: "spawn", monster: "goblin-warrior", at: { q: -5, r: 3 }, name: "Lurker" });
    must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
    const l = byName(s, "Lurker");
    Object.assign(l, { hiding: { dc: 30 }, pos: { ...at, z: 0 } });
    assert.ok(unknown(s, l) && s.encounter.order.some((o) => o.id === l.id), "it is in the fight, and the party does not know of it");
    turnOf(s, "fighter");
    const r0 = must(s, { type: "attack", actor: "fighter", attack: "unarmed-strike", option: "shove", shove: "push", target: "wizard" });
    assert.equal(key(s.entities.wizard.pos), "-1,0");
    turnOf(s, l.id);
    const act = what === "step" ? { type: "move", actor: l.id, to: { q: at.q, r: at.r + 1 } } : what === "end" ? { type: "endTurn", actor: l.id } : aiStep(s, l.id);
    const r = must(s, act);
    return { s, l, r0, r, pat: viewEvents(r.events, s, PAT), out: after(s, r) };
  };
  const SHARED = { q: -1, r: 0 }, FAR = { q: -5, r: 3 };
  assert.equal(notes(table(SHARED, "end").r0).length, 1, "the hidden case happened: the wizard was pushed into its space");
  for (const what of ["step", "end"]) {
    const a = table(SHARED, what), b = table(FAR, what);
    assert.equal(a.out, b.out, `${what}: the same bytes as with the creature hiding somewhere else`);
    assert.ok(unknown(a.s, a.l));
  }
  const c = table(SHARED, "brain");
  assert.deepEqual(c.pat.slice(0, 2).map((e) => e.type), ["unhidden", "attack"], "the brain attacks the wizard it stands on, and is hiding no longer");
});

// ---------- (2) the drag's note is only for a creature the drag put there ----------
// `Frog` at 0,0 holds the wizard at 1,0.
function frogTable(at, who = "alive", wizard = { q: 1, r: 0 }) {
  const s = field([wizard, { q: 5, r: 1 }, { q: 4, r: 3 }, { q: 3, r: 4 }]);
  must(s, { type: "spawn", monster: "giant-frog", at: { q: 0, r: 0 }, name: "Frog" });
  const frog = byName(s, "Frog");
  s.entities.wizard.cond.grappled = { source: frog.id, holds: [{ by: frog.id, with: "bite", escape: 11, range: 5 }] };
  must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
  turnOf(s, frog.id);
  lurk(s, who, at);
  return { s, frog: frog.id };
}
const DRAGGED = /^Tavin, which Frog holds and drags, is in the space where Lurker stands, which the party does not know of\./;

test("a held wizard that stood in a hidden creature's space before the walk, and is not pulled, is not told of: the drag did not put it there (DEBT T225 (2))", () => {
  // The DM put the creature on the wizard's own cell by hand. The frog steps from 0,0 to 1,-1, still beside the wizard: nothing is pulled.
  const { s, frog } = frogTable({ q: 1, r: 0 });
  const r = must(s, { type: "move", actor: frog, to: { q: 1, r: -1 } });
  assert.equal(key(s.entities.wizard.pos), "1,0", "the hidden case happened: the wizard was not pulled, and stands where the creature does");
  assert.deepEqual(pathOf(r, "wizard"), []);
  assert.equal(notes(r).length, 0, "the DM is told of nothing the walk did not do");
  // Pulled out of it, and into it: only the second is told.
  const out = must(s, { type: "move", actor: frog, to: { q: 1, r: -2 } });
  assert.equal(key(s.entities.wizard.pos), "1,-1");
  assert.equal(notes(out).length, 0);
  const b = frogTable({ q: 1, r: -1 });
  const back = must(b.s, { type: "move", actor: b.frog, to: { q: 0, r: -1 } });
  assert.equal(key(b.s.entities.wizard.pos), "1,-1", "pulled into the creature's space");
  assert.equal(notes(back).length, 1);
  assert.match(notes(back)[0].text, DRAGGED);
});

test("a wizard the walk's first step pulls into a hidden creature's space is still told of when a later step of the same walk does not pull it; told once, under the mover's name", () => {
  // Forest on 1,-1 turns the frog's own way round it: 0,0 to 0,-1 (the wizard is pulled from 1,0 into 1,-1, where the creature stands), then to 1,-2, still beside the wizard.
  const walk = (who) => {
    const { s, frog } = frogTable({ q: 1, r: -1 }, who);
    s.map.levels[0].tiles["1,-1"] = { t: "forest" };
    const r = must(s, { type: "move", actor: frog, to: { q: 1, r: -2 } });
    return { s, frog, r, out: after(s, r) };
  };
  const a = walk("alive"), n = walk("nobody"), d = walk("dead");
  assert.deepEqual(pathOf(a.r, a.frog), ["0,-1", "1,-2"], "the frog went round");
  assert.deepEqual(pathOf(a.r, "wizard"), ["1,-1"], "the wizard was pulled once, by the first step");
  assert.equal(notes(a.r).length, 1, "one note, though the second step pulled nothing");
  assert.match(notes(a.r)[0].text, DRAGGED);
  assert.equal(notes(a.r)[0].actor, a.frog);
  assert.equal(a.out, n.out, "and players are sent the same as with nobody there");
  assert.equal(d.out, n.out);
  assert.equal(notes(n.r).length + notes(d.r).length, 0);
  // A later move that does not pull it says nothing again: the DM was told when it was left there.
  const { s, frog } = frogTable({ q: 1, r: -1 });
  assert.equal(notes(must(s, { type: "move", actor: frog, to: { q: 0, r: -1 } })).length, 1);
  assert.equal(notes(must(s, { type: "move", actor: frog, to: { q: 1, r: -2 } })).length, 0);
  assert.equal(key(s.entities.wizard.pos), "1,-1");
});

// ---------- (3) a push asked once: into a room not revealed, into the dark, and out of the dark ----------
// The wizard at 0,0 casts Thunderwave at `Seen`, a goblin the party sees at 3,0, the far end of the cube: pushed 10 feet, 4,0 then 5,0. Under `rooms` both are in a room not revealed; under `light` the
// wizard's light reaches 3,0 and no further.
function intoTheUnseen(rule, who, at, hid) {
  const s = field([{ q: 0, r: 0 }, { q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }], rule);
  if (rule === "light") s.entities.wizard.light = { bright: 15, dim: 0 };
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Seen" });
  const g = byName(s, "Seen"); g.hp = g.maxHp = 200; g.saveBonus = { con: -40 };
  assert.ok(!unknown(s, g), "the party knows of the goblin");
  must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
  turnOf(s, "wizard");
  lurk(s, who, at, hid);
  const r = must(s, { type: "cast", actor: "wizard", spell: "thunderwave", hex: { q: 2, r: 0 } });
  return { s, r, g, out: after(s, r) };
}
for (const rule of ["rooms", "light"]) for (const hid of [false, true]) for (const at of ["4,0", "5,0"]) {
  test(`a goblin the party sees is pushed ${rule === "rooms" ? "into a room not revealed" : "out of the light into the dark"}, a creature ${hid ? "the DM hid" : "nobody has seen"} at ${at}: moved all the way as with nobody there`, () => {
    const [a, d, n] = WHO.map((who) => intoTheUnseen(rule, who, hex(at), hid));
    assert.deepEqual(pathOf(n.r, n.g.id), ["4,0", "5,0"]);
    assert.deepEqual(pathOf(a.r, a.g.id), ["4,0", "5,0"], "the hidden case happened: it went by the creature's cell, though the party lost sight of it on the way");
    assert.ok(unknown(a.s, a.g), "and the party no longer knows of it");
    assert.equal(a.out, n.out, "the same bytes and the same dice");
    assert.equal(d.out, n.out);
    assert.equal(notes(a.r).length, at === "5,0" ? 1 : 0, "the DM is told where it ends in a living creature's space");
    assert.equal(notes(d.r).length + notes(n.r).length, 0);
  });
}

// The other way round. `Dark`, a goblin in the fight that stands in the dark at 5,0, is harpooned by a Merrow the party sees at 0,0 and pulled 15 feet: 4,0, then 3,0 and 2,0 in the wizard's light.
function outOfTheDark(who, at, hid) {
  const s = field([{ q: -1, r: 2 }, { q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }], "light");
  s.entities.wizard.light = { bright: 20, dim: 0 };
  must(s, { type: "spawn", monster: "merrow", at: { q: 0, r: 0 }, name: "Merrow" });
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Dark" });
  const d = byName(s, "Dark"), m = byName(s, "Merrow"); d.ac = 1; d.hp = d.maxHp = 200;
  must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
  turnOf(s, m.id);
  assert.ok(unknown(s, d) && !unknown(s, m), "the party sees the Merrow, and not the goblin in the dark");
  lurk(s, who, at, hid);
  const r = must(s, { type: "act", actor: m.id, action: "harpoon-thrown", target: d.id });
  return { s, r, d, out: after(s, r) };
}
for (const [at, hid, shared] of [["3,0", true, false], ["2,0", true, true], ["4,0", false, false], ["4,0", true, false]]) {
  test(`a goblin in the dark is pulled into the light past a creature ${hid ? "the DM hid" : "in the dark"} at ${at}: where it comes into view says nothing of it (DEBT T227 (2))`, () => {
    const [a, d, n] = WHO.map((who) => outOfTheDark(who, hex(at), hid));
    assert.deepEqual(pathOf(n.r, n.d.id), ["4,0", "3,0", "2,0"]);
    assert.ok(!unknown(n.s, n.d) && viewEvents(n.r.events, n.s, PAT).some((e) => e.type === "moved" && e.id === n.d.id), "with nobody there it is pulled into the light, and players are sent it");
    assert.deepEqual(pathOf(a.r, a.d.id), ["4,0", "3,0", "2,0"], "the hidden case happened: it was pulled by the creature's cell, as with nobody there");
    assert.equal(a.out, n.out, "the same bytes and the same dice");
    assert.equal(d.out, n.out);
    const l = byName(a.s, "Lurker");
    assert.ok(unknown(a.s, l) && key(l.pos) === at && l.hp === l.maxHp, "the creature is where it was, untouched and unknown");
    assert.equal(notes(a.r).length, shared ? 1 : 0, "the DM is told where it ends in the creature's space");
    if (shared) assert.match(notes(a.r)[0].text, /^Dark was pulled into the space where Lurker stands, which the party does not know of\./);
    assert.equal(notes(d.r).length + notes(n.r).length, 0);
  });
}
test("a pull the party sees nothing of is made on the real state: a goblin in the dark pulled toward a Merrow in the dark is stopped by the creature in its way", () => {
  const pull = (who) => {
    const s = field([{ q: -6, r: -2 }, { q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }], "light");
    must(s, { type: "spawn", monster: "merrow", at: { q: 0, r: 0 }, name: "Merrow" });
    must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Dark" });
    const d = byName(s, "Dark"), m = byName(s, "Merrow"); d.ac = 1; d.hp = d.maxHp = 200;
    must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
    turnOf(s, m.id);
    assert.ok(unknown(s, d) && unknown(s, m));
    lurk(s, who, hex("3,0"), false);
    const r = must(s, { type: "act", actor: m.id, action: "harpoon-thrown", target: d.id });
    return { s, r, d };
  };
  const a = pull("alive"), n = pull("nobody");
  assert.equal(key(n.d.pos), "2,0");
  assert.equal(key(a.d.pos), "4,0", "stopped short of the creature, as the rules have it");
  assert.equal(notes(a.r).length, 0);
  assert.deepEqual(viewEvents(a.r.events, a.s, PAT).filter((e) => e.type === "moved"), [], "and players are sent nothing of it");
});

// And the way the real state would turn it counts too. `Dark` at 5,-2 is pulled toward the Merrow by 4,-2, 3,-2 and 2,-1, all in the dark; the fighter at 4,0 carries a light that falls on 4,-1 and not on
// that way. A creature nobody has seen on 4,-2 would turn the pull aside onto 4,-1, into the light: with nobody there players are sent nothing of the pull, so it is made as with nobody there.
test("a creature in the dark does not turn a pull in the dark aside into the light: the pull goes as with nobody there, and players are sent nothing of it", () => {
  const pull = (who) => {
    const s = field([{ q: -6, r: -2 }, { q: 4, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }], "light");
    s.entities.fighter.light = { bright: 5, dim: 0 };
    must(s, { type: "spawn", monster: "merrow", at: { q: 0, r: 0 }, name: "Merrow" });
    must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 5, r: -2 }, name: "Dark" });
    const d = byName(s, "Dark"), m = byName(s, "Merrow"); d.ac = 1; d.hp = d.maxHp = 200;
    must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
    turnOf(s, m.id);
    assert.ok(unknown(s, d) && unknown(s, m));
    lurk(s, who, hex("4,-2"), false);
    const r = must(s, { type: "act", actor: m.id, action: "harpoon-thrown", target: d.id });
    return { s, r, d, out: after(s, r) };
  };
  const [a, d, n] = WHO.map(pull);
  assert.deepEqual(pathOf(n.r, n.d.id), ["4,-2", "3,-2", "2,-1"]);
  assert.deepEqual(viewEvents(n.r.events, n.s, PAT), [], "with nobody there players are sent nothing");
  assert.deepEqual(pathOf(a.r, a.d.id), ["4,-2", "3,-2", "2,-1"], "the hidden case happened: pulled by the creature's cell and not turned aside");
  assert.equal(a.out, n.out);
  assert.equal(d.out, n.out);
  // The cell it would have been turned onto is in the light: a creature standing there is one the party sees.
  const s = pull("nobody").s;
  byName(s, "Dark").pos = { q: 4, r: -1, z: 0 };
  assert.ok(!unknown(s, byName(s, "Dark")), "4,-1 is in the fighter's light");
});

// A party creature pushed where the party could not see. The party's cleric at 0,0 casts Thunderwave at the party's own wizard at 3,0: pushed 4,0 then 5,0. Under `rooms` the room begins at 5,0, so the
// second step is into it and the room is revealed; under `light` the wizard carries the only light that reaches there. A goblin nobody has seen stands on 5,0: passed over, since the party did not know of it
// when the push began, and shown by the push's own end.
function partyPushed(rule, who) {
  const s = field([{ q: 3, r: 0 }, { q: -6, r: 0 }, { q: -6, r: 2 }, { q: 0, r: 0 }], rule, 5);
  if (rule === "light") { s.entities.wizard.light = { bright: 5, dim: 0 }; s.entities.cleric.light = { bright: 5, dim: 0 }; }
  Object.assign(s.entities.wizard, { saveBonus: { con: -40 }, hp: 200, maxHp: 200 });
  s.entities.cleric.spells.push("thunderwave");
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: -2, r: 0 }, name: "Foe" });
  must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
  turnOf(s, "cleric");
  lurk(s, who, hex("5,0"), false);
  const r = must(s, { type: "cast", actor: "cleric", spell: "thunderwave", hex: { q: 1, r: 0 } });
  return { s, r, pat: viewEvents(r.events, s, PAT) };
}
for (const rule of ["rooms", "light"]) test(`the party's wizard is pushed ${rule === "rooms" ? "into a room not revealed" : "with its light into the dark"} onto a creature the push itself shows: the DM is told of the shared space`, () => {
  const a = partyPushed(rule, "alive"), n = partyPushed(rule, "nobody"), d = partyPushed(rule, "dead");
  for (const x of [a, n, d]) assert.deepEqual(pathOf(x.r, "wizard"), ["4,0", "5,0"], "pushed the same way in every world");
  const l = byName(a.s, "Lurker");
  assert.ok(!unknown(a.s, l) && key(l.pos) === "5,0" && key(a.s.entities.wizard.pos) === "5,0", "the hidden case happened: the wizard stands on a creature the party now sees");
  assert.equal(notes(a.r).length, 1, "the DM is told");
  assert.match(notes(a.r)[0].text, /^Tavin was pushed into the space where Lurker stands, which the party did not know of when the move began\. The engine moved it as if that creature were not there, so where it went told the players nothing; the DM settles where each of them ends up\.$/);
  assert.equal(notes(a.r)[0].partial, true);
  assert.ok(!JSON.stringify(a.pat).includes("did not know of"), "for the DM alone");
  assert.equal(JSON.stringify(a.pat.filter((e) => e.type === "moved")), JSON.stringify(n.pat.filter((e) => e.type === "moved")), "Pat is sent the same move");
  assert.equal(notes(n.r).length + notes(d.r).length, 0);
});
// A drag is not a push in this: each pull is one step and the party looks round after each, so a room is revealed as the wizard comes beside it, before any pull into it, and the creature in it is in the
// way of the next step like any creature the party sees: the walk stops there, and players see why. The walker stepped onto the creature's cell before the room was shown: the DM is told of the shared
// space (#1498, DEBT T250 (2)), since `sharedSpaceNote` is handed the set the walk was laid out past and not only who is unknown after the step's reveal.
const dragToRoom = (who) => {
  // The frog at 3,0 holds the wizard at 2,0 and is sent to 5,0 through the room (from 4,0 on), where a goblin nobody has seen stands on 4,0.
  const s = field([{ q: 2, r: 0 }, { q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }], "rooms", 4);
  must(s, { type: "spawn", monster: "giant-frog", at: { q: 3, r: 0 }, name: "Frog" });
  const frog = byName(s, "Frog");
  s.entities.wizard.cond.grappled = { source: frog.id, holds: [{ by: frog.id, with: "bite", escape: 11, range: 5 }] };
  must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
  turnOf(s, frog.id);
  lurk(s, who, hex("4,0"), false);
  const r = must(s, { type: "move", actor: frog.id, to: hex("5,0") });
  return { s, r, frog: frog.id, pat: viewEvents(r.events, s, PAT) };
};
test("a frog drags the wizard to a room not revealed: the room is shown as the wizard comes beside it, and the creature in it stops the drag in plain sight", () => {
  const a = dragToRoom("alive"), n = dragToRoom("nobody");
  assert.deepEqual(pathOf(n.r, "wizard"), ["3,0", "4,0"], "with nobody there the wizard is dragged into the room");
  assert.deepEqual(pathOf(a.r, "wizard"), ["3,0"], "with the creature there it is dragged beside the room and no further");
  const l = byName(a.s, "Lurker"), shown = a.pat.findIndex((e) => e.type === "joined" && e.id === l.id);
  assert.ok(!unknown(a.s, l) && shown > 0, "the room's own reveal showed the creature, and it joined the fight");
  assert.ok(a.pat.slice(0, shown).some((e) => e.type === "region"), "after the room was shown");
  assert.equal(JSON.stringify(a.pat.slice(0, shown)), JSON.stringify(n.pat.slice(0, shown)), "until then Pat is sent the same as with nobody there");
  assert.ok(a.r.events.some((e) => e.type === "manual" && e.partial && /Frog can't drag Tavin any further/.test(e.text)), "the DM is told why the frog stopped");
});
test("the frog that stepped onto the creature's cell before the room was shown: the DM is told of the shared space", () => {
  const a = dragToRoom("alive"), n = dragToRoom("nobody"), d = dragToRoom("dead");
  const l = byName(a.s, "Lurker");
  assert.equal(key(a.s.entities[a.frog].pos), "4,0");
  assert.ok(!unknown(a.s, l) && key(l.pos) === "4,0", "the hidden case happened: the frog stands on a creature the room's reveal showed");
  assert.equal(notes(a.r).length, 1, "the DM is told, once");
  assert.match(notes(a.r)[0].text, /^Frog ended its move in the space where Lurker stands, which the party did not know of when the move began\. The engine moved it as if that creature were not there, so where it went told the players nothing; the DM settles where each of them ends up\.$/);
  assert.equal(notes(a.r)[0].partial, true);
  assert.equal(notes(a.r)[0].actor, a.frog);
  assert.ok(!JSON.stringify(a.pat).includes("did not know of"), "for the DM alone");
  assert.equal(notes(n.r).length + notes(d.r).length, 0, "with nobody there, or the creature dead, nothing is told");
});
// The walker's note in the old words where the creature is still unknown when the walk ends: a goblin the party sees walks onto the cell of one the DM hid (#1456), and the set the walk was laid out past
// changes nothing of that.
test("a goblin the party sees walks onto a creature the DM hid: told in the words it always was", () => {
  const s = field([{ q: 0, r: 0 }, { q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }]);
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 0 }, name: "Seen" });
  must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
  const g = byName(s, "Seen");
  turnOf(s, g.id);
  lurk(s, "alive", hex("2,0"));
  const r = must(s, { type: "move", actor: g.id, to: hex("2,0") });
  assert.equal(key(s.entities[g.id].pos), "2,0");
  assert.equal(notes(r).length, 1);
  assert.match(notes(r)[0].text, /^Seen ended its move in the space where Lurker stands, which the party does not know of\. The engine moved it as if that creature were not there, so the players learn nothing; the DM settles where each of them ends up\.$/);
});
