// The DM's Allow of a character's homebrew, at a table (docs/specs/homebrew.md, Decision 4; B8): the guest store, who is sent what, and that a companion
// is made only by the character it came with.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { characterFile, entryHash } from "../../rules/src/characterfile.js";
import { PREGEN_SHEETS } from "../../rules/src/content/index.js";
import { createTables } from "../src/tables.js";
import { cleanPacks } from "../../rules/src/content/packs.js";
import { twin } from "./twin.js";

const fixture = (n) => JSON.parse(readFileSync(new URL(`../../rules/test/fixtures/${n}.json`, import.meta.url), "utf8"));
const SAMPLE = fixture("sample-pack"), DART = SAMPLE.spells[0], FROST = SAMPLE.spells[1];
const HOUND = { ...fixture("reader-kinds-pack").monsters[0], id: "hb-sample-hound", source: "homebrew:sample", name: "Zorblax Quillhound" };
const WISP = SAMPLE.spells.find((x) => x.id === "hb-sample-call-wisp");
const CALL = { ...structuredClone(WISP), id: "hb-sample-call-hound", name: "Call Hound", effects: [{ summon: HOUND.id, bond: WISP.effects[0].bond }] };

// A level 5 wizard with `spells` on the sheet and `carried` (and `companions`) in the file.
const file = (name, spells, carried, companions = [], cid = "c") => {
  const sheet = { ...structuredClone(PREGEN_SHEETS.wizard), name, level: 5, subclass: "evoker", spells: [...PREGEN_SHEETS.wizard.spells, ...spells] };
  const bundle = { spells: carried, ...(companions.length && { companions }) };
  const r = characterFile({ cid: cid.repeat(22), sheet, born: { level: 5, how: "built", by: "self" }, needs: { packs: [], homebrew: [...carried, ...companions].map((e) => ({ id: e.id, pack: "sample", hash: entryHash(e) })) }, bundle });
  return r.file ?? assert.fail(r.problems.join(" "));
};
const named = (f) => entryHash(JSON.parse(JSON.stringify(f)));

function world(options = {}) {
  let time = 1_000_000;
  const tables = createTables({ seed: () => 5, now: () => time, ...options });
  const sit = (first) => {
    const got = [];
    const session = tables.connect({ send: (m) => got.push(JSON.parse(JSON.stringify(m))) });
    const c = { got, say: (m) => session.receive(m), last: (t) => got.findLast((m) => m.t === t), all: (t) => got.filter((m) => m.t === t) };
    c.say(first);
    return c;
  };
  const dm = sit({ t: "host", name: "Dana" });
  const code = dm.last("welcome").code;
  const join = (name) => { const c = sit({ t: "join", code, name }); c.id = c.last("welcome").userId; dm.say({ t: "approve", userId: c.id, ok: true }); return c; };
  const error = (c, m) => { const n = c.got.length; c.say(m); return c.got.slice(n).find((x) => x.t === "error")?.error; };
  const act = (c, action) => error(c, { t: "act", action });
  dm.say({ t: "act", action: { type: "setting", key: "level", value: { min: 1, max: 5 } } });
  // Offer, then the DM's Accept with `allow` (report keys).
  const admit = (p, f, allow) => {
    time += 11_000;
    p.say({ t: "offer", character: f });
    return error(dm, { t: "offerResult", userId: p.id, file: named(f), ok: true, ack: true, ...(allow && { allow }) });
  };
  const hero = (name) => Object.values(tables.get(code).state.entities).find((e) => e.name === name);
  return { tables, code, sit, dm, join, act, error, admit, hero, get t() { return tables.get(code); } };
}
const keys = (...ids) => ids.map((id) => (id === HOUND.id ? `piece:${id}` : `spell:${id}`));
const spellsOf = (e) => JSON.stringify(e.sheet);

