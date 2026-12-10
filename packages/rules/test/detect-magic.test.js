// Detect Magic run by the engine for its duration (#1568; docs/specs/rules-expansion.md, "Build notes: Detect Magic run by the engine"). The caster's runner is
// told whether it senses magic (at the cast, at the start of each of its turns in a fight, at each Magic action), and with the Magic action (a search with
// `mode: 'aura'`) the faint auras it sees and the schools of their spells; every other player is sent nothing of it. Worked out only from what the party
// may know of (the lead's ruling on #1568, DEBT T320): magic on a creature the party does not know of is the DM's, in one partial note. Every test goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT } from "../src/content/index.js";
import { apply, current } from "../src/engine.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { playerView, viewEvents } from "../src/view.js";
import { magicSensed } from "../src/engine/world.js";
import { startEffect } from "../src/durations.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" }, SAM = { role: "player", userId: "sam" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const pile = (id, q, r, item = "ring-of-protection") => ({ id, def: "pile", level: "ground", at: { q, r }, state: "lying", contents: [{ id: `${id}1`, item }] });

function floor(objects = [], walls = []) {
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 30).map((h) => [H.col(h), { t: "stone" }]));
  const s = newGame(9);
  ok(apply(s, { type: "loadMap", map: newMap({ id: "floor", name: "A floor", starts: [{ q: 0, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }], walls, objects }) }, DM));
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const [i, id] of ["fighter", "rogue", "cleric"].entries()) ok(apply(s, { type: "place", actor: id, to: { q: -20, r: 5 + i } }, DM));
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
  const w = s.entities.wizard;
  Object.assign(w, { owner: "pat", ownerName: "Pat", slots: { 1: 4 }, slotsMax: { 1: 4 } });
  s.entities.fighter.owner = "sam";
  w.spells.push("detect-magic");
  return s;
}
const spawn = (s, at, more = {}) => ok(apply(s, { type: "spawn", monster: "goblin-warrior", at, ...more }, DM)).events[0].id;
const notes = (r, s, viewer) => viewEvents(r.events, s, viewer).filter((e) => e.type === "privateNote").map((e) => e.text);
const toDm = (r) => r.events.filter((e) => e.type === "manual" && e.partial).map((e) => e.text).join("\n");
const cast = (s, by = PAT) => ok(apply(s, { type: "cast", actor: "wizard", spell: "detect-magic", slot: 1 }, by));
const aura = (s, by = PAT) => apply(s, { type: "search", actor: "wizard", mode: "aura" }, by);

test("a party caster's player is told the presence at the cast; the other players are sent nothing of it", () => {
  const s = floor([pile("cache", 3, 0)]);
  const r = cast(s);
  assert.deepEqual(notes(r, s, PAT), [`Detect Magic (${s.entities.wizard.name}): you sense magic within 30 feet.`]);
  assert.deepEqual(notes(r, s, SAM), [], "another player is sent nothing");
  assert.ok(!/Protection|sense magic/.test(JSON.stringify(viewEvents(r.events, s, SAM))));
  assert.ok(r.events.some((e) => e.type === "privateNote" && e.to === "pat"), "the DM is sent the line too");
  assert.match(toDm(r), /Ring of Protection/, "the DM is told the whole reading at the cast, as before");
  assert.ok(!/Protection|pile/i.test(JSON.stringify(viewEvents(r.events, s, PAT)).replace(/sense magic/g, "")), "the presence line says nothing of where or what");
});

test("with nothing in range the line says the engine finds none it can tell, and the caster's own Detect Magic is not counted", () => {
  const s = floor([pile("far", 8, 0)]);                                     // 40 feet away
  const r = cast(s);
  assert.deepEqual(notes(r, s, PAT), [`Detect Magic (${s.entities.wizard.name}): the engine finds no magic it can tell you of within 30 feet; the DM may tell you of more.`]);
  assert.ok(s.effects.some((x) => x.spell === "detect-magic"), "the spell is running");
  const before = JSON.stringify(s), a = aura(s);
  assert.ok(!a.ok && /senses no magic the engine can tell of within 30 feet/.test(a.error), "no aura to look for when nothing is sensed (SRD: \"If you sense such effects\")");
  assert.equal(JSON.stringify(s), before, "the refusal changes nothing");
});

