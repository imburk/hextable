// Pop-out windows (#626, docs/specs/popout-windows.md): the turn order in a window of its own, from its button.
import { scenario, wait, shown, waitShown, open, playSolo, openTab } from './lib.mjs';

// `caret: 'initial'`: by default Playwright hides the caret by setting a style on every input and leaves `style=""` behind (9 characters on each row's checkbox). The
// window that drew its rows again after the picture lost it and the other kept it, and the two read as different (#2279: 90 characters for ten rows).
const shot = (page, name) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png`, caret: 'initial' }) : null);
const rows = (page) => page.$eval('#tr-list', (e) => e.innerHTML);
// The rows of both windows, once the pop-out has caught up with the owner.
async function sameRows(owner, pop) {
  let a = '', b = '';
  for (let i = 0; i < 60; i++) {
    [a, b] = [await rows(owner), await rows(pop)];
    if (a.includes('data-id=') && a === b) return;
    await pop.waitForTimeout(250);
  }
  const at = [...a].findIndex((c, i) => c !== b[i]);
  throw new Error(`the rows differ at ${at} (${a.length} and ${b.length} characters); main window: ${a.slice(Math.max(0, at - 160), at + 200)} | pop-out: ${b.slice(Math.max(0, at - 160), at + 200)}`.replace(/\s+/g, ' '));
}

export default async function (browser, url) {
  await scenario('popout: the turn order in a window of its own', async (run) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      const owner = await ctx.newPage(); let pop;
      run.watch(owner, ' (main window)');

      await run.do('solo play, a fight, the Turns page', async () => {
        await open(owner, url); await playSolo(owner);
        await owner.evaluate(() => { document.querySelector('#dm-auto').checked = false; window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities.fighter.pos, radius: 30 }); });
        await wait(owner, () => window.hextable.state.encounter?.order.some((o) => o.id === 'fighter') && !window.hextable.timeline.busy(), null, 20000);
        await openTab(owner, 'turns'); await waitShown(owner, '#tr-popout');
        await shot(owner, 'popout-button');
      });

      await run.do('its button opens a window with the same rows, and none of the game', async () => {
        const [page] = await Promise.all([ctx.waitForEvent('page'), owner.click('#tr-popout')]);
        pop = page; run.watch(pop, ' (pop-out)');
        await pop.setViewportSize({ width: 420, height: 620 });
        await wait(pop, () => document.querySelector('#tr-list li[data-id]'), null, 30000);
        if (!/#popout=[0-9a-f]{32}&panel=turns$/.test(pop.url())) throw new Error(`the pop-out is at ${pop.url()}`);
        if (await pop.evaluate(() => !!window.opener || !!window.hextable || sessionStorage.length > 0)) throw new Error('the pop-out has an opener, the game or a seat');
        const loaded = await pop.evaluate(() => performance.getEntriesByType('resource').map((r) => new URL(r.name).pathname));
        const game = loaded.filter((p) => /\/(app|transport|renderer|render-three)\.js$|\/vendor\//.test(p));
        if (game.length) throw new Error(`the pop-out loaded ${game.join(', ')}`);
        await sameRows(owner, pop);
        if (!/^Round 1$/.test(await pop.$eval('#tr-title', (e) => e.textContent))) throw new Error('the pop-out does not show the fight');
        await shot(pop, 'popout-small');
      });

      await run.do('Damage in the pop-out lands, and both show it', async () => {
        const hp = await owner.evaluate(() => window.hextable.state.entities.fighter.hp);
        await pop.fill('#tr-amt', '2');
        await pop.click('#tr-list li[data-id="fighter"] button[data-do="dmg"]');
        await wait(owner, (was) => window.hextable.state.entities.fighter.hp === was - 2, hp);
        await sameRows(owner, pop);
      });

      await run.do('Skip turn in the pop-out moves the turn on', async () => {
        const turn = await owner.evaluate(() => window.hextable.state.encounter.turn);
        await pop.click('#tr-list li.now button[data-do="skip"]');
        await wait(owner, (was) => window.hextable.state.encounter.turn !== was, turn);
        await sameRows(owner, pop);
      });

      await run.do('it takes the main window\'s theme', async () => {
        await shot(pop, 'popout-dark');
        const dark = await pop.evaluate(() => document.documentElement.style.getPropertyValue('--bg'));
        await owner.evaluate(() => { const s = document.querySelector('#set-theme'); s.value = 'sunlit'; s.onchange({ target: s }); });
        await wait(pop, (was) => document.documentElement.style.getPropertyValue('--bg') !== was, dark);
        await shot(pop, 'popout-light');
      });

      await run.do('a reload of the main window wakes it', async () => {
        await owner.reload();
        await wait(pop, () => !document.querySelector('#pop-gone').hidden);
        await waitShown(owner, '#lobby', true, 20000); await playSolo(owner);
        await wait(pop, () => document.querySelector('#pop-gone').hidden, null, 20000);
      });

      await run.do('closing the main window greys it', async () => {
        await owner.close();
        await wait(pop, () => !document.querySelector('#pop-gone').hidden && document.body.classList.contains('pop-grey') && document.querySelector('#tracker').inert, null, 30000);
        await shot(pop, 'popout-gone');
      });
    } finally { await ctx.close(); }
  });

  await scenario('popout: no button on a phone', async (run) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const phone = await ctx.newPage();
      run.watch(phone, ' (phone)');
      await run.do('the Turns page of a phone has no window button', async () => {
        await open(phone, url); await playSolo(phone);
        await openTab(phone, 'turns'); await waitShown(phone, '#tracker');
        if (await shown(phone, '#tr-popout')) throw new Error('a phone is offered a pop-out window');
        await shot(phone, 'popout-phone');
      });
    } finally { await ctx.close(); }
  });
}
