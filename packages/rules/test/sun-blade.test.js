// Sun Blade (SRD 5.2.1, #2197): a hilt until its blade is lit, as a Bonus Action. An item's use that is a `switch` turns it on and off; off, its magic does not apply.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { apply, current, itemUsesFor, makeEntity } from "../src/engine.js";
import { view } from "../src/view.js";
import { derive, validate } from "../src/derive.js";
import { CONTENT, PACKS } from "../src/content/index.js";
import { lintPack } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { loadPack, using, overlayOf } from "../src/content/registry.js";
import { migrate, VERSION } from "../src/migrate.js";
import { newGame } from "../src/scenario.js";
import { typed } from "./fixtures/typed.js";

// The action panel imports the rules as ./shared: lay the two side by side in a temporary folder, as the client's own tests do.
const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), "sunblade-"));
cpSync(join(here, "../src"), join(tmp, "shared"), { recursive: true });
cpSync(join(here, "../../client"), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { attackRows, lightRow, offered } = await import(pathToFileURL(join(tmp, "actionpanel.js")));
const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false, "expected a refusal"); if (re) assert.match(r.error, re); return r; };
const NO_BLADE = /^The Sun Blade has no blade: light it first, a Bonus Action$/;
const A = { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 8 };
const BLADE = { id: "i1", item: "sun-blade", equipped: true, attuned: true };
const fighter = (items = [BLADE], more = {}) => ({ name: "Brenna", class: "fighter", level: 5, subclass: "champion", abilities: A, skills: ["athletics", "perception"],
  choices: { "fighting-style": "defense" }, weapons: ["longbow"], items: structuredClone(items), ...more });

// Brenna at (0,0), Pat's; a goblin m1 beside her; no walls, nothing starting a fight by itself.
function field(sheet = fighter()) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["m1", "rogue"].includes(id)) delete s.entities[id];
  typed(s, "rogue");
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(sheet).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, owner: "pat", ownerName: "Pat" });
  s.entities.hero.sheet = structuredClone(sheet);
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -4, r: 0 } }, DM));
  return s;
}
const hero = (s) => s.entities.hero;
const blade = (s) => hero(s).attacks.find((a) => a.id === "item-i1");
const light = (s, on = true, ctx = PAT) => { const r = ok(apply(s, { type: "use", actor: "hero", item: "i1" }, ctx)); assert.equal(sheetItem(s)?.active === true, on); return r.events; };
const sheetItem = (s) => hero(s).sheet.items?.find((x) => x.id === "i1");
const row = (s) => itemUsesFor(s, hero(s))[0];
function fight(s) {
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let n = 0; current(s) !== "hero"; n++) { assert.ok(n < 8); ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); }
}

test("off, it is a hilt: listed, refused with what to do; lit, +2, Radiant, Finesse and light; put out, a hilt again", () => {
  const s = field();
  assert.deepEqual([blade(s).bonus, blade(s).damage, blade(s).dtype, blade(s).finesse, blade(s).off], [6, "1d8+3", "slashing", undefined, "The Sun Blade has no blade: light it first, a Bonus Action"]);
  assert.equal(hero(s).light, undefined);
  no(apply(s, { type: "attack", actor: "hero", attack: "item-i1", target: "m1" }, PAT), NO_BLADE);
  no(apply(s, { type: "attack", actor: "hero", attack: "item-i1-two-handed", target: "m1" }, PAT), NO_BLADE);
  assert.deepEqual([row(s).label, row(s).time, row(s).why], ["Light the blade", "bonus", ""]);
  const ev = light(s);
  assert.deepEqual(ev.filter((e) => e.type !== "edited").map((e) => [e.type, e.use ?? e.bright]), [["item", "Light the blade"], ["light", 15]]);
  assert.deepEqual([blade(s).bonus, blade(s).damage, blade(s).dtype, blade(s).finesse, blade(s).off], [8, "1d8+5", "radiant", true, undefined]);
  assert.deepEqual(hero(s).light, { bright: 15, dim: 15, of: "i1" });
  assert.equal(row(s).label, "Put out the blade");
  light(s, false);
  assert.equal(blade(s).off !== undefined && blade(s).dtype === "slashing", true);
  assert.equal(hero(s).light, undefined);
  no(apply(s, { type: "attack", actor: "hero", attack: "item-i1", target: "m1" }, PAT), NO_BLADE);
});