test("a lasting spell a creature the party does not know of keeps on a visible creature is the DM's: the presence and the aura leave it out", () => {
  const s = floor();
  const seen = spawn(s, { q: 2, r: 1 }, { name: "Brute" });
  const ghost = spawn(s, { q: -2, r: 1 }, { name: "Ghost", hidden: true });
  startEffect(s, { name: "Shield of Faith", spell: "shield-of-faith", source: ghost, conc: true, duration: "10 minutes", level: 1 }).parts.push({ target: seen, cond: "x" });
  const r = cast(s);
  assert.match(notes(r, s, PAT)[0], /finds no magic/, "the presence is not flipped by the hidden caster's spell");
  assert.match(toDm(r), /Brute: Shield of Faith, abjuration/, "the DM is told");
  s.entities[seen].sheet = { items: [{ id: "i1", item: "ring-of-protection" }] };
  const a = ok(aura(s));
  const [line] = notes(a, s, PAT);
  assert.match(line, /you sense magic/);
  assert.match(line, /faint aura around: Brute \(in brackets/, "the ring's aura, with no school from the hidden caster's spell");
  assert.match(toDm(a), /magic the party does not know of[^]*Brute: Shield of Faith/);
  const own = startEffect(s, { name: "Shield of Faith", spell: "shield-of-faith", source: "cleric", conc: true, duration: "10 minutes", level: 1 });
  own.parts.push({ target: seen, cond: "x" });
  assert.match(notes(ok(aura(s)), s, PAT)[0], /Brute \(abjuration\)/, "the party's own spell on it gives its school");
});

test("the aura: a Magic action names only the creatures and objects the caster can see, with the school of a spell's magic", () => {
  const wall = { id: "w", level: "ground", a: [-100, -6.5], b: [100, -6.5], kind: "wall" };
  const s = floor([pile("cache", 3, 0), pile("behind", 0, -3)], [wall]);
  const seen = spawn(s, { q: 2, r: 1 }, { name: "Brute" });
  s.entities[seen].sheet = { items: [{ id: "i1", item: "ring-of-protection" }] };
  const ghost = spawn(s, { q: -2, r: 1 }, { name: "Ghost", hidden: true });
  s.entities[ghost].sheet = { items: [{ id: "i2", item: "ring-of-protection" }] };
  const wisp = spawn(s, { q: 1, r: -1 }, { name: "Wisp" });
  s.entities[wisp].sheet = { items: [{ id: "i3", item: "ring-of-protection" }] };
  s.entities[wisp].cond.invisible = {};
  startEffect(s, { name: "Shield of Faith", spell: "shield-of-faith", source: "cleric", conc: true, duration: "10 minutes", level: 1 }).parts.push({ target: "wizard", cond: "x" });
  cast(s);
  const r = ok(aura(s));
  const [line] = notes(r, s, PAT);
  assert.match(line, /you sense magic within 30 feet/);
  assert.match(line, /Brute/);
  assert.ok(line.includes(`${s.entities.wizard.name} (the caster) (abjuration)`), "the school of the spell on the caster");
  assert.match(line, /Items on the ground/);
  assert.ok(!/Ghost|Wisp/.test(line), "a hidden or Invisible creature is not visible and is not named");
  assert.equal((line.match(/Items on the ground/g) ?? []).length, 1, "a pile behind a wall is not named");
  assert.deepEqual(notes(r, s, SAM), []);
  assert.match(toDm(r), /Ghost: Ring of Protection/, "the DM alone is told of the magic the party does not know of");
  assert.equal(r.events.filter((e) => e.type === "manual").length, 1, "one note for the DM, not one per creature");
  assert.ok(!JSON.stringify(viewEvents(r.events, s, PAT)).includes("Ghost"));
});

test("the aura is refused without a running Detect Magic, and costs the action in a fight", () => {
  const s = floor([pile("cache", 3, 0)]);
  const bad = aura(s);
  assert.ok(!bad.ok && /not running Detect Magic/.test(bad.error));
  assert.ok(!apply(s, { type: "search", actor: "wizard", mode: "peek" }, PAT).ok, "no other mode");
  cast(s);
  spawn(s, { q: 6, r: 0 });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }, DM));
  for (let i = 0; i < 12 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), "wizard");
  ok(aura(s));
  assert.equal(s.encounter.budget.action, 0);
  assert.ok(!aura(s).ok, "no second action");
});

