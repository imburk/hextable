// Savage Attacker (SRD 5.2.1 feat, DEBT C13, #1342): once a turn a weapon hit rolls the weapon's damage dice twice and uses the higher.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const A = { str: 15, dex: 14, con: 14, int: 12, wis: 10, cha: 8 };
let LEVEL = 1;
const sheet = (feats) => ({ name: "Brenna", class: "fighter", level: LEVEL, abilities: A, skills: ["athletics", "perception"], choices: { "fighting-style": "defense" },
  armour: "chain-mail", weapons: ["longsword"], ...(feats ? { feats } : {}) });

function field(feats, seed = 7) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (id !== "m1") delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(sheet(feats)).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
  assert.ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM).ok);
  for (const e of Object.values(s.entities)) { e.hp = e.maxHp = 500; e.ac = 1; }
  return s;
}
function swing(s, n) {
  const out = [];
  // The first attack of a table in free play opens the fight and does not strike; it is sent again.
  if (!s.encounter) apply(s, { type: "attack", actor: "hero", target: "m1", attack: "longsword" }, DM);
  for (let i = 0; i < n; i++) {
    const r = apply(s, { type: "attack", actor: "hero", target: "m1", attack: "longsword" }, DM);
    assert.ok(r.ok, r.error);
    out.push(r.events);
  }
  return out;
}
const notes = (evs) => evs.filter((e) => e.type === "note" && /Savage Attacker/.test(e.text));
const used = (note) => { const m = /\((\d+) and (\d+)\), (\d+) used/.exec(note.text); return m.slice(1).map(Number); };

test("with the feat, a weapon hit uses the higher of two rolls", () => {
  const s = field([{ id: "savage-attacker", at: "background" }]);
  assert.ok(s.entities.hero.feats.some((f) => f.id === "feat-savage-attacker"));
  const n = notes(swing(s, 1)[0]);
  assert.equal(n.length, 1);
  const [a, b, u] = used(n[0]);
  assert.equal(u, Math.max(a, b));
});

test("a second hit in the same turn (Extra Attack) rolls once", () => {
  LEVEL = 5;
  const s = field([{ id: "savage-attacker", at: "background" }]);
  swing(s, 0);
  const [one, two] = swing(s, 2);
  assert.equal(notes(one).length, 1);
  assert.equal(notes(two).length, 0, "the second hit of the turn");
  LEVEL = 1;
});

test("without the feat, a hit rolls once", () => {
  const s = field(null);
  assert.equal(notes(swing(s, 1)[0]).length, 0);
});
