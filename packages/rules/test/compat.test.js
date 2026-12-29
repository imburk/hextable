// What a table and an arriving character differ in, and the copy that plays (docs/specs/portable-characters.md, Decision 5; stage P2).
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { characterFile, entryHash } from "../src/characterfile.js";
import { compat, gainedSince, gateBundle, guestPacks, leavingCopy, playingCopy, spellsLearned, takeTicks, settlePieces, splitCoins, STAND_IN_MARK } from "../src/compat.js";
import { CONTENT, PREGEN_SHEETS } from "../src/content/index.js";
import { loadPack, overlayOf, using } from "../src/content/registry.js";
import { derive, validate } from "../src/derive.js";
import { keyIdOf, makeBlock, sheetHash, signBlock, verifyChain } from "../src/lineage.js";

const fixture = (n) => JSON.parse(readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url), "utf8"));
const SAMPLE = fixture("sample-pack"), RK = fixture("reader-kinds-pack");
const CID = "abcdefghijklmnop_-1234", DART = SAMPLE.spells[0].id;
const wizard = (over = {}) => ({ ...structuredClone(PREGEN_SHEETS.wizard), ...over });
const fighter = (level, over = {}) => ({ ...structuredClone(PREGEN_SHEETS.fighter), level, ...(level >= 3 ? { subclass: "champion" } : {}), ...(level >= 7 ? { choices: { "fighting-style": "archery", "additional-fighting-style": "defense" } } : {}), ...over });
const needOf = (pack, e) => ({ id: e.id, pack: pack.pack.id, hash: entryHash(e) });
const fileOf = (sheet, more = {}) => { const r = characterFile({ cid: CID, sheet, born: { level: 1, how: "built", by: "self" }, needs: { packs: [{ id: "srd52", version: 1 }], homebrew: [] }, ...more }); assert.ok(r.ok, r.problems.join(" ")); return r.file; };
const SELF = { verdict: "self-reported", consistent: true, problems: [], blocks: [], editedSinceLastBlock: false };
const table = (more = {}) => ({ settings: { characters: "own", level: { min: 1, max: 20 } }, packs: [{ id: "srd52", version: 1 }], history: SELF, ...more });
const find = (diffs, key) => diffs.find((d) => d.key === key);

test("a spell the table lacks: refuse, accept without, or stand in; only that spell goes, and it is parked", () => {
  const f = fileOf(wizard({ spells: [...PREGEN_SHEETS.wizard.spells, DART] })), was = JSON.stringify(f), d = find(compat(f, table()), `spell:${DART}`);
  assert.deepEqual([d.kind, d.can], ["missing", ["refuse", "without", "stand-in"]]);
  for (const way of ["without", "stand-in"]) {
    const r = playingCopy(f, table(), { choices: { [d.key]: way } });
    assert.deepEqual([r.ok, r.sheet], [true, wizard()], r.problems.join(" "));
    assert.deepEqual(r.parked, [{ kind: "spell", id: DART, name: DART }]);
    assert.equal(r.adjustments.length, 1);
  }
  assert.equal(JSON.stringify(f), was);                                    // the player's file keeps it
  const undecided = playingCopy(f, table());
  assert.deepEqual([undecided.ok, undecided.sheet], [false, null]);
  assert.match(undecided.problems.join(" "), /has not decided/);
  assert.equal(playingCopy(f, table(), { choices: { [d.key]: "refuse" } }).ok, false);
  assert.equal(playingCopy(f, table(), { choices: { [d.key]: "fork" } }).ok, false);
  assert.equal(playingCopy(f, table(), { choices: { nonsense: "accept" } }).ok, false);
});

