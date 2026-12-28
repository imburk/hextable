// A13 (docs/specs/adventure-module.md, Decision 3): the pregenerated heroes of every active module are the DM's stable, and a module's `level` range and settings
// change nobody already seated. The table fills a hero's sheet from its own copy (`fillStage`); the engine adds it as `setSheet` adds a character.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fillStage, moduleRecord, readAdventureJson, rewriteAssets, tableFills } from "../src/adventure.js";
import { PREGEN_SHEETS } from "../src/content/index.js";
import { apply } from "../src/engine.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { newGame } from "../src/scenario.js";

const FIXTURE = readFileSync(new URL("./fixtures/adventure-flooded-mill.json", import.meta.url), "utf8");
const DM = { role: "dm", userId: "dm" }, SERVER = { role: "dm", server: true }, PAT = { role: "player", userId: "pat" };
const json = (x) => JSON.stringify(x);
const must = (r) => { assert.ok(r.ok, r.error); return r; };
// Refused, with the words, and nothing changed.
const no = (s, action, words, ctx = DM) => { const was = json(s), r = apply(s, action, ctx); assert.equal(r.ok, false, "refused"); assert.match(r.error, words); assert.equal(json(s), was, "a refused action changes nothing"); };

const hero = (cls, name, level = 1) => ({ ...structuredClone(PREGEN_SHEETS[cls]), name, level, ...(level >= 3 && cls === "fighter" ? { subclass: "champion" } : {}) });
function module() {
  const r = readAdventureJson(FIXTURE);
  assert.ok(r.ok, r.problems.join("; "));
  const { manifest, data } = r.unpacked;
  data.pregens = [{ id: "brannoch", sheet: hero("fighter", "Brannoch") }, { id: "isolt", sheet: hero("wizard", "Isolt") }];
  data.settings = { level: 1, characters: "own", takeaway: "nothing" };
  return { manifest, data };
}
function table() {
  const s = newGame(3), u = module();
  must(apply(s, { type: "campaign", add: moduleRecord("mill", u, "sha256:" + "1".repeat(64)) }, SERVER));
  return { s, u, mods: { mill: { manifest: u.manifest, data: rewriteAssets(u.data, {}).data } } };
}
const stable = (t, id, extra = {}) => fillStage(t.s, t.mods, { type: "addCharacter", stable: `mill/${id}`, ...extra });
const named = (s, name) => Object.values(s.entities).filter((e) => e.kind === "pc" && e.name === name);

test("the table fills a stable hero's sheet from its own copy, whatever the client sent; only that action and `stage` are filled", () => {
  const t = table();
  const filled = stable(t, "isolt", { sheet: hero("fighter", "Forged", 4) });
  assert.equal(filled.sheet.name, "Isolt");
  assert.equal(filled.sheet.level, 1);
  assert.throws(() => stable(t, "nobody"), /has no hero "nobody"/);
  const plain = { type: "addCharacter", record: { name: "Typed" } };
  assert.equal(tableFills(plain), false);
  assert.equal(fillStage(t.s, t.mods, plain), plain);
});

test("the DM adds a hero at any time: offered to anyone, or given to a player, one undo step, never a second of one still up", () => {
  const t = table(), h = createHistory();
  no(t.s, stable(t, "brannoch"), /Only the DM/, PAT);
  const before = mark(t.s), action = stable(t, "brannoch"), r = must(apply(t.s, action, DM));
  h.record(before, t.s, describeStep(action, r.events, before, t.s));
  const [b] = named(t.s, "Brannoch");
  assert.equal(b.owner ?? null, null, "offered: any player may take it");
  assert.equal(b.sheet.name, "Brannoch");
  no(t.s, stable(t, "brannoch"), /already in the party/);
  must(apply(t.s, { type: "claim", entity: b.id, user: "pat", userName: "Pat" }, PAT));
  const given = must(apply(t.s, stable(t, "isolt", { user: "sam", userName: "Sam" }), DM));
  const [i] = named(t.s, "Isolt");
  assert.deepEqual([i.owner, i.ownerName], ["sam", "Sam"]);
  assert.ok(given.events.some((e) => e.type === "claimed" && e.id === i.id));
  const fresh = table(), mk = mark(fresh.s), act = stable(fresh, "brannoch"), res = must(apply(fresh.s, act, DM)), hist = createHistory();
  hist.record(mk, fresh.s, describeStep(act, res.events, mk, fresh.s));
  assert.equal(hist.undo(fresh.s).label, "Brannoch joined the party");
  assert.equal(named(fresh.s, "Brannoch").length, 0);
});

test("a hero left behind in a parked place is still in play: the stable adds no second", () => {
  const t = table();
  must(apply(t.s, stable(t, "brannoch"), DM));
  const [b] = named(t.s, "Brannoch");
  delete t.s.entities[b.id];
  t.s.parked = { old: { entities: { [b.id]: b } } };
  no(t.s, stable(t, "brannoch"), /already in the party/);
});

test("a retired or removed module's heroes leave the stable; heroes already in play stay", () => {
  const t = table();
  must(apply(t.s, stable(t, "brannoch"), DM));
  const filled = stable(t, "isolt");
  must(apply(t.s, { type: "retire", module: "mill" }, DM));
  no(t.s, filled, /is retired/);
  assert.equal(named(t.s, "Brannoch").length, 1, "the hero in play stays");
  must(apply(t.s, { type: "retire", module: "mill", back: true }, DM));
  must(apply(t.s, { type: "campaign", missing: "mill", value: true }, SERVER));
  no(t.s, filled, /is not on this table/);
  must(apply(t.s, { type: "campaign", remove: "mill" }, SERVER));
  no(t.s, filled, /No such module/);
  assert.equal(named(t.s, "Brannoch").length, 1);
});

test("a level 1 module on a level 4 party admits nobody differently; ticked, its `level` counts for who comes later and changes nobody seated", () => {
  const u = module(), s = newGame(3);
  must(apply(s, { type: "setting", key: "level", value: { min: 1, max: 5 } }, DM));
  must(apply(s, { type: "setSheet", sheet: hero("fighter", "Veteran", 4) }, DM));
  const seated = () => json(Object.values(s.entities).filter((e) => e.kind === "pc"));
  const was = seated(), settings = json(s.settings);
  must(apply(s, { type: "campaign", add: moduleRecord("mill", u, "sha256:" + "1".repeat(64)) }, SERVER));
  assert.equal(json(s.settings), settings, "adding changes no setting, so admission is as it was");
  assert.equal(seated(), was);
  const offer = (user, level) => must(apply(s, { type: "offer", sheet: hero("fighter", `Late ${user}`, level) }, { role: "player", userId: user }));
  offer("pat", 4);
  must(apply(structuredClone(s), { type: "admit", user: "pat", ack: true }, DM));        // before the tick, a level 4 is let in
  // What the DM's tick sends: the module's settings as ordinary `setting` actions (the client's `settingsOf`, tested in adventureimport.test.js).
  for (const key of ["level", "characters", "takeaway"]) must(apply(s, { type: "setting", key, value: u.data.settings[key] }, DM));
  assert.equal(s.settings.takeaway, "nothing");       // applied on the tick like the others (portable-characters P9)
  assert.deepEqual(s.settings.level, { min: 1, max: 1 });
  assert.equal(s.settings.characters, "own");
  assert.equal(seated(), was, "nobody seated is forked, rebuilt or removed");
  no(s, { type: "admit", user: "pat", ack: true }, /level/i);
  offer("sam", 1);
  must(apply(s, { type: "admit", user: "sam", ack: true }, DM));
});
