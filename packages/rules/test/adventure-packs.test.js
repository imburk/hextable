// Adventure modules that carry their own homebrew packs, starting object states and clock, and heroes to begin with (#1727;
// docs/specs/adventure-module.md, "Build notes: A18"). The test module is our own, from the SRD and invented names: the worked
// example's mill with a pack of the table's own ("gatehouse": a spell, a door kind, a monster) and two heroes, one built on the pack's spell.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fillStage, lintAdventure, modulePacks, moduleRecord, readAdventureJson, refusal, rewriteAssets, startAdventure } from "../src/adventure.js";
import { addCarried, hashOf, vetCarried } from "../src/content/packs.js";
import { overlayOf, using } from "../src/content/registry.js";
import { CONTENT, PREGEN_SHEETS } from "../src/content/index.js";
import { apply, SETTINGS } from "../src/engine.js";
import { untouchedStarters } from "../src/engine/dm.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { newGame } from "../src/scenario.js";

const FIXTURE = readFileSync(new URL("./fixtures/adventure-flooded-mill.json", import.meta.url), "utf8");
const DM = { role: "dm", userId: "dm" }, SERVER = { role: "dm", server: true };
const must = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, words) => { assert.equal(r.ok, false, "refused"); if (words) assert.match(r.error, words); return r; };
const json = (x) => JSON.stringify(x);

// ---------- the module: the example's mill, made private, with a pack, two heroes, a raised door and a later hour ----------
const SPELL = { id: "hb-gatehouse-cinder-lash", name: "Cinder Lash", source: "homebrew:gatehouse", level: 1, school: "evocation", classes: ["wizard"], time: "action", range: 60,
  components: ["v", "s"], duration: "instant", concentration: false, ritual: false, target: { creature: { count: 1 } },
  effects: [{ save: "dex", half: true, onFail: [{ damage: "3d6", type: "fire" }] }], tier: "auto", checked: false, text: "A lash of embers." };
const SLUICE = { id: "hb-gatehouse-sluice", name: "Sluice gate", kind: "door", source: "homebrew:gatehouse", tier: "auto", checked: false,
  states: { shut: { name: "shut", blocks: ["move"] }, open: { name: "open", blocks: [] } }, initial: "shut",
  use: [{ id: "wind", name: "Wind it open", from: ["shut"], to: "open", time: "action" }], text: "A wooden gate worked by a winch." };
const WARDEN = { ...structuredClone(CONTENT.monsters["goblin-warrior"]), id: "hb-gatehouse-warden", name: "Gate warden", source: "homebrew:gatehouse", checked: false, text: "A watchful brute." };
const packDoc = (extra = {}) => structuredClone({ format: "hextable-pack", v: 1, pack: { id: "gatehouse", name: "The gatehouse pack", version: 1, license: "CC0, by the author", attribution: "Written for a test." },
  spells: [SPELL], objects: [SLUICE], monsters: [WARDEN], ...extra });
const HERO_FIGHTER = { ...structuredClone(PREGEN_SHEETS.fighter), name: "Brannoch" };
const HERO_WIZARD = { ...structuredClone(PREGEN_SHEETS.wizard), name: "Isolt", spells: [...PREGEN_SHEETS.wizard.spells, SPELL.id] };

