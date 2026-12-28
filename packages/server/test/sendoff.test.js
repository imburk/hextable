// The send-off (docs/specs/portable-characters.md, stage P9): a character taken home, with what the table's rule and the DM's ticks let leave.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pregens } from "../../rules/src/content/srd52/pregens.js";
import { characterFile, entryHash, parseCharacterFile } from "../../rules/src/characterfile.js";
import { createCharRecords, createHeads } from "../src/chars.js";
import { loadIdentity } from "../src/identity.js";
import { createTables, TAKE_WAIT_MS } from "../src/tables.js";
import { twin } from "./twin.js";

const fighter = () => ({ ...structuredClone(pregens[0].sheet), name: "Kerrin" });
const arriving = (extra = {}) => characterFile({ cid: "c".repeat(22), sheet: fighter(), born: { level: 1, how: "built", by: "self" }, coins: { gp: 20 }, ...extra }).file;
const records = () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-sendoff-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  return createCharRecords({ identity: loadIdentity({ dir }), heads: createHeads({ dir }) });
};

function world(options = {}) {
  const clock = { time: 1_000_000 }, saved = new Map();
  const make = () => createTables({ seed: () => 5, now: () => clock.time, save: (t) => saved.set(t.code, JSON.stringify(t)), ...options });
  let tables = make();
  const sit = (first) => {
    const got = [];
    const session = tables.connect({ send: (m) => got.push(JSON.parse(JSON.stringify(m))) });
    const c = { got, say: (m) => session.receive(m), last: (t) => got.findLast((m) => m.t === t), drop: () => session.disconnect() };
    c.say(first);
    return c;
  };
  const w = { clock, records: options.records, sit };
  w.dm = sit({ t: "host", name: "Dana" });
  const code = w.code = w.dm.last("welcome").code;
  w.join = (name) => { const c = sit({ t: "join", code, name }); c.id = c.last("welcome").userId; c.token = c.last("welcome").token; w.dm.say({ t: "approve", userId: c.id, ok: true }); return c; };
  w.act = (action) => { const n = w.dm.got.length; w.dm.say({ t: "act", action }); assert.equal(w.dm.got.slice(n).find((m) => m.t === "error"), undefined); };
  // The server stops and starts again from what it saved; everybody sits down again.
  w.restart = (who) => {
    const text = saved.get(code);
    options.load = () => [JSON.parse(text)];
    tables = make();
    w.dm = sit({ t: "resume", code, token: w.dmToken });
    return sit({ t: "resume", code, token: who.token });
  };
  w.dmToken = w.dm.last("welcome").token;
  Object.defineProperty(w, "t", { get: () => tables.get(code) });
  w.hero = (name = "Kerrin") => Object.values(w.t.state.entities).find((e) => e.name === name);
  return w;
}
// Pat arrives with a level 1 Fighter and 20 gp, then gains a level, a magic item, a plain weapon and 100 gp here.
function played(options = {}, extra) {
  const w = world({ records: records(), ...options }), pat = w.join("Pat");
  w.act({ type: "setting", key: "level", value: { min: 1, max: 5 } });
  pat.say({ t: "offer", character: arriving(extra) });
  w.dm.say({ t: "offerResult", userId: pat.id, file: entryHash(JSON.parse(JSON.stringify(arriving(extra)))), ok: true, ack: true });
  const id = w.hero().id;
  w.act({ type: "levelUp", actor: id, sheet: { ...w.hero().sheet, level: 2 } });
  w.act({ type: "give", actor: id, item: "bag-of-holding" });
  w.act({ type: "give", actor: id, item: "Silver Mirror" });
  w.act({ type: "give", actor: id, coins: { gp: 100 } });
  return { w, pat, id };
}
const rule = (w, value) => w.act({ type: "setting", key: "takeaway", value });
const take = (w, pat, ticks) => {
  pat.say({ t: "take" });
  if (ticks) w.dm.say({ t: "takeResult", userId: pat.id, ...ticks });
  else w.clock.time += TAKE_WAIT_MS;
  pat.say({ t: "take" });
  pat.say({ t: "take", ok: true, seen: pat.last("takeResult").seen });
  const r = pat.last("takeResult");
  assert.equal(r.status, "taken", pat.last("error")?.error);
  const parsed = parseCharacterFile(r.file);
  assert.equal(parsed.ok, true, parsed.problems.join(" "));
  return parsed.file;
};
const leftOf = (file) => file.blocks.flatMap((b) => b.entries).findLast((e) => e.kind === "left");
const items = (file) => (file.sheet.items ?? []).map((x) => x.item);

