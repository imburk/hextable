// The solo timeline apart from the saved game (transport.js, DEBT T182, #1423): the string holds the game without its timeline, IndexedDB holds the timeline,
// an old save moves over, a copy carries it, and where IndexedDB refuses the single string is kept as before. IndexedDB is a small in-memory stand-in.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'solotimeline-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));

const mem = new Map();
globalThis.requestIdleCallback = (fn) => { fn(); return 0; };
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
// IndexedDB: rows per store; each request is answered on the next turn. `mode.refuse` makes a write fail (a full or private-mode browser).
const rows = new Map(), mode = { refuse: false, hang: false }, held = [];
const later = (f) => setTimeout(f, 0);
globalThis.indexedDB = {
  open(name) {
    const req = {};
    later(() => {
      const first = !rows.has(name);
      if (first) rows.set(name, new Map());
      const stores = rows.get(name);
      req.result = { createObjectStore: (s) => stores.set(s, new Map()) };
      if (first) req.onupgradeneeded?.();
      req.result = {
        transaction(s, m) {
          const st = stores.get(s), tx = {};
          const ask = (fn) => { const r = {}; try { r.result = fn(); } catch (e) { r.error = e; } return r; };
          tx.objectStore = () => ({
            get: (k) => ask(() => structuredClone(st.get(String(k)))),
            put: (v, k) => { const c = structuredClone(v); return ask(() => { if (mode.refuse) throw new Error('quota'); st.set(String(k), c); }); },
            delete: (k) => ask(() => { st.delete(String(k)); }),
          });
          const done = () => (m === 'readwrite' && mode.refuse ? tx.onabort?.() : tx.oncomplete?.());
          if (mode.hang && m === 'readonly') held.push((fail) => later(fail ? () => tx.onerror?.() : done)); else later(done);       // a hung read: it answers only when released
          return tx;
        },
      };
      req.onsuccess?.();
    });
    return req;
  },
};
const T = await import(pathToFileURL(join(tmp, 'transport.js')));
const settle = () => new Promise((r) => setTimeout(r, 30));
const TL = (k = 'hextable.solo') => rows.get('hextable-solo-timeline')?.get('timeline')?.get(k);
const quiet = (t, errs = []) => { t.on.note = (m) => errs.push(`note: ${m}`); t.on.error = (m) => errs.push(m); t.on.saveError = (m) => errs.push(`save: ${m}`); t.on.update = () => {}; t.on.packs = () => {}; t.on.packData = () => {}; return errs; };
const entry = (i) => ({ t: i, type: 'note', text: `entry ${i}` });
// A saved game with `n` timeline entries, the old way (all in the string).
const oldSave = async (n, key = 'hextable.solo') => {
  const t = T.localTransport({ saveKey: key }); quiet(t); t.start();
  const ex = await t.export(); const s = ex.state; s.timeline = Array.from({ length: n }, (_, i) => entry(i));
  mem.set(key, JSON.stringify(s));
  T.forgetSolo('zz'); return s;
};
const reset = () => { mem.clear(); for (const db of rows.values()) for (const st of db.values()) st.clear(); mode.refuse = false; mode.hang = false; held.length = 0; };

test('a long game: the string holds no timeline, IndexedDB holds all of it, and a reload gets it back', async () => {
  reset();
  const t = T.localTransport(); quiet(t); t.start();
  for (let hp = 9; hp > 2; hp--) t.send({ type: 'setHp', actor: 'fighter', hp });
  const len = (await t.export()).state.timeline.length;
  t.flushSaves(); await settle();
  const saved = JSON.parse(mem.get('hextable.solo'));
  assert.deepEqual(saved.timeline, [], 'no timeline in the string');
  assert.equal(saved.timelineIn, true);
  assert.equal(saved.entities.fighter.hp, 3);
  assert.equal(TL().v, 1);
  assert.equal(TL().timeline.length, len);
  assert.ok(len > 0, 'the game has a timeline to keep');
  // Many entries: the string stays small, the record holds them all.
  const big = await oldSave(3000);
  const t2 = T.localTransport(); quiet(t2); t2.start(); await settle();
  t2.send({ type: 'setHp', actor: 'fighter', hp: 4 }); t2.flushSaves(); await settle();
  assert.ok(mem.get('hextable.solo').length < JSON.stringify(big).length / 4, 'the string is a fraction of the old one');
  assert.ok(TL().timeline.length >= 3000);
  // A reload: the timeline joins the game.
  const t3 = T.localTransport(); quiet(t3); t3.start(); await settle();
  assert.equal((await t3.export()).state.timeline.length, TL().timeline.length);
});

