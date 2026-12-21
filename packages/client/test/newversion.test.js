// The comparison behind "A new version is ready" (#646). No DOM here: the banner is checked in a browser; this is its decision.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildId, compareBuilds, shouldOffer, stampOfMeta, chooseLoaded, mountNewVersion, stateMismatch, afterReturn, CHIP_WORDS } from '../newversion.js';

const A = { commit: 'abc1234', when: '2026-11-19T10:00:00Z' }, B = { commit: 'def5678', when: '2026-11-20T10:00:00Z' };

test('a build is told by its commit, else by its time', () => {
  assert.equal(buildId(A), 'commit:abc1234');
  assert.equal(buildId({ commit: null, when: '2026-11-19T10:00:00Z' }), 'when:2026-11-19T10:00:00Z');
  for (const bad of [null, undefined, 'x', 5, {}, { commit: '' , when: ' ' }, { commit: 7 }]) assert.equal(buildId(bad), null);
});
test('same, different, unknown', () => {
  assert.equal(compareBuilds(A, { ...A, started: 'later' }), 'same');      // other fields (started, subject) do not matter
  assert.equal(compareBuilds(A, B), 'different');
  assert.equal(compareBuilds({ commit: null, when: 'w1' }, { commit: null, when: 'w2' }), 'different');
  assert.equal(compareBuilds(A, null), 'unknown');
  assert.equal(compareBuilds({}, B), 'unknown');
});
test('unknown never offers, and "Later" holds until the build changes again', () => {
  assert.equal(shouldOffer(A, null), false);
  assert.equal(shouldOffer(A, A), false);
  assert.equal(shouldOffer(A, B), true);
  assert.equal(shouldOffer(A, B, buildId(B)), false);
  assert.equal(shouldOffer(A, { commit: 'zzz9999' }, buildId(B)), true);
});

test('commits are compared when both have one, else the build time', () => {
  assert.equal(compareBuilds({ when: 'w1' }, { commit: 'abc1234', when: 'w1' }), 'same', 'a page built without git, a server told its commit by its host');
  assert.equal(compareBuilds({ when: 'w1' }, { commit: 'abc1234', when: 'w2' }), 'different');
  assert.equal(compareBuilds({ commit: 'abc1234', when: 'w1' }, { commit: 'def5678', when: 'w1' }), 'different');
});
test('the page\'s own build is the stamped one, else the first answer', () => {
  assert.deepEqual(stampOfMeta('abc1234|2026-11-19T10:00:00Z'), A);
  assert.deepEqual(stampOfMeta('|2026-11-19T10:00:00Z'), { when: '2026-11-19T10:00:00Z' });
  for (const bad of [null, undefined, '', 'abc|x', 'zzzzzzz|w', 'abc1234', 'abc1234|', '|']) assert.equal(stampOfMeta(bad), null, String(bad));
  assert.deepEqual(chooseLoaded('abc1234|2026-11-19T10:00:00Z', B), A, 'the stamp wins over a newer first answer');
  assert.deepEqual(chooseLoaded(null, B), B, 'no stamp: the first answer');
  assert.equal(chooseLoaded(null, null), null);
  assert.equal(chooseLoaded('junk', {}), null);
});

