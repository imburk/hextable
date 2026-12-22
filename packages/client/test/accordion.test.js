// M10 of docs/specs/one-token-menu.md (Decision 4d, R21, R27): one accordion for every page with sections. The page as written (index.html) marks the pages
// and their sections; accordion.js makes the bars and works out where the closed bars of a pinned page go.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../drawer.css', import.meta.url), 'utf8') + readFileSync(new URL('../actionpanel.css', import.meta.url), 'utf8');
const panel = (id) => { const a = html.indexOf(`<section id="${id}" class="tabpanel"`); assert.ok(a >= 0, id); const b = html.indexOf('class="tabpanel"', a + 30); return html.slice(a, b < 0 ? undefined : b); };
const secs = (src) => [...src.matchAll(/<section id="([\w-]+)" data-sec="([\w-]+)" data-tip="([^"]*)"( hidden)?><h3>([^<]+)<\/h3>/g)].map((m) => ({ id: m[1], sec: m[2], tip: m[3], title: m[5] }));

test('Setup, Log and chat and DM tools are marked as pages with sections; the other screens are one list', () => {
  for (const id of ['settings', 'log', 'dm']) assert.match(panel(id), /^<section id="[\w-]+" class="tabpanel"[^>]* data-acc[ >]/, `#${id} is an accordion`);
  for (const id of ['tracker', 'dicepanel', 'about']) assert.doesNotMatch(panel(id).split('>')[0], /data-acc/, `#${id} has no sections`);
});

test('every section of Setup has a bar: a name for the path and a line that says what it holds', () => {
  const list = secs(panel('settings'));
  assert.deepEqual(list.map((s) => s.sec), ['display', 'dice', 'menu', 'chars', 'rules', 'help', 'leave']);
  for (const s of list) assert.ok(s.tip.length > 10 && s.tip.length < 60, `${s.title}: a tip of one line ("${s.tip}")`);
});

test('Log and chat is Handouts (hidden until there are any), the log, and Talk; it opens on Talk (#1816: one tap fewer to say something)', () => {
  const log = panel('log'), list = secs(log);
  assert.deepEqual(list.map((s) => [s.sec, s.title]), [['handouts', 'Handouts'], ['log', 'Log'], ['talk', 'Talk']]);
  assert.match(log, /<section id="handouts" data-sec="handouts"[^>]* hidden>/);
  assert.match(log, /data-acc-first="talk"/);
  const at = (x) => { const i = log.indexOf(x); assert.ok(i >= 0, x); return i; };
  assert.ok(at('data-sec="log"') < at('id="log-list"') && at('id="log-list"') < at('data-sec="talk"') && at('data-sec="talk"') < at('id="say-form"') && at('id="say-form"') < at('id="note-form"'));
  assert.ok(at('id="handouts-list"') < at('data-sec="log"'));
  assert.equal(html.includes('id="btn-handouts"'), false, 'Handouts is no place of its own');
  assert.match(html, /id="tab-log"[^>]*>.*<b id="ho-badge" hidden>/, 'the Log symbol carries the handouts\' badge (question 27)');
});

test('a pinned page never squeezes its open section under 120 px, and a bar is never under 44 px', () => {
  assert.match(css, /\.acc-sec\.open \{ flex: 1 0 164px;/, 'the open section of Setup, Log and DM tools: its 44 px bar and 120 px');
  assert.match(css, /#sheet\.pin #ap-list \{[^}]*min-height: 120px/, 'the list of a character\'s page');
  for (const m of css.matchAll(/\.(?:acc|ap)-bar[^{]*\{[^}]*min-height: (\d+)px/g)) assert.ok(Number(m[1]) >= 44, m[0]);
});
