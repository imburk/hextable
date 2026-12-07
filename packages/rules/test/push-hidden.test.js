// #1461 (DEBT T223, T224): a push or a pull of a creature the party knows of (a spell's, a monster's, a Shove) is worked out as if creatures the party does not know of were not there, and not by who makes it:
// what decides it is the creature that is moved (the lead's ruling, as #1456 and #1458 for a walk and a drag). Before it, `forcedStep` counted every creature but for a drag's pull, so a goblin pushed by
// Thunderwave onto the cell where a creature the DM hid stands was turned aside or stopped short, and players were sent where it went. Each case is held to the same table with the creature dead and with
// nobody there; where the creature moved ends in the space of one the DM alone is told, and no die is drawn for it. A creature the party does not know of is moved on the real state.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";
import { unknown } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const key = (h) => `${h.q},${h.r}`;
const turnOf = (s, id) => { for (let i = 0; i < 30 && current(s) !== id; i++) must(s, { type: "endTurn", actor: current(s) }); assert.equal(current(s), id); };

// Open grass, nothing on it but the party (wizard Tavin, fighter, rogue, cleric) at `party`.
function field(party) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  must(s, { type: "setting", key: "autoEngage", value: false });
  ["wizard", "fighter", "rogue", "cleric"].forEach((id, i) => must(s, { type: "place", actor: id, to: party[i] }));
  Object.assign(s.entities.wizard, { slots: { 1: 4, 2: 3, 3: 3 }, slotsMax: { 1: 4, 2: 3, 3: 3 } });
  s.entities.wizard.spells.push("thunderwave");
  return s;
}
// The creature the party does not know of, a goblin the DM hid, put on `at` by hand once the fight is on (so it is not in it). `who`: "alive", "dead", "nobody".
function lurk(s, who, at) {
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: -9, r: 0 }, name: "Lurker", hidden: true });
  const l = byName(s, "Lurker");
  l.pos = { ...at, z: 0 };
  if (who === "dead") { l.hp = 0; l.dead = true; }
  if (who === "nobody") delete s.entities[l.id];
  else assert.ok(unknown(s, l) && !s.encounter?.order.some((o) => o.id === l.id), "the party does not know of it, and it is not in the fight");
}
// What a player is sent of an action, and what it left: the events as Pat is sent them, where the creatures are, the order of the fight, the dice, and then the next roll.
const told = (s, r, ...ids) => JSON.stringify({ ok: r.ok, error: r.error ?? null, events: r.ok ? viewEvents(r.events, s, PAT) : null, at: ids.map((id) => s.entities[id]?.pos), order: s.encounter?.order.map((o) => o.id) ?? null, rng: s.rng });
const notes = (r) => (r.events ?? []).filter((x) => x.type === "manual" && /does not know of/.test(x.text ?? ""));
const pathOf = (r, id) => (r.events ?? []).filter((x) => x.type === "moved" && x.id === id).flatMap((x) => x.path).map(key);

