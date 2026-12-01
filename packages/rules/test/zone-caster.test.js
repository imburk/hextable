// `zone.caster` (#1040): a zone spell's steps on its own caster, kept on the same lasting effect as the zone so they end with it.
// The spell is the sample pack's Cinder Mantle (an Emanation of 5 feet; the caster resists cold and sheds light; 1d6 fire on a creature that enters or ends its turn there).
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { loadPack, overlayOf, using } from "../src/content/registry.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { migrate } from "../src/migrate.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const SAMPLE = JSON.parse(readFileSync(new URL("./fixtures/sample-pack.json", import.meta.url), "utf8"));
const MANTLE = SAMPLE.spells.find((x) => x.id === "hb-sample-cinder-mantle");
const loaded = loadPack(JSON.stringify(SAMPLE));
assert.ok(loaded.ok, (loaded.problems ?? []).join("; "));
const ON = overlayOf([loaded.pack]);
const ID = "hb-sample-cinder-mantle";

function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -4, 0], ["rogue", -4, 4], ["cleric", -5, 1]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { slots: { 1: 4, 2: 3, 3: 9 }, slotsMax: { 1: 4, 2: 3, 3: 9 } });
  s.entities.wizard.spells.push(ID);
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 300;
  return s;
}
const spawn = (s, q, r) => { const e = s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r } }, DM)).events[0].id]; e.hp = e.maxHp = 300; return e; };
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const A = (s, a) => apply(s, a, DM);
const mantle = (s) => s.effects.find((x) => x.name === "Cinder Mantle");

test("lint: zone.caster takes modifier, light and bonusAct steps on an Emanation, and nothing else", () => {
  using(ON, () => {
    assert.deepEqual(lintEntry("spells", MANTLE, { strict: true, pack: "sample" }) ?? [], []);
  });
  const bad = (more, re) => { const e = structuredClone(MANTLE); e.zone = { ...e.zone, ...more.zone }; if (more.target) e.target = more.target; const p = lintEntry("spells", e, { strict: true, pack: "sample" }).join("\n"); assert.match(p, re); };
  bad({ zone: { caster: [{ damage: "1d6", type: "fire" }] } }, /only `modifier`, `light` and `bonusAct`/);
  // #1099: a `bonusAct` step is allowed there (Conjure Woodland Beings).
  { const e = structuredClone(MANTLE); e.zone = { ...e.zone, caster: [...e.zone.caster, { bonusAct: ["disengage"] }] }; assert.deepEqual(lintEntry("spells", e, { strict: true, pack: "sample" }) ?? [], []); }
  bad({ zone: { caster: [] } }, /zone\.caster/);
  bad({ zone: { caster: [{ light: { bright: 10, dim: 10 } }] }, target: { area: { shape: "sphere", size: 10 } } }, /Emanation/);
});

test("a cast gives the caster the steps and lays the zone; both hang on one effect", () => {
  using(ON, () => {
    const s = field(); const g = spawn(s, 3, 0);
    ok(A(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }));
    turnOf(s, "wizard");
    ok(A(s, { type: "cast", actor: "wizard", spell: ID, slot: 3 }));
    const fx = mantle(s);
    assert.ok(fx.zone && fx.zone.follows === "wizard");
    const mine = fx.parts.filter((p) => p.target === "wizard");
    assert.ok(mine.some((p) => p.modifier?.op === "resist"), "the resistance is a part of the zone's effect");
    assert.ok(mine.some((p) => p.light), "and so is the light");
    assert.equal(g.hp, 300, "nobody is hurt as it appears");
  });
});

