// #997: a hit spell's saving throw step is the creature hit's (docs/specs/on-hit.md, "A hit spell's saves"; content/schema.js, lintSelfSave).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { newGame } from "../src/scenario.js";
import { lintPack } from "../src/content/schema.js";
import { CONTENT } from "../src/content/index.js";
import { loadPack, overlayOf, using } from "../src/content/registry.js";
import { readEntry } from "../src/content/reader.js";
import { RESISTANCE } from "../src/reactions.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const SPELL = "hb-hit-save-test-smite";
const smite = (more = {}, effects) => ({ id: SPELL, name: "Test Smite", level: 1, school: "evocation", classes: ["paladin"], time: "bonus", range: "self", components: ["v"], duration: "instant", concentration: false, ritual: false,
  hit: { with: "melee" }, target: { self: true }, tier: "auto", checked: false, text: "A made-up smite: the creature hit takes thunder damage and may be frightened.", source: "homebrew:hit-save",
  effects: effects ?? [{ damage: "1d6", type: "thunder", withHit: true }, { save: "wis", onFail: [{ condition: "frightened", ends: { on: "save", save: "wis", at: "turnEnd" } }] }], ...more });
const pack = (spells) => ({ format: "hextable-pack", v: 1, pack: { id: "hit-save", name: "hit-save", version: 1, license: "CC0, by the author", attribution: "Written for a test." }, spells });
const lint = (e) => lintPack({ pack: { id: "p", name: "P", license: "L", attribution: "A" }, spells: [e] });

test("lint: a hit spell may have a save step; a plain self spell may not", () => {
  assert.deepEqual(lint(smite()), []);
  const { hit, ...plain } = smite();
  assert.match(JSON.stringify(lint({ ...plain, effects: [{ save: "wis", onFail: [{ condition: "frightened" }] }] })), /aimed at its caster has a saving throw/);
});

// A paladin beside a goblin it cannot miss; the goblin's save is `bonus`.
function ready({ seed = 7, mon = "m1" } = {}) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (!["rogue", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  const sheet = { name: "Ka", class: "paladin", level: 5, subclass: "devotion", abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 16 }, skills: ["athletics"], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"] };
  s.entities.hero = makeEntity(derive(sheet).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, owner: "pat" });
  s.entities.hero.spells = [...(s.entities.hero.spells ?? []), SPELL];
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -3, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  Object.assign(s.entities.m1, { hp: 500, maxHp: 500, ac: 1 });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 20 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  return s;
}
const cast = (s) => {
  const ev = [];
  const r = ok(apply(s, { type: "attack", actor: "hero", target: "m1", attack: "longsword" }, PAT));
  ev.push(...r.events);
  if (s.pending) ev.push(...ok(apply(s, { type: "react", prompt: s.pending.n, take: SPELL, slot: 1 }, PAT)).events);
  return ev;
};
const withPack = (fn, spells = [smite()]) => {
  const loaded = loadPack(pack(spells));
  assert.ok(loaded.ok, JSON.stringify(loaded.problems));
  return using(overlayOf([loaded.pack]), fn);
};
const dc = (s) => { const h = s.entities.hero; return 8 + h.prof + Math.floor((h.abil.cha - 10) / 2); };

test("the creature hit rolls the save against the caster's spell save DC; a failure frightens it", () => {
  withPack(() => {
    let failed = 0, passed = 0;
    for (let seed = 1; seed < 60 && (!failed || !passed); seed++) {
      const s = ready({ seed });
      const ev = cast(s);
      const cs = ev.find((e) => e.type === "cast" && e.spell === SPELL);
      assert.ok(cs, "the smite was cast");
      const sv = ev.filter((e) => e.type === "save");
      assert.equal(sv.length, 1);
      assert.equal(sv[0].id, "m1", "the creature hit rolls it, not the caster");
      assert.equal(sv[0].abil, "wis");
      assert.equal(sv[0].dc, dc(s));
      assert.ok(ev.some((e) => e.type === "damage" && e.dtype === "thunder"));
      const afraid = !!s.entities.m1.cond.frightened;
      assert.equal(afraid, !sv[0].success);
      assert.ok(!s.entities.hero.cond.frightened, "not the caster");
      sv[0].success ? passed++ : failed++;
    }
    assert.ok(failed && passed, "saw both a failed and a passed save");
  });
});