test("Allow: the piece enters as a guest pack, plays, is sent to every player, and state.packs names the table's own only", () => {
  const w = world(), sam = w.join("Sam"), pat = w.join("Pat"), f = file("Kerrin", [DART.id, FROST.id], [DART, FROST]);
  assert.equal(w.admit(pat, f, keys(DART.id)), undefined);
  const [p] = w.t.packs;
  assert.deepEqual([w.t.packs.length, p.id, p.guest, p.data.spells.map((s) => s.id), w.t.state.packs], [1, "sample", { from: ["Kerrin"], companions: {} }, [DART.id], []]);
  assert.equal(spellsOf(w.hero("Kerrin")).includes(DART.id), true);
  assert.equal(spellsOf(w.hero("Kerrin")).includes(FROST.id), false, "the denied one is taken off");
  assert.equal(sam.last("packs").packs[0].guest, true);
  assert.deepEqual(sam.last("packData").data.spells.map((s) => s.id), [DART.id]);
  sam.say({ t: "packData", id: "sample", guest: true });
  assert.equal(sam.last("packData").guest, true);
  assert.equal(JSON.stringify(sam.got).includes(FROST.id), false, "nobody but the DM and the owner hears of a denied piece");
  assert.equal(pat.last("offerResult").report.find((d) => d.key === `spell:${DART.id}`).choice, "allow");
  w.dm.say({ t: "act", action: { type: "spawn", monster: "goblin-warrior", at: { q: w.hero("Kerrin").pos.q + 1, r: w.hero("Kerrin").pos.r } } });
  const goblin = Object.values(w.t.state.entities).find((e) => e.tpl === "goblin-warrior");
  assert.equal(w.act(pat, { type: "cast", actor: w.hero("Kerrin").id, spell: DART.id, targets: [goblin.id] }), undefined, "and it plays");
});

test("the client's word is not trusted: a key the server did not offer lets nothing in; a changed byte has no Allow", () => {
  const w = world(), pat = w.join("Pat"), good = file("Kerrin", [DART.id], [DART]);
  assert.match(w.admit(pat, good, ["spell:fire-bolt"]), /Allow names pieces/);
  assert.equal(w.t.packs.length, 0);
  const bad = structuredClone(good);
  bad.homebrew.bundle.spells[0].effects = [{ attack: "ranged", kind: "spell", onHit: [{ damage: "9d10", type: "fire" }] }];
  assert.match(w.admit(pat, bad, keys(DART.id)), /Allow names pieces/);
  assert.equal(w.t.packs.length, 0);
});

test("the same id with another hash: no Allow, and the table's version plays", () => {
  const w = world(), pat = w.join("Pat"), mine = { ...structuredClone(DART), range: 30 };
  w.dm.say({ t: "pack", op: "add", pack: SAMPLE });
  const f = file("Kerrin", [mine.id], [mine]);
  assert.match(w.admit(pat, f, keys(DART.id)), /Allow names pieces/);
  assert.equal(w.admit(pat, f), undefined);
  assert.deepEqual([w.t.packs.length, !!w.t.packs[0].guest, spellsOf(w.hero("Kerrin")).includes(DART.id)], [1, false, true]);
});

test("a companion is made by the character it came with, and by nothing else", () => {
  const w = world(), pat = w.join("Pat"), lee = w.join("Lee");
  assert.equal(w.admit(pat, file("Kerrin", [CALL.id], [CALL], [HOUND]), keys(CALL.id, HOUND.id)), undefined);
  const kerrin = w.hero("Kerrin");
  assert.deepEqual([w.t.state.brought, w.t.packs[0].guest.companions], [{ [kerrin.id]: [HOUND.id] }, { [HOUND.id]: [] }]);
  // A free cell near a hero, found by placing an SRD creature there and taking it back.
  const free = (e) => [2, -2, 3, -3, 1, -1].map((d) => ({ q: e.pos.q + d, r: e.pos.r })).find((x) => {
    if (w.act(w.dm, { type: "spawn", monster: "goblin-warrior", at: x })) return false;
    w.dm.say({ t: "undo" });
    return true;
  });
  const at = free(kerrin);
  const before = JSON.stringify(w.t.state);
  assert.match(w.act(w.dm, { type: "spawn", monster: HOUND.id, at }), /came with a character/);
  assert.equal(JSON.stringify(w.t.state), before, "a refused action changes nothing");
  // Another character with the same spell (the piece is held: nothing to allow) cannot call it.
  assert.equal(w.admit(lee, file("Odo", [CALL.id], [CALL], [], "d")), undefined);
  const odo = w.hero("Odo");
  assert.match(w.act(lee, { type: "cast", actor: odo.id, spell: CALL.id, summon: { at: [free(odo)] } }), /came with a character/);
  assert.equal(Object.values(w.t.state.entities).some((e) => e.tpl === HOUND.id), false);
  assert.equal(w.act(pat, { type: "cast", actor: kerrin.id, spell: CALL.id, summon: { at: [free(kerrin)] } }), undefined);
  assert.equal(Object.values(w.t.state.entities).find((e) => e.tpl === HOUND.id)?.bond?.to, kerrin.id);
});