test('the first update and an action sent at once wait for the timeline and find it in place', async () => {
  reset();
  await oldSave(40); const a = T.localTransport(); quiet(a); a.start(); a.send({ type: 'setHp', actor: 'fighter', hp: 5 }); a.flushSaves(); await settle();
  const t = T.localTransport(); const seen = []; quiet(t);
  t.on.update = (s) => seen.push(s.timeline.length);
  t.start();
  assert.equal(seen.length, 0, 'nothing is shown before the timeline has joined');
  t.send({ type: 'setHp', actor: 'fighter', hp: 3 });          // sent at once: applied only after the timeline joined
  await settle();
  const ex = (await t.export()).state;
  assert.equal(ex.entities.fighter.hp, 3);
  assert.ok(ex.timeline.length >= 40, 'the older entries are first, nothing was lost');
  assert.equal(ex.timeline[0].text, 'entry 0');
  assert.ok(seen[0] >= 40, 'the first update the page gets has the timeline');
  t.undo(); await settle();
  assert.equal((await t.export()).state.entities.fighter.hp, 5, 'undo works on a game whose timeline came from IndexedDB');
});

test('an old save loads as before and is moved over on its next write', async () => {
  reset();
  await oldSave(25);
  assert.equal(JSON.parse(mem.get('hextable.solo')).timeline.length, 25);
  const t = T.localTransport(); quiet(t); t.start();
  assert.equal((await t.export()).state.timeline.length, 25, 'loaded at once, with its timeline');
  assert.equal(TL(), undefined, 'nothing in IndexedDB yet');
  t.send({ type: 'setHp', actor: 'fighter', hp: 6 }); t.flushSaves();
  assert.equal(JSON.parse(mem.get('hextable.solo')).timeline.length > 24, true, 'until IndexedDB has the timeline the whole string stays the safe copy');
  await settle();
  assert.deepEqual(JSON.parse(mem.get('hextable.solo')).timeline, []);
  assert.ok(TL().timeline.length >= 25);
  assert.equal(TL().timeline[0].text, 'entry 0');
});

test('a copy carries the timeline; forgetting a game forgets both', async () => {
  reset();
  await oldSave(30);
  const a = T.localTransport(); quiet(a); a.start(); a.send({ type: 'setHp', actor: 'fighter', hp: 7 }); a.flushSaves(); await settle();
  const n = TL().timeline.length;
  const key = T.newCopyKey();
  const c = T.localTransport({ saveKey: key, copyOf: 'hextable.solo' }); quiet(c); c.start(); await settle(); c.flushSaves(); await settle();
  assert.equal((await c.export()).state.timeline.length, n, 'the copy has the source timeline');
  const rec = rows.get('hextable-solo-timeline').get('timeline');
  assert.equal(rec.get(key).timeline.length, n, 'and its own record');
  assert.equal(rec.get('hextable.solo').timeline.length, n, 'the source keeps its');
  assert.deepEqual(JSON.parse(mem.get(key)).timeline, []);
  T.forgetSolo(key); await settle();
  assert.equal(mem.has(key), false); assert.equal(rec.has(key), false);
  assert.ok(rec.has('hextable.solo'));
  T.forgetSolo(); await settle();
  assert.equal(rec.has('hextable.solo'), false); assert.equal(T.hasSoloGame(), false);
});

test('a write waiting on IndexedDB does not bring a forgotten game back', async () => {
  reset();
  const t = T.localTransport(); quiet(t); t.start();
  t.send({ type: 'setHp', actor: 'fighter', hp: 5 }); t.flushSaves();
  T.forgetSolo(); await settle();
  assert.equal(mem.has('hextable.solo'), false);
  assert.equal(TL(), undefined);
});

test('where IndexedDB refuses, the single string holds the whole game, as before', async () => {
  reset(); mode.refuse = true;
  const errs = []; const t = T.localTransport(); quiet(t, errs); t.start();
  for (let hp = 9; hp > 5; hp--) t.send({ type: 'setHp', actor: 'fighter', hp });
  t.flushSaves(); await settle();
  const s = JSON.parse(mem.get('hextable.solo'));
  assert.ok(s.timeline.length > 0, 'the timeline is in the string');
  assert.equal(s.timelineIn, undefined);
  assert.deepEqual(errs.filter((e) => !e.startsWith('note:')), [], 'the string kept the game, so nothing is lost and nothing alarming is said');
  assert.equal(errs.filter((e) => e.startsWith('note:')).length, 1, 'the player is told once, quietly, that the timeline is kept the old way');
  // Later writes stay whole and a reload plays on.
  t.send({ type: 'setHp', actor: 'fighter', hp: 1 }); t.flushSaves();
  assert.equal(JSON.parse(mem.get('hextable.solo')).entities.fighter.hp, 1);
  const r = T.localTransport(); quiet(r); r.start();
  assert.equal((await r.export()).state.timeline.length, JSON.parse(mem.get('hextable.solo')).timeline.length);
});