test("a condition that ends on a save is repeated on the creature's turn end (a smite that lasts, so its effect holds the ending)", () => {
  withPack(() => {
    for (let seed = 1; seed < 60; seed++) {
      const s = ready({ seed });
      cast(s);
      if (!s.entities.m1.cond.frightened) continue;
      let repeated = false;
      for (let i = 0; i < 30 && !repeated; i++) {
        const who = current(s);
        const r = ok(apply(s, { type: "endTurn", actor: who }, DM));
        if (who === "m1") repeated = r.events.some((e) => e.type === "save" && e.id === "m1" && e.abil === "wis");
      }
      assert.ok(repeated, "m1 rolled its repeat save at the end of its turn");
      return;
    }
    assert.fail("never failed the save");
  }, [smite({ duration: "1 minute" })]);
});

test("Legendary Resistance sees the hit spell's save as it does any spell save", () => {
  withPack(() => {
    const s = ready();
    s.entities.m1.legendary = { resistance: { day: 3 } };
    s.entities.m1.abil.wis = 1;
    ok(apply(s, { type: "reactions", actor: "m1", set: { [RESISTANCE]: "always" } }, DM));
    const ev = cast(s);
    const sv = ev.find((e) => e.type === "save" && e.id === "m1");
    assert.ok(sv, "m1 saved");
    // A creature with the feature: either the engine spent a use (resisted) or, when its Legendary Resistance is still text, handed it to the DM.
    assert.ok(sv.resisted || ev.some((e) => e.type === "manual" && /Legendary Resistance/.test(e.name ?? "")), JSON.stringify(sv));
  });
});

test("Magic Resistance gives Advantage on the hit spell's save (the spell is magic)", () => {
  withPack(() => {
    const s = ready();
    s.entities.m1.tpl = "satyr";
    const ev = cast(s);
    const sv = ev.find((e) => e.type === "save" && e.id === "m1");
    assert.ok(sv, "m1 saved");
    assert.equal(sv.mode, "adv", JSON.stringify(sv));
  });
});

// Found by #997: an instant hit spell makes no effect (resolve.js, castOnHit: only a spell that lasts starts one), so a condition it gives has nothing to hold its ending:
// `ends` is dropped and the DM is told "Nothing ends it yet". The issue forbids patching resolve.js; see docs/DEBT.md.
test("an instant smite's `ends: save` repeats too", { todo: "DEBT: castOnHit starts no effect for an instant hit spell, so a condition's ending has nothing to hold it" }, () => {
  withPack(() => {
    for (let seed = 1; seed < 60; seed++) {
      const s = ready({ seed });
      cast(s);
      if (!s.entities.m1.cond.frightened) continue;
      let repeated = false;
      for (let i = 0; i < 30 && !repeated; i++) {
        const who = current(s);
        const r = ok(apply(s, { type: "endTurn", actor: who }, DM));
        if (who === "m1") repeated = r.events.some((e) => e.type === "save" && e.id === "m1" && e.abil === "wis");
      }
      assert.ok(repeated, "m1 rolled its repeat save at the end of its turn");
      return;
    }
    assert.fail("never failed the save");
  });
});

test("the reader words a hit spell's damage, save and condition as the creature hit's, not the caster's", () => {
  const r = readEntry("spells", smite());
  const text = r.lines.join("\n");
  assert.match(text, /The creature that was hit takes 1d6 thunder damage/);
  assert.match(text, /\nIt makes a Wisdom saving throw\./);
  assert.match(text, /On a failure:\n  It has the Frightened condition/);
  assert.doesNotMatch(text, /The caster (takes|makes|has)/);
  assert.doesNotMatch(text, /aimed at the caster alone/);
  // A spell that is not a hit spell keeps its words.
  const { hit, ...plain } = smite();
  assert.match(readEntry("spells", { ...plain, effects: [{ damage: "1d6", type: "thunder" }] }).lines.join("\n"), /The caster takes 1d6 thunder damage/);
});
