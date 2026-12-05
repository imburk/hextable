import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sleep, scenario, wait, waitShown, open, openTab } from './lib.mjs';
import { readModuleZip, writeModuleZip } from '../../packages/client/modulezip.js';
import { run as adventure } from '../adventure.mjs';

// ---------- adventure modules, solo (docs/specs/adventure-module.md, Decision 7 and build row A4) ----------
// At 1280x800 and at 390x844 with touch: the worked example (examples/adventures/flooded-mill/, built into a zip here by scripts/adventure.mjs) is read from a file in the lobby and
// started solo; the gate scene is open and the rats are on the map for the DM; a second module is added from the DM's tools and begun (the party goes to its map);
// the module's picture is in the device's files; a reload continues the game and still has the module to stage from. No page error.

const EXAMPLE = fileURLToPath(new URL('../../examples/adventures/flooded-mill/', import.meta.url));
const text = (page, sel) => page.$eval(sel, (e) => e.textContent.trim());

// The module as a zip: the example folder built by the script; the second module is the same one under another id and title (written again with writeModuleZip).
async function zipOf(id, title) {
  const dir = mkdtempSync(join(tmpdir(), 'smoke-adventure-'));
  try {
    const file = join(dir, 'mill.zip');
    const r = await adventure(['build', EXAMPLE, '-o', file]);
    if (r.code) throw new Error(`the script could not build the example: ${r.stderr.join(' ')}`);
    let bytes = new Uint8Array(readFileSync(file));
    if (id !== 'flooded-mill') {
      const read = await readModuleZip(bytes);
      if (!read.ok) throw new Error(`the built example does not read: ${read.problems?.join(' ')}`);
      read.manifest.module.id = id; read.manifest.module.title = title;
      bytes = await writeModuleZip({ manifest: read.manifest, data: read.data, pictures: read.pictures });
    }
    return { name: `${id}.zip`, mimeType: 'application/zip', buffer: Buffer.from(bytes) };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

async function pass(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, tag = touch ? 'phone' : 'wide';
    const dir = process.env.SMOKE_SHOTS; if (dir) mkdirSync(dir, { recursive: true });
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const shot = (n) => (dir ? page.screenshot({ path: `${dir}/adventure-${n}-${tag}.png` }).catch(() => {}) : null);
      const tap = (sel) => (touch ? page.tap(sel) : page.click(sel));
      const mill = await zipOf('flooded-mill', 'The Flooded Mill'), chapel = await zipOf('drowned-chapel', 'The Drowned Chapel');
      const S = (fn, arg) => page.evaluate(`(${fn})(window.hextable.state, ${JSON.stringify(arg ?? null)})`);
      const noSideways = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

      await run.do('the lobby offers Start from a module; a file that is not a module is refused and nothing starts', async () => {
        await open(page, url);
        await waitShown(page, '#lobby-module');
        const [fc] = await Promise.all([page.waitForEvent('filechooser'), tap('#lobby-module')]);
        await fc.setFiles({ name: 'not.zip', mimeType: 'application/zip', buffer: Buffer.from('this is not a zip file at all') });
        await waitShown(page, '#ms-problems');
        if (!(await page.$$eval('#ms-problems li', (l) => l.length))) throw new Error('no reason shown');
        await shot('1-refused');
        await tap('#ms-close'); await waitShown(page, '#modstart', false);
        if (await page.evaluate(() => !!window.hextable?.state)) throw new Error('a game started');
      });

      await run.do('the example is read and shown; Start the game plays it solo with the gate scene open', async () => {
        const [fc] = await Promise.all([page.waitForEvent('filechooser'), tap('#lobby-module')]);
        await fc.setFiles(mill);
        await waitShown(page, '#ms-name');
        if (!/The Flooded Mill/.test(await text(page, '#ms-name'))) throw new Error(`name ${await text(page, '#ms-name')}`);
        if (!(await noSideways())) throw new Error('the panel scrolls sideways');
        await shot('2-read');
        await tap('#ms-go');
        await wait(page, () => window.hextable?.state?.campaign?.modules?.['flooded-mill'], null, 15000);
        const r = await S((st) => ({ scene: st.scene?.from, map: st.map.from, pcs: Object.values(st.entities).filter((e) => e.kind === 'pc').length, alias: Object.keys(st.campaign.modules) }));
        if (r.scene !== 'flooded-mill/gate' || r.map !== 'flooded-mill/mill' || r.pcs !== 4) throw new Error(JSON.stringify(r));
        await shot('3-started');
      });

        await run.do('the DM finds the rats on the map, hidden; the module\'s picture is a file of this device', async () => {
        const rats = await S((st) => Object.values(st.entities).filter((e) => e.enc === 'flooded-mill/cellar-rats' && e.hidden).length);
        if (rats !== 6) throw new Error(`${rats} rats`);
        const ok = await page.evaluate(async () => {
          try {
            const { assets } = await window.hextable.assets.list({ room: 'module' });
            return assets.length > 0 && (await window.hextable.assets.url(assets[0].id)).startsWith('blob:');
          } catch { return false; }
        });
        if (!ok) throw new Error('the module\'s picture is not in the files');
      });

      await run.do('a second module is added from the DM tools without touching the party, and begun', async () => {
        await openTab(page, 'dm'); await waitShown(page, '#tab-dm');
        const before = await S((st) => JSON.stringify([Object.keys(st.entities).sort(), st.map.from]));
        const [fc] = await Promise.all([page.waitForEvent('filechooser'), tap('#dm-add-module')]);
        await fc.setFiles(chapel);
        await waitShown(page, '#ms-name');
        await shot('4-add');
        await tap('#ms-go');
        await wait(page, () => window.hextable.state.campaign.modules['drowned-chapel'], null, 15000);
        const after = await S((st) => JSON.stringify([Object.keys(st.entities).sort(), st.map.from]));
        if (before !== after) throw new Error('adding changed the game in play');
        await wait(page, () => document.getElementById('modstart').hidden);
        await page.evaluate(() => window.hextable.act({ type: 'stage', begin: 'drowned-chapel' }));
        await wait(page, () => window.hextable.state.map.from === 'drowned-chapel/mill', null, 10000);
        const party = await S((st) => Object.values(st.entities).filter((e) => e.kind === 'pc').length);
        if (party !== 4) throw new Error(`${party} heroes`);
      });

      await run.do('a client cannot send the table\'s own campaign action: it is refused and the campaign is as it was', async () => {
        const before = await S((st) => JSON.stringify(st.campaign));
        await page.evaluate(() => { document.getElementById('toast').textContent = ''; window.hextable.act({ type: 'campaign', add: { alias: 'sneaky', id: 'sneaky', version: 1, hash: 'sha256:' + 'a'.repeat(64), title: 'Sneaky', by: 'x', licence: { name: 'CC-BY-4.0', attribution: 'x' } } }); });
        await wait(page, () => /Add a module/.test(document.getElementById('toast').textContent), null, 5000);
        if ((await S((st) => JSON.stringify(st.campaign))) !== before) throw new Error('the campaign changed');
      });

      await run.do('a reload goes on with the game, and the first module is still there to stage from', async () => {
        await page.reload(); await waitShown(page, '#lobby');
        await tap('#lobby-solo');
        await wait(page, () => window.hextable?.state?.campaign?.order?.length === 2, null, 15000);
        // The party goes back to the first module's map (its data is read from the device's store), and its other encounter is staged there.
        await page.evaluate(() => window.hextable.act({ type: 'stage', begin: 'flooded-mill' }));
        await wait(page, () => window.hextable.state.map.from === 'flooded-mill/mill' || /\S/.test(document.getElementById('toast').textContent), null, 10000);
        if ((await S((st) => st.map.from)) !== 'flooded-mill/mill') throw new Error(`Begin was refused: ${await text(page, '#toast')}`);
        await page.evaluate(() => window.hextable.act({ type: 'stage', encounter: 'flooded-mill/loft-goblins' }));
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.enc === 'flooded-mill/loft-goblins'), null, 10000);
        await shot('5-reloaded');
      });
      await sleep(100);
    } finally { await ctx.close(); }
  });
}

export default async function (browser, url) {
  await pass(browser, url, 'adventure: wide', { viewport: { width: 1280, height: 800 } });
  await pass(browser, url, 'adventure: phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
}
