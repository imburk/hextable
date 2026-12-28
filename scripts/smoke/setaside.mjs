import { sleep, scenario, wait, open, closeMenu, openTab, playSolo, calm, spawnNear, chipPick, waitShown, shown } from './lib.mjs';

// ---------- setting a hero aside from the screen (issue #2272; docs/specs/table-ui.md, E20) ----------
// A hosted table: a DM on a desktop and a phone player who plays Tavin, in a fight. The player takes a break from Turns (the turn chip, then one button, nowhere near End turn) and comes back; the DM sets
// Tavin aside in two taps from the row, and only the DM can bring that one back; under `breaks: 'ask'` the press is a request the DM grants. Monsters do not play themselves, so each turn waits.
// The player's own break is also said over the die (#2276); at the end the player closes the page and rejoins: the DM is asked to bring the hero in, and the player reads that only the DM can.
const shot = (page, name) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }) : null);
const DESKTOP = { viewport: { width: 1280, height: 800 } };
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const away = (page) => page.evaluate(() => window.hextable.state.entities.wizard.away ?? null);
const awayIs = (page, want) => wait(page, (w) => JSON.stringify(window.hextable.state.entities.wizard.away ?? null) === w, JSON.stringify(want));
const me = (page) => page.evaluate(() => { const e = document.getElementById('tr-me'); return !e || e.hidden ? '' : e.textContent; });
const meSays = (page, re) => wait(page, (src) => { const e = document.getElementById('tr-me'); return !!e && !e.hidden && new RegExp(src).test(e.textContent); }, re.source);
const ROW = '#tr-list li[data-id="wizard"]';
// A button is on the screen, a finger's size, and (on the phone) clear of End turn.
async function inReach(page, sel, words) {
  await page.locator(sel).scrollIntoViewIfNeeded();
  const r = await page.evaluate((s) => { const b = document.querySelector(s).getBoundingClientRect(), t = document.getElementById('turn-end'), e = t.hidden ? null : t.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, h: b.height, w: innerWidth, vh: innerHeight, end: e && Math.max(0, Math.max(e.left - b.right, b.left - e.right), Math.max(e.top - b.bottom, b.top - e.bottom)) }; }, sel);
  if (r.l < 0 || r.r > r.w + 1 || r.t < 0 || r.b > r.vh + 1 || r.h < 44) throw new Error(`${words}: ${JSON.stringify(r)}`);
  if (r.end !== null && r.end < 40) throw new Error(`${words} is ${r.end} px from End turn`);
}