test("the guest store is saved with the table, restored and exported; in use it cannot be removed; a table pack goes beside it", () => {
  const saved = new Map(), keep = { save: (t) => saved.set(t.code, JSON.parse(JSON.stringify(t))) };
  const w = world(keep), pat = w.join("Pat");
  assert.equal(w.admit(pat, file("Kerrin", [CALL.id], [CALL], [HOUND]), keys(CALL.id, HOUND.id)), undefined);
  assert.match(w.error(w.dm, { t: "pack", op: "remove", id: "sample", guest: true }), /in use/);
  assert.match(w.error(w.dm, { t: "pack", op: "switch", id: "sample", guest: true, on: false }), /in use/);
  assert.match(w.error(w.dm, { t: "pack", op: "remove", id: "sample" }), /not on this table/);
  w.dm.say({ t: "export" });
  assert.deepEqual(w.dm.last("export").table.packs.map((p) => [p.id, !!p.guest]), [["sample", true]]);
  const rec = saved.get(w.code);
  const again = createTables({ seed: () => 5, load: () => [JSON.parse(JSON.stringify(rec))] });
  const got = [];
  again.connect({ send: (m) => got.push(m) }).receive({ t: "resume", code: w.code, token: w.dm.last("welcome").token });
  const held = again.get(w.code).packs;
  assert.deepEqual([held.length, held[0].guest, held[0].hash], [1, rec.packs[0].guest, rec.packs[0].hash]);
  assert.equal(got.findLast((m) => m.t === "packs").packs[0].guest, true);
  // The table's own pack of the same id: it takes the entries it holds, and the guest keeps the rest.
  assert.equal(w.error(w.dm, { t: "pack", op: "add", pack: SAMPLE }), undefined);
  assert.deepEqual(w.t.packs.map((p) => [!!p.guest, p.data.spells.some((s) => s.id === CALL.id)]), [[true, true], [false, false]]);
});

// What another player is sent does not hang on a piece the DM denied, nor on what is in a companion's block (only its master is sent that).
for (const [name, plain, hidden] of [
  ["a denied piece", () => [file("Kerrin", [DART.id], [DART]), keys(DART.id)], () => [file("Kerrin", [DART.id, FROST.id], [DART, FROST]), keys(DART.id)]],
  ["a companion's block", () => [file("Kerrin", [CALL.id], [CALL], [HOUND]), keys(CALL.id, HOUND.id)], () => { const h = { ...HOUND, name: "Gazeblight Quillwraith", hp: 77 }; return [file("Kerrin", [CALL.id], [CALL], [h]), keys(CALL.id, HOUND.id)]; }],
]) {
  test(`twin: another player is sent the same with ${name}`, () => {
    twin({
      players: ["Sam"],
      setup(w) {
        const got = [];
        const session = w.tables.connect({ send: (m) => got.push(m) });
        session.receive({ t: "join", code: w.code, name: "Pat" });
        w.pat = { got, say: (m) => session.receive(m), id: got.find((m) => m.t === "welcome").userId };
      },
      steps: [{ by: "dm", act: { type: "setting", key: "level", value: { min: 1, max: 5 } } }, (w) => {
        const [f, allow] = (w.variant === "hidden" ? hidden : plain)();
        w.pat.say({ t: "offer", character: f });
        w.say("dm", { t: "offerResult", userId: w.pat.id, file: named(f), ok: true, ack: true, allow });
        assert.equal(w.pat.got.findLast((m) => m.t === "offerResult").status === "waiting", false, "admitted");
      }],
      mask: (w) => [w.pat.id],
    }, () => {});
  });
}

// ---------- the review's findings (#2258) ----------
const rowOf = (w, id) => w.dm.last("lobby").offers[0].report.find((d) => d.key === `spell:${id}` || d.key === `piece:${id}`);
const offer = (p, f) => { p.say({ t: "offer", character: f }); };
// A free cell near a hero, found by placing an SRD creature there and taking it back.
const freeBy = (w, e) => [2, -2, 3, -3, 1, -1, 4, -4].map((d) => ({ q: e.pos.q + d, r: e.pos.r })).find((x) => {
  if (w.act(w.dm, { type: "spawn", monster: "goblin-warrior", at: x })) return false;
  w.dm.say({ t: "undo" });
  return true;
});
const calls = (w, c, hero) => w.act(c, { type: "cast", actor: hero.id, spell: CALL.id, summon: { at: [freeBy(w, hero)] } });

