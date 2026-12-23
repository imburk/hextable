// The setting that keeps the fan of symbols round the die (docs/specs/menu.md, "Decided for the owner", 1): a box in Setup, off unless this device turns it on, kept by the drawer
// like its other choices of where things stand. initSettings is run over a page of stand-in elements.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const els = new Map();
const el = () => ({ value: '', checked: false, disabled: false, hidden: false, textContent: '', innerHTML: '', children: [], dataset: {}, before() {}, append() {}, addEventListener() {}, setAttribute() {}, closest: () => null });
globalThis.document = { getElementById: (id) => els.get(id) ?? els.set(id, el()).get(id), createElement: el, body: el() };
globalThis.window = { addEventListener() {}, dispatchEvent() {} };
const { initSettings } = await import('../settings.js');

const stub = (fan) => ({ fan, set: [], setFan(on) { this.set.push(on); this.fan = on; }, token: 'center', motion: 'slide', labels: '3s', side: 'left' });
const ctx = (drawer) => ({ prefs: { get: () => null, set() {} }, themeId: () => 'x', setTheme() {}, look() {}, dice: { show: 'on' }, repace() {}, drawer, isDM: () => false });

test('the box in Setup shows what the drawer has and sends a change to it', () => {
  const drawer = stub(false), ST = initSettings(ctx(drawer)), box = document.getElementById('set-die-fan');
  assert.equal(box.checked, false, 'off until it is turned on');
  box.onchange({ target: { checked: true } });
  assert.deepEqual(drawer.set, [true]);
  box.checked = false; ST.sync(null);
  assert.equal(box.checked, true, 'Setup opened again shows the choice');
});

test('it is kept on this device, off unless it says true; the box is in Setup\'s menu section, unticked', () => {
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), drawer = read('drawer.js'), html = read('index.html');
  assert.match(drawer, /let fan = prefs\.get\('hextable\.dieFan'\) === true;/);
  assert.match(drawer, /fan = !!on; prefs\.set\('hextable\.dieFan', fan\);/);
  const sec = html.slice(html.indexOf('<section id="set-sec-menu"'), html.indexOf('<section id="set-sec-chars"'));
  assert.match(sec, /<label class="check"><input type="checkbox" id="set-die-fan"> /);
});