// The ways a creature is pushed or pulled. Each returns { s, r, moved } with `moved` the creature that was.
const WAYS = {
  // The party's wizard casts Thunderwave (a 15-foot cube from its side) at `Seen`, a goblin the party sees at 2,0 that cannot make the save: pushed 10 feet, 3,0 then 4,0.
  thunderwave(who, at, hide = false) {
    const s = field([{ q: 0, r: 0 }, { q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }]);
    must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 }, name: "Seen" });
    const g = byName(s, "Seen"); g.hp = g.maxHp = 200; g.saveBonus = { con: -40 };
    must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
    turnOf(s, "wizard");
    lurk(s, who, at);
    if (hide) { s.settings.sight = "light"; s.map.levels[0].light = "dark"; for (const id of ["wizard", "fighter", "rogue", "cleric"]) s.entities[id].senses = {}; assert.ok(unknown(s, g), "the party does not know of the goblin that is pushed: it stands in the dark"); }
    return { s, moved: g.id, r: apply(s, { type: "cast", actor: "wizard", spell: "thunderwave", hex: { q: 1, r: 0 } }, DM) };
  },
  // The party's fighter shoves the wizard (the party's own push) from 1,0 toward -1,0.
  shove(who, at) {
    const s = field([{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 6, r: 0 }, { q: 6, r: 2 }]);
    s.entities.wizard.saveBonus = { str: -40, dex: -40 };
    must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Foe" });
    must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
    turnOf(s, "fighter");
    lurk(s, who, at);
    return { s, moved: "wizard", r: apply(s, { type: "attack", actor: "fighter", attack: "unarmed-strike", option: "shove", shove: "push", target: "wizard" }, DM) };
  },
  // A Merrow the party sees (Large: it holds 0,0 and the cells beside it), at 0,0, throws its harpoon at the wizard at 5,0, which pulls it 15 feet toward the Merrow (4,0, 3,0, 2,0). It hits unless the die shows a 1 (the wizard's AC is put down; the table's seed does not).
  harpoon(who, at, hide = false) {
    const s = field([{ q: 5, r: 0 }, { q: 8, r: 3 }, { q: 8, r: 4 }, { q: 8, r: 5 }]);
    s.entities.wizard.ac = 1;                                     // only a 1 on the die misses
    s.settings.creatureCover = "off";                             // a creature on the line of an attack gives half cover, whether or not the party knows of it: the harpoon's own line is the pull's (DEBT T226)
    must(s, { type: "spawn", monster: "merrow", at: { q: 0, r: 0 }, name: "Merrow", ...(hide ? { hidden: true } : {}) });
    must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 7 });
    const m = byName(s, "Merrow");
    turnOf(s, m.id);
    lurk(s, who, at);
    return { s, moved: "wizard", r: apply(s, { type: "act", actor: m.id, action: "harpoon-thrown", target: "wizard" }, DM) };
  },
};
const run = (way, who, at, ...more) => { const p = WAYS[way](who, at, ...more); return { ...p, sent: told(p.s, p.r, p.moved), then: p.s.rng }; };

const CASES = [
  // [way, where the creature stands, where it ends, whether it ends in the creature's space]
  ["thunderwave", "4,0", "4,0", true],       // the second step is into it: turned aside or stopped short before
  ["shove", "-1,0", "-1,0", true],           // the one step is into it
  ["harpoon", "2,0", "2,0", true],           // the third pull is into it
  ["harpoon", "3,0", "2,0", false],          // pulled through it
  ["harpoon", "4,0", "2,0", false],          // the first pull is into it
];
const hex = (k) => { const [q, r] = k.split(",").map(Number); return { q, r }; };
for (const [way, at, ends, shared] of CASES) for (const who of ["alive", "dead"]) test(`${way}: a creature the party knows of is pushed or pulled as with nobody there, a hidden goblin at ${at} ${who}`, () => {
  const a = run(way, who, hex(at)), b = run(way, "nobody", hex(at));
  assert.ok(b.r.ok, `with nobody there it goes: ${b.r.error}`);
  assert.equal(key(b.s.entities[b.moved].pos), ends, "with nobody there it ends where it should");
  assert.equal(a.sent, b.sent, "the same events as Pat is sent them, the same places, the same order of the fight, the same dice");
  // The hidden case happened: the creature was moved by the cell where the goblin stands.
  assert.ok(pathOf(a.r, a.moved).includes(at), "it went by the goblin's cell");
  assert.equal(key(a.s.entities[a.moved].pos), ends);
  const l = byName(a.s, "Lurker");
  assert.ok(key(l.pos) === at && unknown(a.s, l) && (who === "dead" ? l.dead : l.hp === l.maxHp), "the goblin is where it was put, untouched and unknown");
  assert.equal(notes(a.r).length, who === "alive" && shared ? 1 : 0, "the DM is told only where it ends in a living creature's space");
  assert.equal(notes(b.r).length, 0);
  // The next roll a player makes is the same.
  for (const x of [a, b]) must(x.s, { type: "check", actor: "cleric", skill: "athletics" });
  assert.equal(JSON.stringify(a.s.rng), JSON.stringify(b.s.rng));
});

