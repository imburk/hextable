import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { sleep, scenario, wait, waitShown, open, openTab, openMenu, closeMenu, calm, shown } from './lib.mjs';
import { readModuleZip, writeModuleZip } from '../../packages/client/modulezip.js';
import { run as adventure } from '../adventure.mjs';

// ---------- adventure modules, solo and at a table (docs/specs/adventure-module.md, Decisions 6 and 7, build rows A4 and A5) ----------
// At 1280x800 and at 390x844 with touch: the worked example (examples/adventures/flooded-mill/, built into a zip here by scripts/adventure.mjs) is read from a file in the lobby and
// started solo; the gate scene is open and the rats are on the map for the DM; a second module is added from the DM's tools and begun (the party goes to its map);
// the module's picture is in the device's files; a reload continues the game and still has the module to stage from. No page error.
// A5, the import dialog (adventureimport.js), at both sizes: the summary and the report are shown BEFORE any change; Cancel changes nothing (no module, no picture, no game); a refused file
// shows why; every row and button of the dialog is reachable (scrolled to, not covered); a lean copy's picture is asked for and matched by its fingerprint; a copy already in the game
// cannot be added; the same module id with another text asks for an alias and adds it beside; the DM at a table adds a module through the same dialog and the zip goes to the table.
// A6, the DM's module panel (adventurepanel.js, Decision 8), at a table with a DM and two players, at both sizes: the DM adds the example, begins it from the panel, reads the cellar note aloud,
// stages the goblins, opens the gate scene with Oswin, edits his roleplay note (and the edit shows, with Undo my edit), shows the ledger to one player, then goes on to a second module by the
// panel's link; the other player's screen never shows the ledger, and no player is ever sent a word of what the module only prepared. Every button of the panel is a thumb high and the panel does not scroll sideways.

const EXAMPLE = fileURLToPath(new URL('../../examples/adventures/flooded-mill/', import.meta.url));
const text = (page, sel) => page.$eval(sel, (e) => e.textContent.trim());

