// #2132 (docs/specs/travel.md, Decision 14): the Light selector of the map editor and of the DM's desk. What it shows for a level, the map edit each choice makes, and that the engine takes it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'editorlight-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
for (const f of ['editor.js', 'shopareas.js', 'symbols.js', 'esc.js']) cpSync(join(here, '..', f), join(tmp, f));
after(() => rmSync(tmp, { recursive: true, force: true }));
const { lightEdit, lightShown } = await import(pathToFileURL(join(tmp, 'editor.js')));
const { apply } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));

test('every choice of the selector makes an edit the engine takes, and is shown again for the level it made', () => {
  const s = newGame(1), id = s.map.levels[0].id;
  assert.equal(lightShown(undefined), 'bright');
  for (const v of ['daylight', 'dark', 'daylight', 'bright', 'dim', 'daylight', 'dim']) {
    const r = apply(s, { type: 'mapEdit', ops: [{ op: 'level', level: { id, ...lightEdit(v) } }] }, { role: 'dm' });
    assert.ok(r.ok, r.error);
    assert.equal(lightShown(s.map.levels[0]), v);
  }
});

test('the three selectors offer the hour in the same words, and the desk has the rule for nights', () => {
  const read = (f) => readFileSync(join(here, '..', f), 'utf8'), pick = (src, id) => { const i = src.indexOf(`id="${id}"`); return src.slice(i, src.indexOf('</select>', i)); };
  const words = '<option value="daylight">Outdoors (follows the hour)</option>';
  for (const [f, id] of [['editor.js', 'ed-llight'], ['editor.js', 'ed-rlight'], ['index.html', 'dm-ambient']]) assert.ok(pick(read(f), id).includes(words), id);
  for (const v of ['dark', 'moon']) assert.ok(pick(read('index.html'), 'dm-night').includes(`<option value="${v}">`));
});