test("lighting it in a fight takes the Bonus Action, once; what play has done to the creature stands", () => {
  const s = field();
  fight(s);
  hero(s).hp -= 7; hero(s).size = "large";
  light(s);
  assert.equal(s.encounter.budget.bonus, 0);
  assert.deepEqual([hero(s).maxHp - hero(s).hp, hero(s).size], [7, "large"]);
  no(apply(s, { type: "use", actor: "hero", item: "i1" }, PAT), /Bonus Action/);
  assert.equal(sheetItem(s).active, true, "refused: it stays lit");
  ok(apply(s, { type: "attack", actor: "hero", attack: "item-i1", target: "m1" }, PAT));
});

test("without Attunement it cannot be lit, and the hilt is no weapon", () => {
  const s = field(fighter([{ id: "i1", item: "sun-blade", equipped: true }]));
  assert.match(blade(s).off, /has to be attuned before "Light the blade" works/);
  no(apply(s, { type: "attack", actor: "hero", attack: "item-i1", target: "m1" }, PAT), /has to be attuned/);
  no(apply(s, { type: "use", actor: "hero", item: "i1" }, PAT), /must be attuned to Sun Blade/);
});

test("it goes off when it is unequipped, and when its Attunement ends", () => {
  const s = field();
  light(s);
  ok(apply(s, { type: "equip", actor: "hero", item: "i1", on: false }, PAT));
  assert.deepEqual([sheetItem(s).active, hero(s).light], [undefined, undefined]);
  ok(apply(s, { type: "equip", actor: "hero", item: "i1" }, PAT));
  assert.equal(blade(s).off !== undefined, true, "taken up again, it is a hilt");
  light(s);
  ok(apply(s, { type: "attune", actor: "hero", item: "i1", end: true }, PAT));
  ok(apply(s, { type: "shortRest", ids: ["hero"] }, DM));
  assert.deepEqual([sheetItem(s).attuned, sheetItem(s).active, hero(s).light], [undefined, undefined, undefined]);
});

test("it goes off when it is stowed or dropped; with the weapons-in-hand rule it is lit in the hand", () => {
  const s = field();
  light(s);
  ok(apply(s, { type: "wield", actor: "hero", stow: "item-i1" }, PAT));
  assert.deepEqual([sheetItem(s).active, hero(s).light, blade(s).off !== undefined], [undefined, undefined, true]);
  s.settings.weaponsInHand = "on";
  no(apply(s, { type: "use", actor: "hero", item: "i1" }, PAT), /Sun Blade is not in hand\. Draw it first/);
  ok(apply(s, { type: "wield", actor: "hero", draw: "item-i1" }, PAT));
  light(s);
  ok(apply(s, { type: "wield", actor: "hero", drop: "item-i1" }, DM));
  assert.deepEqual([sheetItem(s).active, hero(s).light], [undefined, undefined]);
  no(apply(s, { type: "use", actor: "hero", item: "i1" }, PAT), /lies where it was dropped/);
});

test("a creature that already carries a light keeps it; the blade shines when that one is put out", () => {
  const s = field();
  ok(apply(s, { type: "setLight", actor: "hero", item: "torch" }, DM));
  const ev = light(s);
  assert.equal(hero(s).light.item, "torch");
  assert.ok(ev.some((e) => e.type === "manual" && /already carries a light/.test(e.text)));
  ok(apply(s, { type: "setLight", actor: "hero", item: null }, DM));
  assert.deepEqual(hero(s).light, { bright: 15, dim: 15, of: "i1" });
});