// The module as a zip: the example folder built by the script; the second module is the same one under another id and title (written again with writeModuleZip).
async function zipOf(id, title, { lean = false, settings = null, version = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'smoke-adventure-'));
  try {
    const file = join(dir, 'mill.zip');
    const r = await adventure(['build', EXAMPLE, '-o', file]);
    if (r.code) throw new Error(`the script could not build the example: ${r.stderr.join(' ')}`);
    let bytes = new Uint8Array(readFileSync(file));
    const read = await readModuleZip(bytes);
    if (!read.ok) throw new Error(`the built example does not read: ${read.problems?.join(' ')}`);
    if (id !== 'flooded-mill' || title !== 'The Flooded Mill' || lean || settings || version) {
      read.manifest.module.id = id; read.manifest.module.title = title;
      if (version) read.manifest.module.version = version;
      if (settings) {           // the data file changes, so the manifest's line for it must say its new bytes and fingerprint
        read.data.settings = settings;
        const raw = Buffer.from(`${JSON.stringify(read.data, null, 2)}\n`, 'utf8');
        read.manifest.data = { file: 'adventure.json', bytes: raw.length, sha256: createHash('sha256').update(raw).digest('hex') };
      }
      bytes = await writeModuleZip({ manifest: read.manifest, data: read.data, pictures: lean ? {} : read.pictures });
    }
    return { name: `${id}.zip`, mimeType: 'application/zip', buffer: Buffer.from(bytes), picture: Buffer.from(Object.values(read.pictures)[0]) };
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
      const retold = await zipOf('flooded-mill', 'The Flooded Mill, retold'), second = await zipOf('flooded-mill', 'The Flooded Mill', { version: 2 }), lean = await zipOf('lean-chapel', 'The Lean Chapel', { lean: true });
      const S = (fn, arg) => page.evaluate(`(${fn})(window.hextable.state, ${JSON.stringify(arg ?? null)})`);
      const noSideways = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

      // Every row and button of the dialog is on screen when scrolled to and is not covered by anything (the sticky foot included): a thumb can reach it.
      const reachable = async (what, pg = page) => {
        const bad = await pg.evaluate(() => {
          const panel = document.getElementById('modimport'), out = [];
          if (panel.scrollWidth > panel.clientWidth + 1) out.push('the panel scrolls sideways');
          for (const e of panel.querySelectorAll('li, button, input, h3, h4, legend, label, p.note')) {
            if (e.closest('[hidden]') || e.matches('input[type="file"]')) continue;
            e.scrollIntoView({ block: 'center' });
            const r = e.getBoundingClientRect();
            if (!r.width || !r.height) continue;
            const x = r.left + Math.min(r.width / 2, 24), y = r.top + Math.min(r.height / 2, 24), top = document.elementFromPoint(x, y);
            if (x < 0 || x > innerWidth || y < 0 || y > innerHeight || !top || !(e === top || e.contains(top) || top.contains(e))) out.push(`${e.tagName}#${e.id || ''} "${e.textContent.trim().slice(0, 30)}" at ${Math.round(x)},${Math.round(y)}`);
            if (e.matches('button') && r.height < 44) out.push(`button ${e.id} is ${Math.round(r.height)} px high`);
          }
          return out;
        });
        if (bad.length) throw new Error(`${what}: not reachable: ${bad.slice(0, 4).join('; ')}`);
      };
      const stored = () => page.evaluate(async () => {
        const count = (name, store) => new Promise((res) => { const rq = indexedDB.open(name); rq.onupgradeneeded = () => rq.result.createObjectStore(store, { keyPath: store === 'files' ? 'id' : undefined }); rq.onsuccess = () => { const d = rq.result; if (!d.objectStoreNames.contains(store)) { d.close(); return res(0); } const c = d.transaction(store).objectStore(store).count(); c.onsuccess = () => { d.close(); res(c.result); }; }; rq.onerror = () => res(-1); });
        return { modules: await count('hextable-modules', 'modules'), files: await count('hextable-assets', 'files') };
      });
      // The dialog's last screen after the one button: waited for long enough for a table to unpack and keep a module, and when it does not come, what the dialog said instead.
      const finished = (pg) => waitShown(pg, '#mi-done', true, 20000).catch(async (err) => { throw new Error(`${err.message.slice(0, 80)} ... the dialog says: ${await pg.evaluate(() => document.getElementById('modimport')?.innerText.replace(/\s+/g, ' ').slice(0, 400))}`); });
      const picked = async (sel, file, pg = page) => { const [fc] = await Promise.all([pg.waitForEvent('filechooser'), touch ? pg.tap(sel) : pg.click(sel)]); await fc.setFiles(file); };

      await run.do('the lobby offers Start from a module; a file that is not a module is refused with its reason and nothing starts', async () => {
        await open(page, url);
        await waitShown(page, '#lobby-module');
        await picked('#lobby-module', { name: 'not.zip', mimeType: 'application/zip', buffer: Buffer.from('this is not a zip file at all') });
        await waitShown(page, '#mi-problems', true, 20000);
        if (!(await page.$$eval('#mi-problems li', (l) => l.length))) throw new Error('no reason shown');
        if (!/Nothing was changed/.test(await text(page, '#mi-nothing'))) throw new Error('it does not say nothing changed');
        await reachable('the refusal');
        await shot('1-refused');
        await tap('#mi-close'); await waitShown(page, '#modimport', false);
        if (await page.evaluate(() => !!window.hextable?.state)) throw new Error('a game started');
      });

      await run.do('the example is read and its summary and report are shown before any change; Cancel keeps nothing: no game, no module, no picture', async () => {
        const before = await stored();
        await picked('#lobby-module', mill);
        await waitShown(page, '#mi-name', true, 20000);
        if (!/The Flooded Mill/.test(await text(page, '#mi-name'))) throw new Error(`name ${await text(page, '#mi-name')}`);
        if (!/1 map \(hexes\)/.test(await text(page, '#mi-counts'))) throw new Error(`counts ${await text(page, '#mi-counts')}`);
        if (!/CC-BY-4\.0/.test(await text(page, '#mi-licence'))) throw new Error('no licence line');
        if (!(await page.$$eval('#mi-report li.mi-ok', (l) => l.length))) throw new Error('the report has no fine line');
        if (!(await page.$$eval('#mi-who input[name="mi-who"]', (l) => l.length))) throw new Error('no choice of who plays');
        if (!(await noSideways())) throw new Error('the page scrolls sideways');
        await reachable('the example, from the lobby');
        await shot('2-read');
        await tap('#mi-cancel'); await waitShown(page, '#modimport', false);
        const after = await stored();
        if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error(`Cancel kept something: ${JSON.stringify(before)} then ${JSON.stringify(after)}`);
        if (await page.evaluate(() => !!window.hextable?.state)) throw new Error('a game started');
      });

      await run.do('Start this module plays it solo with the gate scene open', async () => {
        await picked('#lobby-module', mill);
        await waitShown(page, '#mi-go', true, 20000);
        await tap('#mi-go');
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

      await run.do('a second module is shown first (Cancel leaves the game as it was), then added from the DM tools without touching the party, and begun', async () => {
        await openTab(page, 'dm'); await waitShown(page, '#tab-dm');
        const before = await S((st) => JSON.stringify([Object.keys(st.entities).sort(), st.map.from, st.campaign]));
        const files = (await stored()).files;
        await picked('#dm-add-module', chapel);
        await waitShown(page, '#mi-name', true, 20000);
        if (!/Drowned Chapel/.test(await text(page, '#mi-name'))) throw new Error('wrong module shown');
        if (!(await page.$$eval('#mi-report li.mi-info', (l) => l.some((x) => /cannot be undone/.test(x.textContent))))) throw new Error('the report does not say adding cannot be undone');
        if (await page.$('#mi-who')) throw new Error('a game in play is asked who plays');
        await reachable('the chapel, from the DM tools');
        await shot('4-add');
        await tap('#mi-cancel'); await waitShown(page, '#modimport', false);
        if ((await S((st) => JSON.stringify([Object.keys(st.entities).sort(), st.map.from, st.campaign]))) !== before || (await stored()).files !== files) throw new Error('Cancel changed the game');
        await openTab(page, 'dm'); await waitShown(page, '#tab-dm');
        await picked('#dm-add-module', chapel);
        await waitShown(page, '#mi-go', true, 20000);
        await tap('#mi-go');
        await waitShown(page, '#mi-done');
        await wait(page, () => window.hextable.state.campaign.modules['drowned-chapel'], null, 15000);
        const after = await S((st) => JSON.stringify([Object.keys(st.entities).sort(), st.map.from]));
        if (JSON.parse(before)[0].join() !== JSON.parse(after)[0].join() || JSON.parse(before)[1] !== JSON.parse(after)[1]) throw new Error('adding changed the game in play');
        await tap('#mi-done'); await waitShown(page, '#modimport', false);
        await page.evaluate(() => window.hextable.act({ type: 'stage', begin: 'drowned-chapel' }));
        await wait(page, () => window.hextable.state.map.from === 'drowned-chapel/mill', null, 10000);
        const party = await S((st) => Object.values(st.entities).filter((e) => e.kind === 'pc').length);
        if (party !== 4) throw new Error(`${party} heroes`);
      });

      await run.do('a copy already in the game cannot be added: the report says so and the button is off', async () => {
        await openTab(page, 'dm'); await waitShown(page, '#tab-dm');
        await picked('#dm-add-module', mill);
        await waitShown(page, '#mi-name', true, 20000);
        if (!(await page.$$eval('#mi-report li.mi-bad', (l) => l.some((x) => /already in this campaign/.test(x.textContent))))) throw new Error('no such line');
        if (!(await page.$eval('#mi-go', (b) => b.disabled))) throw new Error('the button is on');
        await reachable('the copy already here');
        await tap('#mi-cancel'); await waitShown(page, '#modimport', false);
      });

      await run.do('the same module id with another text asks for an alias, and is added beside the first under the one the DM confirms', async () => {
        await openTab(page, 'dm'); await waitShown(page, '#tab-dm');
        await picked('#dm-add-module', retold);
        await waitShown(page, '#mi-clash', true, 20000);
        if ((await page.inputValue('#mi-alias')) !== 'flooded-mill-2') throw new Error(`proposed ${await page.inputValue('#mi-alias')}`);
        await page.fill('#mi-alias', 'Not An Alias');
        await wait(page, () => document.getElementById('mi-go').disabled);
        if (!/lower-case/.test(await text(page, '#mi-alias-why'))) throw new Error('no reason for a bad alias');
        await reachable('the alias choice');
        await shot('6-alias');
        await page.fill('#mi-alias', 'retold-mill');
        await wait(page, () => !document.getElementById('mi-go').disabled);
        await tap('#mi-go');
        await waitShown(page, '#mi-done');
        const r = await S((st) => Object.entries(st.campaign.modules).map(([k, m]) => `${k}:${m.id}`).sort().join());
        if (r !== 'drowned-chapel:drowned-chapel,flooded-mill:flooded-mill,retold-mill:flooded-mill') throw new Error(r);
        await tap('#mi-done'); await waitShown(page, '#modimport', false);
      });

      await run.do('a higher edition of a module the game has is offered as its replacement, and takes its place', async () => {
        await openTab(page, 'dm'); await waitShown(page, '#tab-dm');
        await picked('#dm-add-module', second);
        await waitShown(page, '#mi-clash', true, 20000);
        if (!(await page.isChecked('#mi-clash-edition'))) throw new Error('the edition is not the default choice');
        if (!/Replace edition 1 with edition 2/.test(await text(page, '#mi-go'))) throw new Error(await text(page, '#mi-go'));
        await reachable('the edition choice');
        await tap('#mi-go'); await waitShown(page, '#mi-done');
        const r = await S((st) => `${st.campaign.modules['flooded-mill'].version}:${Object.keys(st.campaign.modules).length}`);
        if (r !== '2:3') throw new Error(r);
        await tap('#mi-done'); await waitShown(page, '#modimport', false);
      });

      await run.do('a lean copy whose picture the device already holds is matched by its fingerprint: nothing is asked and nothing is left out', async () => {
        const before = (await stored()).files;
        await openTab(page, 'dm'); await waitShown(page, '#tab-dm');
        await picked('#dm-add-module', lean);
        await waitShown(page, '#mi-pictures', true, 20000);
        if (!/already on this device/.test(await text(page, '#mi-pictures'))) throw new Error(await text(page, '#mi-pictures'));
        if (await page.$('#mi-pics-missing')) throw new Error('it asks for a picture the device holds');
        await tap('#mi-go'); await waitShown(page, '#mi-done');
        if (/Left without/.test(await text(page, '#modimport'))) throw new Error('a picture was left out');
        if ((await stored()).files !== before) throw new Error('the picture was written again');
        await tap('#mi-done'); await waitShown(page, '#modimport', false);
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
        await wait(page, () => window.hextable?.state?.campaign?.order?.length >= 2, null, 15000);
        // The party goes back to the first module's map (its data is read from the device's store), and its other encounter is staged there.
        await page.evaluate(() => window.hextable.act({ type: 'stage', begin: 'flooded-mill' }));
        await wait(page, () => window.hextable.state.map.from === 'flooded-mill/mill' || /\S/.test(document.getElementById('toast').textContent), null, 10000);
        if ((await S((st) => st.map.from)) !== 'flooded-mill/mill') throw new Error(`Begin was refused: ${await text(page, '#toast')}`);
        await page.evaluate(() => window.hextable.act({ type: 'stage', encounter: 'flooded-mill/loft-goblins' }));
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.enc === 'flooded-mill/loft-goblins'), null, 10000);
        await shot('5-reloaded');
      });
      // ---------- at a table: the DM's Add a module sends the zip to the table, and only when the DM says so ----------
      const host = await ctx.newPage();
      run.watch(host, ' (table)');
      const sent = [];
      host.on('request', (r) => { if (/\/adventure\//.test(r.url())) sent.push(r.method()); });
      const rules = await zipOf('rules-mill', 'The Rules Mill', { settings: { cover: 'on', conclusion: 'auto' } });
      const T = (fn, arg) => host.evaluate(`(${fn})(window.hextable.state, ${JSON.stringify(arg ?? null)})`);
      await run.do('the DM hosts a table and finds Add a module among the table controls', async () => {
        await open(host, url);
        await host.fill('#lobby-name', 'Smoke DM'); await (touch ? host.tap('#lobby-host') : host.click('#lobby-host'));
        await wait(host, () => document.querySelector('#dm-table code')?.textContent.length === 6 || window.hextable?.state, null, 15000);
        await openTab(host, 'dm'); await waitShown(host, '#tab-dm');
        await waitShown(host, '#dm-table-module');
        if (await shown(host, '#dm-add-module')) throw new Error('the solo button is shown at a table');
      });
      await run.do('at the table a lean copy asks for its picture; Cancel sends nothing', async () => {
        await picked('#dm-table-module', lean, host);
        await waitShown(host, '#mi-pics-missing', true, 20000);
        if (!/ledger/.test(await text(host, '#mi-pics-missing'))) throw new Error(await text(host, '#mi-pics-missing'));
        await reachable('the lean copy at a table', host);
        await host.screenshot({ path: process.env.SMOKE_SHOTS ? `${process.env.SMOKE_SHOTS}/adventure-7-lean-${tag}.png` : undefined }).catch(() => {});
        await (touch ? host.tap('#mi-cancel') : host.click('#mi-cancel')); await waitShown(host, '#modimport', false);
        await sleep(300);
        if (sent.length) throw new Error(`Cancel sent ${sent.length} request(s)`);
        if (await T((st) => Object.keys(st.campaign?.modules ?? {}).length)) throw new Error('a module is in the table');
      });
      await run.do('the picture is chosen under another name and matched by its fingerprint; the zip is rebuilt and sent; the table has the module', async () => {
        await openTab(host, 'dm'); await waitShown(host, '#tab-dm');
        await picked('#dm-table-module', lean, host);
        await waitShown(host, '#mi-pics-missing', true, 20000);
        await host.setInputFiles('#mi-pics', [{ name: 'my-holiday-photo.png', mimeType: 'image/png', buffer: lean.picture }, { name: 'other.txt', mimeType: 'text/plain', buffer: Buffer.from('not a picture at all, truly') }]);
        await waitShown(host, '#mi-pics-found', true, 20000);
        if (await host.$('#mi-pics-missing')) throw new Error('still asking');
        await (touch ? host.tap('#mi-go') : host.click('#mi-go'));
        await finished(host);
        if (sent.join() !== 'POST') throw new Error(`requests: ${sent.join()}`);
        if (/Left without/.test(await text(host, '#modimport'))) throw new Error('the picture was left out');
        await wait(host, () => window.hextable.state.campaign?.modules?.['lean-chapel'], null, 10000);
        await (touch ? host.tap('#mi-done') : host.click('#mi-done')); await waitShown(host, '#modimport', false);
      });
      await run.do('a module with settings is added with its settings sent as ordinary setting actions when the DM ticks them', async () => {
        await openTab(host, 'dm'); await waitShown(host, '#tab-dm');
        await picked('#dm-table-module', rules, host);
        await waitShown(host, '#mi-settings', true, 20000);
        if ((await T((st) => st.settings.conclusion)) === 'auto') throw new Error('the setting was already auto');
        if (await host.isChecked('#mi-settings')) throw new Error('settings are ticked in a game with a party');
        await reachable('the settings choice', host);
        await host.check('#mi-settings');
        await (touch ? host.tap('#mi-go') : host.click('#mi-go'));
        await finished(host);
        await wait(host, () => window.hextable.state.settings.conclusion === 'auto' && window.hextable.state.campaign.modules['rules-mill'], null, 10000);
        await (touch ? host.tap('#mi-done') : host.click('#mi-done')); await waitShown(host, '#modimport', false);
      });
      await sleep(100);
    } finally { await ctx.close(); }
  });
}