function module(change) {
  const r = readAdventureJson(FIXTURE);
  assert.ok(r.ok, r.problems.join("; "));
  const { manifest, data } = r.unpacked;
  manifest.module.content = "private"; manifest.module.licence = { name: "CC0-1.0", attribution: "Written for a test." };
  const pack = packDoc();
  manifest.needs.homebrew = [{ id: "gatehouse", version: 1, hash: hashOf(pack) }];
  data.homebrew = [pack];
  const map = data.maps.mill;
  map.objects.push({ id: "gate", def: "hb-gatehouse-sluice", level: "ground", at: { q: 1, r: 0 }, edge: 0, state: "shut" },
    { id: "grille", def: "portcullis", level: "ground", at: { q: 2, r: 0 }, edge: 0, state: "lowered" });
  data.start.objects = { gate: "open", grille: "raised" };
  data.start.clock = 1200;
  data.pregens = [{ id: "brannoch", sheet: structuredClone(HERO_FIGHTER) }, { id: "isolt", sheet: structuredClone(HERO_WIZARD) }];
  const u = { manifest, data, found: ["a-gate", "a-oswin"] };
  if (change) change(u);
  return u;
}
const lint = (u) => lintAdventure(u);
const clean = (u) => { const r = lint(u); assert.deepEqual(r.problems, []); return r; };
const refused = (u, words) => { const r = lint(u); assert.equal(r.ok, false, "refused"); assert.ok(r.problems.some((p) => words.test(p)), `${words}: ${r.problems.join(" | ")}`); return r; };
const modOf = (u) => ({ manifest: u.manifest, data: rewriteAssets(u.data, {}).data });
const hashOfModule = "sha256:" + "1".repeat(64);

// A table as the server holds it: a valley game, the module in its campaign, and its packs on the table (the `pack` handler's work) with the
// table's overlay lent to every engine call (tables.js, `scoped`).
function table(u = module()) {
  const s = newGame(3);
  const records = vetCarried(u.data.homebrew).records, overlay = overlayOf(records.map((r) => r.data));
  const run = (f) => using(overlay, f);
  must(apply(s, { type: "campaign", add: moduleRecord("mill", u, hashOfModule) }, SERVER));
  return { s, u, mods: { mill: modOf(u) }, records, overlay, run, packs: (list = records) => must(apply(s, { type: "setPacks", packs: list.map(({ id, version, hash }) => ({ id, version, hash })) }, DM)) };
}
const heroes = (s) => Object.values(s.entities).filter((e) => e.side === "party");

// ---------- the linter ----------
test("a module that carries a pack lints; its packs, hash and hero are read; the map's own kind of door is read with the pack lent", () => {
  const r = clean(module());
  assert.deepEqual(r.packs, { carried: [{ id: "gatehouse", version: 1, hash: hashOf(packDoc()) }], wanted: [] });
  assert.deepEqual(r.unsupported, []);
  // Without the pack the door's kind is not in the rules, and the module is refused for it, never read loosely.
  refused(module((u) => { delete u.data.homebrew; delete u.manifest.needs.homebrew; }), /maps\/mill: .*hb-gatehouse-sluice/);
  // The lint leaves the lookups as it found them.
  assert.equal(Object.hasOwn(CONTENT.objects, "hb-gatehouse-sluice"), false);
  assert.equal(Object.hasOwn(CONTENT.spells, SPELL.id), false);
});

test("a pack of a module is refused as the DM's own pack would be, and a module that says SRD-only carries none", () => {
  refused(module((u) => { u.data.homebrew[0].spells[0].checked = true; u.manifest.needs.homebrew = []; }), /^homebrew\/gatehouse: .*checked/);
  refused(module((u) => { u.data.homebrew[0].spells[0].id = "fire-bolt"; u.manifest.needs.homebrew = []; }), /^homebrew\/gatehouse: /);
  refused(module((u) => { u.data.homebrew[0].pack.id = "srd-5-2"; u.manifest.needs.homebrew = []; }), /^homebrew\/(srd-5-2|1): /);
  refused(module((u) => { u.data.homebrew[0].extra = 1; u.manifest.needs.homebrew = []; }), /^homebrew\/gatehouse: /);
  refused(module((u) => { u.data.homebrew = {}; }), /^homebrew: must be a list/);
  refused(module((u) => { u.manifest.module.content = "srd-only"; u.manifest.module.licence = JSON.parse(FIXTURE).manifest.module.licence; }), /^homebrew: a module that says it is SRD-only/);
  // Five packs: the table's own limit (four); two of one id; one whose id starts with another's.
  const more = (n) => (u) => { u.data.homebrew = Array.from({ length: n }, (_, i) => packDoc({ pack: { ...packDoc().pack, id: `gate${"abcdefgh"[i]}` }, spells: [], objects: [], monsters: [] })); u.manifest.needs.homebrew = []; u.data.pregens = []; delete u.data.start.objects; u.data.maps.mill.objects.pop(); u.data.maps.mill.objects.pop(); };
  clean(module(more(4)));
  refused(module(more(5)), /^homebrew: has 5 packs; a table has at most 4/);
  refused(module((u) => { u.data.homebrew.push(structuredClone(u.data.homebrew[0])); u.manifest.needs.homebrew = []; }), /on the table twice|already in the rules|entry of both/);
});