test("a level 3 sheet whose subclass is missing gets the SRD subclass as a marked stand-in", () => {
  for (const [id, can] of [["hb-far-iron-oath", ["refuse", "without", "stand-in"]], ["cavalier", ["refuse", "stand-in"]]]) {
    const f = fileOf(fighter(3, { subclass: id })), d = find(compat(f, table()), `subclass:${id}`);
    assert.deepEqual(d.can, can);
    const r = playingCopy(f, table(), { choices: { [d.key]: "stand-in" } });
    assert.deepEqual([r.ok, r.sheet?.subclass, r.marks], [true, "champion", [STAND_IN_MARK]], r.problems.join(" "));
    assert.match(r.adjustments[0].why, /NOT this character's/);
    assert.deepEqual(r.parked, [{ kind: "subclass", id, name: id }]);
  }
  const kept = playingCopy(fileOf(fighter(3, { subclass: "hb-far-iron-oath" })), table(), { choices: { "subclass:hb-far-iron-oath": "without" } });
  assert.deepEqual([kept.ok, kept.sheet.subclass, kept.adjustments.length, kept.marks], [true, "hb-far-iron-oath", 1, []]);
});

test("a stand-in that asks for a choice of its own takes the first and says so", () => {
  const ranger = { name: "Wren", class: "ranger", level: 3, subclass: "hb-far-stalker", abilities: { str: 12, dex: 16, con: 14, int: 10, wis: 14, cha: 8 }, skills: ["stealth", "survival", "perception"], choices: { "fighting-style": "archery" }, weapons: ["longbow"], spells: [] };
  const r = playingCopy(fileOf(ranger), table(), { choices: { "subclass:hb-far-stalker": "stand-in" } });
  assert.deepEqual([r.ok, r.sheet?.subclass, typeof r.sheet?.choices["hunters-prey"]], [true, "hunter", "string"], r.problems.join(" "));
  assert.deepEqual(r.adjustments.map((a) => a.what), ["subclass", "choice"]);
});

test("no change is silent: whatever goes from the sheet is in the adjustments and is parked", () => {
  const sheet = fighter(4, { subclass: "hb-far-iron-oath", weapons: ["longsword", "hb-far-axe"], armour: "hb-far-plate", armourCarried: "chain-mail", shield: "hb-far-shield", shieldStowed: true, species: { id: "hb-far-folk" },
    feats: [{ id: "hb-far-luck", at: "background" }], items: [{ id: "i1", item: "hb-far-ring" }, { id: "i2", item: "weapon-plus-1", base: "hb-far-axe" }, { id: "i3", item: "spell-scroll", spell: "hb-far-hex" }], attuning: { item: "i1" } });
  const f = fileOf(sheet), diffs = compat(f, table()), choices = Object.fromEntries(diffs.filter((d) => d.kind === "missing").map((d) => [d.key, "without"]));
  assert.equal(Object.keys(choices).length, 8);
  const r = playingCopy(f, table(), { choices });
  assert.ok(r.ok, r.problems.join(" "));
  assert.deepEqual(validate(r.sheet), []);
  for (const k of ["armour", "shield", "shieldStowed", "feats", "items", "attuning"]) assert.equal(r.sheet[k], undefined, k);
  assert.deepEqual(r.sheet.weapons, ["longsword"]);
  assert.deepEqual(r.parked.map((p) => p.id).sort(), ["hb-far-axe", "hb-far-folk", "hb-far-hex", "hb-far-iron-oath", "hb-far-luck", "hb-far-plate", "hb-far-ring", "hb-far-shield", "spell-scroll", "weapon-plus-1"].sort());
  assert.equal(r.adjustments.length, r.parked.length);
  assert.ok(characterFile({ ...f, parked: r.parked }).ok);                   // what is parked fits in the file
});

test("a class the table lacks, or a sheet the engine cannot play, can only be refused", () => {
  const odd = fileOf(wizard({ class: "artificer" }));
  assert.deepEqual(find(compat(odd, table()), "class:artificer").can, ["refuse"]);
  assert.equal(playingCopy(odd, table()).ok, false);
  const bad = fileOf(wizard({ skills: [] })), d = compat(bad, table()).find((x) => x.kind === "sheet");
  assert.deepEqual(d.can, ["refuse"]);
  assert.equal(playingCopy(bad, table()).ok, false);
});

test("customs: 6,001 GP at level 12 and not 6,000; the DM may hold the rest back", () => {
  const rich = (gp) => fileOf(fighter(12), { coins: { gp } });
  const coins = (f, t = table()) => find(compat(f, t), "customs:coins");
  assert.equal(coins(rich(6000)), undefined);
  assert.match(coins(rich(6001)).detail, /6,001 GP .*6,000 GP/);
  const f = rich(7000);
  assert.deepEqual(playingCopy(f, table()).coins, { gp: 7000 });              // a highlight is not a block
  const held = playingCopy(f, table(), { choices: { "customs:coins": "hold" } });
  assert.deepEqual([held.coins, held.parked], [{ gp: 6000 }, [{ kind: "coins", coins: { gp: 1000 } }]]);
  assert.deepEqual(playingCopy(f, table(), { choices: { "customs:coins": "hold" }, coins: 100050 }).coins, { gp: 1000 });
  assert.deepEqual(playingCopy(f, table(), { choices: { "customs:coins": "without" } }).coins, {});
  assert.equal(playingCopy(f, table(), { choices: { "customs:coins": "hold" }, coins: -1 }).ok, false);
  assert.deepEqual(splitCoins({ pp: 2, gp: 5, cp: 30 }, 1510), { coins: { pp: 1, gp: 5, cp: 10 }, held: { pp: 1, cp: 20 } });
  assert.equal(compat(f, table())[0].key, "customs:coins");                  // customs come first
});

test("customs: a Rare item and not a Common one, four Uncommon items and not three", () => {
  const of = (rarity) => Object.values(CONTENT.items).filter((i) => i.rarity === rarity && !i.variant && !i.base).map((i) => i.id);
  const items = (ids) => find(compat(fileOf(fighter(5, { items: ids.map((item, i) => ({ id: `i${i + 1}`, item })) })), table()), "customs:items");
  assert.ok(of("common").length >= 1 && of("uncommon").length >= 4);
  assert.equal(items(of("common").slice(0, 5)), undefined);
  assert.equal(items(of("uncommon").slice(0, 3)), undefined);
  assert.equal(items(of("uncommon").slice(0, 4)).items.length, 4);
  assert.match(items(["ring-of-protection"]).detail, /Ring of Protection \(Rare\)/);
  const f = fileOf(fighter(5, { items: [{ id: "i1", item: "ring-of-protection" }, { id: "i2", item: of("uncommon")[0] }] }));
  const r = playingCopy(f, table(), { choices: { "customs:items": "hold" } });
  assert.deepEqual([r.sheet.items.map((x) => x.id), r.parked, r.adjustments.length], [["i2"], [{ kind: "item", id: "ring-of-protection", name: "Ring of Protection" }], 1]);
  assert.equal(playingCopy(f, table(), { choices: { "customs:items": "hold" }, hold: ["i2"] }).ok, false);
});

test("customs: 101 GP over a signed `left` block and not 100, and never by an unsigned one", () => {
  const block = { cid: CID, n: 1, prev: null, tid: "table-id-1", dm: null, at: "2026-11-20", key: "0".repeat(16), entries: [{ kind: "left", level: 5, xp: 0, coins: 100000, kept: [], stayed: [] }], head: { level: 5, xp: 0, sheetHash: "0".repeat(64) }, sig: `${"A".repeat(86)}==` };
  const f = (gp) => fileOf(fighter(5), { coins: { gp }, blocks: [block] });
  const signed = table({ history: { ...SELF, verdict: "signed-here", blocks: [{ n: 1 }] } });
  assert.equal(find(compat(f(1100), signed), "customs:coins"), undefined);
  assert.match(find(compat(f(1101), signed), "customs:coins").detail, /1,101 GP in coins, 101 GP more than the 1,000 GP/);
  assert.equal(find(compat(f(1101), table({ history: { ...SELF, verdict: "broken" } })), "customs:coins"), undefined);
  assert.equal(find(compat(f(1101), table({ history: { ...SELF, verdict: "signed-here", blocks: [{ n: 1, revoked: true }] } })), "customs:coins"), undefined);
});

test("the history: a tick below a trusted signature, a broken one always refused, an unchecked one never admitted", () => {
  const f = fileOf(fighter(5)), at = (history, characters) => table({ settings: { characters, level: { min: 1, max: 20 } }, history });
  assert.equal(find(compat(f, at(SELF, undefined)), "history").tick, true);
  assert.equal(playingCopy(f, at(SELF, undefined)).ok, false);
  assert.equal(playingCopy(f, at(SELF, undefined), { choices: { history: "accept" } }).ok, true);
  assert.equal(playingCopy(f, at({ ...SELF, verdict: "signed-here" }, "own-trusted")).ok, true);
  assert.equal(playingCopy(f, at({ ...SELF, verdict: "signed-here", consistent: false, problems: ["x"] }, "own-trusted")).ok, false);
  assert.equal(playingCopy(f, at({ ...SELF, verdict: "signed-unknown" }, "own-trusted")).ok, false);
  assert.equal(playingCopy(f, at({ ...SELF, verdict: "broken" }, "own"), { choices: { history: "accept" } }).ok, false);
  assert.equal(playingCopy(f, at(undefined, "own")).ok, false);
  assert.equal(playingCopy(f, at(SELF, "new")).ok, false);
});

test("the level range: held without one, above it a copy, below it the DM's choice", () => {
  const f = fileOf(fighter(5)), at = (level) => table({ settings: { characters: "own", ...(level ? { level } : {}) } });
  assert.match(playingCopy(f, at(null)).problems.join(" "), /Set a level range before admitting characters/);
  assert.equal(find(compat(f, at(5)), "level"), undefined);
  assert.deepEqual(find(compat(f, at({ min: 1, max: 4 })), "level").can, ["refuse", "fork"]);
  assert.equal(playingCopy(f, at({ min: 6, max: 8 })).ok, false);
  assert.equal(playingCopy(f, at({ min: 6, max: 8 }), { choices: { level: "accept" } }).ok, true);
});

test("versions, table rules, features played by hand and an import are told and do not block", () => {
  const f = fileOf(fighter(5), { needs: { packs: [{ id: "srd52", version: 7 }], homebrew: [] }, born: { level: 1, how: "imported-fgxml", by: "self", adjusted: 2 } }), diffs = compat(f, table());
  assert.match(find(diffs, "version:srd52").detail, /version 7; this table has version 1/);
  assert.match(find(diffs, "imported").detail, /2 stand-ins/);
  assert.match(find(diffs, "tiers").detail, /Of this character's \d+ features/);
  assert.equal(playingCopy(f, table()).ok, true);
  const block = { rules: { xpShare: "full", cover: "on" }, entries: [] };
  assert.deepEqual(compat({ ...f, blocks: [block] }, table({ settings: { characters: "own", level: 5, xpShare: "split", cover: "on" } })).filter((d) => d.kind === "rules").map((d) => d.key), ["rule:xpShare"]);
});

test("a real chain, read by verifyChain, is what compat goes by", async () => {
  const { publicKey, privateKey } = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]), pub = Buffer.from(await crypto.subtle.exportKey("raw", publicKey)).toString("base64"), id = await keyIdOf(pub);
  const sheet = fighter(5), entries = [{ kind: "joined", level: 5, xp: 6500, from: "unsigned", adjusted: 0 }, { kind: "left", level: 5, xp: 6500, coins: 100000, kept: [], stayed: [] }];
  const block = await signBlock(makeBlock({ cid: CID, tid: "table-id-1", at: "2026-11-20", keyId: id, entries, head: { level: 5, xp: 6500, sheetHash: sheetHash(sheet) }, rules: { xpShare: "full" } }), privateKey);
  const f = fileOf(sheet, { blocks: [block], keys: { [id]: pub }, coins: { gp: 1101 } }), at = async (opts) => table({ settings: { characters: "own-trusted", level: 5, xpShare: "full" }, history: await verifyChain(f, opts) });
  const here = await at({ own: id });
  assert.equal(here.history.verdict, "signed-here");
  assert.ok(find(compat(f, here), "customs:coins"));
  assert.equal(playingCopy(f, here).ok, true);
  assert.equal(playingCopy(f, await at({})).ok, false);                      // the same file at a table that knows nobody who signed it
});