// ---------- A6: the DM's module panel at a table ----------
const CANARIES = ['ledger', 'ashamed', 'sluice', 'Stage the goblins when', 'Calm, and lying', 'flooded-mill/', 'cellar-rats', 'loft-goblins'];
async function panelPass(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, tag = touch ? 'phone' : 'wide';
    const dir = process.env.SMOKE_SHOTS; if (dir) mkdirSync(dir, { recursive: true });
    const ctx = await browser.newContext(opts);
    try {
      const dm = await ctx.newPage(), pia = await ctx.newPage(), quin = await ctx.newPage();
      run.watch(dm, ' (DM)'); run.watch(pia, ' (Pia)'); run.watch(quin, ' (Quin)');
      const shot = (n) => (dir ? dm.screenshot({ path: `${dir}/adventure-panel-${n}-${tag}.png` }).catch(() => {}) : null);
      const tap = (pg, sel) => (touch ? pg.tap(sel) : pg.click(sel));
      const mill = await zipOf('flooded-mill', 'The Flooded Mill'), chapel = await zipOf('drowned-chapel', 'The Drowned Chapel');
      const D = (fn, arg) => dm.evaluate(`(${fn})(window.hextable.state, ${JSON.stringify(arg ?? null)})`);
      const picked = async (sel, file) => { const [fc] = await Promise.all([dm.waitForEvent('filechooser'), tap(dm, sel)]); await fc.setFiles(file); };
      const calmed = () => calm(dm, 20000);
      const panel = async () => { await openMenu(dm, ['dm', 'adventure']); await waitShown(dm, '#ap-shown'); };
      // Every button of the panel can be pressed with a thumb, and the panel does not scroll sideways.
      const thumbs = async (what) => {
        const bad = await dm.evaluate(() => {
          const out = [], root = document.getElementById('dm-adventure');
          if (root.scrollWidth > root.clientWidth + 1) out.push('the panel scrolls sideways');
          for (const b of root.querySelectorAll('button, select, summary')) { if (b.closest('details:not([open])') && b.tagName !== 'SUMMARY') continue; const r = b.getBoundingClientRect(); if (r.width && r.height && r.height < 43.5) out.push(`${b.textContent.trim().slice(0, 24) || b.tagName} is ${Math.round(r.height)} px high`); }
          return out;
        });
        if (bad.length) throw new Error(`${what}: ${bad.slice(0, 4).join('; ')}`);
      };
      const seen = (pg, words) => pg.evaluate((w) => { const all = JSON.stringify(window.hextable.state) + document.body.innerText; return w.filter((x) => all.toLowerCase().includes(x.toLowerCase())); }, words);

      await run.do('the DM hosts a table and two players are let in', async () => {
        await open(dm, url);
        await dm.fill('#lobby-name', 'Smoke DM'); await tap(dm, '#lobby-host');
        await wait(dm, () => document.querySelector('#dm-table code')?.textContent.length === 6 || window.hextable?.state, null, 15000);
        await openTab(dm, 'dm');
        const code = await dm.evaluate(() => document.querySelector('#dm-table code').textContent);
        for (const [pg, name] of [[pia, 'Pia'], [quin, 'Quin']]) {
          await open(pg, url);
          await pg.fill('#lobby-name', name); await pg.fill('#lobby-code', code); await tap(pg, '#lobby-join');
          await wait(pg, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
          await dm.click('#dm-table button:has-text("Let in")');
          await waitShown(pg, '#lobby', false);
          await wait(pg, () => window.hextable.state?.entities);
        }
        await closeMenu(dm);
        if (await shown(dm, '#dm-adventure')) throw new Error('the panel is drawn before any module is added');
      });
      await run.do('the DM adds the example from the dialog; the panel appears and lists it', async () => {
        await openTab(dm, 'dm');
        await picked('#dm-table-module', mill);
        await waitShown(dm, '#mi-go', true, 20000); await tap(dm, '#mi-go'); await waitShown(dm, '#mi-done', true, 20000);
        await wait(dm, () => window.hextable.state.campaign.modules['flooded-mill'], null, 10000);
        await tap(dm, '#mi-done'); await waitShown(dm, '#modimport', false);
        await panel();
        await wait(dm, () => document.querySelectorAll('#ap-mods li').length === 1 && document.querySelector('#ap-shown [data-k="notes/n-cellar"]'), null, 15000);
        const mod = await text(dm, '#ap-mods li');
        if (!/The Flooded Mill/.test(mod) || !/added/.test(mod)) throw new Error(mod);
        await thumbs('the panel with a module added'); await shot('1-added');
      });
      await run.do('Begin takes the party to the mill with the gate scene open and the rats staged; the module\'s own text is on the panel', async () => {
        await tap(dm, '#ap-mods [data-do="begin"]');
        await wait(dm, () => window.hextable.state.map.from === 'flooded-mill/mill' && window.hextable.state.scene?.from === 'flooded-mill/gate', null, 15000);
        await calmed(); await panel();
        await wait(dm, () => /staged/.test(document.querySelector('#ap-shown [data-k="encounters/cellar-rats"]')?.textContent ?? ''), null, 10000);
        if (!/Rain since noon/.test(await text(dm, '#ap-shown'))) throw new Error('the weather words are not shown');
        await thumbs('after Begin'); await shot('2-begun');
      });
      await run.do('the DM reads the cellar note aloud: the table is told its words, as the DM\'s lines', async () => {
        await tap(dm, '#ap-shown [data-k="notes/n-cellar"] [data-do="aloud"]');
        await calmed();
        await openMenu(dm, ['log']);
        await wait(dm, () => /Knee-deep black water/.test(document.getElementById('log-list')?.textContent ?? ''), null, 10000);
      });
      await run.do('the DM stages the goblins from the encounter list: four, hidden, marked as the module\'s', async () => {
        await panel();
        await tap(dm, '#ap-shown [data-k="encounters/loft-goblins"] [data-do="stage"]');
        await wait(dm, () => Object.values(window.hextable.state.entities).filter((e) => e.enc === 'flooded-mill/loft-goblins').length === 4, null, 10000);
        await calmed();
        if (!(await D((st) => Object.values(st.entities).filter((e) => e.enc === 'flooded-mill/loft-goblins').every((e) => e.hidden)))) throw new Error('the goblins are not hidden');
        await wait(dm, () => /staged/.test(document.querySelector('#ap-shown [data-k="encounters/loft-goblins"]')?.textContent ?? ''), null, 10000);
        await thumbs('after staging'); await shot('3-staged');
      });
      await run.do('the DM opens the gate scene: Oswin is in it with his roleplay note', async () => {
        await dm.evaluate(() => window.hextable.act({ type: 'endScene' }));
        await wait(dm, () => !window.hextable.state.scene, null, 10000);
        await calmed(); await panel();
        await tap(dm, '#ap-shown [data-k="scenes/gate"] [data-do="sceneopen"]');
        await wait(dm, () => { const sc = window.hextable.state.scene; return sc?.open && sc.from === 'flooded-mill/gate' && sc.present.length === 1; }, null, 10000);
        const r = await D((st) => ({ name: st.scene.present[0].name, notes: st.scene.present[0].notes }));
        if (r.name !== 'Oswin the miller' || !/ashamed/.test(r.notes)) throw new Error(JSON.stringify(r));
        await calmed();
      });
      await run.do('the DM edits Oswin\'s roleplay note: it is marked edited, Undo my edit is offered, and the table keeps the edit as the module\'s delta', async () => {
        await panel();
        await tap(dm, '#ap-shown [data-k="npcs/miller"] [data-do="edit"]');
        await waitShown(dm, '#ap-shown [data-k="npcs/miller"] textarea');
        await dm.fill('#ap-shown [data-k="npcs/miller"] textarea', 'Calm, and lying through his teeth.');
        await thumbs('with the editor open'); await shot('4-edit');
        await tap(dm, '#ap-shown [data-k="npcs/miller"] [data-do="save"]');
        await wait(dm, () => window.hextable.state.campaign.modules['flooded-mill'].delta.prep['npcs/miller']?.set?.roleplay === 'Calm, and lying through his teeth.', null, 10000);
        await calmed();
        await wait(dm, () => /edited/.test(document.querySelector('#ap-shown [data-k="npcs/miller"]')?.textContent ?? '') && /Calm, and lying/.test(document.querySelector('#ap-shown [data-k="npcs/miller"]').textContent), null, 10000);
        if (!(await dm.$('#ap-shown [data-k="npcs/miller"] [data-do="undo"]'))) throw new Error('no Undo my edit');
      });
      await run.do('the DM shows the ledger to Pia alone: she has it, Quin is sent nothing of it', async () => {
        await dm.selectOption('#ap-shown [data-k="handouts/ledger"] select.ap-to', { label: 'Pia' });
        await wait(pia, () => (window.hextable.state.handouts ?? []).some((h) => /ledger/i.test(h.title)), null, 15000);
        await calmed();
        await wait(dm, () => /shown to 1/.test(document.querySelector('#ap-shown [data-k="handouts/ledger"]')?.textContent ?? ''), null, 10000);
        if ((await quin.evaluate(() => (window.hextable.state.handouts ?? []).length)) !== 0) throw new Error('Quin has a handout');
        await shot('5-ledger');
      });
      await run.do('the DM goes on to a second module by the first one\'s link; the other player\'s screen never shows the ledger nor any of what the modules prepared', async () => {
        await closeMenu(dm);
        await openTab(dm, 'dm');
        await picked('#dm-table-module', chapel);
        await waitShown(dm, '#mi-go', true, 20000); await tap(dm, '#mi-go'); await waitShown(dm, '#mi-done', true, 20000);
        await wait(dm, () => window.hextable.state.campaign.modules['drowned-chapel'], null, 10000);
        await tap(dm, '#mi-done'); await waitShown(dm, '#modimport', false);
        await panel();
        await wait(dm, () => document.querySelectorAll('#ap-mods li').length === 2, null, 10000);
        await wait(dm, () => document.querySelector('#ap-shown [data-do="begin"]'), null, 10000);       // the first module's link to the chapel is now "Go on"
        await tap(dm, '#ap-shown [data-do="begin"][data-alias="drowned-chapel"]');
        await wait(dm, () => window.hextable.state.map.from === 'drowned-chapel/mill', null, 15000);
        await calmed();
        for (const [pg, who] of [[quin, 'Quin'], [pia, 'Pia']]) {
          const found = (await seen(pg, CANARIES)).filter((w) => !(who === 'Pia' && w === 'ledger'));
          if (found.length) throw new Error(`${who}'s screen holds ${found.join(', ')}`);
        }
        await panel(); await thumbs('with two modules'); await shot('6-second');
      });
      await sleep(100);
    } finally { await ctx.close(); }
  });
}

export default async function (browser, url) {
  await pass(browser, url, 'adventure: wide', { viewport: { width: 1280, height: 800 } });
  await pass(browser, url, 'adventure: phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await panelPass(browser, url, 'adventure panel: wide', { viewport: { width: 1280, height: 800 } });
  await panelPass(browser, url, 'adventure panel: phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
}