test("an id of a switched-off pack is offered no Allow, and the pack can be switched on again", () => {
  for (const mine of [DART, { ...structuredClone(DART), range: 30 }]) {
    const w = world(), pat = w.join("Pat");
    w.dm.say({ t: "pack", op: "add", pack: SAMPLE });
    w.dm.say({ t: "pack", op: "switch", id: "sample", on: false });
    const f = file("Kerrin", [mine.id], [mine]);
    offer(pat, f);
    const row = rowOf(w, DART.id);
    assert.equal(row.can.includes("allow"), false);
    assert.match(row.detail, /switched off/);
    assert.match(w.error(w.dm, { t: "offerResult", userId: pat.id, file: named(f), ok: true, ack: true, allow: keys(DART.id) }), /Allow names pieces/);
    assert.equal(w.error(w.dm, { t: "offerResult", userId: pat.id, file: named(f), ok: true, ack: true, allow: [] }), undefined);
    assert.equal(w.error(w.dm, { t: "pack", op: "switch", id: "sample", on: true }), undefined);
    assert.equal(w.t.packs.length, 1);
  }
});

test("an Accept lets in exactly what it ticks: a refused one stores nothing, and no allow means none", () => {
  const w = world(), pat = w.join("Pat"), f = file("Kerrin", [DART.id], [DART]), answer = { t: "offerResult", file: named(f), ok: true, ack: true };
  offer(pat, f);
  w.act(w.dm, { type: "setting", key: "level", value: { min: 1, max: 3 } });
  assert.ok(w.error(w.dm, { ...answer, userId: pat.id, allow: keys(DART.id) }), "level 5 is above the range");
  w.act(w.dm, { type: "setting", key: "level", value: { min: 1, max: 5 } });
  assert.equal(rowOf(w, DART.id).choice, "deny", "the refused Accept stored no Allow");
  w.dm.say({ t: "offerResult", userId: pat.id, file: named(f), allow: keys(DART.id) });      // the choice is kept, no answer
  assert.equal(w.error(w.dm, { ...answer, userId: pat.id }), undefined);
  assert.deepEqual([w.t.packs.length, spellsOf(w.hero("Kerrin")).includes(DART.id)], [0, false]);
});

test("a companion's master is marked in the game: an undo takes the mark back with the hero", () => {
  const w = world(), pat = w.join("Pat"), lee = w.join("Lee"), max = w.join("Max");
  assert.equal(w.admit(pat, file("Kerrin", [CALL.id], [CALL], [HOUND]), keys(CALL.id, HOUND.id)), undefined);
  assert.equal(w.admit(lee, file("Odo", [CALL.id], [CALL], [HOUND], "d")), undefined);
  const odo = w.hero("Odo").id;
  w.dm.say({ t: "undo" });
  assert.equal(w.admit(max, file("Vex", [CALL.id], [CALL], [], "e")), undefined);
  const vex = w.hero("Vex");
  assert.equal(vex.id, odo, "the undo gave the id out again");
  assert.match(calls(w, max, vex), /came with a character/);
  assert.equal(calls(w, pat, w.hero("Kerrin")), undefined);
  // The mark is the DM's: it is saved and exported with the game, and no player is sent it.
  w.dm.say({ t: "export" });
  assert.deepEqual(w.dm.last("export").table.state.brought, { [w.hero("Kerrin").id]: [HOUND.id] });
  for (const c of [pat, lee, max]) assert.equal(JSON.stringify(c.got).includes('"brought"'), false);
});

test("a character whose companion differs by a byte summons the table's version", () => {
  const w = world(), pat = w.join("Pat"), lee = w.join("Lee");
  assert.equal(w.admit(pat, file("Kerrin", [CALL.id], [CALL], [HOUND]), keys(CALL.id, HOUND.id)), undefined);
  assert.equal(w.admit(lee, file("Odo", [CALL.id], [CALL], [{ ...HOUND, hp: HOUND.hp + 1 }], "d")), undefined);
  assert.equal(calls(w, lee, w.hero("Odo")), undefined);
  assert.equal(Object.values(w.t.state.entities).find((e) => e.tpl === HOUND.id)?.maxHp, HOUND.hp);
});

