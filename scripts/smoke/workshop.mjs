import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scenario, wait, shown, waitShown, open } from './lib.mjs';

// ---------- the start page's tools with no game (docs/specs/start-page.md S3, S4; #2149) ----------
// Make a map: the editor on a save of its own, which survives a reload and never touches the solo game. My characters: a Fantasy Grounds file is kept, nothing offered.
const SOLO = '{"mark":"the solo game"}';
const map = (page) => page.evaluate(() => { const m = window.hextable.state.map; return { grid: m.grid ?? 'hex', walls: m.walls.length, menu: !!document.querySelector('#menu-open')?.getClientRects().length }; });
const editing = async (page) => { await waitShown(page, '#editor', true, 15000); await waitShown(page, '#workshop-bar'); };

async function workshop(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const ctx = await browser.newContext({ ...opts, acceptDownloads: true }), tmp = mkdtempSync(join(tmpdir(), 'hextable-workshop-'));
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const file = join(tmp, 'map.json');
      await run.do('Make a map, new on squares, opens the editor with no table controls', async () => {
        await open(page, url);
        await page.evaluate((s) => localStorage.setItem('hextable.solo', s), SOLO);
        await page.click('#start-map');
        if (await shown(page, '#map-continue')) throw new Error('Continue is offered with no map made');
        await page.click('#map-new-square');
        await editing(page);
        await page.click('#ed-tools [data-tool="wall"]'); await page.click('#ed-outline');
        await wait(page, () => window.hextable.state.map.walls.length > 0);
        await page.keyboard.press('m');
        const m = await map(page);
        if (m.grid !== 'square' || m.menu || await shown(page, '#drawer')) throw new Error(`workshop: ${JSON.stringify(m)}, or M opened the menu`);
      });
      await run.do('the walls survive a reload and Continue, and the solo save is as it was', async () => {
        const walls = (await map(page)).walls;
        await page.reload(); await waitShown(page, '#lobby', true, 15000);
        if (await page.evaluate(() => localStorage.getItem('hextable.solo')) !== SOLO) throw new Error('the solo save changed');
        await page.click('#start-map'); await page.click('#map-continue');
        await editing(page);
        if ((await map(page)).walls !== walls) throw new Error('the walls are gone');
      });
      await run.do('Export map, Done goes back to the start, and the file opens again with a second tap', async () => {
        await page.click('#ed-tools [data-tool="file"]');
        await page.fill('#ed-mname', 'Smoke crypt'); await page.press('#ed-mname', 'Enter');
        await wait(page, () => window.hextable.state.map.name === 'Smoke crypt');
        const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#ed-export')]);
        if (dl.suggestedFilename() !== 'smoke-crypt.json') throw new Error(`exported as ${dl.suggestedFilename()}`);
        await dl.saveAs(file);
        const walls = JSON.parse(readFileSync(file, 'utf8')).walls.length;
        await page.click('#ed-done');
        await waitShown(page, '#lobby');
        if (await shown(page, '#workshop-bar')) throw new Error('the workshop bar is on the start page');
        if (await shown(page, '#editor') || await page.evaluate(() => document.body.classList.contains('editing'))) throw new Error('the editor is still drawn behind the start page');
        if (!/Smoke crypt.*Change map/.test(await page.textContent('#start-map-where'))) throw new Error('leaving does not say where the map can be used');
        await page.click('#start-map');
        await page.setInputFiles('#map-file', { name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('nope') });
        await wait(page, () => /not a map/.test(document.querySelector('#map-msg').textContent));
        await page.setInputFiles('#map-file', file);
        await wait(page, () => /again/i.test(document.querySelector('#map-open').textContent));
        await page.setInputFiles('#map-file', file);
        await editing(page);
        if ((await map(page)).walls !== walls) throw new Error('the opened map is another');
        await page.click('#workshop-back');
        await waitShown(page, '#lobby');
      });
      await run.do('Change map offers the map first, unchosen, and Play alone and Host a game start on it with the heroes', async () => {
        await page.click('#start-setup');
        const got = await page.evaluate(() => ({ first: document.querySelector('#lobby-map').options[0].textContent, chosen: document.querySelector('#lobby-map').value }));
        if (got.first !== 'Your map: Smoke crypt' || got.chosen !== '') throw new Error(`Change map: ${JSON.stringify(got)}`);
        await page.selectOption('#lobby-map', 'own'); await page.click('#start-setup-done');
        const playing = () => wait(page, () => { const s = window.hextable.state; return s?.map.name === 'Smoke crypt' && s.map.walls.length > 0 && Object.values(s.entities).every((e) => e.side === 'party'); });
        await page.click('#lobby-solo'); await playing();
        await page.reload(); await waitShown(page, '#lobby', true, 15000);
        await page.fill('#lobby-name', 'Dee'); await page.click('#start-host');
        await page.click('#start-setup-host'); await page.selectOption('#lobby-map', 'own'); await page.click('#start-setup-done');
        await page.click('#lobby-host'); await playing();
        await page.evaluate(() => { sessionStorage.clear(); localStorage.removeItem('hextable.session'); });
        await page.reload(); await waitShown(page, '#lobby', true, 15000);
      });
      await run.do('My characters keeps a Fantasy Grounds character with no table, and offers it to nobody', async () => {
        await page.click('#lobby-mychars'); await page.click('#mc-fg');
        await page.setInputFiles('#fgi-bring-file', fileURLToPath(new URL('../../packages/rules/test/fixtures/fgxml-cleric.xml', import.meta.url)));
        await waitShown(page, '#fgi-bring #fgi-summary');
        const words = await page.$eval('#fgi-bring', (e) => e.textContent);
        if (/offer|the DM is not sent/i.test(words)) throw new Error('the panel speaks of offering it to a DM');
        await page.click('#fgi-bring #fgi-add');
        await wait(page, () => /was imported/.test(document.querySelector('#mc-msg')?.textContent ?? ''));
        const how = await page.evaluate(() => JSON.parse(localStorage.getItem('hextable.characters')).map((f) => f.born.how));
        if (how.join() !== 'imported-fgxml') throw new Error(`kept: ${how}`);
      });
    } finally { await ctx.close(); rmSync(tmp, { recursive: true, force: true }); }
  });
}

export default async function (browser, url) {
  await workshop(browser, url, 'make a map with no game, and import a character, at 1280x800', { viewport: { width: 1280, height: 800 } });
  await workshop(browser, url, 'make a map with no game, and import a character, at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
}