// The triggers, with a stand-in document that has just what the module uses.
function fakeDoc() {
  const mk = () => ({ children: [], dataset: {}, hidden: false, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, append(...c) { this.children.push(...c); } });
  const listeners = {};
  return { hidden: false, meta: null, querySelector() { return this.meta; }, body: mk(), createElement: mk, addEventListener: (t, f) => { (listeners[t] ??= []).push(f); }, fire: (t) => listeners[t]?.forEach((f) => f()), listeners };
}
test('the first answer is the loaded build; a later different one shows the banner once; Reload reloads; Later hides it', async () => {
  const doc = fakeDoc(); let now = A, reloads = 0;
  const nv = mountNewVersion({ fetchBuild: async () => now, doc, reload: () => reloads++ });
  await nv.check(); assert.equal(doc.body.children.length, 0);
  await nv.onReconnect(); assert.equal(doc.body.children.length, 0, 'same build: nothing');
  now = B; await nv.onReconnect();
  const [banner] = doc.body.children; assert.ok(banner); assert.equal(banner.hidden, false);
  const [text, go, later] = banner.children; assert.equal(text.textContent, CHIP_WORDS); assert.equal(CHIP_WORDS, 'New version: reload when ready');
  await nv.check(); assert.equal(doc.body.children.length, 1, 'one banner, not one per check');
  go.onclick(); assert.equal(reloads, 1);
  later.onclick(); assert.equal(banner.hidden, true);
  await nv.check(); assert.equal(banner.hidden, true, 'dismissed: away until the next calm moment');
  now = { commit: 'fff0000' }; await nv.check(); assert.equal(banner.hidden, true, 'a yet newer build does not bring it back by itself');
});
test('a failing fetch says nothing, and solo checks when the tab is shown', async () => {
  const doc = fakeDoc(); let now = A, fails = false, calls = 0, solo = true;
  const nv = mountNewVersion({ fetchBuild: async () => { calls++; if (fails) throw new Error('offline'); return now; }, doc, reload() {} });
  nv.solo(() => solo); await nv.check();
  fails = true; await nv.check(); assert.equal(doc.body.children.length, 0);
  fails = false; now = B;
  doc.hidden = true; doc.fire('visibilitychange'); assert.equal(calls, 2, 'hidden: no check');
  solo = false; doc.hidden = false; doc.fire('visibilitychange'); assert.equal(calls, 2, 'at a table: the reconnect is the trigger');
  solo = true; doc.fire('visibilitychange'); await new Promise((r) => setTimeout(r, 0)); assert.equal(doc.body.children.length, 1);
});
test('a page stamped with an older build is offered the reload on its first check', async () => {
  const doc = fakeDoc(); doc.meta = { getAttribute: () => 'abc1234|2026-11-19T10:00:00Z' };
  const nv = mountNewVersion({ fetchBuild: async () => B, doc, reload() {} });
  await nv.check(); assert.equal(doc.body.children.length, 1);
});

// A trigger that comes while a check is on its way is not lost (the smoke on CI found it: the first answer was fetched
// before the deploy, and the trigger after the deploy was dropped as "busy", so no banner).
test('a check asked for during another one runs once more afterwards, so a deploy in between is not missed', async () => {
  const doc = fakeDoc(); let now = A, release, calls = 0;
  const nv = mountNewVersion({ fetchBuild: () => { calls++; const v = now; return calls === 2 ? new Promise((r) => { release = () => r(v); }) : Promise.resolve(v); }, doc, reload() {} });
  await nv.check();                                  // loaded = A
  const first = nv.check();                          // on its way, will answer A
  now = B; const second = nv.check();                // the deploy, while the first is on its way
  release(); await first; await second;
  assert.equal(calls, 3, 'the dropped trigger ran once more');
  assert.equal(doc.body.children[0]?.hidden, false, 'the banner shows for B');
  const before = calls; const a = nv.check(), b = nv.check(), c = nv.check(); await Promise.all([a, b, c]);
  assert.ok(calls - before <= 2, 'many triggers at once make at most one more fetch');
});