export default async function setaside(browser, url) {
  await scenario('setting a hero aside at a hosted table: a DM on a desktop, a player on a phone', async (run) => {
    const hostCtx = await browser.newContext(DESKTOP), phoneCtx = await browser.newContext(PHONE);
    try {
      const host = await hostCtx.newPage();
      let phone = await phoneCtx.newPage();
      run.watch(host, ' (DM)'); run.watch(phone, ' (phone)');
      await run.do('the DM hosts, the phone joins and plays Tavin, a fight starts', async () => {
        await open(host, `${url}?link=fast`);
        await host.fill('#lobby-name', 'Smoke DM'); await host.click('#lobby-host');
        await wait(host, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        const code = await host.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(phone, `${url}?link=fast`);
        await phone.fill('#lobby-name', 'Smoke Player'); await phone.fill('#lobby-code', code); await phone.click('#lobby-join');
        await wait(phone, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        await openTab(host, 'dm'); await host.click('#dm-table button:has-text("Let in")');
        await waitShown(phone, '#lobby', false);
        await wait(phone, () => window.hextable.state?.entities?.wizard);
        await closeMenu(host).catch(() => {});
        await chipPick(phone, 'Play as Tavin', 'tap');
        await wait(host, () => !!window.hextable.state.entities.wizard.owner);
        await host.evaluate(() => { const c = document.getElementById('dm-auto'); c.checked = false; c.dispatchEvent(new Event('change')); window.hextable.act({ type: 'setting', key: 'autoEngage', value: false }); window.hextable.act({ type: 'setting', key: 'diceThrow', value: 'auto' }); });
        await calm(host);
        await spawnNear(host, 'zombie', { near: 'wizard', min: 3, radius: 8, name: 'Smoke Zombie' });
        await host.evaluate(() => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities.wizard.pos }));
        await wait(phone, () => !!window.hextable.state.encounter);
        await calm(host); await calm(phone); await closeMenu(phone).catch(() => {});
      });
      await run.do('the player: the turn chip, then "I need a break": aside at once', async () => {
        await phone.tap('#turn-chip');
        await meSays(phone, /Sets Tavin aside at once/);
        await inReach(phone, '#tr-me button[data-do="away"]', '"I need a break"');
        await shot(phone, 'setaside-phone-break');
        await phone.tap('#tr-me button[data-do="away"]');
        await awayIs(host, { how: 'dodge', by: 'player' });
        await meSays(phone, /Tavin: Set aside/);
        await shot(phone, 'setaside-phone-aside');
        await closeMenu(phone);
        await wait(phone, () => /Tavin is set aside \u00b7 I\u2019m back/.test(document.querySelector('#wait-note:not([hidden])')?.textContent ?? ''));
        await inReach(phone, '#wait-note', '"I\'m back" over the die');
        await shot(phone, 'setaside-phone-note');
        await phone.tap('#wait-note');
        await awayIs(host, null);
        await phone.tap('#turn-chip');
        await phone.tap('#tr-me button[data-do="away"]');
        await awayIs(host, { how: 'dodge', by: 'player' });
      });
      await run.do('the player: "I\'m back"', async () => {
        await calm(phone);
        await inReach(phone, '#tr-me button[data-do="back"]', '"I\'m back"');
        await phone.tap('#tr-me button[data-do="back"]');
        await awayIs(host, null);
        await meSays(phone, /Sets Tavin aside at once/);
      });
      await run.do('the DM: "Set aside" on Tavin\'s row, then "Turns held": two taps', async () => {
        await openTab(host, 'turns'); await calm(host);
        await host.click(`${ROW} button[data-do="away"]`);
        await waitShown(host, `${ROW} .tr-away`);
        await shot(host, 'setaside-dm-ways');
        await host.click(`${ROW} button[data-how="hold"]`);
        await awayIs(host, { how: 'hold', by: 'dm' });
        await wait(host, (s) => /Set aside: its turn is held/.test(document.querySelector(s).textContent), ROW);
        await shot(host, 'setaside-dm-held');
        await meSays(phone, /only the DM can bring them back/);
        if (await shown(phone, '#tr-me button')) throw new Error(`the player has a button for the DM's setting aside: ${await me(phone)}`);
      });
      await run.do('the DM: "Back"', async () => {
        await calm(host);
        await host.click(`${ROW} button[data-do="back"]`);
        await awayIs(host, null);
        await waitShown(host, `${ROW} button[data-do="away"]`);
      });
      await run.do('under `breaks: ask` the press is a request; the DM grants it from the row', async () => {
        await host.evaluate(() => window.hextable.act({ type: 'setting', key: 'breaks', value: 'ask' }));
        await meSays(phone, /Asks the DM to set Tavin aside/);
        await calm(phone);
        await phone.tap('#tr-me button[data-do="away"]');
        await awayIs(host, { asked: true, by: 'player' });
        await meSays(phone, /You asked the DM/);
        await wait(host, (s) => /Asked to step away/.test(document.querySelector(s).textContent), ROW);
        await shot(phone, 'setaside-phone-asked');
        await shot(host, 'setaside-dm-asked');
        await calm(host);
        await host.click(`${ROW} button[data-do="away"]`);
        await host.click(`${ROW} button[data-how="dodge"]`);
        await wait(host, () => window.hextable.state.entities.wizard.away?.how === 'dodge');
        if ((await away(host)).by !== 'player') throw new Error('a granted break is not the player\'s');
        await meSays(phone, /Tavin: Set aside/);
      });
      await run.do('the DM chooses both rules under Table rules: the row offers that way first, and the player\'s line says what a press does', async () => {
        await calm(host);
        await host.click(`${ROW} button[data-do="back"]`);
        await awayIs(host, null);
        await openTab(host, 'dm');
        await host.selectOption('#dm-away', 'standIn');
        await wait(host, () => window.hextable.state.settings.away === 'standIn');
        await host.selectOption('#dm-breaks', 'off');
        await wait(phone, () => window.hextable.state.settings.breaks === 'off');
        await wait(phone, () => !document.querySelector('#tr-me button'));
        await host.selectOption('#dm-breaks', 'on');
        await meSays(phone, /Sets Tavin aside at once/);
        await host.locator('#dm-away').scrollIntoViewIfNeeded();
        await shot(host, 'setaside-dm-rules');
        await openTab(host, 'turns'); await calm(host);
        await host.click(`${ROW} button[data-do="away"]`);
        const first = await host.textContent(`${ROW} .tr-away button`);
        if (first !== 'Played by the engine (table rule)') throw new Error(`"Set aside" offers "${first}" first`);
        await host.click(`${ROW} button[data-do="awayno"]`);
        await openTab(host, 'dm');
        await host.selectOption('#dm-away', 'dodge');
        await wait(host, () => window.hextable.state.settings.away === 'dodge');
        await openTab(host, 'turns'); await calm(host);
      });
      await run.do('the phone is gone in the fight: the DM is asked, nothing is done until the button is pressed, and the rows are in reach on a narrow screen', async () => {
        await calm(host);
        await closeMenu(host);
        await phone.close();
        await waitShown(host, '#aside-card', true, 15000);
        const words = await host.textContent('#aside-text');
        if (words !== 'Tavin\u2019s connection is lost: step them aside?') throw new Error(`the card says "${words}"`);
        await sleep(2500);
        if (await away(host)) throw new Error('Tavin was set aside without a press');
        await shot(host, 'setaside-dm-lost');
        await host.setViewportSize({ width: 390, height: 844 });
        await inReach(host, '#aside-yes', 'the card\'s "Set aside"');
        await inReach(host, '#aside-no', 'the card\'s "Not now"');
        await shot(host, 'setaside-dm-lost-narrow');
        await openTab(host, 'turns');
        await wait(host, (s) => /connection is lost/.test(document.querySelector(s).textContent), ROW);
        await inReach(host, `${ROW} button[data-do="away"]`, 'the row\'s "Set aside" without Edit');
        await shot(host, 'setaside-dm-narrow-turns');
        await closeMenu(host);
        await host.click('#aside-yes');
        await awayIs(host, { how: 'dodge', by: 'dm' });
        await waitShown(host, '#aside-card', false);
      });
      await run.do('the player rejoins: the DM is asked "Smoke Player is back", the player reads who can bring Tavin back, and "Back" does', async () => {
        await host.setViewportSize(DESKTOP.viewport);
        phone = await phoneCtx.newPage(); run.watch(phone, ' (phone, back)');
        await open(phone, `${url}?link=fast`);
        await phone.click('#lobby-rejoin');
        await wait(phone, () => !!window.hextable.state?.encounter);
        await waitShown(host, '#aside-card', true, 15000);
        await wait(host, () => document.getElementById('aside-text').textContent === 'Smoke Player is back: bring Tavin in?' && document.getElementById('aside-yes').textContent === 'Back');
        await wait(phone, () => document.querySelector('#wait-note:not([hidden])')?.textContent === 'Tavin is set aside \u00b7 only the DM can bring them back');
        if (!(await phone.isDisabled('#wait-note'))) throw new Error('the player can tap the DM\'s setting aside');
        await sleep(1500);
        if (!(await away(host))) throw new Error('Tavin was brought back without a press');
        await shot(host, 'setaside-dm-back');
        await shot(phone, 'setaside-phone-back');
        await host.click('#aside-yes');
        await awayIs(host, null);
        await waitShown(host, '#aside-card', false);
        await wait(phone, () => !/set aside/.test(document.querySelector('#wait-note:not([hidden])')?.textContent ?? ''));
      });
    } finally { await hostCtx.close(); await phoneCtx.close(); }
  });

  await scenario('the stepping-away rules chosen on a phone by touch (#2275)', async (run) => {
    const ctx = await browser.newContext(PHONE);
    try {
      const page = await ctx.newPage(); run.watch(page);
      await run.do('the two choices are a finger\'s size under Table rules, with the engine\'s line under each, and the row follows', async () => {
        await open(page, url);
        await playSolo(page);
        await openTab(page, 'dm');
        for (const [sel, value] of [['#dm-away', 'endKeep'], ['#dm-breaks', 'ask']]) {
          await page.selectOption(sel, value);
          await wait(page, (s) => window.hextable.state.settings[s.slice(4)] !== undefined, sel);
          await inReach(page, sel, sel);
          if (!(await page.textContent(`${sel}-text`)).trim()) throw new Error(`no line under ${sel}`);
        }
        await shot(page, 'setaside-phone-rules');
        await closeMenu(page);
        await spawnNear(page, 'zombie', { near: 'wizard', min: 3, radius: 8, name: 'Smoke Zombie' });
        await page.evaluate(() => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities.wizard.pos }));
        await wait(page, () => !!window.hextable.state.encounter);
        await calm(page);
        await openTab(page, 'turns');
        await inReach(page, `${ROW} button[data-do="away"]`, 'the row\'s "Set aside"');
        await page.tap(`${ROW} button[data-do="away"]`);
        const first = await page.textContent(`${ROW} .tr-away button`);
        if (first !== 'Goes last from now on (table rule)') throw new Error(`"Set aside" offers "${first}" first`);
        await shot(page, 'setaside-phone-ways');
      });
    } finally { await ctx.close(); }
  });
}