test("the presence changes at the start of the caster's turn when a bearer of magic walks into range, and ends with Concentration", () => {
  const s = floor();
  const g = spawn(s, { q: 9, r: 0 }, { name: "Bearer" });
  s.entities[g].sheet = { items: [{ id: "i1", item: "ring-of-protection" }] };
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
  const toWizard = () => { const out = []; for (let i = 0; i < 12 && (out.length === 0 || current(s) !== "wizard"); i++) out.push(...ok(apply(s, { type: "endTurn", actor: current(s) }, DM)).events); assert.equal(current(s), "wizard"); return { events: out }; };
  for (let i = 0; i < 12 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  const c = cast(s);
  assert.match(notes(c, s, PAT)[0], /finds no magic/);
  ok(apply(s, { type: "place", actor: g, to: { q: 4, r: 0 } }, DM));        // into range
  const t = toWizard();
  assert.deepEqual(notes(t, s, PAT), [`Detect Magic (${s.entities.wizard.name}): you sense magic within 30 feet.`]);
  assert.deepEqual(notes(t, s, SAM), []);
  const fx = s.effects.find((x) => x.spell === "detect-magic");
  ok(apply(s, { type: "endEffect", effect: fx.id }, DM));
  const u = toWizard();
  assert.deepEqual(notes(u, s, PAT), [], "nothing once the spell has ended");
  assert.ok(!aura(s).ok);
});

test("the DM's caster tells the DM alone, at the cast and at its Magic action", () => {
  const s = floor([pile("cache", 3, 4)]);
  const g = spawn(s, { q: 2, r: 4 }, { name: "Warden" });
  Object.assign(s.entities[g], { spells: ["detect-magic"], slots: { 1: 2 }, slotsMax: { 1: 2 }, level: 5 });
  const r = ok(apply(s, { type: "cast", actor: g, spell: "detect-magic", slot: 1 }, DM));
  assert.match(toDm(r), /tell Warden/);
  assert.match(toDm(r), /Ring of Protection/);
  assert.ok(!r.events.some((e) => e.type === "privateNote"), "no player runs it");
  for (const v of [PAT, SAM]) assert.ok(!/Protection|sense magic/.test(JSON.stringify(viewEvents(r.events, s, v))));
  const a = ok(apply(s, { type: "search", actor: g, mode: "aura" }, DM));
  assert.match(toDm(a), /Warden senses magic within 30 ft: .*Ring of Protection/);
  assert.match(toDm(a), /faint aura around: .*Items on the ground/);
  for (const v of [PAT, SAM]) assert.deepEqual(viewEvents(a.events, s, v).filter((e) => e.type === "manual" || e.type === "privateNote"), []);
  assert.ok(!apply(s, { type: "search", actor: g, mode: "aura" }, PAT).ok, "a player cannot act for the DM's creature");
  assert.ok(CONTENT.items["ring-of-protection"]);
});

test("a hidden caster's lasting spell on a party creature counts for the player: the players are sent that effect", () => {
  const s = floor();
  const ghost = spawn(s, { q: -2, r: 1 }, { name: "Ghost", hidden: true });
  startEffect(s, { name: "Bane", spell: "bane", source: ghost, conc: true, duration: "1 minute", level: 1 }).parts.push({ target: "wizard", cond: "x" });
  const r = cast(s);
  assert.deepEqual(notes(r, s, PAT), [`Detect Magic (${s.entities.wizard.name}): you sense magic within 30 feet.`]);
  assert.match(notes(ok(aura(s)), s, PAT)[0], /\(the caster\) \(enchantment\)/, "with its school");
});

// ---- #1576: a pile the players are sent counts; a pile, or what lies on it, that they are not sent changes nothing they are told ----
// The report ("a party wizard's Detect Magic left the Aura row greyed with a magic item in a pile 10 ft away, in the open and in the players' view") did not reproduce on main:
// a pile on the ground in the open, mapped or dropped, 5 to 20 ft away, under each sight rule, read by the caster's player or by the DM acting for it, is sensed. These pin that.
// The two defects found beside it were the other way round: a pile the players are not sent, or one sent without its contents, was counted as known.
const NOTE = (s) => `Detect Magic (${s.entities.wizard.name}): `;
const dry = (s) => magicSensed(structuredClone(s), structuredClone(s).entities.wizard, 30);      // what the action panel's dry run asks: the engine's answer, on a copy, for the party caster
test("a pile the players are sent, in the open and in view, is sensed, under every sight rule, at any distance in range, by the player or the DM acting for the wizard", () => {
  for (const rule of ["rooms", "los", "light"]) for (const at of [{ q: 1, r: 0 }, { q: 2, r: 0 }, { q: 4, r: -1 }, { q: -3, r: 3 }]) for (const by of [PAT, DM]) {
    const s = floor([{ ...pile("cache", at.q, at.r), level: "ground" }]);
    ok(apply(s, { type: "setting", key: "sight", value: rule }, DM));
    assert.ok(playerView(s, PAT).map.objects.some((o) => o.id === "cache"), `${rule}: the pile is sent to the players`);
    assert.ok(dry(s), `${rule} ${JSON.stringify(at)}: the dry run says there is magic to sense`);
    const c = cast(s, by);
    assert.deepEqual(notes(c, s, PAT), [`${NOTE(s)}you sense magic within 30 feet.`], `${rule} ${JSON.stringify(at)}`);
    const a = ok(aura(s, by));
    assert.match(notes(a, s, PAT)[0], /faint aura around: Items on the ground/, `${rule}: the aura names the pile in view`);
  }
});

test("a pile dropped by a party member is sensed at once, by the same reading", () => {
  const s = floor();
  s.entities.rogue.owner = "sam";      // the rogue is Sam's
  ok(apply(s, { type: "place", actor: "rogue", to: { q: 2, r: 0 } }, DM));
  s.entities.rogue.sheet.items = [{ id: "r1", item: "ring-of-protection" }];
  ok(apply(s, { type: "drop", actor: "rogue", item: "r1" }, SAM));
  assert.ok(s.map.objects.some((o) => o.def === "pile"), "a pile lies where the rogue stood");
  assert.match(notes(cast(s), s, PAT)[0], /you sense magic/);
});

test("a pile a creature the party does not know of dropped (marked `by`, not sent) changes nothing the caster's player is told; the DM is told", () => {
  for (const rule of ["rooms", "light"]) for (const state of ["alive", "dead"]) {
    const s = floor();
    ok(apply(s, { type: "setting", key: "sight", value: rule }, DM));
    const ghost = spawn(s, { q: 8, r: 0 }, { name: "Ghost", hidden: true });
    if (state === "dead") Object.assign(s.entities[ghost], { dead: true, hp: 0 });
    s.map.objects.push({ id: "pile-ground-2_0-h1", def: "pile", by: ghost, level: "ground", at: { q: 2, r: 0 }, state: "lying", contents: [{ id: "c1", item: "ring-of-protection" }] });
    assert.ok(!playerView(s, PAT).map.objects.some((o) => o.def === "pile"), `${rule} ${state}: the players are not sent it`);
    const r = cast(s);
    assert.deepEqual(notes(r, s, PAT), [`${NOTE(s)}the engine finds no magic it can tell you of within 30 feet; the DM may tell you of more.`], `${rule} ${state}`);
    assert.match(toDm(r), /Items on the ground: Ring of Protection/, "the DM is told of it at the cast");
    assert.match(toDm(r), /not of Items on the ground, which the party does not know of/);
    const a = aura(s);
    assert.ok(!a.ok && /senses no magic the engine can tell of/.test(a.error), `${rule} ${state}: no aura to look for`);
    assert.ok(!dry(s), "and the dry run says so");
  }
});

test("a pile the players are sent without its contents (remembered, out of view) is counted by what they are sent: a ring put on it unseen changes nothing they are told", () => {
  const dark = (ring) => {
    const s = floor([{ ...pile("cache", 2, 0), contents: [{ id: "c1", name: "a rope" }] }]);
    ok(apply(s, { type: "mapEdit", ops: [{ op: "level", level: { id: "ground", light: "bright" } }] }, DM));
    ok(apply(s, { type: "setting", key: "sight", value: "light" }, DM));
    ok(apply(s, { type: "say", as: "wizard", text: "A rope, there." }, PAT));      // the party sees the pile, so it is remembered
    ok(apply(s, { type: "mapEdit", ops: [{ op: "level", level: { id: "ground", light: "dark" } }] }, DM));
    if (ring) s.map.objects.find((o) => o.id === "cache").contents = [{ id: "c1", item: "ring-of-protection" }];
    return s;
  };
  for (const ring of [false, true]) {
    const s = dark(ring), sent = playerView(s, PAT).map.objects.find((o) => o.id === "cache");
    assert.ok(sent && sent.contents === undefined, "the pile is sent, remembered, with no contents");
    const r = cast(s);
    assert.deepEqual(notes(r, s, PAT), [`${NOTE(s)}the engine finds no magic it can tell you of within 30 feet; the DM may tell you of more.`], `ring ${ring}`);
    assert.equal(/Items on the ground: Ring of Protection/.test(toDm(r)), ring, "the DM is told when it is there");
    assert.ok(!aura(s).ok);
  }
});
