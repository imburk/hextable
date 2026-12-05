// Calm Emotions (#1340; docs/specs/rules-expansion.md, "Build notes: Calm Emotions"): each Humanoid in the Sphere makes a Charisma save; the caster chooses one effect for the cast (`choice: { of: "calm" }`).
// `immunity`: a creature that fails is immune to Charmed and Frightened while the spell lasts, and one it has already is suppressed and comes back. `indifference`: the DM is told each creature that failed, by name.
// Played through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { condition } from "../src/engine/rolls.js";
import { SPELLS } from "../src/content/index.js";
import { CHOICES, lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { immuneTo } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";
import { viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

function yard() {
  const tiles = {};
  for (let q = -16; q <= 30; q++) for (let r = -12; r <= 12; r++) tiles[`${q},${r}`] = { t: "grass" };
  return newMap({ id: "yard", name: "Yard", starts: [{ q: -15, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }], objects: [] });
}
// The cleric at (-1,0), 25 feet from the point the spell is aimed at (4,0), so outside its Sphere. `dc: "high"`: no creature with Charisma 1 can save; `dc: "low"`: one with Charisma 30 always does.
function game({ dc = "high" } = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "cleric") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: yard() }, DM));
  s.settings.autoEngage = false;
  const c = s.entities.cleric;
  Object.assign(c, { pos: { q: -1, r: 0, z: 0 }, slots: { 2: 4 }, slotsMax: { 2: 4 }, hp: 500, maxHp: 500 });
  c.abil.wis = dc === "high" ? 30 : 1;
  c.spells.push("calm-emotions");
  return s;
}
const spawn = (s, monster, at, cha = 1) => {
  const id = ok(apply(s, { type: "spawn", monster, at: { q: 10, r: 8 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[id], { pos: { ...at, z: 0 }, hp: 500, maxHp: 500 });
  s.entities[id].abil.cha = cha;
  delete s.entities[id].saveBonus?.cha;
  return id;
};
// A spell cast at foes starts the fight, so the fight is started first and played to the cleric's turn (and round to its next one for a second cast).
const ready = (s) => {
  if (!current(s)) ok(apply(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 }, DM));
  else if (current(s) === "cleric") ok(apply(s, { type: "endTurn", actor: "cleric" }, DM));
  for (let i = 0; i < 40 && current(s) !== "cleric"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), "cleric");
};
const cast = (s, choice, extra = {}) => apply(s, { type: "cast", actor: "cleric", spell: "calm-emotions", slot: 2, hex: { q: 4, r: 0 }, ...(choice ? { choice } : {}), ...extra }, DM);
const fx = (s) => (s.effects ?? []).find((x) => x.spell === "calm-emotions");
const immunities = (s, id) => (fx(s)?.parts ?? []).filter((p) => !p.ended && p.target === id && p.modifier?.on === "condition").map((p) => p.modifier.scope.condition).sort();
const saves = (r) => r.events.filter((e) => e.type === "save");
const manuals = (r) => r.events.filter((e) => e.type === "manual");

test("the entry: assist, a Sphere of Humanoids, a Charisma save, the choice, and it lints and reads", () => {
  const d = SPELLS["calm-emotions"].def;
  assert.equal(d.tier, "assist");
  assert.deepEqual(d.target, { area: { shape: "sphere", size: 20, types: ["humanoid"] } });
  assert.deepEqual(d.choice, { of: "calm" });
  assert.deepEqual(CHOICES.calm, ["immunity", "indifference"]);
  assert.deepEqual(lintEntry("spells", d, { pack: "t" }).filter((x) => !/homebrew|hb-t|checked|source|name of an SRD/.test(x)), []);
  const read = readEntry("spell", d).lines.join("\n");
  assert.match(read, /chooses which of its two effects the creatures that fail get \(Immunity to Charmed and Frightened or Indifference \(the DM runs it\)\)/);
  assert.match(read, /only if the caster chose Immunity to Charmed and Frightened/);
  assert.match(read, /the DM alone is told, once for each creature this reaches, by name/);
});

test("the lint: `ifChoice` takes the choice's own values, and `named` is true on a manual step", () => {
  const d = SPELLS["calm-emotions"].def, bad = (x) => lintEntry("spells", x, { pack: "t" }).filter((m) => /ifChoice|named|choice/.test(m) && !/homebrew|hb-t|name of an SRD/.test(m));
  const withStep = (st) => ({ ...d, effects: [{ save: "cha", onFail: [st] }, ...d.effects.slice(1)] });
  assert.deepEqual(bad(d), []);
  assert.equal(bad(withStep({ manual: "x", named: true, ifChoice: ["calmness"] })).length, 1);
  assert.equal(bad(withStep({ manual: "x", named: "yes", ifChoice: ["indifference"] })).length, 1);
  const { choice, ...none } = d;
  assert.ok(bad(none).length >= 1, "steps with `ifChoice` need the choice");
});

test("the cast needs the choice, and a refused cast changes nothing", () => {
  const s = game();
  spawn(s, "bandit", { q: 4, r: 0 });
  ready(s);
  const before = JSON.stringify(s);
  for (const r of [cast(s), cast(s, "calmness")]) { assert.ok(!r.ok); assert.match(r.error, /Choose/); }
  assert.equal(JSON.stringify(s), before);
});

test("immunity: a Humanoid that fails is immune to Charmed and Frightened; a creature that is not a Humanoid is untouched and makes no save", () => {
  const s = game();
  const bandit = spawn(s, "bandit", { q: 4, r: 0 }), wolf = spawn(s, "wolf", { q: 5, r: 0 });
  ready(s);
  const r = ok(cast(s, "immunity"));
  assert.deepEqual(saves(r).map((e) => [e.id, e.abil, e.success]), [[bandit, "cha", false]]);
  assert.deepEqual(immunities(s, bandit), ["charmed", "frightened"]);
  assert.deepEqual(immunities(s, wolf), []);
  assert.ok(!immuneTo(s, s.entities[wolf], "frightened"));
  assert.equal(fx(s).conc, true);
  // A later Frightened or Charmed: the DM is refused, and the engine's own way of giving one (a spell, a monster's action) puts nothing on and says so.
  for (const c of ["frightened", "charmed"]) {
    const no = apply(s, { type: "condition", actor: bandit, condition: c }, DM);
    assert.ok(!no.ok);
    assert.match(no.error, /immune to/);
    const ev = [];
    condition(s, s.entities[bandit], c, ev);
    assert.ok(!s.entities[bandit].cond[c]);
    assert.equal(ev.length, 1);
    assert.match(ev[0].text, /^Immune to/);
  }
  ok(apply(s, { type: "condition", actor: wolf, condition: "frightened" }, DM));
  assert.ok(s.entities[wolf].cond.frightened);
  // One line for the DM about the cast, for the effect chosen; none by name.
  assert.equal(manuals(r).length, 1);
  assert.match(manuals(r)[0].text, /cast for immunity/);
  assert.ok(!manuals(r)[0].partial);
});

test("immunity: a Frightened the creature has already is kept but suppressed while the spell lasts, and works again when the spell ends", () => {
  const s = game();
  const bandit = spawn(s, "bandit", { q: 4, r: 0 });
  ok(apply(s, { type: "condition", actor: bandit, condition: "frightened" }, DM));
  ready(s);
  ok(cast(s, "immunity"));
  const b = () => s.entities[bandit];
  assert.ok(b().cond.frightened, "the condition is not taken off");
  assert.ok(immuneTo(s, b(), "frightened"), "and it does nothing while the spell lasts");
  ok(apply(s, { type: "endEffect", actor: "cleric", effect: fx(s).id }, DM));
  assert.ok(!fx(s));
  assert.ok(b().cond.frightened, "it has it again");
  assert.ok(!immuneTo(s, b(), "frightened"));
});

test("immunity: a suppressed condition whose own source ended meanwhile does not come back", () => {
  const s = game();
  const bandit = spawn(s, "bandit", { q: 4, r: 0 });
  ok(apply(s, { type: "condition", actor: bandit, condition: "frightened" }, DM));
  ready(s);
  ok(cast(s, "immunity"));
  ok(apply(s, { type: "condition", actor: bandit, condition: "frightened", on: false }, DM));
  ok(apply(s, { type: "endEffect", actor: "cleric", effect: fx(s).id }, DM));
  assert.ok(!s.entities[bandit].cond.frightened);
});

test("a successful save changes nothing for that creature", () => {
  const s = game({ dc: "low" });
  const bandit = spawn(s, "bandit", { q: 4, r: 0 }, 30);
  ready(s);
  const r = ok(cast(s, "immunity"));
  assert.deepEqual(saves(r).map((e) => [e.id, e.success]), [[bandit, true]]);
  assert.deepEqual(immunities(s, bandit), []);
  ok(apply(s, { type: "condition", actor: bandit, condition: "frightened" }, DM));
  assert.ok(s.entities[bandit].cond.frightened);
});

test("the end of Concentration ends all of it: the caster drops it, or casts another Concentration spell", () => {
  for (const how of ["drop", "another"]) {
    const s = game();
    const a = spawn(s, "bandit", { q: 4, r: 0 }), b = spawn(s, "commoner", { q: 4, r: 1 });
    ready(s);
    ok(cast(s, "immunity"));
    assert.deepEqual([immunities(s, a), immunities(s, b)], [["charmed", "frightened"], ["charmed", "frightened"]]);
    if (how === "drop") ok(apply(s, { type: "endEffect", actor: "cleric", effect: fx(s).id }, DM));
    else { ready(s); assert.ok(fx(s), "it lasts into the next round"); const first = fx(s).id; ok(cast(s, "indifference", { hex: { q: 4, r: -8 } })); assert.notEqual(fx(s).id, first); }
    for (const id of [a, b]) {
      assert.deepEqual(immunities(s, id), [], how);
      assert.ok(!immuneTo(s, s.entities[id], "charmed"), how);
      ok(apply(s, { type: "condition", actor: id, condition: "charmed" }, DM));
    }
  }
});

test("indifference: no immunity; the DM alone is told each creature that failed, by name, and nothing of one that saved or is not a Humanoid", () => {
  const s = game();
  const a = spawn(s, "bandit", { q: 4, r: 0 }), b = spawn(s, "commoner", { q: 4, r: 1 }), wolf = spawn(s, "wolf", { q: 5, r: 0 });
  s.entities[a].name = "Asha"; s.entities[b].name = "Bram"; s.entities[wolf].name = "Wolf";
  const strong = spawn(s, "guard", { q: 3, r: 0 }, 60);       // +25: it saves against any DC here
  s.entities[strong].name = "Stone";
  ready(s);
  const r = ok(cast(s, "indifference"));
  assert.deepEqual(saves(r).map((e) => [e.id, e.success]).sort(), [[a, false], [b, false], [strong, true]].sort());
  for (const id of [a, b, strong, wolf]) assert.deepEqual(immunities(s, id), []);
  assert.ok(fx(s), "the spell still lasts under Concentration, for the DM to end");
  const named = manuals(r).filter((e) => e.partial);
  assert.deepEqual(named.map((e) => e.text.split(":")[0]).sort(), ["Asha", "Bram"]);
  for (const e of named) assert.match(e.text, /failed its save against Calm Emotions, cast for indifference\. The DM plays it as Indifferent/);
  const open = manuals(r).filter((e) => !e.partial);
  assert.equal(open.length, 1);
  assert.match(open[0].text, /cast for indifference/);
  assert.doesNotMatch(open[0].text, /Asha|Bram|Stone|Wolf/);
  ok(apply(s, { type: "condition", actor: a, condition: "frightened" }, DM));
});

test("nobody in the Sphere: the cast's line for the effect chosen is still said once, and the spell lasts", () => {
  for (const choice of ["immunity", "indifference"]) {
    const s = game();
    spawn(s, "wolf", { q: 4, r: 0 });
    ready(s);
    const r = ok(cast(s, choice));
    assert.equal(saves(r).length, 0);
    assert.equal(manuals(r).length, 1);
    assert.match(manuals(r)[0].text, new RegExp(`cast for ${choice}`));
    assert.ok(fx(s));
  }
});

test("the dice: a creature that is not a Humanoid in the Sphere rolls nothing, so the dice after the cast are those of a cast without it", () => {
  const run = (withWolf) => {
    const s = game();
    spawn(s, "bandit", { q: 4, r: 0 });
    ready(s);
    if (withWolf) { const rng = s.rng; spawn(s, "wolf", { q: 5, r: 0 }); s.rng = rng; }
    const r = ok(cast(s, "immunity"));
    return { rng: JSON.stringify(s.rng), rolls: saves(r).map((e) => e.roll) };
  };
  assert.deepEqual(run(true), run(false));
});

test("a player is sent the cast's line and never a line that names a creature", () => {
  const s = game();
  const a = spawn(s, "bandit", { q: 4, r: 0 });
  s.entities[a].name = "Asha";
  s.entities.cleric.owner = "u1";
  ready(s);
  const r = ok(cast(s, "indifference"));
  const seen = viewEvents(r.events, s, { role: "player", userId: "u1" });
  assert.ok(seen.some((e) => e.type === "cast"), "the player is sent the cast");
  const lines = seen.filter((e) => e.type === "manual");
  assert.equal(lines.length, 1);
  assert.doesNotMatch(JSON.stringify(lines), /Asha/);
});

test("the DM's remove takes only the parts on the creature removed; the spell goes on, and ends whole only when its caster leaves (#1346)", () => {
  const s = game();
  const a = spawn(s, "bandit", { q: 4, r: 0 }), b = spawn(s, "bandit", { q: 4, r: 1 });
  ready(s);
  ok(cast(s, "immunity"));
  assert.deepEqual(immunities(s, a), ["charmed", "frightened"]);
  assert.deepEqual(immunities(s, b), ["charmed", "frightened"]);
  ok(apply(s, { type: "endEncounter" }, DM));
  const r = ok(apply(s, { type: "remove", actor: a }, DM));
  assert.ok(fx(s), "the spell goes on");
  assert.ok(!r.events.some((e) => e.type === "effectEnd"), "and nobody is told it ended");
  assert.deepEqual(immunities(s, b), ["charmed", "frightened"], "the other creature keeps its immunity");
  const r2 = ok(apply(s, { type: "remove", actor: b }, DM));
  assert.ok(fx(s), "with no part left it goes on, as when nobody was caught");
  assert.ok(!r2.events.some((e) => e.type === "effectEnd"));
  const r3 = ok(apply(s, { type: "remove", actor: "cleric" }, DM));
  assert.ok(!fx(s), "its caster leaving ends it");
  assert.ok(r3.events.some((e) => e.type === "effectEnd"));
});

// What the cast's frames carry: the stack is empty again when apply() returns, so every frame pushed while the cast runs is kept as it goes by (the steps a frame holds are the cast's own copy).
// `tamper` may change a frame as it is pushed.
function framesOf(s, run, tamper = () => {}) {
  const seen = []; let stack;
  const note = (fs) => fs.forEach((f) => { tamper(f); seen.push(f); });
  Object.defineProperty(s, "stack", {
    configurable: true, enumerable: false,
    get: () => stack,
    set: (v) => { stack = v; if (v) { const push = v.push.bind(v), splice = v.splice.bind(v); v.push = (...f) => { note(f); return push(...f); }; v.splice = (a, b, ...f) => { note(f); return splice(a, b, ...f); }; } },
  });
  try { return { r: run(), seen }; } finally { delete s.stack; }
}
const flat = (steps) => steps.flatMap((st) => [st, ...flat(st.onFail ?? []), ...flat(st.onSave ?? [])]);
const stepsIn = (frames) => flat(frames.flatMap((f) => f.steps ?? []));

test("the cast's copy of the steps holds only the chosen value's steps, and none still carries `ifChoice` (#1348)", () => {
  for (const choice of ["immunity", "indifference"]) {
    const s = game();
    const bandit = spawn(s, "bandit", { q: 4, r: 0 });
    ready(s);
    const { r, seen } = framesOf(s, () => ok(cast(s, choice)));
    const steps = stepsIn(seen), words = steps.map((st) => st.manual ?? "").join("\n");
    assert.ok(steps.length > 0, `${choice}: the cast ran steps`);
    assert.ok(!steps.some((st) => "ifChoice" in st), `${choice}: no step in the copy has an ifChoice`);
    assert.equal(steps.some((st) => st.modifier?.on === "condition"), choice === "immunity", `${choice}: the immunity steps are in the copy only for immunity`);
    assert.match(words, new RegExp(`cast for ${choice}`));
    assert.doesNotMatch(words, new RegExp(`cast for ${choice === "immunity" ? "indifference" : "immunity"}`));
    assert.ok(!JSON.stringify(r.events).includes("depends on what its caster chose"));
    assert.equal(immunities(s, bandit).length, choice === "immunity" ? 2 : 0);
  }
});

test("a step that still carries `ifChoice` when it is reached is handed to the DM once, to the DM alone: not run, not skipped (#1348)", () => {
  const s = game();
  const a = spawn(s, "bandit", { q: 4, r: 0 }), b = spawn(s, "bandit", { q: 4, r: 1 });
  ready(s);
  // Leave a step in the cast's copy that nothing settled: a manual one that carries its `ifChoice`, in the list every creature's frame reads.
  let added = false;
  const { r } = framesOf(s, () => ok(cast(s, "immunity")), (f) => {
    if (!added && f.steps && f.kind === "each") { f.steps.push({ manual: "SENTINEL: run on the quiet", ifChoice: ["immunity"] }); added = true; }
  });
  assert.ok(added);
  const told = manuals(r).filter((e) => /depends on what its caster chose/.test(e.text));
  assert.equal(told.length, 1, "the DM is told once, though two creatures were caught");
  assert.equal(told[0].partial, true, "to the DM alone");
  assert.ok(!JSON.stringify(r.events).includes("SENTINEL"), "its own words are not run");
  assert.ok(!viewEvents(told, s, { role: "player", userId: "u1" }).length, "no player is sent it");
  assert.equal(viewEvents(told, s, DM).length, 1);
  assert.deepEqual(immunities(s, a), ["charmed", "frightened"], "the rest of the cast ran");
  assert.deepEqual(immunities(s, b), ["charmed", "frightened"]);
});

test("a cast of Calm Emotions with no or a wrong choice is refused in words a player understands (#1348)", () => {
  const s = game();
  spawn(s, "bandit", { q: 4, r: 0 });
  ready(s);
  const want = "Choose immunity (to Charmed and Frightened) or indifference for Calm Emotions.";
  for (const choice of [undefined, "fear"]) {
    const r = cast(s, choice);
    assert.ok(!r.ok);
    assert.equal(r.error, want);
  }
  assert.ok(!fx(s), "and nothing was cast");
});