// ---------- homebrew ----------
const spells = [...PREGEN_SHEETS.wizard.spells, DART];
const carrying = (over = {}, bundle = { spells: [SAMPLE.spells[0]] }) => fileOf(wizard({ spells }), { needs: { packs: [], homebrew: Object.values(bundle).flat().map((e) => needOf(e.id.startsWith("hb-rk") ? RK : SAMPLE, e)) }, bundle, ...over });

test("a carried piece is the character's own, passes the linter and matches its hash, or is refused with the sentence", () => {
  const [ok] = gateBundle(carrying());
  assert.deepEqual([ok.ok, ok.kind, ok.name, ok.why], [true, "spell", "Ember Dart", null]);
  const why = (f) => gateBundle(f).filter((p) => !p.ok).map((p) => p.why).join(" | ");
  assert.equal(why(carrying({}, { spells: SAMPLE.spells.slice(0, 2) })), "not part of this character");
  assert.match(why(carrying({ needs: { packs: [], homebrew: [{ ...needOf(SAMPLE, SAMPLE.spells[0]), hash: "0".repeat(64) }] } })), /hash differs/);
  assert.match(why(carrying({ needs: { packs: [], homebrew: [] } })), /does not list it/);
  assert.match(why(carrying({}, { spells: [{ ...SAMPLE.spells[0], level: 99 }] })), /spells\/hb-sample-ember-dart/);
  assert.match(why(carrying({}, { spells: [{ ...SAMPLE.spells[0], checked: true }] })), /checked/);
  // The kind is the key it sits under: a spell among the feats is not a feat, and a monster nothing names is not a companion.
  assert.ok(why(carrying({}, { feats: [SAMPLE.spells[0]] })));
  assert.equal(why(carrying({}, { companions: [RK.monsters[0]] })), "not part of this character");
});

