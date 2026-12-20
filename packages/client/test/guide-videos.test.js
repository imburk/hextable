// G5 (#1777, docs/specs/guided-scenario.md Decision 5): a guided module's videos on the turn line and the hero's sheet. The helpers are read out of app.js's own source,
// between its "guide videos" markers (app.js starts the whole client and cannot be imported), and run on what the table sends as G3's view gives it (#1775): the cue
// `S.guide` and the sheet videos `S.guideVideos`. What is checked: a link is used only when it is an https: address and is never embedded (a link out, in a new tab, with no
// opener and no referrer); a video with no link reads "not made yet"; a picture is offered as a still; a creature's sheet lists what the table sent for it, in that order;
// the turn line's video is the cue's, and none for a DM cue or the hints.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { escStrict as esc } from '../esc.js';

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, '../app.js'), 'utf8');
const block = src.match(/\/\/ ---- guide videos \(G5[^\n]*\n([\s\S]*?)\/\/ ---- end guide videos ----/)?.[1];
assert.ok(block, 'app.js has the guide videos block');
const G = new Function('esc', `${block}; return { guideLink, sheetVideos, cueVideo, clipLength, guideVideoHtml, guideVideosSection };`)(esc);

// What G3's view sends a viewer as `guideVideos` (view.js `viewGuideVideos`): creature id -> its hero's videos in guide order; `link` null when not made yet.
const SENT = () => ({
  pc1: [{ id: 'vid-r1-bran', title: 'Bran, round 1: an attack roll', link: null, seconds: 30, picture: 'tbl-0077' }, { id: 'vid-r2-bran', title: 'Bran, round 2: again', link: 'https://example.org/v/bran-2', seconds: 75 }, { id: 'vid-sheet-bran', title: 'Meet Bran', link: 'https://example.org/v/bran' }],
  pc2: [{ id: 'vid-r2-isolt', title: 'Isolt, round 2', link: 'https://example.org/v/isolt-2' }],
});

test('a link is used only when it is an https: address of at most 500 letters', () => {
  assert.equal(G.guideLink('https://example.org/v/bran'), 'https://example.org/v/bran');
  assert.equal(G.guideLink('https://www.youtube.com/watch?v=abc&t=3'), 'https://www.youtube.com/watch?v=abc&t=3');
  for (const bad of [null, undefined, '', 42, 'http://example.org/v', 'javascript:alert(1)', 'data:text/html,hi', '//example.org/v', '/v/bran', 'ftp://example.org/v', 'https://user:pw@example.org/v', 'https://', `https://example.org/${'a'.repeat(500)}`])
    assert.equal(G.guideLink(bad), null, String(bad));
});

test("a creature's sheet lists the videos the table sent for it, in that order; another creature, or a view without the field, has none", () => {
  assert.deepEqual(G.sheetVideos(SENT(), 'pc1').map((r) => r.id), ['vid-r1-bran', 'vid-r2-bran', 'vid-sheet-bran']);
  assert.deepEqual(G.sheetVideos(SENT(), 'pc1')[0], { id: 'vid-r1-bran', title: 'Bran, round 1: an attack roll', seconds: 30, picture: 'tbl-0077', link: null });
  assert.deepEqual(G.sheetVideos(SENT(), 'pc2').map((r) => r.link), ['https://example.org/v/isolt-2']);
  assert.deepEqual(G.sheetVideos(SENT(), 'm1'), [], 'a creature with no hero');
  assert.deepEqual(G.sheetVideos({ pc2: SENT().pc2 }, 'pc1'), [], "a player is sent only their own heroes' videos");
  assert.deepEqual(G.sheetVideos(undefined, 'pc1'), [], 'no guided game running, or no video at all: the field is absent');
  assert.deepEqual(G.sheetVideos({ pc1: 'no' }, 'pc1'), [], 'a list of the wrong shape gives nothing and throws nothing');
  assert.deepEqual(G.sheetVideos({ pc1: [null, { title: 'no id' }, ...SENT().pc2] }, 'pc1').map((r) => r.id), ['vid-r2-isolt']);
  assert.deepEqual(G.sheetVideos(Object.create({ pc1: SENT().pc1 }), 'pc1'), [], 'only the field\'s own entries');
});

test("the turn line's video is the one in the table's cue for a player's turn, and none for a DM cue, the hints or a turn without one", () => {
  // The cue as G3's view sends it (view.js viewGuide): only to the DM and to the hero's own player, and to that player only while the guide is on.
  const turn = { kind: 'turn', round: 2, turn: 'r2-bran', do: 'Attack again.', video: { id: 'vid-r2-bran', title: 'Bran, round 2: again', link: 'https://example.org/v/bran-2', seconds: 75 } };
  assert.deepEqual(G.cueVideo(turn), { id: 'vid-r2-bran', title: 'Bran, round 2: again', seconds: 75, picture: null, link: 'https://example.org/v/bran-2' });
  assert.deepEqual(G.cueVideo({ ...turn, off: true, video: { id: 'vid-r1-bran', title: 'Bran, round 1', link: null, picture: 'tbl-0077' } }), { id: 'vid-r1-bran', title: 'Bran, round 1', seconds: null, picture: 'tbl-0077', link: null });
  assert.equal(G.cueVideo({ ...turn, video: { ...turn.video, link: 'javascript:alert(1)' } }).link, null, 'a link that is not https: is not made yet');
  assert.equal(G.cueVideo({ kind: 'turn', round: 1, turn: 'r1-isolt', do: 'Cast.' }), null, 'a scripted turn with no video');
  assert.equal(G.cueVideo({ kind: 'dm', round: 1, turn: 'r1-rats', encounter: 'cellar-rats', cue: 'Swarm.' }), null);
  assert.equal(G.cueVideo({ kind: 'hints', round: 3, hints: ['The rats flee.'] }), null);
  assert.equal(G.cueVideo(undefined), null, "no cue: not this viewer's turn, or the guide is off");
  assert.equal(G.cueVideo({ kind: 'turn', video: 'vid-r1-bran' }), null, 'a video of the wrong shape');
});

test('a row: Play is a link out in a new tab with no opener; with no link, the title and "not made yet"; a picture is a Still; every word is escaped', () => {
  const play = G.guideVideoHtml({ id: 'v1', title: 'Bran, round 2', seconds: 75, picture: null, link: 'https://example.org/v/bran-2?a=1&b=2' });
  assert.match(play, /<a class="gv-play" href="https:\/\/example\.org\/v\/bran-2\?a=1&amp;b=2" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer"/);
  assert.match(play, /Bran, round 2 <small>1:15<\/small>/);
  assert.doesNotMatch(play, /<iframe|<video|<embed|<object/, 'a video is never embedded');
  assert.doesNotMatch(play, /not made yet|data-still/);
  const none = G.guideVideoHtml({ id: 'v2', title: 'Bran, round 1', seconds: 30, picture: 'asset-9', link: null });
  assert.match(none, /<span class="gv-none">not made yet<\/span>/);
  assert.doesNotMatch(none, /href=/, 'nothing to open');
  assert.match(none, /<button type="button" class="gv-still" data-still="asset-9" data-caption="Bran, round 1"/);
  assert.match(none, /30 s/);
  const evil = G.guideVideoHtml({ id: '"x', title: '<img src=x onerror=alert(1)>"', seconds: null, picture: null, link: null });
  assert.doesNotMatch(evil, /<img/); assert.match(evil, /&lt;img src=x onerror=alert\(1\)&gt;&quot;/);
  assert.equal(G.clipLength(null), ''); assert.equal(G.clipLength(9), '9 s'); assert.equal(G.clipLength(60), '1:00'); assert.equal(G.clipLength(431), '7:11');
  assert.equal(G.guideVideosSection([]), '', 'a hero with no videos has no Videos part');
  assert.match(G.guideVideosSection(G.sheetVideos(SENT(), 'pc1')), /^<section id="sheet-videos"><h3>Videos<\/h3>(<div class="gv-row"[\s\S]*?<\/div>){3}<\/section>$/);
});

test('a link that is not https: reads as "not made yet", so a module with placeholder links still shows its videos', () => {
  const sent = SENT();
  sent.pc1[1].link = 'http://example.org/v'; sent.pc1[2].link = 'TODO';
  const rows = G.sheetVideos(sent, 'pc1');
  assert.deepEqual(rows.map((r) => r.link), [null, null, null]);
  assert.equal(rows.map((r) => G.guideVideoHtml(r)).filter((h) => /not made yet/.test(h)).length, 3);
});
