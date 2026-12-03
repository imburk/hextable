import { scenario, wait, state, waitShown, shown, open, chip, panelTab, openChar, closeMenu } from './lib.mjs';

// ---------- the rest card (#1225, N8 of the playability review) ----------
// The DM's Short Rest from the d20 menu's Rest group (and the DM tools' button) opens a card of its own over the map, at the form where each hero's Hit Point Dice are
// spent, not the DM tools' monster list a thousand pixels above it. Solo as the DM at 1280x800 and at 390x844 with touch.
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
    } finally { await ctx.close(); }
  });
}
export default async function (browser, url) {
  await check(browser, url, 'rest card at 1280x800', { viewport: { width: 1280, height: 800 } });
  await check(browser, url, 'rest card at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
}