test("each kind of the character's own passes when the sheet names it", () => {
  const item = RK.items.find((i) => !i.base && !i.variant), feat = RK.feats[0], weapon = RK.weapons[0], armour = RK.armour.find((a) => a.category !== "shield");
  const f = carrying({ sheet: fighter(4, { items: [{ id: "i1", item: item.id }], feats: [{ id: feat.id, at: "background" }], weapons: [weapon.id], armour: armour.id }) }, { items: [item], feats: [feat], weapons: [weapon], armour: [armour] });
  assert.deepEqual(gateBundle(f).map((p) => [p.kind, p.ok, p.why]), [["item", true, null], ["weapon", true, null], ["armour", true, null], ["feat", true, null]]);
});

test("a Weapon Mastery pick is a weapon: the table's own is not missing and keeps its pick; a missing one goes with the weapon", () => {
  const w = RK.weapons[0], key = `weapon:${w.id}`, sheet = fighter(3, { weapons: ["longsword", w.id], choices: { "fighting-style": "archery", "weapon-mastery": ["longsword", w.id] } });
  const f = carrying({ sheet }, { weapons: [w] }), here = table({ overlay: overlayOf([RK]), homebrew: { [w.id]: entryHash(w) } });
  assert.deepEqual(gateBundle(f).map((p) => [p.kind, p.ok]), [["weapon", true]]);
  assert.deepEqual(compat(f, here).filter((d) => ["missing", "version", "piece"].includes(d.kind)), []);
  assert.deepEqual(playingCopy(f, here).sheet, sheet);
  assert.deepEqual(compat(f, table()).filter((d) => d.kind === "missing").map((d) => d.key), [key]);
  const r = playingCopy(f, table(), { choices: { [key]: "without" } });
  assert.deepEqual([r.sheet?.weapons, r.sheet?.choices["weapon-mastery"], r.parked.length], [["longsword"], ["longsword"], 1], r.problems.join(" "));
  // A pick alone, of a weapon not carried, names the weapon too.
  const only = fileOf(fighter(1, { choices: { "fighting-style": "archery", "weapon-mastery": [w.id] } }));
  assert.equal(playingCopy(only, table(), { choices: { [key]: "without" } }).sheet.choices["weapon-mastery"], undefined);
});

test("a missing homebrew Fighting Style: refuse, or the first option not taken as a listed stand-in; each choice offered works", () => {
  const id = "hb-far-reef-guard", key = `feat:${id}`;
  for (const [level, choices, want] of [[1, { "fighting-style": id }, { "fighting-style": "archery" }], [7, { "fighting-style": "archery", "additional-fighting-style": id }, { "fighting-style": "archery", "additional-fighting-style": "defense" }],
    [7, { "fighting-style": id, "additional-fighting-style": id }, { "fighting-style": "archery", "additional-fighting-style": "defense" }]]) {
    const f = fileOf(fighter(level, { choices })), d = find(compat(f, table()), key);
    assert.deepEqual(d.can, ["refuse", "stand-in"]);
    const r = playingCopy(f, table(), { choices: { [key]: "stand-in" } });
    assert.deepEqual([r.ok, r.sheet?.choices], [true, want], r.problems.join(" "));
    assert.equal(r.adjustments.length, Object.values(choices).filter((x) => x === id).length);
    assert.ok(r.adjustments.every((a) => a.what === "choice" && a.from === id && a.why.includes("stand-in")));
    assert.deepEqual(r.parked, [{ kind: "feat", id, name: id }]);
  }
});

test("a pick of a subclass's own option is not a thing of its own", () => {
  const f = fileOf(fighter(3, { subclass: "hb-far-iron-oath", choices: { "fighting-style": "archery", "hb-far-stance": "hb-far-low-stance" } }));
  assert.deepEqual(compat(f, table()).filter((d) => d.kind === "missing").map((d) => d.key), ["subclass:hb-far-iron-oath"]);
});

