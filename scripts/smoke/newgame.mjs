import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run as adventure } from '../adventure.mjs';
import { sleep, lobbyPanel, scenario, wait, state, shown, waitShown, open, playSolo, closeMenu, openTab, openMenu } from './lib.mjs';

// ---------- new game and leave are easy to find (docs/DEBT.md T16, issue #223) ----------
// Solo: the lobby offers Continue and New game once a game is saved, and Setup has Leave the table, which returns to the lobby. Both take two taps.
// Table: Leave table is under Table in the menu for the DM and for a player, and a remembered table shows in the lobby with Rejoin and Forget.
const MARK = 'Smoke mark';
const marked = (page) => page.evaluate((m) => JSON.stringify(window.hextable.state).includes(m), MARK);
const inView = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s), r = e.getBoundingClientRect(); return r.width > 0 && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; }, sel);
// The drawer slides in: wait until the element has come to rest inside the screen, not for a fixed time.
const settled = (page, sel) => wait(page, (s) => { const e = document.querySelector(s), r = e?.getBoundingClientRect(); return !!r && r.width > 0 && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; }, sel).then(() => true, () => false);
const text = (page, sel) => page.$eval(sel, (e) => e.textContent.trim());
const session = (page) => page.evaluate(() => sessionStorage.getItem('hextable.session'));

async function solo(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      await run.do('a first visit offers solo play and no New game', async () => {
        await open(page, url);
        if (await shown(page, '#lobby-new')) throw new Error('New game is offered with nothing saved');
        if (!/play alone/i.test(await text(page, '#lobby-solo'))) throw new Error(`solo button says: ${await text(page, '#lobby-solo')}`);
        await playSolo(page);
        await page.evaluate((m) => window.hextable.act({ type: 'chronicle', title: m }), MARK);
        await wait(page, (m) => JSON.stringify(window.hextable.state).includes(m), MARK);
      });
      await run.do('Setup has Leave the table in its last section and no New game', async () => {
        await openMenu(page, 'settings/leave'); await page.locator('#btn-leave').scrollIntoViewIfNeeded();
        if (!(await shown(page, '#btn-leave'))) throw new Error('no Leave the table in a solo Setup');
        if (!(await settled(page, '#btn-leave'))) throw new Error('Leave cannot be brought into view in Setup');
        if (await page.$('#set-new')) throw new Error('Setup still has a New game button');
      });
      await run.do('one tap on Leave asks, the second returns to the lobby; the game stays saved and the lobby starts a new one', async () => {
        await page.click('#btn-leave');
        if (!(await marked(page))) throw new Error('one tap threw the game away');
        if (!/again/i.test(await text(page, '#btn-leave'))) throw new Error('the button did not ask for a second tap');
        await page.click('#btn-leave');
        await waitShown(page, '#lobby');
        await waitShown(page, '#lobby-new');
        await page.click('#lobby-new'); await page.click('#lobby-new');
        await wait(page, () => window.hextable?.state?.entities);
        if (await marked(page)) throw new Error('the old game is still there');
      });
      await run.do('an unconfirmed tap runs out and the game stays', async () => {
        await page.evaluate((m) => window.hextable.act({ type: 'chronicle', title: m }), MARK);
        await waitShown(page, '#drawer', false);
        await openTab(page, 'dm'); await waitShown(page, '#dm');
        await page.click('#dm-new');
        await sleep(6400);       // twoTap stays armed ARM_MS (6 s since #1389)
        if (/again/i.test(await text(page, '#dm-new'))) throw new Error('the button stayed armed');
        if (!(await marked(page))) throw new Error('the game was lost');
      });
      await run.do('the reloaded lobby offers Continue and New game; Continue keeps the game', async () => {
        await page.reload(); await waitShown(page, '#lobby');
        if (!/continue/i.test(await text(page, '#lobby-solo'))) throw new Error(`solo button says: ${await text(page, '#lobby-solo')}`);
        await waitShown(page, '#lobby-new');
        if (!(await inView(page, '#lobby-solo'))) throw new Error('Continue is out of view in the lobby');      // #2146: Continue is in Carry on, at the top; New solo game is in Play alone
        await page.locator('#lobby-new').scrollIntoViewIfNeeded();
        if (!(await inView(page, '#lobby-new'))) throw new Error('New game cannot be reached in the lobby');
        await page.click('#lobby-solo');
        await wait(page, () => window.hextable?.state?.entities);
        if (!(await marked(page))) throw new Error('Continue did not keep the game');
      });
      await run.do('the lobby New game asks once, then starts fresh', async () => {
        await page.reload(); await waitShown(page, '#lobby');
        await page.click('#lobby-new');
        if (!(await shown(page, '#lobby'))) throw new Error('the lobby closed on the first tap');
        if (!/again/i.test(await text(page, '#lobby-new'))) throw new Error('no second-tap prompt');
        await page.click('#lobby-new');
        await wait(page, () => window.hextable?.state?.entities);
        if (await marked(page)) throw new Error('the old game is still there');
      });
    } finally { await ctx.close(); }
  });
}

