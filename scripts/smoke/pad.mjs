import { sleep, scenario } from './lib.mjs';

// ---------- the pad check page (#1836) ----------
// pad.html is served by the table server under its CSP and runs with a faked controller, with real keys and mouse, and with nothing at
// all: no page error in any case, and a test that gets nothing says "nothing arrived".
async function padPage(browser, url, label, opts, mode) {
  await scenario(label, async (run) => {
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      if (mode === 'fake') await page.addInitScript(() => { navigator.getGamepads = () => [{ id: 'Fake pad', index: 0, connected: true, mapping: 'standard', timestamp: 1, buttons: [{ pressed: true, touched: true, value: 1 }], axes: [0, 0] }]; });
      if (mode === 'nothing') await page.addInitScript(() => { try { Object.defineProperty(navigator, 'getGamepads', { value: undefined }); } catch (e) { /* kept */ } });
      await run.do('the page opens from the server', async () => { await page.goto(url + 'pad.html'); await sleep(400); await page.waitForSelector('#clock'); });
      await run.do(`the summary is made (${mode})`, async () => {
        if (mode !== 'nothing') { await page.click('#g-start'); await page.keyboard.press('ArrowDown'); const b = await page.locator('#box').boundingBox(); if (!opts.hasTouch) { await page.mouse.move(b.x + 5, b.y + 5); await page.mouse.down(); for (let i = 1; i < 6; i++) await page.mouse.move(b.x + 5 + i * 25, b.y + 20); await page.mouse.up(); } }
        await page.click('#b-summary'); await sleep(700);
        const t = await page.inputValue('#s-text');
        if (!/Gamepad API:/.test(t) || !/Page errors: none/.test(t)) throw new Error('summary text: ' + t.slice(0, 120));
        if (mode === 'nothing' && !/Pads seen: nothing arrived/.test(t)) throw new Error('did not say nothing arrived');
        if (mode === 'fake' && !/Pads seen: 1: Fake pad/.test(t)) throw new Error('did not see the fake pad');
        if (mode === 'plain' && !opts.hasTouch && !/Drag, wheel, press: drag yes/.test(t)) throw new Error('no drag seen');
      });
    } finally { await ctx.close(); }
  });
}
export default async function (browser, url) {
  await padPage(browser, url, 'pad page, desktop, a faked controller', { viewport: { width: 1920, height: 1080 } }, 'fake');
  await padPage(browser, url, 'pad page, desktop, keys and mouse only', { viewport: { width: 1280, height: 720 } }, 'plain');
  await padPage(browser, url, 'pad page, phone, nothing delivered', { viewport: { width: 390, height: 844 }, hasTouch: true }, 'nothing');
}