test("a missing piece the file carries may be allowed; it plays once it is the table's, and another of the same name is told", () => {
  const f = carrying(), d = find(compat(f, table()), `spell:${DART}`);
  assert.deepEqual(d.can, ["refuse", "without", "stand-in", "allow"]);
  assert.match(playingCopy(f, table(), { choices: { [d.key]: "allow" } }).problems.join(" "), /add the piece to the table first/);
  const overlay = overlayOf([SAMPLE]), here = table({ overlay, homebrew: { [DART]: entryHash(SAMPLE.spells[0]) } });
  assert.deepEqual(compat(f, here).filter((x) => ["missing", "version", "piece"].includes(x.kind)), []);
  assert.deepEqual(playingCopy(f, here).sheet.spells, spells);
  const other = compat(f, { ...here, homebrew: { [DART]: "1".repeat(64) } }).find((x) => x.kind === "version");
  assert.match(other.detail, /different thing with the same name/);
  assert.equal(CONTENT.spells[DART], undefined);                             // the overlay went back
  // A refused piece says why, and cannot be allowed.
  const bad = find(compat(carrying({}, { spells: [{ ...SAMPLE.spells[0], level: 99 }] }), table()), `spell:${DART}`);
  assert.match(bad.detail, /it was refused/); assert.ok(!bad.can.includes("allow"));
});

test("pieces that need each other: a companion comes by the spell that summons it, and goes with it", () => {
  const beast = RK.monsters[0], call = { ...structuredClone(SAMPLE.spells.find((x) => x.id === "hb-sample-call-wisp")), id: "hb-rk-call-jaw", name: "Call Jaw", source: "homebrew:rk" };
  call.effects = [{ summon: beast.id, bond: call.effects[0].bond }];
  const f = carrying({ sheet: wizard({ spells: [call.id] }) }, { spells: [call], companions: [beast] }), got = gateBundle(f);
  assert.deepEqual(got.map((x) => [x.kind, x.ok, x.needs, x.why]), [["spell", true, [beast.id], null], ["companion", true, [], null]]);
  assert.deepEqual(find(compat(f, table()), `piece:${beast.id}`).can, ["deny", "allow"]);
  assert.equal(settlePieces(got, [call.id]).denied.find((x) => x.id === call.id).why, `denied because it needs ${beast.id}`);
  // Two pieces that name only each other are nobody's.
  const loop = gateBundle(carrying({ sheet: wizard() }, { spells: [call], companions: [beast] }));
  assert.deepEqual(loop.map((x) => x.why), ["not part of this character", "not part of this character"]);
  const p = (id, needs, ok = true) => ({ id, needs, ok, hash: "h", why: ok ? null : "bad", kind: "spell" });
  const pieces = [p("a", ["b"]), p("b", ["c"]), p("c", []), p("d", [], false)];
  assert.deepEqual(settlePieces(pieces, ["a", "b", "c", "d"]).allowed, ["a", "b", "c"]);
  const r = settlePieces(pieces, ["a", "b"]);
  assert.deepEqual(r.allowed, []);
  assert.equal(r.denied.find((x) => x.id === "b").why, "denied because it needs c");
  assert.deepEqual(settlePieces(pieces, ["a", "b"], { c: "h" }).allowed, ["a", "b"]);
  assert.equal(settlePieces(pieces, ["c"], { c: "other" }).denied.find((x) => x.id === "c").why, "the table's version plays");
  assert.deepEqual(settlePieces(pieces, []).allowed, []);                    // denied by default
});

test("a piece that passed has its reading, one that did not has none, and another of the same name shows the table's", () => {
  const d = find(compat(carrying(), table()), `spell:${DART}`);
  assert.deepEqual([d.reading.title, d.reading.refused], ["Ember Dart", false], d.reading.refusals.join(" "));
  const bad = find(compat(carrying({}, { spells: [{ ...SAMPLE.spells[0], level: 99 }] }), table()), `spell:${DART}`);
  assert.deepEqual([bad.reading, bad.can.includes("allow")], [undefined, false]);
  const mine = { ...structuredClone(SAMPLE), spells: [{ ...SAMPLE.spells[0], name: "Table Dart" }] };
  const other = find(compat(carrying(), table({ overlay: overlayOf([mine]), homebrew: { [DART]: entryHash(mine.spells[0]) } })), `version:${DART}`);
  assert.equal(other.reading.title, "Table Dart");
  // An item that names a spell beside it in the file is not read as refused.
  const item = RK.items.find((i) => !i.base && !i.variant), f = carrying({ sheet: fighter(4, { items: [{ id: "i1", item: item.id }] }) }, { items: [item] });
  assert.equal(find(compat(f, table()), `item:${item.id}`).reading.refused, false);
});

test("Allow: the pieces come as guest packs that load and play; nothing comes by default, and the table is not touched", () => {
  const f = carrying(), t = table({ homebrew: {} }), was = JSON.stringify([f, t]);
  assert.deepEqual(guestPacks(f, t).packs, []);
  const got = guestPacks(f, t, [DART]);
  assert.deepEqual([got.allowed, got.denied, got.companions, got.packs.map((p) => p.pack.id)], [[DART], [], [], ["sample"]]);
  const overlay = overlayOf(got.packs), here = table({ overlay, homebrew: { [DART]: entryHash(SAMPLE.spells[0]) } }), r = playingCopy(f, here);
  assert.deepEqual([r.ok, r.sheet.spells, r.parked], [true, spells, []], r.problems.join(" "));
  using(overlay, () => assert.ok(derive(r.sheet).record.spells.includes(DART)));
  assert.equal(JSON.stringify([f, t]), was);
});