async function table(browser, url) {
  await scenario('table: leave at the top of the menu, remembered table in the lobby', async (run) => {
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const host = await hostCtx.newPage(), phone = await phoneCtx.newPage();
      run.watch(host, ' (host)'); run.watch(phone, ' (phone)');
      let code;
      await run.do('host a table; the DM\'s Setup has Leave the table and no New game', async () => {
        await open(host, url);
        await host.fill('#lobby-name', 'Hal'); await host.click('#lobby-host');
        await wait(host, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        code = await host.evaluate(() => document.querySelector('#dm-table code').textContent);
        await openMenu(host, 'settings/leave'); await host.locator('#btn-leave').scrollIntoViewIfNeeded();
        if (!(await shown(host, '#btn-leave')) || !(await settled(host, '#btn-leave'))) throw new Error('no Leave the table in the DM\'s Setup');
        if (await host.$('#set-new')) throw new Error('New game shown at a table');
      });
      await run.do('a player joins and has Leave the table in Setup on a phone', async () => {
        await open(phone, url);
        await phone.fill('#lobby-name', 'Pia'); await phone.fill('#lobby-code', code); await phone.click('#lobby-join');
        await wait(phone, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        await openTab(host, 'dm'); await host.click('#dm-table button:has-text("Let in")');
        await wait(phone, () => window.hextable.state?.entities?.fighter);
        await openMenu(phone, 'settings/leave'); await phone.locator('#btn-leave').scrollIntoViewIfNeeded();
        if (!(await shown(phone, '#btn-leave')) || !(await settled(phone, '#btn-leave'))) throw new Error('no Leave the table in the player\'s Setup');
      });
      await run.do('the DM sees what leaving does on the first tap, and the table is kept', async () => {
        await openMenu(host, 'settings/leave'); await host.locator('#btn-leave').scrollIntoViewIfNeeded();
        // M8: leaving is Setup's last section; what it does is written above the button from the start (it was a note that came up on the first tap of the Table list's row).
        if (!(await shown(host, '#set-leave-note')) || !/new players/i.test(await text(host, '#set-leave-note'))) throw new Error(`note: ${await text(host, '#set-leave-note')}`);
        await host.click('#btn-leave');
        if (!/again/i.test(await text(host, '#btn-leave'))) throw new Error('the button did not ask for a second tap');
        if (!(await session(host))) throw new Error('the table was forgotten on one tap');
        await sleep(6400);       // twoTap stays armed ARM_MS (6 s since #1389)
        if (/again/i.test(await text(host, '#btn-leave'))) throw new Error('the button stayed armed');
      });
      await run.do('the DM reloads: the window rejoins its table by itself', async () => {
        await host.reload();
        await wait(host, () => window.hextable?.state?.entities);
        await waitShown(host, '#lobby', false);
      });
      await run.do('Forget takes two taps and drops the remembered table', async () => {
        // A reload rejoins by itself: hold the socket (the flag) so Back to the lobby can be tapped before it is in.
        await host.addInitScript(() => { if (sessionStorage.getItem('smoke.hold')) window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} }; });
        await host.evaluate(() => sessionStorage.setItem('smoke.hold', '1'));
        await host.reload({ waitUntil: 'commit' }); await waitShown(host, '#lobby-stop', true, 15000); await host.click('#lobby-stop');
        await waitShown(host, '#lobby-remember');
        await host.click('#lobby-forget');
        if (!(await session(host))) throw new Error('forgotten on one tap');
        await host.click('#lobby-forget');
        await waitShown(host, '#lobby-remember', false);
        if (await session(host)) throw new Error('the table is still remembered');
      });
      await run.do('the player leaves with two taps from the menu and lands in the lobby', async () => {
        await phone.click('#btn-leave');
        if (!(await shown(phone, '#drawer'))) throw new Error('left on one tap');
        await phone.click('#btn-leave');
        await waitShown(phone, '#lobby');
        if (await session(phone)) throw new Error('the table is still remembered after leaving');
        if (await shown(phone, '#lobby-remember')) throw new Error('the lobby offers a table just left');
      });
    } finally { await hostCtx.close(); await phoneCtx.close(); }
  });
}