test("more than 100 characters can have brought one companion, and the store still loads", () => {
  const w = world(), pat = w.join("Pat"), f = file("Kerrin", [CALL.id], [CALL], [HOUND]);
  for (let i = 0; i < 101; i++) {
    assert.equal(w.admit(pat, f, i ? [] : keys(CALL.id, HOUND.id)), undefined, `admit ${i}`);
    assert.equal(w.act(w.dm, { type: "remove", actor: w.hero("Kerrin").id }), undefined, `remove ${i}`);
  }
  assert.deepEqual(cleanPacks(JSON.parse(JSON.stringify(w.t.packs))).dropped, []);
});

// ---------- #2302 ----------
test("a carried piece the character no longer names is in no report, cannot be allowed and never enters", () => {
  const w = world(), pat = w.join("Pat"), f = file("Kerrin", [], [DART]);
  offer(pat, f);
  assert.equal(rowOf(w, DART.id), undefined);
  assert.match(w.error(w.dm, { t: "offerResult", userId: pat.id, file: named(f), ok: true, ack: true, allow: keys(DART.id) }), /Allow names pieces/);
  assert.equal(w.error(w.dm, { t: "offerResult", userId: pat.id, file: named(f), ok: true, ack: true }), undefined);
  assert.equal(w.t.packs.length, 0);
  assert.equal(JSON.stringify([w.dm.got, pat.got]).includes(DART.name), false);
  assert.equal(JSON.stringify([w.dm.all("lobby"), pat.all("offerResult")]).includes(DART.id), false, "nobody reads of it");
});

test("the DM's note that a character was let in with changes names the piece left out in its first sentence", () => {
  const w = world(), pat = w.join("Pat");
  assert.equal(w.admit(pat, file("Kerrin", [DART.id, FROST.id], [DART, FROST]), keys(DART.id)), undefined);
  const card = w.t.state.todo.cards.find((c) => c.text.startsWith("Kerrin was let in with changes"));
  assert.equal(card.text.split(". ")[0], `Kerrin was let in with changes: without ${FROST.name}`);
  assert.equal(card.text.split(". ")[1], "Arrives rested: full hit points and spell slots");      // #2336
  assert.equal(JSON.stringify(pat.got).includes("Arrives rested"), false, "the card is the DM's alone");
});

// #2311: a carried subclass that grants a homebrew spell passes the gate together with it, and its own feature ids are no pieces it needs (DEBT T522).
test("Allow takes a subclass granting a homebrew spell", () => {
  const bolt = { ...structuredClone(DART), id: "hb-sample-oath-bolt", name: "Oath Bolt", level: 1, classes: ["paladin"] };
  const oath = { id: "hb-sample-oath-of-tin", name: "Oath of Tin", class: "paladin", source: "homebrew:sample", checked: false, text: "An oath sworn over tin.", spells: { 3: [bolt.id] },
    features: [{ id: "hb-sample-tin-rite", name: "Tin Rite", level: 3, tier: "manual", checked: false, text: "A rite of tin." }] };
  const sheet = { name: "Kerrin", class: "paladin", level: 3, subclass: oath.id, abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 10, cha: 16 }, skills: ["athletics", "persuasion"], choices: { "fighting-style": "defense" }, weapons: ["longsword"], spells: [] };
  const made = characterFile({ cid: "p".repeat(22), sheet, born: { level: 3, how: "built", by: "self" }, needs: { packs: [], homebrew: [oath, bolt].map((e) => ({ id: e.id, pack: "sample", hash: entryHash(e) })) }, bundle: { spells: [bolt], subclasses: [oath] } });
  const f = made.file ?? assert.fail(made.problems.join(" "));
  const w = world(), pat = w.join("Pat");
  assert.equal(w.admit(pat, f, [`subclass:${oath.id}`, `piece:${bolt.id}`]), undefined);
  assert.deepEqual([w.t.packs[0].data.subclasses.map((s) => s.id), w.t.packs[0].data.spells.map((s) => s.id)], [[oath.id], [bolt.id]]);
  assert.equal(w.hero("Kerrin").sheet.subclass, oath.id);
  assert.ok(w.hero("Kerrin").spells.includes(bolt.id), "the oath's spell is prepared");
});