test('with no IndexedDB at all, and a string that will not fit, the player is told as before', async () => {
  reset();
  const keep = globalThis.indexedDB; delete globalThis.indexedDB;
  try {
    const errs = []; const t = T.localTransport(); quiet(t, errs); t.start();
    t.send({ type: 'setHp', actor: 'fighter', hp: 4 }); t.flushSaves();
    assert.ok(JSON.parse(mem.get('hextable.solo')).timeline.length > 0);
    const set = globalThis.localStorage.setItem; globalThis.localStorage.setItem = () => { throw new Error('full'); };
    t.send({ type: 'setHp', actor: 'fighter', hp: 3 }); t.flushSaves();
    globalThis.localStorage.setItem = set;
    assert.equal(errs.filter((e) => e.startsWith('save:')).length, 1);
  } finally { globalThis.indexedDB = keep; }
});

// T192 (4): the read of the timeline has a deadline.
const hangingOpen = async (n, wait = 20) => {       // a saved game with `n` entries in IndexedDB, then a start whose IndexedDB read does not answer
  await oldSave(n); const a = T.localTransport(); quiet(a); a.start(); a.send({ type: 'setHp', actor: 'fighter', hp: 5 }); a.flushSaves(); await settle();
  assert.deepEqual(JSON.parse(mem.get('hextable.solo')).timeline, []);
  const old = TL().timeline.length;
  mode.hang = true; T.forgetSolo('zz');
  const seen = [], errs = []; const t = T.localTransport({ timelineWait: wait }); quiet(t, errs); t.on.update = (s) => seen.push(s.timeline.length);
  t.start();
  return { t, seen, errs, old };
};

test('an IndexedDB that never answers: the game starts after the deadline and plays on from the string', async () => {
  reset();
  const { t, seen, old } = await hangingOpen(40);
  assert.equal(seen.length, 0, 'nothing before the deadline');
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(seen.length, 1, 'the game is shown past the deadline');
  t.send({ type: 'setHp', actor: 'fighter', hp: 3 }); t.flushSaves(); await settle();
  assert.equal((await t.export()).state.entities.fighter.hp, 3);
  const s = JSON.parse(mem.get('hextable.solo'));
  assert.equal(s.timelineIn, true, 'still flagged, so a reload reads the record again');
  assert.ok(s.timeline.length > 0, 'the new entries are in the string');
  assert.ok(old > 0 && TL().timeline.length === old, 'the old record is untouched');
});

test('an IndexedDB that answers late: the old timeline is not lost, it is written in front of the new', async () => {
  reset();
  const { t, old } = await hangingOpen(40);
  await new Promise((r) => setTimeout(r, 60));
  t.send({ type: 'setHp', actor: 'fighter', hp: 3 }); t.flushSaves(); await settle();
  const fresh = JSON.parse(mem.get('hextable.solo')).timeline.length;
  mode.hang = false; for (const f of held.splice(0)) f(); await settle();
  t.flushSaves(); await settle(); t.flushSaves(); await settle();
  const rec = TL().timeline;
  assert.equal(rec.length, old + fresh, 'the record has the old timeline and the new entries');
  assert.equal(rec[0].text, 'entry 0');
  assert.deepEqual(JSON.parse(mem.get('hextable.solo')).timeline, [], 'the string is light again');
  t.undo(); await settle();
  assert.equal((await t.export()).state.entities.fighter.hp, 5, 'undo still works');
  const r = T.localTransport(); quiet(r); r.start(); await settle();
  assert.equal((await r.export()).state.timeline.length, old, 'a reload has the old timeline in front, and the undone entry is gone');
});

test('an IndexedDB that answers late tells the page the old entries (T196), and the live timeline is left alone', async () => {
  reset();
  const { t, old } = await hangingOpen(40);
  let got = null; t.on.older = (e) => { got = e; };
  await new Promise((r) => setTimeout(r, 60));
  t.send({ type: 'setHp', actor: 'fighter', hp: 3 }); await settle();
  const live = (await t.export()).state.timeline.length;
  assert.equal(got, null, 'nothing before the read answers');
  mode.hang = false; for (const f of held.splice(0)) f(); await settle();
  assert.equal(got.length, old, 'the page was given the old entries');
  assert.equal(got[0].text, 'entry 0');
  assert.equal((await t.export()).state.timeline.length, live, 'the live timeline is the same length (undo counts it)');
});

test('a late read that errs: the game goes on whole in the string and the player is told once', async () => {
  reset();
  const { t, errs } = await hangingOpen(30);
  await new Promise((r) => setTimeout(r, 60));
  t.send({ type: 'setHp', actor: 'fighter', hp: 3 }); t.flushSaves(); await settle();
  assert.equal(errs.filter((e) => e.startsWith('note:')).length, 0, 'nothing is said while the read is only slow');
  mode.hang = false; for (const f of held.splice(0)) f(true); await settle(); t.flushSaves(); await settle();
  const s = JSON.parse(mem.get('hextable.solo'));
  assert.equal(s.timelineIn, undefined, 'whole in the string now');
  assert.equal(s.entities.fighter.hp, 3);
  assert.equal(errs.filter((e) => e.startsWith('note:')).length, 1);
});