for (const [value, level, held, gp] of [["everything", 2, true, 120], ["level-only", 2, false, 20], ["nothing", 1, false, 20]]) {
  test(`takeaway ${value}: what leaves, and the file verifies back as signed here`, async () => {
    const { w, pat } = played();
    rule(w, value);
    const file = take(w, pat);
    assert.equal(file.sheet.level, level);
    assert.deepEqual(items(file), held ? ["bag-of-holding"] : []);
    assert.equal((file.sheet.gear ?? []).includes("Silver Mirror"), held);
    assert.deepEqual(file.sheet.weapons, fighter().weapons, "what arrived stays with them");
    assert.equal(file.coins.gp, gp);
    const left = leftOf(file);
    assert.deepEqual([left.level, left.coins], [level, gp * 100], "coins is the worth of what left");
    assert.equal(left.stayed.includes("bag-of-holding"), !held);
    const verdict = await w.records.judge(file);
    assert.deepEqual([verdict.verdict, verdict.consistent, verdict.editedSinceLastBlock, verdict.problems], ["signed-here", true, false, []]);
    // The table's own copy is untouched until the player goes, and going writes no second `left`.
    assert.equal(w.hero().level, 2);
    const before = w.t.chars[w.hero().id].blocks.length;
    pat.say({ t: "leave" });
    assert.equal(w.t.chars[w.hero().id].blocks.length, before);
    assert.equal(w.hero().owner ?? null, null);
  });
}

test("the DM's ticks change what the rule would take, and only what was gained here has a tick", () => {
  const { w, pat } = played();
  rule(w, "nothing");
  pat.say({ t: "take" });
  const [row] = w.dm.last("lobby").takes;
  assert.deepEqual([row.name, row.level.from, row.level.to, row.ticks], ["Kerrin", 1, 2, { level: false, coins: false, items: [] }]);
  assert.deepEqual(row.items.map((x) => x.name).sort(), ["Bag of Holding", "Silver Mirror"], "nothing they arrived with is listed");
  const say = (m) => { w.dm.say({ t: "takeResult", userId: pat.id, level: true, coins: true, items: [], ...m }); return w.dm.last("error")?.error ?? ""; };
  assert.match(say({ items: ["thing:longsword#1"] }), /not something gained/);
  assert.match(say({ items: "all" }), /Say what leaves/);
  const bag = row.items.find((x) => x.name === "Bag of Holding").key;
  const file = take(w, pat, { level: false, coins: true, items: [bag] });
  assert.deepEqual([file.sheet.level, items(file), file.coins.gp, (file.sheet.gear ?? []).includes("Silver Mirror")], [1, ["bag-of-holding"], 120, false]);
  assert.deepEqual(file.sheet.weapons, fighter().weapons);
});

test("the DM need not answer: the rule stands after the wait, or at once with no DM at the table", () => {
  const { w, pat } = played();
  pat.say({ t: "take" });
  const first = pat.last("takeResult");
  assert.deepEqual([first.status, first.wait, first.take.takes.length], ["waiting", 60, 2]);
  pat.say({ t: "take", ok: true, seen: first.seen });
  assert.match(pat.last("error").error, /60 seconds/);
  w.dm.drop();
  pat.say({ t: "take", ok: true, seen: first.seen });
  assert.equal(pat.last("takeResult").status, "taken");
});

test("refusals, a closed send-off and a stale confirmation change nothing", () => {
  const { w, pat, id } = played();
  const sam = w.join("Sam");
  const why = (c, m) => { c.say(m); return c.last("error")?.error ?? ""; };
  assert.match(why(w.dm, { t: "take" }), /the player who plays it/);
  assert.match(why(sam, { t: "take" }), /no character/);
  assert.match(why(pat, { t: "take", ok: true }), /Ask to take/);
  assert.match(why(pat, { t: "takeResult", userId: pat.id, level: true, coins: true, items: [] }), /Only the DM/);
  assert.match(why(w.dm, { t: "takeResult", userId: pat.id, level: true, coins: true, items: [] }), /not taking/);
  const before = JSON.stringify([w.t.state, w.t.chars]);
  pat.say({ t: "take" });
  pat.say({ t: "take", ok: false });
  assert.equal(pat.last("takeResult").status, "dropped");
  assert.equal(w.dm.last("lobby").takes, undefined);
  assert.equal(JSON.stringify([w.t.state, w.t.chars]), before);
  // Something changes after the player looked: they are shown it again, and nothing is made.
  pat.say({ t: "take" });
  const seen = pat.last("takeResult").seen;
  w.act({ type: "give", actor: id, coins: { gp: 5 } });
  w.clock.time += TAKE_WAIT_MS;
  const blocks = w.t.chars[id].blocks.length;
  pat.say({ t: "take", ok: true, seen });
  assert.deepEqual([pat.last("takeResult").changed, pat.last("takeResult").status], [true, "ready"]);
  assert.equal(w.t.chars[id].blocks.length, blocks);
});