test("a companion comes only with the spell that names it, and is marked", () => {
  const beast = RK.monsters[0], call = { ...structuredClone(SAMPLE.spells.find((x) => x.id === "hb-sample-call-wisp")), id: "hb-rk-call-jaw", name: "Call Jaw", source: "homebrew:rk" };
  call.effects = [{ summon: beast.id, bond: call.effects[0].bond }];
  const f = carrying({ sheet: wizard({ spells: [call.id] }) }, { spells: [call], companions: [beast] });
  assert.equal(find(compat(f, table()), `piece:${beast.id}`).reading.refused, false);
  assert.deepEqual(guestPacks(f, table(), [call.id]).packs, []);
  const got = guestPacks(f, table(), [call.id, beast.id]);
  assert.deepEqual(got.companions, [beast.id]);
  assert.doesNotThrow(() => overlayOf(got.packs));
});

test("a bundle at the limits is judged in bounded time", () => {
  const big = Array.from({ length: 48 }, (_, i) => ({ ...structuredClone(SAMPLE.spells[0]), id: `hb-sample-dart-${i}`, name: `Dart ${i}`, text: "word ".repeat(200).trim() }));
  const f = carrying({ sheet: wizard({ spells: big.map((e) => e.id) }) }, { spells: big }), t0 = performance.now(), r = gateBundle(f), ms = performance.now() - t0;
  assert.equal(r.filter((p) => p.ok).length, 48, r.find((p) => !p.ok)?.why);
  assert.ok(ms < 1500, `${ms} ms`);
});

test("a sheet naming more things than a table could lack is refused without going through each (#2260)", () => {
  const spellsOf = (i) => Array.from({ length: 90 }, (_, j) => `hb-a-s${i}-${j}`);
  const many = { ...fileOf(wizard()), sheet: wizard({ classes: Array.from({ length: 12 }, (_, i) => ({ class: "wizard", level: 1, spells: spellsOf(i) })), choices: { a: ["hb-a-b"] } }) };
  const from = performance.now(), diffs = compat(many, table());
  assert.ok(performance.now() - from < 2000);
  assert.ok(diffs.length < 20, `${diffs.length} rows`);
  assert.deepEqual(find(diffs, "sheet:0").can, ["refuse"]);
  assert.equal(playingCopy(many, table()).ok, false);
});

// ---------- stand-ins the file names, and the table's own piece for them (#2267) ----------
// An invented Oath of the Tin Cup, an invented College of Pans and invented Tinfolk.
const tinPack = (lists) => { const r = loadPack({ format: "hextable-pack", v: 1, pack: { id: "tin", name: "tin", version: 1, license: "CC0, by the author", attribution: "Written for a test." }, ...lists }); assert.ok(r.ok, (r.problems ?? []).join("; ")); return r.pack; };
const feat = (n) => ({ id: `hb-tin-${n}`, name: n.replace(/-/g, " "), level: 3, tier: "manual", checked: false, text: "A rite of tin." });
const oath = (id, name) => ({ id: `hb-tin-${id}`, name, class: "paladin", source: "homebrew:tin", checked: false, text: "An oath sworn over tin.", features: [feat(`${id}-rite`)] });
const college = { id: "hb-tin-college-of-pans", name: "College of Pans", class: "bard", source: "homebrew:tin", checked: false, text: "A college that drums.", features: [feat("drumming")] };
const tinfolk = { id: "hb-tin-tinfolk", name: "Tinfolk", source: "homebrew:tin", type: "humanoid", tier: "manual", sizes: ["medium"], speed: 30, checked: false, text: "Small makers of pots.", features: [{ ...feat("clink"), level: 1 }] };
const TIN_LISTS = { subclasses: [oath("oath-of-the-tin-cup", "Oath of the Tin Cup"), college], species: [tinfolk] }, TIN = tinPack(TIN_LISTS);
const has = (pack, more = {}) => table({ overlay: overlayOf([pack]), homebrew: Object.fromEntries(Object.values(TIN_LISTS).flat().map((e) => [e.id, entryHash(e)])), ...more });
const paladin = () => ({ name: "Odo", class: "paladin", level: 3, subclass: "devotion", abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 10, cha: 16 }, skills: ["athletics", "persuasion"], choices: { "fighting-style": "defense" }, weapons: ["longsword"], spells: [] });
const stood = { what: "subclass", name: "oath of the TIN cup", id: "devotion", class: "paladin" };

test("a stand-in the file names is said; one the sheet does not bear out, or none, changes nothing", () => {
  const plain = compat(fileOf(paladin()), table());
  assert.deepEqual(plain.filter((d) => d.kind === "standin"), []);
  assert.deepEqual(compat(fileOf(paladin(), { standIns: [] }), table()), plain);
  const d = find(compat(fileOf(paladin(), { standIns: [stood] }), table()), "standin:subclass:paladin");
  assert.deepEqual([d.can, d.detail, d.offer], [["accept"], "oath of the TIN cup on the sheet; Oath of Devotion stands in.", undefined]);
  // A file's word the sheet does not bear out: another class, a stand-in the SRD does not have, a species where the sheet has one.
  for (const x of [{ ...stood, class: "bard" }, { ...stood, id: "hb-tin-oath-of-the-tin-cup" }, { what: "species", name: "Tinfolk", id: "dwarf" }, { what: "lineage", name: "", id: "infernal" }]) assert.deepEqual(compat(fileOf(paladin(), { standIns: [x] }), table()), plain, JSON.stringify(x));
});