// #2031: the chip is for a calm moment; "Later" holds until the next one; a state this page cannot play is the one thing said at once.
async function offered() {
  const doc = fakeDoc(); let now = A, reloads = 0;
  const nv = mountNewVersion({ fetchBuild: async () => now, doc, reload: () => reloads++ });
  await nv.check(); now = B;
  return { doc, nv, reloads: () => reloads, shown: () => !!doc.body.children[0] && doc.body.children[0].hidden === false, check: () => nv.check() };
}
test('never during a fight or a turn: the chip waits for a calm moment, then shows', async () => {
  const t = await offered();
  t.nv.calm(false); await t.check(); assert.equal(t.shown(), false, 'a fight is on: nothing, though a new build is known');
  assert.equal(t.doc.body.children.length, 0, 'not even built');
  await t.nv.onReconnect(); assert.equal(t.shown(), false, 'a reconnect in a fight says nothing either');
  t.nv.calm(true); assert.equal(t.shown(), true, 'the fight ended: the quiet chip');
  assert.equal(t.doc.body.children[0].children[0].textContent, 'New version: reload when ready');
  t.nv.calm(false); assert.equal(t.shown(), false, 'a new fight puts it away again');
  t.nv.calm(true); assert.equal(t.shown(), true);
});
test('"Later" keeps the chip away until the next calm moment, not for ever', async () => {
  const t = await offered(); await t.check(); assert.equal(t.shown(), true);
  t.doc.body.children[0].children[2].onclick(); assert.equal(t.shown(), false);
  t.nv.calm(true); await t.check(); assert.equal(t.shown(), false, 'still calm, still dismissed');
  t.nv.calm(false); assert.equal(t.shown(), false);
  t.nv.calm(true); assert.equal(t.shown(), true, 'the next calm moment');
});
test('a state this page cannot play is said at once, in a fight too, with no Later, and clears when they agree', async () => {
  const doc = fakeDoc(); const nv = mountNewVersion({ fetchBuild: async () => A, doc, reload() {} });
  nv.calm(false); nv.stateVersion(40, 40); assert.equal(doc.body.children.length, 0, 'same versions: nothing');
  nv.stateVersion(41, 40);
  const [el] = doc.body.children; assert.equal(el.hidden, false);
  const [text, go, later] = el.children;
  assert.match(text.textContent, /newer version of the game than this page.*Reload now/); assert.equal(later.hidden, true); assert.equal(el.attrs.role, 'alert');
  nv.calm(true); assert.equal(el.hidden, false, 'calm or not');
  nv.stateVersion(40, 40); assert.equal(el.hidden, true, 'the table and the page agree again');
  assert.match(stateMismatch(39, 40), /older version/);
  for (const bad of [[undefined, 40], [40, undefined], [null, null], ['41', 40]]) assert.equal(stateMismatch(...bad), null);
});
test('a state mismatch outranks the chip, then the chip returns when it clears', async () => {
  const t = await offered(); await t.check(); t.nv.stateVersion(41, 40);
  assert.match(t.doc.body.children[0].children[0].textContent, /cannot play/);
  t.nv.stateVersion(40, 40); assert.equal(t.doc.body.children[0].children[0].textContent, CHIP_WORDS); assert.equal(t.doc.body.children[0].children[2].hidden, false);
});

// #2031: a seat whose socket is back is not Lost on the DM's tracker.
test('a seat that is back at the table is "Just reconnected" while the DM holds an old report, and judged as before after the grace', () => {
  const lost = { state: 'lost', text: 'Not heard from for 50 s' }, good = { state: 'good', text: 'Good' }, now = 100000;
  assert.deepEqual(afterReturn(lost, { online: true, since: now - 3000, now }), { state: 'shaky', text: 'Just reconnected' });
  assert.deepEqual(afterReturn(lost, { online: true, since: now - 25000, now }), lost, 'after the grace: as judged');
  assert.deepEqual(afterReturn(lost, { online: true, since: now - 3000, now, staleMs: 4000 }), { state: 'shaky', text: 'Just reconnected' }, 'a fast clock has a shorter grace');
  assert.deepEqual(afterReturn(lost, { online: true, since: now - 5000, now, staleMs: 4000 }), lost);
  assert.deepEqual(afterReturn(lost, { online: false, since: now - 3000, now }), lost, 'not at the table: lost');
  assert.deepEqual(afterReturn(lost, { online: true, since: 0, now }), lost, 'never came back: as judged');
  assert.deepEqual(afterReturn(good, { online: true, since: now - 3000, now }), good, 'only a Lost mark is cleared');
});