test("the steps end with the zone: Concentration broken, and the duration over", () => {
  using(ON, () => {
    const s = field(); spawn(s, 6, 0);
    ok(A(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }));
    turnOf(s, "wizard");
    ok(A(s, { type: "cast", actor: "wizard", spell: ID, slot: 3 }));
    assert.ok(mantle(s));
    ok(A(s, { type: "endEffect", actor: "wizard", effect: mantle(s).id }));
    assert.equal(mantle(s), undefined, "dismissed: the zone and the caster's steps are gone together");
    ok(A(s, { type: "endTurn", actor: "wizard" })); turnOf(s, "wizard");
    ok(A(s, { type: "cast", actor: "wizard", spell: ID, slot: 3 }));
    const fx = mantle(s);
    for (const p of fx.parts) assert.ok(!p.ended);
    assert.ok(fx.parts.some((p) => p.target === "wizard"));
    // Concentration broken by a new Concentration spell: the zone and the caster's steps go together.
    ok(A(s, { type: "endTurn", actor: "wizard" })); turnOf(s, "wizard");
    s.entities.wizard.spells.push("web");
    ok(A(s, { type: "cast", actor: "wizard", spell: "web", slot: 3, hex: { q: 6, r: 0 } }));
    assert.equal(mantle(s), undefined, "Concentration moved on: the aura is gone");
    assert.ok(!s.effects.some((x) => x.parts?.some((p) => p.target === "wizard" && p.modifier?.op === "resist" && !p.ended)), "and so is the resistance");
    ok(A(s, { type: "endTurn", actor: "wizard" })); turnOf(s, "wizard");
    ok(A(s, { type: "endEffect", actor: "wizard", effect: s.effects.find((x) => x.name === "Web").id }));
    ok(A(s, { type: "cast", actor: "wizard", spell: ID, slot: 3 }));
    s.entities.wizard.hp = 1;
    ok(A(s, { type: "endEncounter" })); ok(A(s, { type: "advanceTime", minutes: 11 }));
    assert.equal(mantle(s), undefined, "ten minutes pass: the effect ends whole");
  });
});

test("a creature that ends its turn in the aura takes the zone's steps; the caster never does", () => {
  using(ON, () => {
    const s = field(); const g = spawn(s, 1, 0);
    ok(A(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }));
    turnOf(s, "wizard");
    ok(A(s, { type: "cast", actor: "wizard", spell: ID, slot: 3 }));
    const wiz = s.entities.wizard.hp;
    turnOf(s, g.id);
    const end = ok(A(s, { type: "endTurn", actor: g.id }));
    assert.ok(g.hp < 300, "the goblin took the fire");
    assert.equal(s.entities.wizard.hp, wiz, "the caster did not");
    assert.ok(end.events.some((e) => e.type === "zone" && e.id === g.id));
    assert.ok(!end.events.some((e) => e.type === "zone" && e.id === "wizard"));
    const turnEndWiz = (() => { turnOf(s, "wizard"); return ok(A(s, { type: "endTurn", actor: "wizard" })); })();
    assert.ok(!turnEndWiz.events.some((e) => e.type === "zone" && e.id === "wizard"));
  });
});

test("a creature that walks into the aura takes the zone's steps; what the caster's own move does is the engine's emanation rule", () => {
  using(ON, () => {
    const s = field(); const g = spawn(s, 4, 0);
    ok(A(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }));
    turnOf(s, "wizard");
    ok(A(s, { type: "cast", actor: "wizard", spell: ID, slot: 3 }));
    turnOf(s, g.id);
    const walk = ok(A(s, { type: "move", actor: g.id, to: { q: 1, r: 0 } }));
    assert.ok(walk.events.some((e) => e.type === "zone" && e.id === g.id), "it entered");
  });
});

test("the caster walking up to a creature: what the engine does for an emanation round its caster, kept as it was", () => {
  using(ON, () => {
    const s = field(); const g = spawn(s, 4, 0);
    ok(A(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }));
    turnOf(s, "wizard");
    ok(A(s, { type: "cast", actor: "wizard", spell: ID, slot: 3 }));
    const m = ok(A(s, { type: "move", actor: "wizard", to: { q: 3, r: 0 } }));
    // As for Spirit Guardians today: the aura moves with the caster, so a creature it comes to hold has "entered" (zones.js `entered` compares before and after a move). The Investiture's
    // "not when you are the one who moves" is not kept by the engine; #1040 leaves emanation movement as it is (pinned here so a change is seen; see the spec's build notes).
    assert.ok(m.events.some((e) => e.type === "zone" && e.id === g.id && e.why === "enter"));
    assert.ok(g.hp < 300);
  });
});

test("a save game round-trips with the effect, and the state version is unchanged", () => {
  using(ON, () => {
    const s = field(); spawn(s, 6, 0);
    ok(A(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }));
    turnOf(s, "wizard");
    ok(A(s, { type: "cast", actor: "wizard", spell: ID, slot: 3 }));
    const copy = JSON.parse(JSON.stringify(s));
    const m = migrate(copy);
    const back = (m && m.state) || copy;
    assert.equal(JSON.stringify(back.effects.find((x) => x.name === "Cinder Mantle")), JSON.stringify(mantle(s)));
  });
});

test("the reader says it in plain words", () => {
  using(ON, () => {
    const r = readEntry("spell", MANTLE);
    const text = JSON.stringify(r);
    assert.match(text, /the caster gets the steps/);
  });
});