test("the table's one piece of that name is offered, taken only when the DM's answer says use, and said", () => {
  const f = fileOf(paladin(), { standIns: [stood] }), t = has(TIN), was = JSON.stringify(f);
  const d = find(compat(f, t), "standin:subclass:paladin");
  assert.deepEqual([d.can, d.offer.name], [["use", "accept"], "Oath of the Tin Cup"]);
  assert.match(d.detail, /This table has Oath of the Tin Cup\.$/);
  const unsaid = playingCopy(f, t);
  assert.deepEqual([unsaid.ok, unsaid.sheet?.subclass, unsaid.used], [true, "devotion", undefined], "no answer, no swap");
  for (const choices of [{ [d.key]: "use" }]) {
    const r = playingCopy(f, t, { choices });
    assert.deepEqual([r.ok, r.sheet?.subclass, r.used], [true, "hb-tin-oath-of-the-tin-cup", [{ key: d.key, name: "Oath of the Tin Cup" }]], r.problems.join(" "));
    assert.equal(r.adjustments[0].what, "subclass");
  }
  const kept = playingCopy(f, t, { choices: { [d.key]: "accept" } });
  assert.deepEqual([kept.ok, kept.sheet.subclass, kept.adjustments, kept.used], [true, "devotion", [], undefined]);
  assert.equal(JSON.stringify(f), was);
  // The piece is gone since the DM read the report: the choice is refused in words, never swapped for the stand-in unsaid.
  const stale = playingCopy(f, table(), { choices: { [d.key]: "use" } });
  assert.deepEqual([stale.ok, stale.sheet], [false, null]);
  assert.match(stale.problems.join(" "), /this table's piece cannot be used now/);
  // Not held by the table (nothing to compare), or two of the name: nothing is offered.
  assert.equal(find(compat(f, table({ overlay: overlayOf([TIN]) })), d.key).offer, undefined);
  const two = tinPack({ subclasses: [oath("oath-of-the-tin-cup", "Oath of the Tin Cup"), oath("tin-cup-again", "Oath of the Tin-Cup")] });
  const both = find(compat(f, table({ overlay: overlayOf([two]), homebrew: { "hb-tin-oath-of-the-tin-cup": "a", "hb-tin-tin-cup-again": "b" } })), d.key);
  assert.equal(both.offer, undefined);
  assert.match(both.detail, /This table has 2 pieces by that name, so none is offered/);
});

test("skills the stand-in gave room for stay as proficiencies when the table's subclass gives none", () => {
  const bard = { name: "Lark", class: "bard", level: 3, subclass: "lore", abilities: { str: 8, dex: 14, con: 12, int: 10, wis: 10, cha: 16 }, skills: ["performance", "persuasion", "deception", "insight", "history", "arcana"], spells: [] };
  assert.deepEqual(validate(bard), []);
  const f = fileOf(bard, { standIns: [{ what: "subclass", name: "College of Pans", id: "lore", class: "bard" }] });
  const r = playingCopy(f, has(TIN), { choices: { "standin:subclass:bard": "use" } });
  assert.deepEqual([r.ok, r.sheet?.subclass, r.sheet?.skills.length, r.sheet?.extraSkills.length], [true, "hb-tin-college-of-pans", 3, 3], r.problems.join(" "));
  assert.deepEqual(r.adjustments.map((a) => a.what), ["subclass", "skills"]);
});

test("a species the sheet names and nothing stands in for is offered too", () => {
  const f = fileOf(paladin(), { standIns: [{ what: "species", name: "TINFOLK" }] });
  const d = find(compat(f, has(TIN)), "standin:species");
  assert.equal(d.detail, "TINFOLK on the sheet; no species stands in. This table has Tinfolk.");
  const r = playingCopy(f, has(TIN), { choices: { "standin:species": "use" } });
  assert.deepEqual([r.ok, r.sheet?.species], [true, { id: "hb-tin-tinfolk" }], r.problems.join(" "));
});

test("a piece the sheet would not load with leaves the stand-in, and the report says why", () => {
  // Six more skills from the class list is more than the Paladin's list has left.
  const sworn = oath("oath-of-the-tin-cup", "Oath of the Tin Cup");
  Object.assign(sworn.features[0], { tier: "auto", grants: { skills: { n: 6, from: "class" } } });
  const t = table({ overlay: overlayOf([tinPack({ subclasses: [sworn] })]), homebrew: { [sworn.id]: "a" } });
  const f = fileOf(paladin(), { standIns: [stood] }), d = find(compat(f, t), "standin:subclass:paladin");
  assert.deepEqual([d.can, d.offer], [["accept"], undefined]);
  assert.match(d.detail, /would not load with it, so the stand-in stays: .*skill/);
  assert.deepEqual([playingCopy(f, t).ok, playingCopy(f, t).sheet.subclass], [true, "devotion"]);
});

const granting = (grants) => { const o = oath("oath-of-the-tin-cup", "Oath of the Tin Cup"); Object.assign(o.features[0], { tier: "auto", grants }); const pack = tinPack({ subclasses: [o] }); return table({ overlay: overlayOf([pack]), homebrew: { [o.id]: "a" } }); };
const useOath = { choices: { "standin:subclass:paladin": "use" } };

test("a swap off a species that gave a free skill keeps the extra one as a proficiency, and says so; so is a dropped size", () => {
  const human = { ...paladin(), species: { id: "human" }, size: "small", skills: ["athletics", "persuasion", "stealth"] };
  assert.deepEqual(validate(human), []);
  const f = fileOf(human, { standIns: [{ what: "species", name: "Tinfolk", id: "human" }] });
  assert.deepEqual(find(compat(f, has(TIN)), "standin:species").can, ["use", "accept"]);
  const r = playingCopy(f, has(TIN), { choices: { "standin:species": "use" } });
  assert.deepEqual([r.ok, r.sheet?.species, r.sheet?.skills, r.sheet?.extraSkills, r.sheet?.size], [true, { id: "hb-tin-tinfolk" }, ["athletics", "persuasion"], ["stealth"], undefined], r.problems.join(" "));
  assert.deepEqual(r.adjustments.map((a) => [a.what, a.from]), [["species", "Human"], ["size", "small"], ["skills", "stealth"]]);
});

test("a class-list skill the table's subclass gives is one that fits: the character's own first, else one chosen and said", () => {
  const t = granting({ skills: { n: 1, from: "class" } });
  for (const [spare, got, what] of [[["stealth", "religion"], "religion", "skills"], [["stealth"], "insight", "choice"]]) {
    const f = fileOf({ ...paladin(), extraSkills: spare }, { standIns: [stood] }), r = playingCopy(f, t, useOath);
    assert.deepEqual([r.ok, r.sheet?.skills], [true, ["athletics", "persuasion", got]], r.problems.join(" "));
    assert.deepEqual(r.sheet.extraSkills, spare.filter((k) => k !== got));
    assert.ok(r.adjustments.some((a) => a.what === what && a.to.includes(got)), JSON.stringify(r.adjustments));
  }
});

test("a multiclass sheet: each class's stand-in is offered on its own, and skills are counted by the first class", () => {
  const both = { name: "Odo", classes: [{ class: "paladin", level: 3, subclass: "devotion" }, { class: "bard", level: 3, subclass: "lore" }], abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 10, cha: 16 },
    skills: ["athletics", "persuasion", "stealth", "arcana", "history", "nature"], choices: { "fighting-style": "defense" }, weapons: ["longsword"] };
  assert.deepEqual(validate(both), []);
  const f = fileOf(both, { standIns: [stood, { what: "subclass", name: "College of Pans", id: "lore", class: "bard" }] });
  const r = playingCopy(f, has(TIN), { choices: { ...useOath.choices, "standin:subclass:bard": "use" } });
  assert.deepEqual([r.ok, r.sheet?.classes.map((c) => c.subclass), r.sheet?.skills, r.sheet?.extraSkills], [true, ["hb-tin-oath-of-the-tin-cup", "hb-tin-college-of-pans"], ["athletics", "persuasion", "stealth"], ["arcana", "history", "nature"]], r.problems.join(" "));
  const one = playingCopy(f, has(TIN), { choices: { "standin:subclass:bard": "use" } });
  assert.deepEqual([one.ok, one.sheet?.classes.map((c) => c.subclass)], [true, ["devotion", "hb-tin-college-of-pans"]], one.problems.join(" "));
});

