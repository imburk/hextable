// My markets (docs/specs/shops.md, P7; #2134): a market made with no game, exported, imported on another device, brought into a game and used; on a desk, a tablet and a phone with touch.
import { scenario, wait, state, waitShown, open, openMenu, sleep } from './lib.mjs';
import { readFileSync } from 'node:fs';

// Every control on the panel a finger may tap, that is under 44 px or runs off the page.
const small = (page) => page.evaluate(() => [...document.querySelectorAll('#mymarkets button, #mymarkets select, #mymarkets summary, #mymarkets .sd-tick, #mymarkets input:not([type=checkbox]):not([type=file])')].filter((b) => b.checkVisibility()).filter((b) => { const r = b.getBoundingClientRect(); return r.width && (r.width < 43.5 || r.height < 43.5 || r.left < -0.5 || r.right > innerWidth + 0.5); }).map((b) => (b.dataset.mk ?? b.dataset.f ?? b.tagName) + ' ' + b.textContent.trim().slice(0, 30)));

async function one(browser, url, label, size, touch) {
  let file;
  await scenario(`markets: ${label}`, async (run) => {
    const ctx = await browser.newContext({ viewport: size, acceptDownloads: true, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
    try {
      const page = await ctx.newPage(); run.watch(page, '');
      const tap = async (sel) => { await sleep(520); return touch ? page.locator(sel).first().tap({ timeout: 10000 }) : page.locator(sel).first().click({ timeout: 10000 }); };       // half a second: the page takes a quicker one for a double tap
      const mk = (k, id) => `#mymarkets [data-mk="${k}"]${id ? `[data-id="${id}"]` : ''}`, f = (k) => `#mymarkets [data-f="${k}"]`;
      const text = (sel, want) => wait(page, ([s, w]) => [...document.querySelectorAll(s)].some((e) => e.textContent.includes(w)), [sel, want], 8000);
      const sizes = async (where) => { const bad = await small(page); if (bad.length) throw new Error(`${where}: too small or off the page: ${bad.join('; ')}`); const over = await page.evaluate(() => document.getElementById('mymarkets').scrollWidth - document.getElementById('mymarkets').clientWidth); if (over > 1) throw new Error(`${where}: the panel is ${over} px too wide`); };
      const shot = async (n) => { if (process.env.SMOKE_SHOTS) { await sleep(300); await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/markets-${label.split(' ')[0]}-${n}.png` }); } };
      const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem('hextable.markets') ?? '[]'));
      const add = async (name, how) => { await page.fill(f('add:q'), name); await how(); await text('#mk-said', 'is added'); };
      const see = async () => { if (size.width < 900) await tap(mk('tab', 'see')); };

      await run.do('a new market opens with one list and one store', async () => {
        await open(page, url); await tap('#start-prep'); await tap('#markets-open'); await waitShown(page, '#mymarkets'); await sizes('the empty list');
        await tap(mk('new')); await page.fill(f('name'), 'Quay goods'); await sizes('a new market');
      });
      await run.do('goods: one of the pack, one typed, one with a choice; the linter speaks beside a bad price', async () => {
        await add('longsw', () => tap(mk('pick', 'longsword')));
        await page.fill(f('add:q'), 'Rope'); await page.press(f('add:q'), 'Enter'); await tap(mk('add')); await text('#mymarkets .sd-bad', 'needs a price');
        await page.fill(f('add:price'), '1 GP'); await sizes('the add form'); await page.press(f('add:price'), 'Enter'); await text('#mk-said', 'Rope is added');
        await page.fill(f('add:q'), 'spell scroll'); await tap(mk('pick', 'spell-scroll')); await page.selectOption(f('add:spell'), 'fireball'); await tap(mk('add')); await text('#mk-lines', 'Fireball');
        await tap('#mk-lines [data-name="Longsword"] .sd-what'); await page.fill(f('line:price'), 'cheap'); await text('#mk-lines [data-name="Longsword"] .mk-bad', 'is not a price'); await shot('goods'); await sizes('an open line');
        await page.fill(f('line:price'), '20 GP'); await text('#mk-state', 'Ready for a game');
      });
      await run.do('the store: its name, something of its own kept hidden, and the preview as players see it', async () => {
        await tap(mk('tab', 'stores')); await page.fill(f('part:name'), 'The Outfitter'); await page.fill(f('part:blurb'), 'Rope and steel, sold by the quay.');
        await page.fill(f('add:q'), 'Smoke Spyglass'); await tap(mk('own')); await page.fill(f('add:price'), '1,000 GP'); await page.fill(f('add:qty'), '1'); await tap('#mymarkets .sd-add .sd-tick'); await sizes('a store'); await tap(mk('add')); await text('#mk-lines', 'Spyglass');
        await tap('#mymarkets .mk-deep summary'); await page.fill(f('part:markup'), '5'); await text('#mymarkets .mk-bad', 'percent of the list price'); await page.fill(f('part:markup'), ''); await sizes('its settings');
        await see(); await text('#mk-see h2', 'The Outfitter'); await text('#mk-see .sh-grid', '20 GP'); await text('#mk-see', '1 thing stays hidden');
        if (await page.evaluate(() => document.querySelector('#mk-see .sh-grid').textContent.includes('Spyglass'))) throw new Error('the preview shows a hidden thing');
        await sizes('the preview'); await shot('preview');
      });
      await run.do('taken out and put back; a loot package; kept through a reload', async () => {
        await tap(mk('tab', 'goods')); await tap('#mk-lines [data-name="Rope"] .sd-what'); await tap(mk('drop')); await text('#mk-said', 'Rope is taken out'); await tap(mk('undo')); await text('#mk-lines', 'Rope');
        await tap(mk('tab', 'loot')); await tap(mk('new-part')); await page.fill(f('part:name'), 'A strongbox'); await page.fill(f('coin:gp'), '40'); await sizes('a loot package'); await sleep(700);
        await page.reload(); await waitShown(page, '#lobby', true, 15000); await tap('#start-prep'); await text('#markets-open', 'My markets (1)'); await tap('#markets-open'); await text('#mymarkets .mc-row', 'Quay goods'); await sizes('the list'); await shot('list');
      });
      await run.do('exported, deleted with a second tap, and imported again from the file', async () => {
        const [d] = await Promise.all([page.waitForEvent('download'), tap(mk('export'))]); file = readFileSync(await d.path(), 'utf8');
        if (d.suggestedFilename() !== 'quay-goods.hextable-market.json') throw new Error(`the file is called ${d.suggestedFilename()}`);
        const twice = page.locator(mk('delete')).first(); await sleep(520); await (touch ? twice.tap() : twice.click()); await sleep(120); await (touch ? twice.tap() : twice.click()); await sleep(200); if ((await kept()).length !== 1) throw new Error('a double tap deleted it'); await tap(mk('delete')); await text('#mk-msg', 'was deleted');
        await page.setInputFiles('#mk-file', { name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from(file.replace('"20 GP"', '"cheap"')) }); await text('#mk-msg', 'is not a price like');
        await page.setInputFiles('#mk-file', { name: 'quay.json', mimeType: 'application/json', buffer: Buffer.from(file) }); await text('#mk-msg', 'Quay goods was imported'); await tap('#mk-close');
      });
      await run.do('brought into a game from My markets, opened, and looked at', async () => {
        await tap('#start-play'); await tap('#lobby-solo'); await wait(page, () => window.hextable.state?.entities?.fighter, null, 20000);
        await openMenu(page, ['dm', 'scenes']); await waitShown(page, '#dm-shops'); await tap('#dm-shops [data-sd="mine"]'); await page.locator('#sd-mine').scrollIntoViewIfNeeded(); await shot('dmtools');
        await tap('#sd-mine [data-sd="bring"]'); await text('#dm-shops .sd-said', 'Quay goods is in the game');
        await tap('#dm-shops [data-sd="open"]:has-text("The Outfitter")'); await wait(page, () => window.hextable.state.shops?.length === 1);
        const got = await state(page, (S) => [S.markets[0].stores[0].name, S.markets[0].lists[0].lines.length, S.markets[0].loot[0].coins.gp, S.shops[0].lines[0].hidden]);
        if (JSON.stringify(got) !== JSON.stringify(['The Outfitter', 3, 40, true])) throw new Error(`the game has ${JSON.stringify(got)}`);
        await tap('#dm-shops [data-sd="look"]'); await text('#shop .sh-grid', 'Longsword'); await shot('ingame'); await tap('#shop [data-sh="close"]');
        await openMenu(page, ['dm', 'scenes']); await waitShown(page, '#dm-shops');
        await tap('#dm-shops [data-sd="mine"]'); await text('#sd-mine', 'is in the game already'); if (!(await kept())[0].out) throw new Error('the version brought into a game is not marked as out');
      });
    } finally { await ctx.close(); }
  });
}

// Two windows on one list, storage that fills up, and a browser that keeps nothing.
async function odd(browser, url) {
  await scenario('markets: two windows, full storage, blocked storage', async (run) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true }), shut = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, acceptDownloads: true });
    try {
      const a = await ctx.newPage(), b = await ctx.newPage(), c = await shut.newPage(); run.watch(a, ' (a)'); run.watch(b, ' (b)'); run.watch(c, ' (blocked)');
      const mk = (k) => `#mymarkets [data-mk="${k}"]`, f = (k) => `#mymarkets [data-f="${k}"]`, click = async (p, sel) => { await sleep(520); await p.locator(sel).first().click({ timeout: 10000 }); };
      const kept = () => a.evaluate(() => JSON.parse(localStorage.getItem('hextable.markets') ?? '[]').map((e) => e.doc.name)), text = (p, sel, want) => wait(p, ([s, w]) => [...document.querySelectorAll(s)].some((e) => e.textContent.includes(w)), [sel, want], 8000);
      const same = async (want) => { const got = await kept(); if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`kept: ${got.join(', ')}; not ${want.join(', ')}`); };
      const list = async (p) => { await open(p, url); await click(p, '#start-prep'); await click(p, '#markets-open'); await waitShown(p, '#mymarkets'); };
      const saved = async (p, sel) => { await sleep(520); const [d] = await Promise.all([p.waitForEvent('download'), p.locator(sel).first().click()]); return JSON.parse(readFileSync(await d.path(), 'utf8')); };
      const rename = async (p, name) => { await click(p, mk('rename')); await p.fill('#mymarkets .mc-rename input', name); await p.press('#mymarkets .mc-rename input', 'Enter'); };
      await run.do('what another window did stands: a rename, a deletion', async () => {
        await list(a); await click(a, mk('new')); await a.fill(f('name'), 'One'); await sleep(700); await list(b); await rename(b, 'Two'); await sleep(200);
        await click(a, '#mk-close'); await same(['Two']); await click(a, mk('open')); await click(b, mk('delete')); await click(b, mk('delete')); await text(b, '#mk-msg', 'was deleted'); await click(a, '#mk-close'); await sleep(600); await same([]);
      });
      await run.do('changed in both windows: it says so, and keeps both', async () => {
        await click(a, mk('new')); await a.fill(f('name'), 'Mine'); await sleep(700);
        await a.evaluate(() => { const l = JSON.parse(localStorage.getItem('hextable.markets')); l[0].doc.name = 'Theirs'; localStorage.setItem('hextable.markets', JSON.stringify(l)); });       // as another window does, before this one has heard of it
        await a.fill(f('name'), 'Mine too'); await text(a, '#mk-clash', 'changed in another window'); await click(a, '#mk-close'); await waitShown(a, '#mk-clash'); await same(['Theirs']);
        await click(a, mk('mine')); await text(a, '#mk-title', 'Mine too (copy)'); await click(a, '#mk-close'); await same(['Theirs', 'Mine too (copy)']);
      });
      await run.do('with storage full, an export after an edit has a new number', async () => {
        await a.evaluate(() => { const was = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'hextable.markets') throw new DOMException('full', 'QuotaExceededError'); return was.call(this, k, v); }; });
        await click(a, mk('open')); const one = await saved(a, mk('export-this')); await a.fill(f('name'), 'Another'); await text(a, '#mk-unsaved', 'would not save'); const two = await saved(a, mk('export-this'));
        if (one.version !== 1 || two.version !== 2 || two.name !== 'Another') throw new Error(`exported ${one.version}, then ${two.version} (${two.name})`);
        await click(a, '#mk-close'); await text(a, '#mymarkets .mc-row', 'Another'); await text(a, '#mk-store', 'kept only until this page is closed');
      });
      await run.do('with storage blocked, a market is made, exported and imported for the visit', async () => {
        await shut.addInitScript(() => { for (const n of ['getItem', 'setItem']) { const was = Storage.prototype[n]; Storage.prototype[n] = function (k, ...v) { if (k === 'hextable.markets') throw new DOMException('no', 'SecurityError'); return was.call(this, k, ...v); }; } });
        await list(c); await text(c, '#mk-store', 'does not let the page save'); await click(c, mk('new')); await c.fill(f('name'), 'Visit'); await click(c, '#mk-close'); await text(c, '#mymarkets .mc-row', 'Visit');
        const doc = await saved(c, mk('export')); await c.setInputFiles('#mk-file', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...doc, id: 'other-one', name: 'From a file' })) }); await text(c, '#mymarkets .mc-row', 'From a file');
        if (process.env.SMOKE_SHOTS) await c.screenshot({ path: `${process.env.SMOKE_SHOTS}/markets-phone-blocked.png` });
      });
    } finally { await ctx.close(); await shut.close(); }
  });
}

export default async function (browser, url) {
  await one(browser, url, 'desk 1280x800', { width: 1280, height: 800 }, false);
  await one(browser, url, 'tablet 820x1180', { width: 820, height: 1180 }, true);
  await one(browser, url, 'phone 390x844', { width: 390, height: 844 }, true);
  await odd(browser, url);
}