test("needs.homebrew: a pack it names and the module carries must be the same version and hash; one it only names is wanted of the table", () => {
  clean(module());
  refused(module((u) => { u.manifest.needs.homebrew[0].hash = "c".repeat(64); }), /^needs\/homebrew\/0: the pack "gatehouse" the module carries is not the version and hash it names/);
  refused(module((u) => { u.manifest.needs.homebrew[0].version = 2; }), /^needs\/homebrew\/0: the pack "gatehouse" the module carries is not/);
  // A module that does not list its pack is fine: the copy it carries is the pack. One it lists and does not carry is wanted.
  const r = clean(module((u) => { u.manifest.needs.homebrew = [{ id: "ember-folk", version: 2, hash: "d".repeat(64) }]; }));
  assert.deepEqual(r.packs, { carried: [{ id: "gatehouse", version: 1, hash: hashOf(packDoc()) }], wanted: [{ id: "ember-folk", version: 2, hash: "d".repeat(64) }] });
  refused(module((u) => { u.manifest.needs.homebrew.push({ id: "gatehouse", version: 1 }); }), /^needs\/homebrew\/1: the pack "gatehouse" is listed twice/);
});

test("start.objects: each is an object of the start map, in a state its kind has; start.clock stays a whole number of minutes", () => {
  refused(module((u) => { u.data.start.objects = { nothere: "open" }; }), /^start\/objects\/nothere: the object "nothere" is not an object of the map "mill"/);
  refused(module((u) => { u.data.start.objects = { gate: "ajar" }; }), /^start\/objects: .*state its kind does not have: "ajar"/);
  refused(module((u) => { u.data.start.objects = { grille: "open" }; }), /^start\/objects: .*"open"/);          // a state of the other kind
  refused(module((u) => { u.data.start.objects = { gate: 5 }; }), /^start\/objects\/gate: its state is the name/);
  refused(module((u) => { u.data.start.objects = []; }), /^start\/objects: must be an object of states by object id/);
  refused(module((u) => { u.data.start.clock = 1.5; }), /^start\/clock: /);
  clean(module((u) => { delete u.data.start.objects; }));
});

test("a hero built on a homebrew id that no pack of the module has is refused by the linter, as Begin refuses it", () => {
  // A spell that is not there the sheet check itself refuses; a subclass whose pack is not loaded it lets through (it plays without its features), and that is what is caught here.
  refused(module((u) => { u.data.pregens[1].sheet.spells.push("hb-gatehouse-lost-spell"); }), /^pregens\/isolt\/sheet: "hb-gatehouse-lost-spell" is not a spell/);
  refused(module((u) => { Object.assign(u.data.pregens[0].sheet, { level: 3, subclass: "hb-gatehouse-lost-oath" }); }), /^pregens\/brannoch\/sheet: names hb-gatehouse-lost-oath, which neither the module's packs nor this table's rules have/);
  refused(module((u) => { delete u.data.homebrew; delete u.manifest.needs.homebrew; u.data.maps.mill.objects.splice(1); delete u.data.start.objects; }), /^pregens\/isolt\/sheet: "hb-gatehouse-cinder-lash" is not a spell/);
});