test('leaving: a request on the sheet stays, a bare bundle brought is not a gain, and two of a weapon stay two', () => {
  const sheet = structuredClone(PREGEN_SHEETS.fighter), came = { sheet: { ...sheet, gear: [] }, gear: ['Iron Spikes'], coins: {}, xp: 0 };
  const now = { sheet: { ...structuredClone(sheet), copying: { copy: 'misty-step' }, gear: [] }, gear: ['Iron Spikes (9)', 'Longsword'], coins: {}, xp: 0 };
  const gained = gainedSince(came, now);
  assert.deepEqual(gained.items.map((x) => x.name), ['Longsword'], 'nine of the ten brought are no gain');
  const out = leavingCopy(came, now, takeTicks('everything', gained));
  assert.equal(out.ok, true, out.problems.join(' '));
  assert.equal(out.sheet.copying, undefined);
  assert.deepEqual(out.sheet.gear, ['Iron Spikes (9)', 'Longsword x2'], 'the one readied and the one listed, as the next table reads the list');
});

test('leaving with the coins unticked: what is held is kept whole when worth no more than what was brought, else as much as was brought', () => {
  const sheet = structuredClone(PREGEN_SHEETS.fighter), came = { sheet, gear: [], coins: { pp: 10 }, xp: 0 };
  const out = (coins) => leavingCopy(came, { sheet: structuredClone(sheet), gear: [], coins, xp: 0 }, takeTicks('level-only', gainedSince(came, { sheet, gear: [], coins, xp: 0 })));
  assert.deepEqual(out({ pp: 9, gp: 9 }).coins, { pp: 9, gp: 9 }, 'bought a rope for 1 GP: the change goes home');
  assert.equal(out({ pp: 9, gp: 9 }).coinsStay, undefined);
  assert.deepEqual(out({ pp: 10 }).coins, { pp: 10 });
  assert.deepEqual([out({ pp: 9, gp: 60 }).coins, out({ pp: 9, gp: 60 }).coinsStay], [{ pp: 10 }, { pp: 5 }]);
});

test("the spells learned here: those the leaving sheet names or is given that the hero did not arrive with, by name (#2299)", () => {
  const came = { sheet: wizard() }, now = wizard({ book: [...(PREGEN_SHEETS.wizard.book ?? []), { id: "grease", at: 1 }], items: [{ id: "i1", item: "spell-scroll", spell: "web" }] });
  assert.deepEqual(spellsLearned(came, now), ["Grease"], "the book's, and not a scroll's");
  assert.deepEqual(spellsLearned(came, came.sheet), []);
});