test("the DM's note for a creature pushed into a hidden creature's space: one, for the DM alone, no dice, and every other event is the same", () => {
  const a = run("thunderwave", "alive", hex("4,0")), b = run("thunderwave", "nobody", hex("4,0"));
  const [n, ...more] = notes(a.r);
  assert.equal(more.length, 0);
  assert.equal(n.partial, true);
  assert.equal(n.actor, a.moved);
  assert.match(n.text, /^Seen was pushed into the space where Lurker stands, which the party does not know of\./);
  assert.match(n.text, /the DM settles where each of them ends up\.$/);
  assert.ok(!JSON.stringify(viewEvents(a.r.events, a.s, PAT)).includes("Lurker"), "Pat is sent nothing of it");
  assert.equal(a.s.rng, b.s.rng, "the note draws no dice");
  assert.equal(JSON.stringify(a.r.events.filter((x) => x !== n)), JSON.stringify(b.r.events), "every other event is the same, the DM's too");
  const c = run("harpoon", "alive", hex("2,0"));
  assert.match(notes(c.r)[0].text, /^Tavin was pulled into the space where Lurker stands/);
});

test("a creature the party does not know of is moved on the real state: the goblin in the dark pushed by Thunderwave is turned aside by the one beyond it", () => {
  const a = run("thunderwave", "alive", hex("4,0"), true), b = run("thunderwave", "nobody", hex("4,0"), true);
  assert.ok(a.r.ok && b.r.ok);
  assert.equal(key(b.s.entities[b.moved].pos), "4,0", "with nobody there it goes the two cells");
  assert.equal(key(a.s.entities[a.moved].pos), "4,-1", "with the goblin there it is turned aside, as before");
  assert.equal(notes(a.r).length, 0);
  const c = run("harpoon", "alive", hex("3,0"), true);       // a Merrow the party does not know of pulls the wizard: the wizard is known, so it is pulled as if the goblin were not there
  assert.equal(key(c.s.entities.wizard.pos), "2,0");
});

// The party's own drag: the fighter holds `Held`, a goblin the party sees, at 1,0 and walks to 0,-1; the pull is into 1,-1, where the hidden goblin stands. Before #1461 a party mover's drag asked the real
// map (movement.js `dragCheck` found the creature and stopped the walk, revealing it, for the pull that would go into its space); now the held creature is pulled as for any creature the party knows of.
test("a goblin the party sees, held and dragged by the party's own fighter, is pulled as with nobody there, and the DM is told where it is left", () => {
  const drag = (who) => {
    const s = field([{ q: 6, r: 0 }, { q: 0, r: 0 }, { q: 6, r: 2 }, { q: 6, r: 4 }]);
    must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 }, name: "Held" });
    const held = byName(s, "Held");
    held.cond.grappled = { source: "fighter", holds: [{ by: "fighter", with: "hand", escape: 11, range: 5 }] };
    must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 5 }, name: "Foe" });
    must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
    turnOf(s, "fighter");
    lurk(s, who, { q: 1, r: -1 });
    const r = apply(s, { type: "move", actor: "fighter", to: { q: 0, r: -1 } }, DM);
    return { s, r, held: held.id, sent: told(s, r, "fighter", held.id) };
  };
  const a = drag("alive"), b = drag("nobody"), c = drag("dead");
  assert.ok(b.r.ok, b.r.error);
  assert.equal(key(b.s.entities[b.held].pos), "1,-1", "with nobody there it is pulled into 1,-1");
  assert.equal(key(a.s.entities[a.held].pos), "1,-1", "the hidden case happened");
  assert.equal(a.sent, b.sent);
  assert.equal(c.sent, b.sent);
  assert.equal(notes(a.r).length, 1);
  assert.match(notes(a.r)[0].text, /^Held, which .* holds and drags, is in the space where Lurker stands/);
  assert.equal(notes(b.r).length + notes(c.r).length, 0);
  assert.equal(a.s.rng, b.s.rng);
});
