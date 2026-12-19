// G5 (#1777, docs/specs/guided-scenario.md Decision 5): a guided module's videos on the turn line and the hero's sheet. The helpers are read out of app.js's own source,
// between its "guide videos" markers (app.js starts the whole client and cannot be imported), and run on the rules' worked example: the flooded mill with two pregens and a
// guide. What is checked: a link is used only when it is an https: address and is never embedded (a link out, in a new tab, with no opener and no referrer); a video with
// no link reads "not made yet"; a picture is offered as a still; the sheet lists a hero's turn videos and its own sheet videos once each; the turn line's video is the
// scripted turn's, and none after the scripted rounds; a seat is a hero only when the module's own heroes sit there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { escStrict as esc } from '../esc.js';
import { readAdventureJson, rewriteAssets, startAdventure } from '../../rules/src/adventure.js';
import { PREGEN_SHEETS } from '../../rules/src/content/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, '../app.js'), 'utf8');
const block = src.match(/\/\/ ---- guide videos \(G5[^\n]*\n([\s\S]*?)\/\/ ---- end guide videos ----/)?.[1];
assert.ok(block, 'app.js has the guide videos block');
const G = new Function('esc', `${block}; return { guideLink, guideHeroes, guideHeroOf, heroVideos, turnVideo, clipLength, guideVideoHtml, guideVideosSection };`)(esc);

const FIXTURE = readFileSync(join(here, '../../rules/test/fixtures/adventure-flooded-mill.json'), 'utf8');
const HASH = 'sha256:' + '4'.repeat(64);
const GUIDE = () => ({
  scripted: 2, skip: true, opening: [{ type: 'startEncounter', center: { q: 0, r: 0 }, radius: 20 }],
  turns: [
    { id: 'r1-bran', round: 1, actor: 'bran', do: 'Attack the nearest rat with your longsword.', video: 'vid-r1-bran' },
    { id: 'r1-rats', round: 1, dm: true, encounter: 'cellar-rats', cue: 'The rats swarm the nearest hero.' },
    { id: 'r1-isolt', round: 1, actor: 'isolt', do: 'Cast a cantrip at a rat.' },
    { id: 'r2-bran', round: 2, actor: 'bran', do: 'Attack again.', video: 'vid-r2-bran' },
    { id: 'r2-isolt', round: 2, actor: 'isolt', do: 'Shield yourself.', video: 'vid-r2-isolt' },
  ],
  videos: [
    { id: 'vid-r2-bran', title: 'Bran, round 2: again', seconds: 75, link: 'https://example.org/v/bran-2' },
    { id: 'vid-r1-bran', title: 'Bran, round 1: an attack roll', seconds: 30, picture: 'a-gate', link: null },
    { id: 'vid-sheet-bran', title: 'Meet Bran', sheet: 'bran', link: 'https://example.org/v/bran' },
    { id: 'vid-r2-isolt', title: 'Isolt, round 2', link: 'https://example.org/v/isolt-2' },
  ],
});
function mill() {
  const r = readAdventureJson(FIXTURE);
  assert.ok(r.ok, r.problems?.join('; '));
  const u = r.unpacked;
  u.data.pregens = [{ id: 'bran', sheet: { ...structuredClone(PREGEN_SHEETS.fighter), name: 'Bran' } }, { id: 'isolt', sheet: { ...structuredClone(PREGEN_SHEETS.wizard), name: 'Isolt' } }];
  u.data.guide = GUIDE();
  return u;
}

test('a link is used only when it is an https: address of at most 500 letters', () => {
  assert.equal(G.guideLink('https://example.org/v/bran'), 'https://example.org/v/bran');
  assert.equal(G.guideLink('https://www.youtube.com/watch?v=abc&t=3'), 'https://www.youtube.com/watch?v=abc&t=3');
  for (const bad of [null, undefined, '', 42, 'http://example.org/v', 'javascript:alert(1)', 'data:text/html,hi', '//example.org/v', '/v/bran', 'ftp://example.org/v', 'https://user:pw@example.org/v', 'https://', `https://example.org/${'a'.repeat(500)}`])
    assert.equal(G.guideLink(bad), null, String(bad));
});

test("a hero's sheet lists its turns' videos in round order, then its own sheet videos, once each; another hero's and a DM cue's are not its", () => {
  const g = GUIDE();
  assert.deepEqual(G.heroVideos(g, 'bran').map((r) => r.id), ['vid-r1-bran', 'vid-r2-bran', 'vid-sheet-bran']);
  assert.deepEqual(G.heroVideos(g, 'isolt').map((r) => r.id), ['vid-r2-isolt']);
  g.turns.push({ id: 'r3-bran', round: 3, actor: 'bran', do: 'x', video: 'vid-sheet-bran' }, { id: 'r3-x', round: 3, actor: 'bran', do: 'y', video: 'vid-gone' });
  assert.deepEqual(G.heroVideos(g, 'bran').map((r) => r.id), ['vid-r1-bran', 'vid-r2-bran', 'vid-sheet-bran'], 'a video named twice is listed once; one not in the videos is left out');
  assert.deepEqual(G.heroVideos(g, 'nobody'), []);
  assert.deepEqual(G.heroVideos(null, 'bran'), []);
  assert.deepEqual(G.heroVideos({ turns: 'no', videos: 7 }, 'bran'), [], 'a guide of the wrong shape gives nothing and throws nothing');
  const r1 = G.heroVideos(GUIDE(), 'bran')[0];
  assert.deepEqual(r1, { id: 'vid-r1-bran', title: 'Bran, round 1: an attack roll', seconds: 30, picture: 'a-gate', link: null });
});

test("the turn line's video is the scripted turn's in this round, and there is none after the scripted rounds or on a turn without one", () => {
  const g = GUIDE();
  assert.equal(G.turnVideo(g, 'bran', 1).id, 'vid-r1-bran');
  assert.equal(G.turnVideo(g, 'bran', 2).link, 'https://example.org/v/bran-2');
  assert.equal(G.turnVideo(g, 'isolt', 1), null, 'a scripted turn with no video');
  assert.equal(G.turnVideo(g, 'isolt', 2).id, 'vid-r2-isolt');
  g.turns.push({ id: 'r3-bran', round: 3, actor: 'bran', do: 'x', video: 'vid-r1-bran' });
  assert.equal(G.turnVideo(g, 'bran', 3), null, 'round 3 is past the two scripted rounds');
  assert.equal(G.turnVideo(g, 'bran', 0), null);
  assert.equal(G.turnVideo(g, 'bran', undefined), null, 'no fight, no round');
  assert.equal(G.turnVideo(g, null, 1), null);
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
  assert.match(G.guideVideosSection(G.heroVideos(GUIDE(), 'bran')), /^<section id="sheet-videos"><h3>Videos<\/h3>(<div class="gv-row"[\s\S]*?<\/div>){3}<\/section>$/);
});

test('a link that is not https: reads as "not made yet", so a module with placeholder links still shows its videos', () => {
  const g = GUIDE();
  g.videos[0].link = 'http://example.org/v'; g.videos[2].link = 'TODO';
  const rows = G.heroVideos(g, 'bran');
  assert.deepEqual(rows.map((r) => r.link), [null, null, null]);
  assert.equal(rows.map((r) => G.guideVideoHtml(r)).filter((h) => /not made yet/.test(h)).length, 3);
});

test("the module's own heroes are found in their seats on a real game started from the module, and a party that is not theirs has none", () => {
  const u = mill();
  const s = startAdventure(u, 5, { hash: HASH, party: 'pregens' });
  const heroes = G.guideHeroes(u.data.pregens, s);
  assert.deepEqual(heroes, { bran: 'pc1', isolt: 'pc2' });
  assert.equal(s.entities.pc1.name, 'Bran');
  assert.equal(G.guideHeroOf(heroes, 'pc2'), 'isolt');
  assert.equal(G.guideHeroOf(heroes, 'm1'), null);
  const starters = startAdventure(mill(), 5, { hash: HASH });
  assert.deepEqual(G.guideHeroes(u.data.pregens, starters), {}, 'the starter heroes sit in pc1 and pc2 under other names');
  assert.deepEqual(G.guideHeroes(undefined, s), {});
  // The DM's copy of the module carries the table's picture ids (tables.js keeps it so): the still names the table's picture.
  const { data } = rewriteAssets(u.data, { 'a-gate': 'tbl-0077' });
  assert.equal(G.heroVideos(data.guide, 'bran')[0].picture, 'tbl-0077');
});