test("an Undead it hits takes 1d8 more Radiant damage, doubled on a Critical Hit; others and other weapons do not", () => {
  const extra = (type, attack, seed) => {
    const s = field();
    light(s);
    s.entities.m1.type = type; s.entities.m1.hp = s.entities.m1.maxHp = 500; s.entities.m1.ac = 1;
    if (attack === "longbow") ok(apply(s, { type: "place", actor: "m1", to: { q: 5, r: 0 } }, DM));
    fight(s);
    s.rng = seed;
    const ev = ok(apply(s, { type: "attack", actor: "hero", attack, target: "m1" }, DM)).events;
    const d = ev.filter((e) => e.type === "damage" && e.target === "m1");
    return d.length ? { crit: !!ev.find((e) => e.type === "attack")?.crit, rolled: d } : null;
  };
  const dice = (r) => r.rolled.reduce((n, p) => n + (p.dice?.length ?? 0), 0);
  let hit = 0, crit = 0;
  for (let seed = 1; seed < 400 && !(hit && crit); seed++) {
    const u = extra("undead", "item-i1", seed);
    if (!u) continue;
    const h = extra("humanoid", "item-i1", seed), f = extra("fiend", "item-i1", seed);
    assert.equal(dice(u) - dice(h), u.crit ? 2 : 1, `seed ${seed}: one d8 more against Undead, two on a Critical Hit`);
    assert.equal(dice(f), dice(h), "a Fiend takes none");
    if (u.crit) crit++; else hit++;
  }
  assert.ok(hit && crit, "both a hit and a Critical Hit were met");
  for (let seed = 1; seed < 40; seed++) {
    const u = extra("undead", "longbow", seed);
    if (u) { assert.equal(dice(u), dice(extra("humanoid", "longbow", seed)), "the longbow gets nothing from the blade"); return; }
  }
  assert.fail("the longbow never hit");
});

test("proficiency with Shortswords covers it (a Monk)", () => {
  const monk = { name: "Ana", class: "monk", level: 5, subclass: "open-hand", abilities: { ...A, dex: 16, wis: 14 }, skills: ["acrobatics", "insight"], items: [{ ...BLADE, active: true }] };
  const a = derive(monk).record.attacks.find((x) => x.id === "item-i1");
  assert.deepEqual([a.trained, a.untrained, a.bonus], [true, undefined, 3 + 3 + 2]);
  assert.equal(derive({ ...monk, items: [BLADE] }).record.attacks.find((x) => x.id === "item-i1").untrained, true, "off, it is a plain longsword");
});

test("an Opportunity Attack never picks the hilt", () => {
  const swing = (lit) => {
    const s = field();
    if (lit) light(s);
    fight(s);
    ok(apply(s, { type: "endTurn", actor: "hero" }, PAT));
    for (let n = 0; current(s) !== "m1"; n++) { assert.ok(n < 8); ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); }
    return ok(apply(s, { type: "move", actor: "m1", to: { q: 4, r: 0 } }, DM)).events.find((e) => e.type === "attack" && e.actor === "hero");
  };
  assert.equal(swing(true).name, "Sun Blade");
  assert.equal(swing(false).name, "Unarmed Strike");
});

test("a sheet says `active` only of an item with a switch", () => {
  assert.deepEqual(validate(fighter([{ ...BLADE, active: true }])), []);
  assert.match(validate(fighter([{ id: "i1", item: "ring-of-protection", active: true }])).join("\n"), /not switched on or off/);
  assert.match(validate(fighter([{ ...BLADE, active: "yes" }])).join("\n"), /active is true or false/);
});

test("saved games: an equipped, attuned Sun Blade is lit; any other is a hilt", () => {
  const old = (items) => {
    const s = field(fighter(items));
    // What a version 36 save held: the blade's numbers worked all the time, and there was no feature, light or `off`.
    const h = hero(s);
    const on = derive(fighter(items.map((x) => (x.attuned && x.equipped ? { ...x, active: true } : x)))).record;
    h.attacks = on.attacks.map(({ off: _o, ...a }) => a);
    delete h.feats.find((f) => f.id === "item-i1")?.own;
    h.feats = h.feats.filter((f) => f.id !== "item-i1");
    delete h.light;
    s.version = 36;
    return s;
  };
  const s = migrate(JSON.parse(JSON.stringify(old([BLADE]))));
  assert.equal(s.version, VERSION);
  assert.deepEqual([sheetItem(s).active, blade(s).off, blade(s).dtype, hero(s).light], [true, undefined, "radiant", { bright: 15, dim: 15, of: "i1" }]);
  assert.ok(hero(s).feats.some((f) => f.id === "item-i1" && f.own));
  assert.deepEqual(migrate(structuredClone(s)), s, "again, nothing changes");
  const u = migrate(old([{ id: "i1", item: "sun-blade", equipped: true }]));
  assert.deepEqual([sheetItem(u).active, hero(u).light], [undefined, undefined]);
  assert.match(blade(u).off, /has to be attuned/);
});