// ---------- the valley on squares or on hexes (docs/specs/square-grid.md, row S12, issue #269) ----------
// The lobby asks "Valley on squares" or "Valley on hexes" with the starting map (only while that is the starter valley), one tap, and
// the device remembers the last one. Solo and a hosted table both start on the grid chosen; Continue keeps a saved game's own grid.
const gridOf = (page) => page.evaluate(() => window.hextable.state?.map?.grid);
const picked = (page) => page.evaluate(() => [...document.getElementsByName('lobby-grid')].find((r) => r.checked)?.value);
async function valley(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const tap = (sel) => (touch ? page.tap(sel) : page.click(sel));
      await run.do('the lobby offers squares first; a first visit, with nothing remembered, has squares picked; one tap changes it', async () => {
        await open(page, url, { grid: null });                     // a first visit: nothing is remembered on this device
        const labels = await page.$$eval('#lobby-grid label', (l) => l.map((x) => x.textContent.trim()));
        if (labels.join('|') !== 'Valley on squares|Valley on hexes') throw new Error(`choices: ${labels}`);
        if ((await picked(page)) !== 'square') throw new Error(`squares are not the first-visit choice (${await picked(page)})`);
        await lobbyPanel(page, '#lobby-grid');                       // the grid choice is in the Host panel (#1235)
        await page.$eval('#lobby-grid', (e) => e.scrollIntoView({ block: 'center' }));       // #2039: the module leads Host, so the valley's choices are a scroll down
        if (!(await inView(page, '#lobby-grid label:first-child'))) throw new Error('the choice is out of view');
        await tap('#lobby-grid label:last-child');
        if ((await picked(page)) !== 'hex') throw new Error('one tap did not pick hexes');
        await tap('#lobby-grid label:first-child');
        if ((await picked(page)) !== 'square') throw new Error('one tap did not pick squares');
      });
      await run.do('the choice is asked only for the starter valley', async () => {
        await page.selectOption('#lobby-map', 'undercroft');
        if (await shown(page, '#lobby-grid')) throw new Error('the grid choice stays up with a stock map chosen');
        await page.selectOption('#lobby-map', '');
        if (!(await shown(page, '#lobby-grid'))) throw new Error('the grid choice did not come back');
      });
      await run.do('solo starts the valley on squares, with the same heroes and foes', async () => {
        await playSolo(page);
        if ((await gridOf(page)) !== 'square') throw new Error(`grid ${await gridOf(page)}`);
        const ids = await page.evaluate(() => Object.keys(window.hextable.state.entities).join());
        if (ids !== 'fighter,rogue,cleric,wizard,m1,m2,m3,m4,m5,m6') throw new Error(ids);
        await page.evaluate((m) => window.hextable.act({ type: 'chronicle', title: m }), MARK);     // a solo game is saved by its first act
        await wait(page, (m) => JSON.stringify(window.hextable.state).includes(m), MARK);
      });
      await run.do('the device remembers it; New game from the lobby starts on the grid chosen; Continue keeps a saved game its own grid', async () => {
        await page.reload(); await waitShown(page, '#lobby');
        if ((await picked(page)) !== 'square') throw new Error('the last choice was not remembered');
        await tap('#lobby-grid label:last-child');
        await page.click('#lobby-new'); await page.click('#lobby-new');
        await wait(page, () => window.hextable?.state?.entities);
        if ((await gridOf(page)) !== 'hex') throw new Error(`grid ${await gridOf(page)} after choosing hexes`);
        await page.evaluate((m) => window.hextable.act({ type: 'chronicle', title: m }), MARK);     // saved by its first act
        await wait(page, (m) => JSON.stringify(window.hextable.state).includes(m), MARK);
        await page.reload(); await waitShown(page, '#lobby');
        if ((await picked(page)) !== 'hex') throw new Error('hexes were not remembered');
        await tap('#lobby-grid label:first-child');
        await page.click('#lobby-solo');                           // Continue: the saved game keeps its own grid
        await wait(page, () => window.hextable?.state?.entities);
        if ((await gridOf(page)) !== 'hex') throw new Error('Continue changed the saved game\'s grid');
      });
      await run.do('a solo game starts on the square stock map chosen in the lobby, and a hero walks through its door', async () => {
        await page.evaluate(() => localStorage.removeItem('hextable.solo'));
        await page.reload(); await waitShown(page, '#lobby');
        const names = await page.$$eval('#lobby-map option', (o) => o.map((x) => x.textContent));
        if (!names.some((n) => /Thornwick Undercroft \(squares\)/.test(n)) || !names.some((n) => /Copper Kettle \(tavern, hexes\)/.test(n))) throw new Error(`names: ${names}`);
        await page.selectOption('#lobby-map', 'undercroft');
        await page.click('#lobby-solo');
        await wait(page, () => window.hextable?.state?.map?.id === 'undercroft');
        if ((await gridOf(page)) !== 'square') throw new Error('the stock map is not on squares');
        const act = (a) => page.evaluate((x) => window.hextable.act(x), a);
        const at = () => page.evaluate(() => JSON.stringify(window.hextable.state.entities.fighter.pos));
        await act({ type: 'move', actor: 'fighter', to: { q: 3, r: 18, z: 0 } });
        await wait(page, () => window.hextable.state.entities.fighter.pos.r === 18);
        await act({ type: 'use', actor: 'fighter', object: 'o1', verb: 'open' });
        await wait(page, () => window.hextable.state.map.objects.find((o) => o.id === 'o1').state === 'open');
        await act({ type: 'move', actor: 'fighter', to: { q: 3, r: 15, z: 0 } });
        await wait(page, () => window.hextable.state.entities.fighter.pos.r === 15);
        if (!/"r":15/.test(await at())) throw new Error(`the hero is at ${await at()}`);
      });
      await run.do('a hosted table starts on the grid chosen', async () => {
        await page.reload(); await waitShown(page, '#lobby');
        if ((await picked(page)) !== 'square') throw new Error('square not remembered');
        await page.fill('#lobby-name', 'Dee'); await page.click('#lobby-host');
        await wait(page, () => window.hextable?.state?.entities && document.querySelector('#dm-table code')?.textContent.length === 6);
        if ((await gridOf(page)) !== 'square') throw new Error(`table grid ${await gridOf(page)}`);
      });
    } finally { await ctx.close(); }
  });
}