// ---------- the packs a table takes ----------
test("a module's packs are added to a table as the DM's own would be: shared when they are the same, refused when they differ, four at most", () => {
  const { records } = table();
  assert.equal(records.length, 1);
  const r = addCarried([], records);
  assert.equal(r.ok, true);
  assert.deepEqual(r.added.map((x) => [x.id, x.version, x.hash]), [["gatehouse", 1, hashOf(packDoc())]]);
  assert.equal(r.packs.length, 1);
  // The same pack again, with the same contents, is shared; with other contents it is another thing with the same name.
  const again = addCarried(r.packs, records);
  assert.deepEqual([again.ok, again.added.length, again.reused], [true, 0, ["gatehouse"]]);
  const other = vetCarried([packDoc({ spells: [] })]).records;
  const clash = addCarried(r.packs, other);
  assert.equal(clash.ok, false);
  assert.match(clash.problems[0], /this table has a pack of that id with other contents \(version 1\)/);
  // A table that has four others: the fifth is refused in the table's own words, and nothing is added.
  const four = ["gatea", "gateb", "gatec", "gated"].map((id) => vetCarried([packDoc({ pack: { ...packDoc().pack, id }, spells: [], objects: [], monsters: [] })]).records[0]);
  const full = addCarried([], four);
  assert.equal(full.ok, true);
  const over = addCarried(full.packs, records);
  assert.equal(over.ok, false);
  assert.match(over.problems[0], /^The module's pack "gatehouse": /);
});

test("modulePacks gives a module's packs as a table keeps them, and none for a module without", () => {
  const got = modulePacks(module());
  assert.deepEqual(got.map((p) => [p.id, p.version, p.hash]), [["gatehouse", 1, hashOf(packDoc())]]);
  assert.deepEqual(got[0].data, packDoc());
  assert.deepEqual(modulePacks(JSON.parse(FIXTURE) && (() => { const r = readAdventureJson(FIXTURE); return { ...r.unpacked, found: ["a-gate", "a-oswin"] }; })()), []);
});

// ---------- Begin ----------
test("Begin with the module's heroes: the starters go, the heroes come DM-owned at the start, the door and the grille are as the module says, the clock moves to its hour", () => {
  const t = table();
  t.packs();
  assert.deepEqual(untouchedStarters(t.s).sort(), ["cleric", "fighter", "rogue", "wizard"]);
  const was = mark(t.s), h = createHistory();
  const act = t.run(() => fillStage(t.s, t.mods, { type: "stage", begin: "mill", party: "pregens" }));
  assert.equal(act.party, "pregens");
  assert.deepEqual(act.pregens.map((p) => p.id), ["brannoch", "isolt"]);
  assert.equal(act.clock, 1200);
  const r = t.run(() => must(apply(t.s, act, DM)));
  h.record(was, t.s, describeStep(act, r.events, was, t.s));
  const party = heroes(t.s);
  assert.deepEqual(party.map((e) => e.name).sort(), ["Brannoch", "Isolt"], "the four starters are gone");
  for (const e of party) { assert.equal(e.kind, "pc"); assert.ok(!e.owner, "DM-owned: players claim them as they claim any free hero"); assert.ok(e.sheet, "kept with its sheet, so it can be made again"); }
  const near = (a, b) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs(a.q + a.r - b.q - b.r)) <= 2;
  assert.ok(party.every((e) => near(e.pos, t.s.map.starts[0])), "set down at the map's start");
  assert.ok(party.every((e) => t.s.map.levels.some((l) => l.tiles[`${e.pos.q},${e.pos.r}`])), "on the map");
  const isolt = party.find((e) => e.name === "Isolt");
  assert.ok(json(isolt.sheet).includes(SPELL.id) && json(isolt.spells ?? isolt.spellbook ?? isolt).includes(SPELL.id), "the hero has the pack's spell");
  const obj = (id) => t.s.map.objects.find((o) => o.id === id);
  assert.equal(obj("gate").state, "open");
  assert.equal(obj("grille").state, "raised");
  assert.equal(t.s.clock, 1200);
  assert.ok(r.events.some((e) => e.type === "time" && e.minutes === 1200 - 480), "the clock moved as advanceTime moves it");
  assert.equal(t.s.campaign.current, "mill");
  // Undo restores the starters, the old map, the old clock and the old objects; Begin again after it is the same.
  const begun = json(t.s);
  h.undo(t.s);
  assert.deepEqual(untouchedStarters(t.s).sort(), ["cleric", "fighter", "rogue", "wizard"]);
  assert.equal(t.s.clock, 480);
  assert.equal(t.s.map.id, "valley");
  assert.equal(t.s.campaign.current, null);
  assert.equal(Object.values(t.s.entities).some((e) => e.name === "Isolt"), false);
  const again = t.run(() => must(apply(t.s, act, DM)));
  assert.ok(again.ok);
  assert.equal(json(t.s), begun, "the same state again");
});