// A homebrew lamp-rod with a switch: its grants and light hold only while it is on.
const ROD = { id: "hb-glow-rod", name: "Glow Rod", category: "wondrous", rarity: "uncommon", wear: "carried", tier: "auto", source: "homebrew:glow", checked: false,
  text: "A rod that wards its holder while it glows.", grants: { modifiers: [{ on: "ac", op: "add", value: 1 }] },
  activate: [{ time: "free", switch: { on: "Wake the rod", off: "Quiet the rod" } }] };

test("a homebrew item with a switch: its grants hold while on; the reader says it", () => {
  const data = { format: "hextable-pack", v: 1, pack: { id: "glow", name: "Glow", version: 1, license: "private", attribution: "us" }, items: [ROD] };
  const pack = loadPack(data);
  assert.ok(pack.ok, JSON.stringify(pack.problems ?? pack));
  using(overlayOf([data]), () => {
    const sheet = fighter([{ id: "i1", item: "hb-glow-rod" }]), s = field(sheet), ac = hero(s).ac;
    light(s);
    assert.equal(hero(s).ac, ac + 1);
    assert.equal(row(s).label, "Quiet the rod");
    light(s, false);
    assert.equal(hero(s).ac, ac);
  });
  const lines = readEntry("item", ROD).lines.join("\n");
  assert.match(lines, /"Wake the rod", and back with "Quiet the rod"/);
});