test("an undo in the middle of a send-off is followed; undoing the character away ends it", () => {
  const { w, pat } = played();
  pat.say({ t: "take" });
  assert.equal(pat.last("takeResult").take.coins.gp, 120);
  w.dm.say({ t: "undo" });      // the coins
  w.dm.say({ t: "undo" });      // the mirror
  assert.equal(pat.last("takeResult").take.coins.gp, 20);
  assert.deepEqual(w.dm.last("lobby").takes[0].items.map((x) => x.name), ["Bag of Holding"]);
  for (let i = 0; i < 6 && w.hero(); i++) w.dm.say({ t: "undo" });
  assert.equal(pat.last("takeResult").status, "dropped");
  assert.equal(w.t.members.some((m) => m.take), false);
});

test("a restart in the middle: the ticks and then the file are still there, and closing the browser loses nothing", async () => {
  const chars = records(), { w, pat } = played({ records: chars });
  pat.say({ t: "take" });
  w.dm.say({ t: "takeResult", userId: pat.id, level: true, coins: false, items: [] });
  const again = w.restart(pat);
  assert.deepEqual([again.last("takeResult").status, again.last("takeResult").take.coins.gp], ["ready", 20]);
  again.say({ t: "take", ok: true, seen: again.last("takeResult").seen });
  const file = again.last("takeResult").file;
  again.drop();
  const back = w.restart(pat);
  assert.equal(back.last("takeResult").file, file);
  assert.equal((await chars.judge(JSON.parse(file))).verdict, "signed-here");
});

test("a character's own homebrew goes home with it, and what was stood in for is marked", () => {
  const own = { id: "hb-kit-duelist", name: "Duelist", class: "fighter", features: [], text: "Our own words." };
  const extra = { sheet: { ...fighter(), level: 3, subclass: own.id }, born: { level: 3, how: "built", by: "self" }, bundle: { subclasses: [own] }, needs: { packs: [], homebrew: [{ id: own.id, pack: "kit", hash: "a".repeat(64) }] }, standIns: undefined };
  const w = world({ records: records() }), pat = w.join("Pat");
  w.act({ type: "setting", key: "level", value: { min: 1, max: 5 } });
  const offer = arriving(extra);
  pat.say({ t: "offer", character: offer });
  const sub = w.dm.last("lobby").offers[0].report.find((d) => d.kind === "missing");
  w.dm.say({ t: "offerResult", userId: pat.id, file: entryHash(JSON.parse(JSON.stringify(offer))), ok: true, ack: true, choices: { [sub.key]: "stand-in" } });
  assert.ok(w.hero(), w.dm.last("error")?.error);
  const file = take(w, pat);
  assert.deepEqual(file.homebrew.bundle, offer.homebrew.bundle);
  assert.deepEqual(file.standIns, [{ what: "subclass", name: "Duelist", id: "champion", class: "fighter" }]);
  assert.equal(leftOf(file).standIn, true);
  assert.ok(file.parked.some((p) => p.id === own.id));
});

// The hidden thing is Pat's send-off: asked, ticked and confirmed. Sam is sent the same bytes with it and without.
test("twin: another player is told nothing of what leaves", () => {
  twin({
    players: ["Sam"],
    setup(w) {
      const got = [];
      const session = w.tables.connect({ send: (m) => got.push(JSON.parse(JSON.stringify(m))) });
      session.receive({ t: "join", code: w.code, name: "Pat" });
      w.pat = { got, say: (m) => session.receive(m), id: got.find((m) => m.t === "welcome").userId };
      w.act("dm", { type: "setting", key: "level", value: { min: 1, max: 5 } });
      w.say("dm", { t: "approve", userId: w.pat.id, ok: true });
      const hero = Object.values(w.state.entities).find((e) => e.kind === "pc" && e.sheet);
      w.pat.say({ t: "act", action: { type: "claim", entity: hero.id } });
      w.act("dm", { type: "give", actor: hero.id, item: "bag-of-holding" });
    },
    steps: [],
    mask: (w) => [w.pat.id],
  }, (w) => {
    w.pat.say({ t: "take" });
    w.say("dm", { t: "takeResult", userId: w.pat.id, level: true, coins: true, items: [] });
    w.pat.say({ t: "take", ok: true, seen: w.pat.got.findLast((m) => m.t === "takeResult").seen });
    assert.equal(w.pat.got.findLast((m) => m.t === "takeResult").status, "taken", "the hidden case happened");
  });
});
