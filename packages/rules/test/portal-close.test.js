// A DM tool that names the caster is not the caster acting, so it leaves a Teleportation Circle open (#995, DEBT W78 (8)); the caster's own doing closes it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { apply } from "../src/engine.js";
import { NOT_ACTING } from "../src/engine/crossing.js";
import { game } from "./portal-cross.test.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const open = (s) => (s.effects ?? []).filter((x) => x.portal).length;
function cast(s) {
  return apply(s, { type: "cast", actor: "wizard", spell: "teleportation-circle", slot: 5, node: "tavern", entry: "circle", at: { q: -8, r: 2 } }, DM);
}
function laid() { const s = game(); const r = cast(s); assert.ok(r.ok, r.error); assert.equal(open(s), 1); return s; }

test("DM tools that name the caster leave its portal open", () => {
  const s = laid();
  for (const a of [
    { type: "place", actor: "wizard", to: { q: -8, r: 4 } },
    { type: "setHp", actor: "wizard", hp: 5 },
    { type: "mend", actor: "wizard", amount: 2 },
    { type: "harm", actor: "wizard", amount: 1 },
    { type: "condition", actor: "wizard", condition: "prone", on: true },
    { type: "setAc", actor: "wizard", ac: 14 },
  ]) {
    const r = apply(s, a, DM);
    assert.ok(r.ok, `${a.type}: ${r.error}`);
    assert.equal(open(s), 1, `${a.type} must not close the portal`);
  }
});

test("the caster's own doings close it", () => {
  for (const act of [
    (s) => apply(s, { type: "search", actor: "wizard" }, DM),
    (s) => apply(s, { type: "move", actor: "wizard", to: { q: -8, r: 4 } }, DM),
    (s) => apply(s, { type: "cast", actor: "wizard", spell: "burning-hands", hex: { q: -4, r: 3 }, slot: 1 }, DM),
  ]) {
    const s = laid();
    const r = act(s);
    assert.ok(r.ok, r.error);
    assert.equal(open(s), 0);
  }
  const s = laid();
  ok(apply(s, { type: "search", actor: "wizard" }, DM));
  assert.equal(open(s), 0);
});

test("a parked place's portal is left open by a DM tool and closed by the caster's act", () => {
  const s = game();
  ok(cast(s));
  const at = s.effects.find((x) => x.portal) && (s.map.objects.find((o) => o.portal)).at;
  ok(apply(s, { type: "place", actor: "fighter", to: { q: at.q - 1, r: at.r } }, DM));
  ok(apply(s, { type: "move", actor: "wizard", to: at }, DM));
  assert.equal(s.place, "tavern");
  assert.ok(s.parked.keep.effects.some((x) => x.portal));
  ok(apply(s, { type: "setHp", actor: "wizard", hp: 4 }, DM));
  ok(apply(s, { type: "place", actor: "wizard", to: { q: -8, r: 3 } }, DM));
  assert.ok(s.parked.keep.effects.some((x) => x.portal), "DM tools leave it");
  ok(apply(s, { type: "search", actor: "wizard" }, DM));
  assert.ok(!s.parked.keep.effects.some((x) => x.portal));
});

// Every handler under src/engine/ that reads `a.actor` is either in NOT_ACTING or named here as the creature acting. A new tool must be placed in one of the two.
const CREATURE_ACTS = new Set([
  "stepAway", "stepBack", "attune", "equip", "shield", "drop", "pickUp", "pass",
  "act", "attack", "dodge", "endTurn", "hitChoices", "hitWall", "reactions", "moveZone", "unmeld",
  "companionOrder", "command", "dismiss", "recall", "wield",
  "check", "escape", "feature", "hide", "letGo", "search", "secondWind", "stabilize", "help", "use", "legendary",
  "respell",                                      // the character changes its own spells after a rest (#2126): the creature doing something, the safe side
  "dash", "disengage", "dismount", "follow", "forgoMove", "mount", "move", "stand", "buy", "chipIn", "sell", "take", "exchange",
]);
const FILES = readdirSync(new URL("../src/engine/", import.meta.url)).filter((f) => f.endsWith(".js")).map((f) => f.slice(0, -3));
function actorKeyed(file) {
  const src = readFileSync(new URL(`../src/engine/${file}.js`, import.meta.url), "utf8");
  const out = new Set();
  let name = null;
  for (const line of src.split("\n")) {
    const m = /^  ([A-Za-z]+)\(s, a/.exec(line);
    if (m) name = m[1];
    else if (/^(export )?(function|const)/.test(line)) name = null;
    if (name && /a\.actor/.test(line)) out.add(name);
  }
  return out;
}
test("every actor-keyed handler under engine/ is classified", async () => {
  const table = {};
  for (const f of FILES) Object.assign(table, (await import(`../src/engine/${f}.js`)).handlers ?? {});
  let seen = 0;
  for (const f of FILES) {
    for (const n of actorKeyed(f)) {
      seen++;
      assert.ok(Object.hasOwn(table, n), `${f}.js: ${n} is a handler`);
      assert.ok(NOT_ACTING.has(n) !== CREATURE_ACTS.has(n), `${f}.js: ${n} must be in exactly one of NOT_ACTING (crossing.js) and CREATURE_ACTS (this test)`);
    }
  }
  assert.ok(seen > 40, "found the actor-keyed handlers");
  for (const n of NOT_ACTING) assert.ok(Object.hasOwn(table, n), `${n} is a handler`);
});