// ---------- Host: what are you running? (#2019) ----------
// Hosting asks what the table is for. A module chosen there goes through the same dialog and report as Add a module, and the table opens on the module's map and party: the starter valley is never
// shown (the splash stays over the table while the module is sent, and every frame the page drew with the valley as the game's state has the splash over it). The starter valley is still offered
// and still hosts as before; once a module has been hosted from this device it is the choice the screen leads with. The module is the worked example (examples/adventures/flooded-mill/).
const MILL = fileURLToPath(new URL('../../examples/adventures/flooded-mill/', import.meta.url));
async function hostModule(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const dir = mkdtempSync(join(tmpdir(), 'smoke-hostmodule-'));
    const ctx = await browser.newContext(opts);
    try {
      const file = join(dir, 'mill.hextable-adventure.zip');
      const built = await adventure(['build', MILL, '-o', file]);
      if (built.code) throw new Error(`the script could not build the example: ${built.stderr.join(' ')}`);
      const zip = { name: 'mill.hextable-adventure.zip', mimeType: 'application/zip', buffer: readFileSync(file) };
      const page = await ctx.newPage();
      run.watch(page);
      const tap = (sel) => (opts.hasTouch ? page.locator(sel).tap() : page.click(sel));
      await page.addInitScript(() => {
        window.__frames = [];
        const f = () => { const s = window.hextable?.state; if (s) window.__frames.push({ from: s.map?.from ?? null, cover: +getComputedStyle(document.getElementById('splash')).opacity }); requestAnimationFrame(f); };
        requestAnimationFrame(f);
      });
      await run.do('Host asks what you are running: a module, a saved table, the starter valley, and leads with the module on a first visit, in view', async () => {
        await open(page, url); await waitShown(page, '#lobby');
        await page.click('#start-host');
        for (const id of ['#host-module', '#lobby-open', '#lobby-host']) if (!(await shown(page, id))) throw new Error(`${id} is not on the Host panel`);
        if (!/what are you running/i.test(await text(page, '#host-what-h'))) throw new Error('the step is not named');
        if (await page.$eval('#host-module', (e) => e.classList.contains('quiet'))) throw new Error('the module is a quiet button on a first visit');
        const at = await page.evaluate(() => ['host-module', 'lobby-open', 'lobby-host'].map((i) => { const r = document.getElementById(i).getBoundingClientRect(); return { i, top: Math.round(r.top), bottom: Math.round(r.bottom), vh: innerHeight }; }));
        if (!(at[0].top < at[1].top && at[1].top < at[2].top)) throw new Error(`the module does not lead, then the saved table, then the valley: ${JSON.stringify(at)}`);
        if (at[0].bottom > at[0].vh || at[1].bottom > at[1].vh) throw new Error(`the module and the saved table are not both on the first screen: ${JSON.stringify(at)}`);
      });
      await run.do('a file that is not a module is refused with its reason, and nothing is hosted', async () => {
        const [fc] = await Promise.all([page.waitForEvent('filechooser'), tap('#host-module')]);
        await fc.setFiles({ name: 'not.zip', mimeType: 'application/zip', buffer: Buffer.from('this is not a zip file at all') });
        await waitShown(page, '#mi-problems');
        if (!(await shown(page, '#lobby'))) throw new Error('the lobby went');
        await tap('#mi-ok'); await waitShown(page, '#modimport', false);
      });
      await run.do('a module is read and reported as Add a module does, before anything is hosted; Cancel hosts nothing', async () => {
        const [fc] = await Promise.all([page.waitForEvent('filechooser'), tap('#host-module')]);
        await fc.setFiles(zip);
        await waitShown(page, '#mi-go');
        if (!/Host this module/.test(await text(page, '#mi-go'))) throw new Error(`the button says ${await text(page, '#mi-go')}`);
        if (!/Flooded Mill/.test(await text(page, '#mi-name'))) throw new Error('the module is not named');
        if (!(await shown(page, '#mi-report'))) throw new Error('no report');
        if ((await text(page, '#mi-report')).length < 40) throw new Error('the report is empty');
        if (!(await inView(page, '#mi-go'))) { await page.locator('#mi-go').scrollIntoViewIfNeeded(); if (!(await inView(page, '#mi-go'))) throw new Error('Host this module cannot be reached'); }
        await tap('#mi-cancel'); await waitShown(page, '#modimport', false);
        if (await page.evaluate(() => !!window.hextable?.state)) throw new Error('Cancel opened a table');
        if (await page.evaluate(() => sessionStorage.getItem('hextable.session'))) throw new Error('Cancel hosted a table');
      });
      await run.do('Host this module opens the table on the module\'s map and party; the valley is never shown', async () => {
        const [fc] = await Promise.all([page.waitForEvent('filechooser'), tap('#host-module')]);
        await fc.setFiles(zip);
        await waitShown(page, '#mi-go'); await tap('#mi-go');
        await wait(page, () => window.hextable?.state?.map?.from?.startsWith('flooded-mill/') && document.querySelector('#dm-table code')?.textContent.length === 6, null, 20000);
        const info = await page.evaluate(() => { const s = window.hextable.state, m = Object.values(s.campaign.modules)[0]; return { mods: Object.keys(s.campaign.modules), begun: m.begun != null, party: Object.values(s.entities).filter((e) => e.side === 'party').length }; });
        if (info.mods.join() !== 'flooded-mill' || !info.begun || info.party < 1) throw new Error(`the table is ${JSON.stringify(info)}`);
        await wait(page, () => getComputedStyle(document.getElementById('splash')).opacity === '0', null, 10000);
        const frames = await page.evaluate(() => window.__frames);
        const bare = frames.filter((f) => !String(f.from).startsWith('flooded-mill/') && f.cover < 0.95);
        if (bare.length) throw new Error(`${bare.length} frames showed the starter valley or an empty map without the cover (${JSON.stringify(bare[0])})`);
        if (await shown(page, '#lobby')) throw new Error('the lobby is still up');
      });
      await run.do('the module hosted is remembered: the next visit leads with it, and the starter valley is still there', async () => {
        await page.evaluate(() => sessionStorage.clear());
        await page.reload(); await waitShown(page, '#lobby');
        await page.click('#start-host');
        if (!/Flooded Mill/.test(await text(page, '#host-module-last'))) throw new Error('the last module is not named');
        if (await page.$eval('#host-module', (e) => e.classList.contains('quiet'))) throw new Error('the module is not the lead choice');
        if (!(await page.$eval('#lobby-host', (e) => e.classList.contains('quiet')))) throw new Error('the valley is still the lead choice');
        if (!(await shown(page, '#lobby-host'))) throw new Error('the starter valley is gone');
      });
      await run.do('the starter valley still hosts as before', async () => {
        await page.fill('#lobby-name', 'Dee'); await tap('#lobby-host');
        await wait(page, () => window.hextable?.state?.entities && !window.hextable.state.campaign?.order?.length && document.querySelector('#dm-table code')?.textContent.length === 6, null, 15000);
        if (await page.evaluate(() => String(window.hextable.state.map?.from ?? '').startsWith('flooded-mill'))) throw new Error('the valley table opened on a module');
      });
    } finally { await ctx.close(); rmSync(dir, { recursive: true, force: true }); }
  });
}

// Registered in scripts/smoke.mjs as SMOKE_ONLY=newgame.
export default async function (browser, url) {
  await solo(browser, url, 'new game at 1280x800', { viewport: { width: 1280, height: 800 } });
  await solo(browser, url, 'new game at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await table(browser, url);
  await valley(browser, url, 'valley on squares or hexes at 1280x800', { viewport: { width: 1280, height: 800 } });
  await valley(browser, url, 'valley on squares or hexes at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await hostModule(browser, url, 'host a module at 1280x800', { viewport: { width: 1280, height: 800 } });
  await hostModule(browser, url, 'host a module at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
}
