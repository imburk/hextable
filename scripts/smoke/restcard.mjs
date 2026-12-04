import { sleep, scenario, wait, state, waitShown, shown, open, chip, chipPick, openMenu, panelTab, openChar, closeMenu } from './lib.mjs';

// ---------- the rest card (#1225, N8 of the playability review) ----------
// The DM's Short Rest from the d20 menu's Rest group (and the DM tools' button) opens a card of its own over the map, at the form where each hero's Hit Point Dice are
// spent, not the DM tools' monster list a thousand pixels above it. Solo as the DM at 1280x800 and at 390x844 with touch.
const label0 = (o) => (o.hasTouch ? 'phone' : 'desk');
async function check(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      await open(page, url);
      await page.click('#lobby-solo'); await wait(page, () => window.hextable?.state?.entities);
      const hero = await state(page, (S) => Object.values(S.entities).find((e) => e.side === 'party' && e.kind === 'pc' && e.hitDie && (e.hd ?? 0) > 0)?.id);
      if (!hero) throw new Error('no hero with Hit Point Dice');
      await page.evaluate((id) => window.hextable.act({ type: 'setHp', actor: id, hp: 1 }), hero);
      await wait(page, (id) => window.hextable.state.entities[id].hp === 1, hero);
      const name = await state(page, (S, id) => S.entities[id].name, hero);
      await run.do('Short rest in the Rest group opens the card at the form, with the menu folded', async () => {
        await chip(page, name); await wait(page, () => !document.querySelector('#card').hidden);
        await panelTab(page, 'rest');
        await page.click('#ap-rest [data-row="shortRest"]');
        await waitShown(page, '#dm-short-box'); await waitShown(page, `#sr-${hero}`);
        await waitShown(page, '#drawer', false).catch(() => { throw new Error('the menu is still open behind the rest card'); });
        const g = await page.evaluate((id) => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const c = r('#dm-short-box'), i = r(`#sr-${id}`), go = r('#dm-short-go');
          return { top: c.top, bottom: c.bottom, left: c.left, right: c.right, h: innerHeight, w: innerWidth, inputIn: i.top >= c.top && i.bottom <= c.bottom, goIn: go.bottom <= c.bottom + 1 && go.top >= c.top, goH: go.height }; }, hero);
        if (g.top < 0 || g.bottom > g.h || g.left < 0 || g.right > g.w) throw new Error(`the card is off the screen: ${JSON.stringify(g)}`);
        if (!g.inputIn || g.goH < 44) throw new Error(`the form is not on the card: ${JSON.stringify(g)}`);
        if (!(await page.evaluate((id) => document.elementFromPoint(...(() => { const r = document.getElementById(`sr-${id}`).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })())?.id === `sr-${id}`, hero))) throw new Error('something covers the Hit Dice field');
      });
      await run.do('spending a die takes the rest and heals the hero; the card closes', async () => {
        await page.fill(`#sr-${hero}`, '1');
        await page.click('#dm-short-go');
        await wait(page, (id) => window.hextable.state.entities[id].hp > 1, hero, 25000);
        await waitShown(page, '#dm-short-box', false);
      });
      await run.do('the card closes by its x, and a long rest is on it', async () => {
        await closeMenu(page); await openChar(page); await panelTab(page, 'rest');
        await page.click('#ap-rest [data-row="shortRest"]'); await waitShown(page, '#dm-short-box'); await waitShown(page, '#dm-rest-card-long');
        await page.click('#dm-short-box .rest-x'); await waitShown(page, '#dm-short-box', false);
      });
      // #1255: solo, the DM as everyone opens the rest and spends the hero's dice one at a time from the chip and the Rest group; the DM closes it.
      await run.do('an open rest: the chip, the Rest group row, a die at a time with its result, the chip gives way to the menu, Close the rest', async () => {
        await page.evaluate((id) => window.hextable.act({ type: 'setHp', actor: id, hp: 1 }), hero);
        await wait(page, (id) => window.hextable.state.entities[id].hp === 1, hero);
        await page.evaluate(() => document.querySelector('#dm-short-rest').click()); await waitShown(page, '#dm-short-box');
        await page.check('#sr-open'); await page.click('#dm-short-go');
        await wait(page, () => !!window.hextable.state.restOpen, null, 25000);
        await waitShown(page, '#dm-short-box', false);
        await waitShown(page, '#rest-chip');
        const tap = (sel) => (opts.hasTouch ? page.tap(sel) : page.click(sel));
        // The chip opens the first of those with a die left (the hero spent its only one above).
        const spender = await page.evaluate(() => document.getElementById('rest-chip').dataset.who.split(' ')[0]);
        await page.evaluate((id) => window.hextable.act({ type: 'setHp', actor: id, hp: 1 }), spender);
        await wait(page, (id) => window.hextable.state.entities[id].hp === 1, spender);
        await tap('#rest-chip');
        await waitShown(page, '#drawer'); await waitShown(page, '#ap-rest [data-row="spendHitDie"]');
        if (await shown(page, '#rest-chip')) throw new Error('the chip stays over the menu');
        const label = (await page.textContent('#ap-rest [data-row="spendHitDie"]')).replace(/\s+/g, ' ').trim();
        if (!/Spend a Hit Die \(d\d+/.test(label) || !/HP 1\/\d+/.test(label)) throw new Error(`the row says ${label}`);
        const dice = await state(page, (S, id) => S.entities[id].hd, spender);
        await tap('#ap-rest [data-row="spendHitDie"]');
        await wait(page, ([id, d]) => window.hextable.state.entities[id].hd === d - 1 && window.hextable.state.entities[id].hp > 1, [spender, dice], 25000);
        await wait(page, () => /rolled \d+.*regains \d+ Hit Points/.test(document.getElementById('toast').textContent));
        // The row stays while a die is left, and says it can't when none is (the hero above had one).
        const left = await state(page, (S, id) => S.entities[id].hd, spender);
        if (left > 0 && !(await shown(page, '#ap-rest [data-row="spendHitDie"]'))) throw new Error('the row is gone after a roll with dice left');
        if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/restcard-open-${label0(opts)}.png` });
        await closeMenu(page);
        await page.evaluate(() => window.hextable.act({ type: 'closeRest' }));
        await wait(page, () => !window.hextable.state.restOpen);
        await waitShown(page, '#rest-chip', false);
        await openChar(page); await panelTab(page, 'rest');
        if (await shown(page, '#ap-rest [data-row="spendHitDie"]')) throw new Error('the row stays after the rest closes');
      });
    } finally { await ctx.close(); }
  });
}
// #1255: a hosted table. The DM opens the rest (ticked by default, a hero has a player); the player's phone gets the chip, spends dice from the Rest group, and loses both
// when the DM closes the rest. The DM's card names who may still spend.
async function table(browser, url) {
  await scenario('rest card at a table: the player spends their own Hit Point Dice', async (run) => {
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const host = await hostCtx.newPage(), phone = await phoneCtx.newPage();
      run.watch(host, ' (host)'); run.watch(phone, ' (phone)');
      let hero;
      await run.do('host a table, the phone joins and plays a hero, hurt', async () => {
        await open(host, url); await host.fill('#lobby-name', 'Smoke DM'); await host.click('#lobby-host');
        await wait(host, () => window.hextable?.state?.entities);
        await wait(host, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        const code = await host.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(phone, url); await phone.fill('#lobby-name', 'Phone Player'); await phone.fill('#lobby-code', code); await phone.click('#lobby-join');
        await wait(phone, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        await openMenu(host, 'dm'); await waitShown(host, '#dm');
        await host.click('#dm-table button:has-text("Let in")');
        await waitShown(phone, '#lobby', false);
        await wait(phone, () => window.hextable.state?.entities?.fighter);
        await closeMenu(host);
        await chipPick(phone, 'Play as', 'tap');
        await wait(host, () => Object.values(window.hextable.state.entities).some((e) => e.owner));
        hero = await host.evaluate(() => Object.values(window.hextable.state.entities).find((e) => e.owner).id);
        await host.evaluate((id) => window.hextable.act({ type: 'setHp', actor: id, hp: 1 }), hero);
        await wait(phone, (id) => window.hextable.state.entities[id]?.hp === 1, hero);
        if (await shown(phone, '#rest-chip')) throw new Error('a chip with no rest open');
      });
      await run.do('the DM opens the rest from the card, ticked by default; the player gets the chip, not the DM', async () => {
        await host.evaluate(() => document.querySelector('#dm-short-rest').click()); await waitShown(host, '#dm-short-box');
        if (!(await host.isChecked('#sr-open'))) throw new Error('"Let players spend their own Hit Point Dice" is not ticked');
        if (!(await host.isDisabled(`#sr-${hero}`))) throw new Error("the player's hero has a field for the DM");
        await host.click('#dm-short-go');
        await wait(phone, () => !!window.hextable.state.restOpen?.ids?.length, null, 25000);
        await waitShown(phone, '#rest-chip');
        if (process.env.SMOKE_SHOTS) { await sleep(400); await phone.screenshot({ path: `${process.env.SMOKE_SHOTS}/restcard-chip-phone.png` }); }
        if (await shown(host, '#rest-chip')) throw new Error('the DM at a table has the chip');
      });
      await run.do('the chip opens the Rest group; a tap spends one die and says the roll; the row stays; the chip gives way to the menu', async () => {
        await phone.tap('#rest-chip');
        await waitShown(phone, '#drawer'); await waitShown(phone, '#ap-rest [data-row="spendHitDie"]');
        if (await shown(phone, '#rest-chip')) throw new Error('the chip stays over the menu');
        const dice = await state(phone, (S, id) => S.entities[id].hd, hero);
        await phone.tap('#ap-rest [data-row="spendHitDie"]');
        await wait(phone, ([id, d]) => window.hextable.state.entities[id].hd === d - 1 && window.hextable.state.entities[id].hp > 1, [hero, dice], 25000);
        await wait(phone, () => /rolled \d+.*regains \d+ Hit Points/.test(document.getElementById('toast').textContent));
        if (!(await shown(phone, '#ap-rest [data-row="spendHitDie"]'))) throw new Error('no second die offered');
        const r = await phone.evaluate(() => { const b = document.querySelector('#ap-rest [data-row="spendHitDie"]').getBoundingClientRect(); return { w: b.width, h: b.height, vw: innerWidth }; });
        if (r.h < 44 || r.w > r.vw) throw new Error(`the row is ${JSON.stringify(r)}`);
        if (process.env.SMOKE_SHOTS) await phone.screenshot({ path: `${process.env.SMOKE_SHOTS}/restcard-table-phone.png` });
      });
      await run.do('the DM sees the player\'s dice change on the card and closes the rest; the chip and the row go', async () => {
        await host.evaluate(() => document.querySelector('#dm-short-rest').click()); await waitShown(host, '#sr-open-now');
        if (!/still able|Still able|nobody/i.test(await host.textContent('#sr-open-now'))) throw new Error('the card does not say who may spend');
        await host.click('#dm-close-rest');
        await wait(phone, () => !window.hextable.state.restOpen, null, 25000);
        await waitShown(phone, '#rest-chip', false);
        await waitShown(phone, '#ap-rest [data-row="spendHitDie"]', false);
      });
    } finally { await hostCtx.close(); await phoneCtx.close(); }
  });
}
export default async function (browser, url) {
  await check(browser, url, 'rest card at 1280x800', { viewport: { width: 1280, height: 800 } });
  await check(browser, url, 'rest card at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await table(browser, url);
}
