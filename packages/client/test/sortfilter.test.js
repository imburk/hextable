// P8 of docs/specs/player-screen.md: the Spells tab's Sort and filters are one "Sort and filter" button that opens a sheet.
// The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder, as actionpanel.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'sortfilter-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { sortFilterHtml, noFilters, SPELL_SORTS } = await import(pathToFileURL(join(tmp, 'actionpanel.js')));

test('shut: one button, no sort select, no chips, no sheet', () => {
  const { bar, sheet } = sortFilterHtml({ sort: 'level', filters: noFilters(), open: false });
  assert.equal(sheet, '');
  assert.equal((bar.match(/<button/g) ?? []).length, 1);
  assert.match(bar, />Sort and filter</);
  assert.match(bar, /aria-expanded="false"/);
  assert.doesNotMatch(bar, /<select|data-f=/);
});

test('the count of filters on shows on the button', () => {
  const f = noFilters(); f.cast.push('Bonus'); f.conc = true;
  assert.match(sortFilterHtml({ sort: 'level', filters: f, open: false }).bar, />Sort and filter \(2\)</);
});

test('open: the sheet holds the sort, every filter group, and Done', () => {
  const f = noFilters(); f.cast.push('Bonus');
  const { bar, sheet } = sortFilterHtml({ sort: 'name', filters: f, open: true });
  assert.match(bar, /aria-expanded="true"/);
  assert.match(sheet, /role="dialog"/);
  for (const k of Object.keys(SPELL_SORTS)) assert.match(sheet, new RegExp(`<option value="${k}"`));
  assert.match(sheet, /<option value="name" selected>/);
  for (const g of ['Casting time', 'Level', 'Kind', 'Other']) assert.match(sheet, new RegExp(`aria-label="${g}"`));
  for (const c of ['cast:Action', 'cast:Bonus', 'level:cantrip', 'level:prepared', 'kind:damage', 'kind:healing', 'conc', 'ritual', 'can']) assert.match(sheet, new RegExp(`data-f="${c}"`));
  assert.match(sheet, /data-f="cast:Bonus" aria-pressed="true"/);
  assert.match(sheet, /data-f="cast:Action" aria-pressed="false"/);
  assert.match(sheet, /data-clear/);
  assert.match(sheet, /data-filters>Done</);
});

test('Clear is offered only when a filter is on', () => {
  assert.doesNotMatch(sortFilterHtml({ sort: 'level', filters: noFilters(), open: true }).sheet, /data-clear/);
});