test("Begin with heroes whose homebrew id the table does not have is refused with a sentence, and nothing is made or changed", () => {
  // The table's rules lack the pack (the engine under no overlay): the hero would be made without its spell. Refused, whole.
  const t = table();
  t.packs();
  const act = t.run(() => fillStage(t.s, t.mods, { type: "stage", begin: "mill", party: "pregens" }));
  const before = json(t.s);
  const r = no(apply(t.s, act, DM), /^Isolt needs hb-gatehouse-cinder-lash, which this table's rules do not have\. Add the module's homebrew pack, then begin again\. No hero was made\.$/);
  assert.equal(r.ok, false);
  assert.equal(json(t.s), before, "a rejected action changes nothing");
  // fillStage itself will not fill a Begin for a table that lacks the pack, or has another one under its id.
  const bare = table();
  assert.throws(() => fillStage(bare.s, bare.mods, { type: "stage", begin: "mill", party: "pregens" }), /carries the homebrew pack "gatehouse", which this table does not have\. Add the module again/);
  bare.packs([{ id: "gatehouse", version: 1, hash: "e".repeat(64) }]);
  assert.throws(() => fillStage(bare.s, bare.mods, { type: "stage", begin: "mill" }), /which this table does not have with those contents/);
});

test("Begin with the module's heroes is refused for a party that is not only the untouched starters, a player's character included", () => {
  const t = table();
  t.packs();
  const act = () => t.run(() => fillStage(t.s, t.mods, { type: "stage", begin: "mill", party: "pregens" }));
  // A starter a player has claimed.
  t.s.entities.fighter.owner = "p1";
  let before = json(t.s);
  t.run(() => no(apply(t.s, act(), DM), /^The party is not only the ready-made heroes nobody has touched \(Kestrel|^The party is not only the ready-made heroes nobody has touched/));
  assert.equal(json(t.s), before);
  delete t.s.entities.fighter.owner;
  // A starter hurt, and another character added.
  t.s.entities.rogue.hp -= 1;
  t.run(() => no(apply(t.s, act(), DM), /not only the ready-made heroes nobody has touched/));
  t.s.entities.rogue.hp += 1;
  must(apply(t.s, { type: "setSheet", sheet: { ...structuredClone(HERO_FIGHTER), name: "Newcomer" } }, DM));
  before = json(t.s);
  t.run(() => no(apply(t.s, act(), DM), /Newcomer/));
  assert.equal(json(t.s), before);
  // Only the DM; and a client's own `party` or `pregens` is replaced by the table's.
  t.run(() => no(apply(t.s, act(), { role: "player", userId: "p1" }), /Only the DM/));
  assert.throws(() => t.run(() => fillStage(t.s, t.mods, { type: "stage", begin: "mill", party: "everyone" })), /party is "pregens"/);
  const lied = t.run(() => fillStage(t.s, t.mods, { type: "stage", begin: "mill", party: "pregens", pregens: [{ id: "x", sheet: { name: "Evil" } }], clock: 5 }));
  assert.deepEqual(lied.pregens.map((p) => p.id), ["brannoch", "isolt"]);
  assert.equal(lied.clock, 1200);
});

test("Begin without the heroes leaves the starters; a module with no heroes is refused for them; the objects and clock are still set", () => {
  const t = table(module((u) => { delete u.data.pregens; }));
  t.packs();
  assert.throws(() => t.run(() => fillStage(t.s, t.mods, { type: "stage", begin: "mill", party: "pregens" })), /brings no heroes of its own/);
  t.run(() => must(apply(t.s, fillStage(t.s, t.mods, { type: "stage", begin: "mill" }), DM)));
  assert.equal(heroes(t.s).length, 4);
  assert.equal(t.s.clock, 1200);
  assert.equal(t.s.map.objects.find((o) => o.id === "gate").state, "open");
});

test("the clock moves forward to the module's hour and never back; a later table keeps its time, and the objects' states are still the module's", () => {
  const t = table();
  t.packs();
  t.s.clock = 3000;                                                         // day 3: the campaign's time has run on
  const act = t.run(() => fillStage(t.s, t.mods, { type: "stage", begin: "mill" }));
  assert.equal(act.clock, undefined, "a later table is left where it is");
  t.run(() => must(apply(t.s, act, DM)));
  assert.equal(t.s.clock, 3000);
  assert.equal(t.s.map.objects.find((o) => o.id === "grille").state, "raised");
  // The engine refuses a clock that is not whole minutes, and one the table is past does nothing.
  const t2 = table();
  t2.packs();
  const a2 = t2.run(() => fillStage(t2.s, t2.mods, { type: "stage", begin: "mill" }));
  const before = json(t2.s);
  t2.run(() => no(apply(t2.s, { ...a2, clock: 12.5 }, DM), /whole number of minutes/));
  assert.equal(json(t2.s), before);
  t2.run(() => must(apply(t2.s, { ...a2, clock: 100 }, DM)));
  assert.equal(t2.s.clock, 480, "a clock behind the table's does not set it back");
});

test("a new game from a module with its own packs and heroes: the packs are the game's, the heroes the party, the door and the hour as the module says", () => {
  const u = module();
  const s = startAdventure(u, 5, { hash: "sha256:" + "2".repeat(64), party: "pregens" });
  assert.deepEqual(s.packs, [{ id: "gatehouse", version: 1, hash: hashOf(packDoc()) }]);
  assert.deepEqual(heroes(s).map((e) => e.name).sort(), ["Brannoch", "Isolt"]);
  assert.equal(s.clock, 1200);
  assert.equal(s.map.objects.find((o) => o.id === "gate").state, "open");
  assert.equal(s.map.objects.find((o) => o.id === "gate").def, "hb-gatehouse-sluice");
  assert.equal(Object.hasOwn(CONTENT.objects, "hb-gatehouse-sluice"), false, "nothing is left installed");
  assert.throws(() => startAdventure(module((x) => { delete x.data.pregens; }), 5, { party: "pregens" }), /brings no heroes of its own/);
  // The same game replays: the same seed and module give the same state.
  assert.equal(json(startAdventure(u, 5, { hash: "sha256:" + "2".repeat(64), party: "pregens" })), json(s));
});

test("untouchedStarters is the client's test, in the rules: the ready-made heroes still as they were made", () => {
  const s = newGame(3);
  assert.deepEqual(untouchedStarters(s).sort(), ["cleric", "fighter", "rogue", "wizard"]);
  s.entities.fighter.hp -= 1;
  s.entities.wizard.owner = "p1";
  s.entities.cleric.sheet = { ...s.entities.cleric.sheet, name: "Other" };
  assert.deepEqual(untouchedStarters(s), ["rogue"]);
  assert.deepEqual(untouchedStarters(null), []);
});

test("the pregens of the module's heroes are checked with the engine's own refusals: the settings table is untouched by the lint", () => {
  assert.ok(Object.hasOwn(SETTINGS, "sight"));
  const r = lint(module((u) => { u.data.pregens[0].sheet.level = 99; }));
  assert.equal(r.ok, false);
  assert.match(refusal(r, 1)[0], /^pregens\/brannoch\/sheet: /);
});