test("the linter refuses a broken switch", () => {
  const srd = PACKS[0];
  const bad = (change) => { const i = structuredClone(CONTENT.items["sun-blade"]); change(i, i.activate[0]); return lintPack({ ...srd, items: [i] }).join("\n"); };
  assert.equal(bad(() => {}), "");
  assert.match(bad((i, u) => { u.switch = true; }), /switch is \{ on, off/);
  assert.match(bad((i, u) => { delete u.switch.off; }), /switch is \{ on, off/);
  assert.match(bad((i, u) => { u.switch.light = { bright: 15 }; }), /switch.light is/);
  assert.match(bad((i, u) => { u.time = "reaction"; }), /a switch is \{ time, switch \}/);
  assert.match(bad((i, u) => { u.effects = [{ manual: "x" }]; }), /a switch is \{ time, switch \}/);
  assert.match(bad((i, u) => { i.activate.push(structuredClone(u)); }), /one switch/);
  assert.match(bad((i, u) => { delete i.bonus; delete i.damageType; delete i.properties; delete i.grants; delete u.switch.light; }), /turns something off/);
  assert.match(bad((i) => { i.trained = ["laser-sword"]; }), /trained is true/);
});

test("the panel: the hilt stays listed in a fight, greyed with the reason; the blade's light says where its switch is", () => {
  const s = field();
  fight(s);
  const atk = () => attackRows(s, hero(s)).find((r) => r.id === "atk:item-i1");
  assert.match(atk().why, NO_BLADE);
  assert.equal(offered(atk()), true);
  light(s);
  assert.equal(atk().why, "");
  const WHY = "This light is the Sun Blade's: switch the item off to put it out.";
  assert.equal(lightRow(s, hero(s), { dm: true }).why, WHY);
  // as its player is sent it: no `of`, and the row still says whose light it is, not "ask the DM"
  const v = view(s, PAT);
  assert.equal(v.entities.hero.light.of, undefined);
  assert.equal(lightRow(v, v.entities.hero).why, WHY);
});

test("switched off while its owner is in a form, it is a hilt when the form ends", () => {
  const sheet = { name: "Ven", class: "druid", level: 5, subclass: "land", abilities: A, skills: ["nature", "perception"],
    choices: { "primal-order": "warden" }, weapons: ["quarterstaff"], items: [structuredClone(BLADE)] };
  const s = field(sheet), shape = (form) => ok(apply(s, { type: "feature", actor: "hero", feature: "wild-shape", ...(form ? { form } : {}) }, DM));
  light(s);
  shape("wolf");
  ok(apply(s, { type: "wield", actor: "hero", drop: "item-i1" }, DM));
  assert.equal(sheetItem(s).active, undefined);
  shape();
  assert.deepEqual([hero(s).form, blade(s).off !== undefined, blade(s).dtype, blade(s).plus, hero(s).light], [undefined, true, "slashing", 0, undefined]);
});

test("a switch that grants a Speed leaves what the DM set with setSpeed alone, on and off", () => {
  const wings = { ...ROD, id: "hb-glow-wings", name: "Glow Wings", grants: { speeds: { fly: 30 } } };
  const data = { format: "hextable-pack", v: 1, pack: { id: "glow", name: "Glow", version: 1, license: "private", attribution: "us" }, items: [wings] };
  using(overlayOf([data]), () => {
    const s = field(fighter([{ id: "i1", item: "hb-glow-wings" }]));
    light(s);
    assert.equal(hero(s).speeds.fly, 30);
    light(s, false);
    assert.equal(hero(s).speeds.fly, undefined);
    ok(apply(s, { type: "setSpeed", actor: "hero", mode: "fly", feet: 60 }, DM));
    light(s);
    assert.equal(hero(s).speeds.fly, 60);
    light(s, false);
    assert.deepEqual([hero(s).speeds.fly, hero(s).speedSet], [60, { fly: 60 }]);
  });
});

test("a sheet that arrives saying a blade is lit that is not worn or not attuned: it is a hilt, sheds nothing and is not lit by equipping or attuning", () => {
  const s = field();
  // a new character, the hilt stowed
  ok(apply(s, { type: "setSheet", sheet: fighter([{ ...BLADE, equipped: false, active: true }]) }, DM));
  const made = Object.values(s.entities).find((e) => e.id !== "hero" && e.sheet?.items);
  const kept = (e) => [e.sheet.items[0].active, e.light, !!e.attacks.find((a) => a.id === "item-i1")?.off];
  assert.deepEqual(kept(made).slice(0, 2), [undefined, undefined]);
  ok(apply(s, { type: "equip", actor: made.id, item: "i1" }, DM));
  assert.deepEqual(kept(s.entities[made.id]), [undefined, undefined, true]);
  // a correction of one already here, not attuned: attuning does not light it
  ok(apply(s, { type: "setSheet", actor: "hero", sheet: fighter([{ ...BLADE, attuned: false, active: true }]) }, DM));
  assert.deepEqual(kept(hero(s)), [undefined, undefined, true]);
  ok(apply(s, { type: "attune", actor: "hero", item: "i1" }, PAT));
  ok(apply(s, { type: "shortRest", ids: ["hero"] }, DM));
  assert.equal(sheetItem(s).attuned, true);
  assert.deepEqual(kept(hero(s)), [undefined, undefined, true]);
});

test("saved games: a druid saved in Wild Shape gets the blade's feature; a Monk gets the proficiency Shortswords give", () => {
  // a version 36 save: no feature of the item, and attacks with no `off`
  const bare = (s) => { const h = hero(s); h.feats = h.feats.filter((f) => f.id !== "item-i1"); delete h.light; s.version = 36; return JSON.parse(JSON.stringify(s)); };
  const druid = { name: "Ven", class: "druid", level: 5, subclass: "land", abilities: A, skills: ["nature", "perception"], choices: { "primal-order": "warden" },
    weapons: ["quarterstaff"], items: [structuredClone(BLADE)] };
  const s = field(druid);
  ok(apply(s, { type: "feature", actor: "hero", feature: "wild-shape", form: "wolf" }, DM));
  const d = migrate(bare(s));
  assert.ok(hero(d).form && hero(d).feats.some((f) => f.id === "item-i1" && f.own));
  const monk = { name: "Ana", class: "monk", level: 5, subclass: "open-hand", abilities: { ...A, dex: 16, wis: 14 }, skills: ["acrobatics", "insight"], items: [structuredClone(BLADE)] };
  const m = field(monk);
  delete blade(m).off;      // the plain longsword a Monk has no training with, as the old record had it
  assert.deepEqual([blade(m).untrained, blade(m).bonus], [true, 3]);
  const n = migrate(bare(m));
  assert.deepEqual([blade(n).trained, blade(n).untrained, blade(n).bonus, blade(n).off], [true, undefined, 3 + 3 + 2, undefined]);
});
