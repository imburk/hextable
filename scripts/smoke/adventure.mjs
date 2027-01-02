import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { sleep, scenario, wait, waitShown, open, openTab, openMenu, closeMenu, calm, shown } from './lib.mjs';
import { readModuleZip, writeModuleZip } from '../../packages/client/modulezip.js';
import { run as adventure } from '../adventure.mjs';
import { PREGEN_SHEETS } from '../../packages/rules/src/content/index.js';
import { newMap } from '../../packages/rules/src/map.js';
import { col, gridOf } from '../../packages/rules/src/grid.js';

// ---------- adventure modules, solo and at a table (docs/specs/adventure-module.md, Decisions 6 and 7, build rows A4 and A5) ----------
// At 1280x800 and at 390x844 with touch: the worked example (examples/adventures/flooded-mill/, built into a zip here by scripts/adventure.mjs) is read from a file in the lobby and
// started solo; the gate scene is open and the rats are on the map for the DM; a second module is added from the DM's tools and begun (the party goes to its map);
// the module's picture is in the device's files; a reload continues the game and still has the module to stage from. No page error.
// A5, the import dialog (adventureimport.js), at both sizes: the summary and the report are shown BEFORE any change; Cancel changes nothing (no module, no picture, no game); a refused file
// shows why; every row and button of the dialog is reachable (scrolled to, not covered); a lean copy's picture is asked for and matched by its fingerprint; a copy already in the game
// cannot be added; the same module id with another text asks for an alias and adds it beside; the DM at a table adds a module through the same dialog and the zip goes to the table.
// A6, the DM's module panel (adventurepanel.js, Decision 8), at a table with a DM and two players, at both sizes: the DM adds the example, begins it from the panel, reads the cellar note aloud,
// stages the goblins, opens the gate scene with Oswin, edits his roleplay note (and the edit shows, with Undo my edit), shows the ledger to one player, then goes on to a second module by the
// panel's link; every row says where (#2055), Show on the map keeps the box beside the map on a wide screen and on a phone closes it behind a "Back to Adventure" chip, a row of a map not in play says Go there first; the other player's screen never shows the ledger, and no player is ever sent a word of what the module only prepared. Every button of the panel is a thumb high and the panel does not scroll sideways.

// A module of our own for the game night (#1728): the example's mill, made private, with a pack of its own (a spell) and two heroes, one of them built on the pack's spell.
const NIGHT_SPELL = { id: 'hb-gatehouse-cinder-lash', name: 'Cinder Lash', source: 'homebrew:gatehouse', level: 1, school: 'evocation', classes: ['wizard'], time: 'action', range: 60,
  components: ['v', 's'], duration: 'instant', concentration: false, ritual: false, target: { creature: { count: 1 } },
  effects: [{ save: 'dex', half: true, onFail: [{ damage: '3d6', type: 'fire' }] }], tier: 'auto', checked: false, text: 'A lash of embers.' };
const NIGHT_PACK = { format: 'hextable-pack', v: 1, pack: { id: 'gatehouse', name: 'The gatehouse pack', version: 1, license: 'CC0, by the author', attribution: 'Written for a smoke test.' }, spells: [NIGHT_SPELL] };
const NIGHT_HEROES = () => [{ id: 'brannoch', sheet: { ...structuredClone(PREGEN_SHEETS.fighter), name: 'Brannoch' } }, { id: 'isolt', sheet: { ...structuredClone(PREGEN_SHEETS.wizard), name: 'Isolt', spells: [...PREGEN_SHEETS.wizard.spells, NIGHT_SPELL.id] } }];

const EXAMPLE = fileURLToPath(new URL('../../examples/adventures/flooded-mill/', import.meta.url));
const text = (page, sel) => page.$eval(sel, (e) => e.textContent.trim());

// The module as a zip: the example folder built by the script; the second module is the same one under another id and title (written again with writeModuleZip).
async function zipOf(id, title, { lean = false, settings = null, version = null, night = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'smoke-adventure-'));
  try {
    const file = join(dir, 'mill.zip');
    const r = await adventure(['build', EXAMPLE, '-o', file]);
    if (r.code) throw new Error(`the script could not build the example: ${r.stderr.join(' ')}`);
    let bytes = new Uint8Array(readFileSync(file));
    const read = await readModuleZip(bytes);
    if (!read.ok) throw new Error(`the built example does not read: ${read.problems?.join(' ')}`);
    if (id !== 'flooded-mill' || title !== 'The Flooded Mill' || lean || settings || version || night) {
      read.manifest.module.id = id; read.manifest.module.title = title;
      if (version) read.manifest.module.version = version;
      if (night) { read.manifest.module.content = 'private'; read.manifest.module.licence = { name: 'CC0-1.0', attribution: 'Written for a smoke test.' }; read.data.homebrew = [structuredClone(NIGHT_PACK)]; read.data.pregens = NIGHT_HEROES(); }
      if (settings || night) {           // the data file changes, so the manifest's line for it must say its new bytes and fingerprint
        if (settings) read.data.settings = settings;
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
        if ((await text(page, '#mi-share')) !== 'This module could be shared.') throw new Error(`sharing: ${await text(page, '#mi-share')}`);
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

      await run.do('solo, the Adventure box has its module from the device\'s store: Places lists the rooms', async () => {
        await openMenu(page, ['dm', 'scenes']);
        await waitShown(page, '#ap-shown .ap-place', true, 15000);
        await closeMenu(page);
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
        await openTab(page, 'dm'); await waitShown(page, '#dm');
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
        await openTab(page, 'dm'); await waitShown(page, '#dm');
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
        await openTab(page, 'dm'); await waitShown(page, '#dm');
        await picked('#dm-add-module', mill);
        await waitShown(page, '#mi-name', true, 20000);
        if (!(await page.$$eval('#mi-report li.mi-bad', (l) => l.some((x) => /already in this campaign/.test(x.textContent))))) throw new Error('no such line');
        if (!(await page.$eval('#mi-go', (b) => b.disabled))) throw new Error('the button is on');
        await reachable('the copy already here');
        await tap('#mi-cancel'); await waitShown(page, '#modimport', false);
      });

      await run.do('the same module id with another text asks for an alias, and is added beside the first under the one the DM confirms', async () => {
        await openTab(page, 'dm'); await waitShown(page, '#dm');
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
        await openTab(page, 'dm'); await waitShown(page, '#dm');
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
        await openTab(page, 'dm'); await waitShown(page, '#dm');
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
      const rules = await zipOf('rules-mill', 'The Rules Mill', { settings: { cover: 'on', conclusion: 'auto', level: 1 } });
      const T = (fn, arg) => host.evaluate(`(${fn})(window.hextable.state, ${JSON.stringify(arg ?? null)})`);
      await run.do('the DM hosts a table and finds Add a module among the table controls', async () => {
        await open(host, url);
        await host.fill('#lobby-name', 'Smoke DM'); await (touch ? host.tap('#lobby-host') : host.click('#lobby-host'));
        await wait(host, () => document.querySelector('#dm-table code')?.textContent.length === 6 || window.hextable?.state, null, 15000);
        await openTab(host, 'dm'); await waitShown(host, '#dm');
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
        await openTab(host, 'dm'); await waitShown(host, '#dm');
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
        await openTab(host, 'dm'); await waitShown(host, '#dm');
        await picked('#dm-table-module', rules, host);
        await waitShown(host, '#mi-settings', true, 20000);
        if ((await T((st) => st.settings.conclusion)) === 'auto') throw new Error('the setting was already auto');
        if (await host.isChecked('#mi-settings')) throw new Error('settings are ticked in a game with a party');
        await reachable('the settings choice', host);
        const admit = await text(host, '#mi-admit');       // A13: what the level range does, beside the tick
        if (!/who come later are admitted for level 1.*Nobody already in the party is changed/.test(admit)) throw new Error(`the admission warning: ${admit}`);
        await host.check('#mi-settings');
        await (touch ? host.tap('#mi-go') : host.click('#mi-go'));
        await finished(host);
        await wait(host, () => window.hextable.state.settings.conclusion === 'auto' && window.hextable.state.settings.level?.max === 1 && window.hextable.state.campaign.modules['rules-mill'], null, 10000);
        await (touch ? host.tap('#mi-done') : host.click('#mi-done')); await waitShown(host, '#modimport', false);
      });
      await sleep(100);
    } finally { await ctx.close(); }
  });
}


// ---------- A6: the DM's module panel at a table ----------
const CANARIES = ['ledger', 'ashamed', 'sluice', 'Stage the goblins when', 'Calm, and lying', 'flooded-mill/', 'cellar-rats', 'loft-goblins', 'Wedged under'];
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
      const panel = async () => { await openMenu(dm, ['dm', 'scenes']); await waitShown(dm, '#ap-shown'); };
      // A part of the module's page (#1814): its tab is tapped and the part is open (one at a time).
      const part = async (name) => { await tap(dm, `#ap-shown .ap-tab[data-part="${name}"]`); await wait(dm, (n) => document.querySelector('#ap-part')?.dataset.k === n && document.querySelector(`#ap-shown .ap-tab[data-part="${n}"]`)?.getAttribute('aria-pressed') === 'true', name, 5000); };
      // What of the panel the open part has (#1814): the panel's height, the part's visible height, whether the row of tabs is in the scroll box, and how many bars of other sections are still on show.
      const view = () => dm.evaluate(() => {
        const dmp = document.getElementById('dm'), sc = (() => { for (let n = document.getElementById('dm-adventure').parentElement; n; n = n.parentElement) if (/auto|scroll/.test(getComputedStyle(n).overflowY) && n.scrollHeight > n.clientHeight) return n; return document.documentElement; })(), p = document.getElementById('ap-part'), row = document.querySelector('#ap-shown .ap-parts');
        const a = dmp.getBoundingClientRect(), c = sc === document.documentElement ? { top: 0, bottom: innerHeight, height: innerHeight } : sc.getBoundingClientRect(), r = p.getBoundingClientRect(), t = row.getBoundingClientRect();
        const bars = [...document.querySelectorAll('#dm > .acc-sec:not(.open) .acc-bar, #dm > .acc-all .menu-row')].filter((b) => b.getClientRects().length).length;
        return { panel: Math.round(a.height), scroller: Math.round(c.height), part: Math.round(Math.max(0, Math.min(r.bottom, c.bottom) - Math.max(r.top, c.top))), partTop: Math.round(r.top - c.top), rowIn: t.top >= c.top - 1 && t.bottom <= c.bottom + 1, bars, shown: [...document.querySelectorAll('#ap-shown .ap-part')].length };
      });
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
        await wait(dm, () => document.querySelectorAll('#ap-mods li').length === 1 && document.querySelector('#ap-shown .ap-tab[data-part="encounters"]'), null, 15000);
        const mod = await text(dm, '#ap-mods li');
        if (!/The Flooded Mill/.test(mod) || !/added/.test(mod)) throw new Error(mod);
        await thumbs('the panel with a module added'); await shot('1-added');
      });
      await run.do('Begin takes the party to the mill with the gate scene open and the rats staged; the module\'s own text is on the panel', async () => {
        await tap(dm, '#ap-mods [data-do="begin"]');
        await wait(dm, () => window.hextable.state.map.from === 'flooded-mill/mill' && window.hextable.state.scene?.from === 'flooded-mill/gate', null, 15000);
        await calmed();
        // #2253: the scene Begin opened shows the DM its "Read aloud" card; the players are shown none.
        await closeMenu(dm);       // the card stands aside while a menu is open
        await waitShown(dm, '#ap-ask [data-do="after-aloud"]');
        if (await shown(pia, '#ap-ask') || await shown(quin, '#ap-ask')) throw new Error('a player is shown the DM\'s card');
        await shot('2a-begin-card');
        await tap(dm, '#ap-ask [data-do="after-no"]');
        await wait(dm, () => document.getElementById('ap-ask').hidden, null, 5000);
        await panel();
        await part('encounters');
        await wait(dm, () => /staged/.test(document.querySelector('#ap-shown [data-k="encounters/cellar-rats"]')?.textContent ?? ''), null, 10000);
        if (!/Rain since noon/.test(await text(dm, '#ap-shown'))) throw new Error('the weather words are not shown');
        await thumbs('after Begin'); await shot('2-begun');
      });
      await run.do('the DM reads the cellar note aloud: the table is told its words, as the DM\'s lines', async () => {
        await panel(); await part('places');
        // #2022 (adventure-places.md, P3): Places lists the rooms in the route, the yard (where the party is) open and marked, the rest folded to one line; a tap on Cellar opens it.
        const order = await dm.evaluate(() => [...document.querySelectorAll('#ap-shown .ap-place')].map((x) => [x.dataset.place, x.querySelector('.ap-ph').getAttribute('aria-expanded'), x.classList.contains('ap-here')]));
        if (JSON.stringify(order) !== JSON.stringify([['mill/yard', 'true', true], ['mill/cellar', 'false', false], ['mill/loft', 'false', false]])) throw new Error(`the places: ${JSON.stringify(order)}`);
        if (await dm.evaluate(() => [...document.querySelectorAll('#ap-shown .ap-place .ap-pl')].some((x) => /^\d+\. /.test(x.textContent)))) throw new Error('#2073: the box numbers a room the author did not');
        if (await dm.evaluate(() => [...document.querySelectorAll('#ap-shown .ap-place .ap-pl')].some((x) => x.scrollWidth > x.clientWidth + 1 && getComputedStyle(x).textOverflow !== 'ellipsis'))) throw new Error('a folded heading wraps');
        await tap(dm, '#ap-shown .ap-place[data-place="mill/cellar"] .ap-ph');
        await waitShown(dm, '#ap-shown [data-k="notes/n-cellar"] [data-do="aloud"]');
        await thumbs('with the places'); await shot('3b-places');
        await tap(dm, '#ap-shown [data-k="notes/n-cellar"] [data-do="aloud"]');
        await calmed();
        await openMenu(dm, ['log']);
        await wait(dm, () => /Knee-deep black water/.test(document.getElementById('log-list')?.textContent ?? ''), null, 10000);
        // #1816: it is narration: the words, not "(DM, out of character)".
        const aloud = await dm.evaluate(() => [...document.querySelectorAll('#log-list .lg-line')].filter((l) => /Knee-deep black water/.test(l.textContent)).map((l) => l.textContent));
        if (!aloud.length || aloud.some((t) => /out of character|DM\)/.test(t))) throw new Error(`the read-aloud line is marked: ${JSON.stringify(aloud)}`);
        if (aloud.some((t) => /DM:/.test(t))) throw new Error(`#1830: the read-aloud line is narration, the words alone: ${JSON.stringify(aloud)}`);
      });
      await run.do('the DM stages the goblins from the encounter list: four, hidden, marked as the module\'s', async () => {
        await panel();
        // #1814, as #2021 left it: DM tools is one page with one scroll and its sections open in place (no other section's bar gives way, and the part has no scroll box of its own to fill), so what is asked is that one part is open, the row of tabs is in view
        // when the part is scrolled to its foot, and a Stage button is two taps away (the tab, the button).
        await part('encounters');
        let v = await view();
        if (v.shown !== 1 || !v.rowIn) throw new Error(`the open part is not one part with its row of tabs in view: ${JSON.stringify(v)}`);
        await dm.evaluate(() => document.getElementById('ap-part').scrollIntoView({ block: 'end' }));
        if (!(await view()).rowIn) throw new Error('the row of tabs is not in view at the foot of the part');
        // a tap on the part already open scrolls to it and does not fold it away
        await tap(dm, '#ap-shown .ap-tab[data-part="encounters"]');
        await sleep(300);
        v = await view();
        if (v.shown !== 1 || !(await dm.$('#ap-shown [data-k="encounters/loft-goblins"]'))) throw new Error(`a tap on the open part folded it: ${JSON.stringify(v)}`);
        await thumbs('with a part open'); await shot('3a-part');
        await tap(dm, '#ap-shown [data-k="encounters/loft-goblins"] [data-do="stage"]');
        await wait(dm, () => Object.values(window.hextable.state.entities).filter((e) => e.enc === 'flooded-mill/loft-goblins').length === 4, null, 10000);
        await calmed();
        if (!(await D((st) => Object.values(st.entities).filter((e) => e.enc === 'flooded-mill/loft-goblins').every((e) => e.hidden)))) throw new Error('the goblins are not hidden');
        await wait(dm, () => /staged/.test(document.querySelector('#ap-shown [data-k="encounters/loft-goblins"]')?.textContent ?? ''), null, 10000);
        if (/XP · staged/.test(await text(dm, '#ap-shown [data-k="encounters/loft-goblins"]'))) throw new Error('#2073: a staged encounter still says when it will be staged');
        await thumbs('after staging'); await shot('3-staged');
      });
      await run.do('the DM opens the gate scene: Oswin is in it with his roleplay note', async () => {
        await dm.evaluate(() => window.hextable.act({ type: 'endScene' }));
        await wait(dm, () => !window.hextable.state.scene, null, 10000);
        await calmed(); await panel(); await part('scenes');
        await tap(dm, '#ap-shown [data-k="scenes/gate"] [data-do="sceneopen"]');
        await wait(dm, () => { const sc = window.hextable.state.scene; return sc?.open && sc.from === 'flooded-mill/gate' && sc.present.length === 1; }, null, 10000);
        const r = await D((st) => ({ name: st.scene.present[0].name, notes: st.scene.present[0].notes }));
        if (r.name !== 'Oswin the miller' || !/ashamed/.test(r.notes)) throw new Error(JSON.stringify(r));
        await calmed();
      });
      await run.do('the DM edits Oswin\'s roleplay note: it is marked edited, Undo my edit is offered, and the table keeps the edit as the module\'s delta', async () => {
        await panel(); await part('npcs');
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
      // #2055 (docs/specs/adventure-places.md, P2): every row says where, and Show on the map looks there.
      await run.do('the ledger\'s row names its room; Show on the map lights it: the box stays beside the map on the wide screen, and on the phone a chip brings it back at that row', async () => {
        await panel(); await part('handouts');
        const row = '#ap-shown [data-k="handouts/ledger"]', where = await text(dm, `${row} .ap-where`);
        if (!/^Cellar \u00b7 .+ \u00b7 Wedged under/.test(where)) throw new Error(`the row says: ${where}`);
        await thumbs('with the places'); await shot('5a-where');
        if (!(await dm.evaluate(() => document.body.classList.contains('in-scene')))) throw new Error('the gate scene does not cover the map before the tap');
        await tap(dm, `${row} [data-do="show"]`);
        await wait(dm, () => window.hextable.R.placeLight?.on && window.hextable.R.placeLight.n > 0, null, 3000);
        if (touch) await waitShown(dm, '#drawer', false);
        // The view eases there a share of the way each frame (`stepCamera`, a frame's step at most 0.05 s), so how long it takes is a count of frames, not seconds: about 20 from the yard. With
        // three pages drawing in software GL a CI runner can draw under 4 frames a second, and 5 s was too short there (#2065: the goal was still easing, a hundredth of a cell away, when the wait gave up).
        // The camera eases once a drawn frame, and a slow runner draws few: this fails when it stops getting nearer for 15 s, not when it is slow (5 s and then 15 s in all were both too short, 23 and 24 Dec).
        for (let near = Infinity, since = Date.now(); ;) {
          const left = await dm.evaluate(() => { const c = window.hextable.R.cam, g = c.goal; return g ? Math.hypot(g.x - c.x, g.z - c.z, (g.y ?? c.y) - c.y) : 0; });
          if (!left) break;
          if (left < near - 1e-4) { near = left; since = Date.now(); } else if (Date.now() - since > 15000) throw new Error(`the camera stopped ${left.toFixed(2)} short of the room`);
          await dm.waitForTimeout(100);
        }
        await shot('5b-shown');
        if (await dm.evaluate(() => document.body.classList.contains('in-scene'))) throw new Error('the scene still covers the map');
        const at = await dm.evaluate(() => {
          const { state: S, R } = window.hextable, rg = S.map.regions.find((r) => r.id === 'cellar'), z = S.map.levels.find((l) => l.id === rg.level).z;
          const pts = rg.hexes.map((k) => { const [q, r] = k.split(',').map(Number); return R.screenOf({ q, r, z }); });
          const x = pts.reduce((a, p) => a + p.x, 0) / pts.length, y = pts.reduce((a, p) => a + p.y, 0) / pts.length, d = document.getElementById('drawer'), b = d.hidden ? null : d.getBoundingClientRect();
          return { x: Math.round(x), y: Math.round(y), w: innerWidth, h: innerHeight, covered: !!b && x >= b.left && x <= b.right && y >= b.top && y <= b.bottom, ceiling: R.appCeiling, want: z + 9 };
        });
        if (at.covered || at.x < 0 || at.x > at.w || at.y < 0 || at.y > at.h) throw new Error(`the cellar is not in the clear part of the map: ${JSON.stringify(at)}`);
        if (at.ceiling !== at.want) throw new Error(`the floors above are not lifted: ${JSON.stringify(at)}`);
        const box = await shown(dm, '#ap-shown'), chip = await shown(dm, '#adv-chip');
        if (touch ? box || !chip : !box || chip) throw new Error(`box ${box}, chip ${chip}`);
        if (touch) {
          if (await dm.evaluate(() => { const r = document.getElementById('adv-chip').getBoundingClientRect(); return r.height < 43.5 || r.left < 0 || r.right > innerWidth; })) throw new Error('the chip is not a thumb high or hangs off the screen');
          await tap(dm, '#adv-chip');
          await waitShown(dm, '#ap-shown');
          await wait(dm, (sel) => { const e = document.querySelector(sel); if (!e) return false; const r = e.getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight - 44; }, `${row} [data-do="show"]`, 5000);
          if (await shown(dm, '#adv-chip')) throw new Error('the chip stays after the box is back');
          await shot('5c-back');
        }
        await part('encounters');
        await tap(dm, '#ap-shown [data-k="encounters/cellar-rats"] [data-do="show"]');
        if (touch) { await waitShown(dm, '#adv-chip'); await openMenu(dm, ['log']); if (await shown(dm, '#adv-chip')) throw new Error('the chip stays with a menu open'); }
        for (const [pg, who] of [[pia, 'Pia'], [quin, 'Quin']]) {
          if (await pg.evaluate(() => !!document.querySelector('.ap-where') || !document.getElementById('adv-chip').hidden || (JSON.stringify(window.hextable.state) + document.body.innerText).includes('Wedged under'))) throw new Error(`${who} is shown where things are`);
        }
      });
      // #2022 (adventure-places.md, P4): the DM sees a mark for each place of the mill; a tap on one opens the box at that place and moves nobody; the switch takes them away; the players' look and a player's page have none.
      await run.do('the marks of the places are on the DM\'s map: a tap opens Places at that place and moves nobody; the switch hides them; the players\' look and the players have none', async () => {
        await closeMenu(dm); await calmed();
        await dm.evaluate(() => { const S = window.hextable.state, id = Object.values(S.entities).find((e) => e.side === 'party' && e.kind === 'pc').id; window.hextable.select(id); });
        await wait(dm, () => document.querySelectorAll('.place-mark').length === 3, null, 10000);
        const keys = await dm.evaluate(() => [...document.querySelectorAll('.place-mark')].map((m) => m.dataset.key));
        if (JSON.stringify(keys) !== JSON.stringify(['mill/yard', 'mill/cellar', 'mill/loft'])) throw new Error(`the marks: ${keys}`);
        await wait(dm, () => [...document.querySelectorAll('.place-mark')].some((m) => m.style.display !== 'none' && m.getBoundingClientRect().width >= 43.5), null, 10000);
        const pick = await dm.evaluate(() => { const m = [...document.querySelectorAll('.place-mark')].find((x) => { if (x.style.display === 'none') return false; const r = x.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 60 && r.bottom <= innerHeight - 120 && r.height >= 43.5; }); return m ? { key: m.dataset.key, words: m.getAttribute('aria-label') } : null; });
        if (!pick) throw new Error('no mark is drawn clear on the screen, a thumb high');
        if (!/: .+\((note|staged|not yet|opened|not opened|shown|not shown|done)\)/.test(pick.words)) throw new Error(`a mark's words: ${pick.words}`);
        // #2073: a mark off the level the heroes are on says which way, and is drawn with an arrow
        const off = await dm.evaluate(() => [...document.querySelectorAll('.place-mark')].filter((m) => (getComputedStyle(m.querySelector('.pm-in'), '::before').content !== 'none') !== /^Level (above|below) \(/.test(m.getAttribute('aria-label'))).map((m) => m.dataset.key));
        const arrows = await dm.evaluate(() => [...document.querySelectorAll('.place-mark')].filter((m) => /^Level (above|below) \(/.test(m.getAttribute('aria-label'))).length);
        if (off.length || !arrows) throw new Error(`#2073: the arrows of the marks: wrong on ${off}, ${arrows} marks off the party's level`);
        await shot('5d-marks');
        const where = () => D((st) => Object.values(st.entities).map((e) => `${e.id}@${e.pos?.q},${e.pos?.r},${e.pos?.z}`).join('|'));
        const before = await where();
        // #2322: a finger just above a mark, on a creature, is the map's: the browser's touch adjustment hands it to the button all the same. The creature under it is stubbed.
        if (touch) {
          const at = await dm.evaluate((k) => {
            const R = window.hextable.R, r = document.querySelector(`.place-mark[data-key="${k}"]`).getBoundingClientRect();
            window.strayed = []; window.kept = { hitAt: R.hitAt, tapAt: R.tapAt };
            R.hitAt = () => ({ id: 'someone' }); R.tapAt = (x, y) => window.strayed.push([x, y]);
            return { x: r.left + r.width / 2, y: r.top - 2 };
          }, pick.key);
          await dm.touchscreen.tap(at.x, at.y);
          await wait(dm, () => window.strayed.length === 1, null, 5000);
          await sleep(300);
          if (await dm.evaluate((k) => document.querySelector(`.ap-place[data-place="${k}"] .ap-ph`)?.getAttribute('aria-expanded') === 'true', pick.key)) throw new Error('#2322: a tap above a mark opened its place');
          await dm.evaluate(() => Object.assign(window.hextable.R, window.kept));
        }
        await tap(dm, `.place-mark[data-key="${pick.key}"]`);
        await wait(dm, (k) => document.querySelector(`#ap-part[data-k="places"] .ap-place[data-place="${k}"] .ap-ph`)?.getAttribute('aria-expanded') === 'true', pick.key, 10000);
        await waitShown(dm, '#ap-shown');
        await sleep(400);
        if ((await where()) !== before) throw new Error('a tap on a mark moved someone');
        await thumbs('opened at a place by its mark'); await shot('5e-mark-tap');
        // the switch: off takes every mark away, on brings them back (kept on the device)
        await tap(dm, '#ap-marks');
        await wait(dm, () => !document.querySelector('.place-mark'), null, 5000);
        await tap(dm, '#ap-marks');
        await wait(dm, () => document.querySelectorAll('.place-mark').length === 3, null, 5000);
        await closeMenu(dm);
        // the players' look (render-three.js `playersLook`): none drawn
        await dm.evaluate(() => { window.hextable.R.inner.playersLook = true; window.hextable.select(window.hextable.state.encounter ? null : Object.values(window.hextable.state.entities).find((e) => e.side === 'party' && e.kind === 'pc').id); });
        await wait(dm, () => !document.querySelector('.place-mark'), null, 5000);
        await dm.evaluate(() => { window.hextable.R.inner.playersLook = false; window.hextable.select(Object.values(window.hextable.state.entities).find((e) => e.side === 'party' && e.kind === 'pc').id); });
        await wait(dm, () => document.querySelectorAll('.place-mark').length === 3, null, 5000);
        for (const [pg, who] of [[pia, 'Pia'], [quin, 'Quin']]) if (await pg.evaluate(() => !!document.querySelector('.place-mark, .ap-place'))) throw new Error(`${who}'s page has a mark`);
      });
      // #1810: the party walks into the room of a staged encounter. The DM alone is asked (a card clear of the middle of the map); Not yet asks no more for that entry; the next entry asks again;
      // Start the fight begins it with the rats in it; the players are shown no card.
      const party = () => dm.evaluate(() => Object.values(window.hextable.state.entities).filter((e) => e.side === 'party' && e.kind === 'pc').map((e) => e.id));
      // The DM places each party member on a free hex of the region (the rats stand on some of its hexes: a taken one is refused, so the next is tried).
      const walkTo = async (region) => {
        for (const id of await party()) {
          let placed = false;
          for (let k = 0; k < 12 && !placed; k++) {
            await calmed();
            await dm.evaluate(([who, rid, k]) => {
              const S = window.hextable.state, rg = S.map.regions.find((r) => r.id === rid), lv = S.map.levels.find((l) => l.id === rg.level);
              const [q, r] = rg.hexes[(rg.hexes.length - 1 - k + rg.hexes.length) % rg.hexes.length].split(',').map(Number);
              window.hextable.act({ type: 'place', actor: who, to: { q, r, z: lv.z } });
            }, [id, region, k]);
            placed = await wait(dm, ([who, rid]) => { const S = window.hextable.state, e = S.entities[who], rg = S.map.regions.find((r) => r.id === rid); return rg.hexes.includes(`${e.pos.q},${e.pos.r}`) && e.pos.z === S.map.levels.find((l) => l.id === rg.level).z; }, [id, region], 1500).then(() => true, () => false);
          }
          if (!placed) throw new Error(`${id} could not be placed in ${region}`);
        }
        await calmed();
      };
      const asked = () => dm.evaluate(() => { const c = document.getElementById('ap-ask'); return c && !c.hidden && c.getClientRects().length ? c.textContent.replace(/\s+/g, ' ').trim() : null; });
      // #2463: Call for initiative on ground beside the party, with the goblins staged in the loft above that the players have not been shown: asked first, once; Back arms the tap again; Start without them calls as before.
      await run.do('Call for initiative beside the staged goblins asks first: Back goes back to the tap, Start without them starts the call without them', async () => {
        await closeMenu(dm);
        await calmed();
        const spot = await D((st) => {
          const all = Object.values(st.entities), d = (a, b) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs(a.q + a.r - b.q - b.r));
          const party = all.filter((e) => e.side === 'party' && e.kind === 'pc'), gobs = all.filter((e) => e.enc === 'flooded-mill/loft-goblins');
          const taken = new Set(all.map((e) => `${e.pos.q},${e.pos.r}`)), lv = st.map.levels.find((l) => l.id === st.map.regions.find((r) => r.id === 'yard').level);
          return st.map.regions.find((r) => r.id === 'yard').hexes.filter((k) => !taken.has(k)).map((k) => { const [q, r] = k.split(',').map(Number); return { q, r, z: lv.z }; })
            .filter((h) => party.some((p) => d(h, p.pos) <= 3)).sort((a, b) => Math.max(...gobs.map((g) => d(a, g.pos))) - Math.max(...gobs.map((g) => d(b, g.pos))))[0];
        });
        const call = async () => {
          await openTab(dm, 'dm'); await tap(dm, '#dm-start');
          await wait(dm, () => window.hextable.mode.kind === 'encounter', null, 5000);
          await closeMenu(dm); await calmed();
          await dm.evaluate((h) => window.hextable.R.onTap({ hex: h, id: null }), spot);
          await waitShown(dm, '#ap-ask [data-do="call-go"]');
        };
        await call();
        const t = await dm.evaluate(() => document.getElementById('ap-ask').textContent);
        if (!/Goblins in the loft: \d+ foes would be left out, where the players have not been shown\. Starting that fight shows .+ to the players\./.test(t) || !/Start that fight.*Start without them.*Back/.test(t)) throw new Error(t);
        const r = await dm.evaluate(() => { const b = document.getElementById('ap-ask').getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, w: innerWidth, h: innerHeight, small: [...document.querySelectorAll('#ap-ask button')].filter((x) => x.getBoundingClientRect().height < 43.5).length, cut: document.getElementById('ap-ask').scrollHeight > document.getElementById('ap-ask').clientHeight + 1 }; });
        if (r.left < 0 || r.right > r.w + 1 || r.top < 0 || r.bottom > r.h || r.small || r.cut) throw new Error(`the question does not fit: ${JSON.stringify(r)}`);
        if (await dm.evaluate(() => !!window.hextable.state.encounter)) throw new Error('the fight began before the DM answered');
        if (await shown(pia, '#ap-ask') || await shown(quin, '#ap-ask')) throw new Error('a player is shown the DM\'s question');
        await shot('6a-call-asked');
        await tap(dm, '#ap-ask [data-do="call-back"]');
        await wait(dm, () => window.hextable.mode.kind === 'encounter' && document.getElementById('ap-ask').hidden, null, 5000);
        await dm.evaluate((h) => window.hextable.R.onTap({ hex: h, id: null }), spot);
        await waitShown(dm, '#ap-ask [data-do="call-without"]');
        for (let k = 0; k < 5; k++) {                                      // a tap while beats play is answered "One moment" and sends nothing
          await calmed();
          if (await dm.$('#ap-ask:not([hidden]) [data-do="call-without"]')) await tap(dm, '#ap-ask [data-do="call-without"]');
          if (await wait(dm, () => window.hextable.state.encounter, null, 3000).then(() => true, () => false)) break;
        }
        const n = await D((st) => Object.values(st.entities).filter((e) => e.enc === 'flooded-mill/loft-goblins' && st.encounter?.order.some((o) => o.id === e.id)).length);
        if (n) throw new Error(`${n} goblins are in the fight`);
        await wait(dm, () => !document.querySelector('#ap-ask [data-do="call-go"]'), null, 10000);
        for (let k = 0; k < 10 && await dm.evaluate(() => !!window.hextable.state.encounter); k++) {
          await calmed();
          await dm.evaluate(() => { if (window.hextable.state.encounter) window.hextable.act({ type: 'endEncounter' }); });
          await wait(dm, () => !window.hextable.state.encounter, null, 2500).catch(() => {});
        }
        if (await dm.evaluate(() => !!window.hextable.state.encounter)) throw new Error('the fight could not be ended');
        await calmed();
      });
      await run.do('the party walks into the cellar where the rats are staged: the DM is asked, out of the way of the map\'s middle; Not yet asks no more; the next entry asks again', async () => {
        await panel(); await part('encounters');
        // KT53 (#2078): a staged start takes the party on its rooms' level. With the party in the yard, the rats (the cellar, below) are on another level: no Start the fight on their row yet; the goblins
        // stand on the yard's level (the loft's floor): theirs is offered.
        if (await dm.$('#ap-shown [data-k="encounters/cellar-rats"] [data-do="fight"]')) throw new Error('a Start the fight for the rats with the party on another level');
        if (!(await dm.$('#ap-shown [data-k="encounters/loft-goblins"] [data-do="fight"]'))) throw new Error('no Start the fight for the staged goblins');
        if (await dm.$('#ap-shown [data-k="scenes/gate"] [data-do="fight"]')) throw new Error('a Start the fight on something that is not an encounter');
        await thumbs('encounters');
        await closeMenu(dm);
        if (await asked()) throw new Error(`asked with the party in the yard: ${await asked()}`);
        await walkTo('cellar');
        await wait(dm, () => { const c = document.getElementById('ap-ask'); return c && !c.hidden && c.getClientRects().length > 0; }, null, 10000);
        const t = await asked();
        if (!/The party is in Cellar\. Rats in the cellar is staged here\./.test(t) || !/Start the fight/.test(t) || !/Not yet/.test(t)) throw new Error(t);
        // #2022 (P3): the card names what else is in the room and is not used yet: the ledger, with Show to…; shown to Pia alone from the card, she has it and Quin is sent nothing of it.
        if (!/Found here: A torn ledger page/.test(t)) throw new Error(`the card does not name the ledger: ${t}`);
        await dm.selectOption('#ap-ask .ap-found[data-k="handouts/ledger"] select.ap-to', { label: 'Pia' });
        await wait(pia, () => (window.hextable.state.handouts ?? []).some((h) => /ledger/i.test(h.title)), null, 15000);
        await calmed();
        await wait(dm, () => !document.querySelector('#ap-ask .ap-found') && /is staged here/.test(document.getElementById('ap-ask').textContent), null, 10000);
        if ((await quin.evaluate(() => (window.hextable.state.handouts ?? []).length)) !== 0) throw new Error('Quin has a handout');
        // and Places opens Cellar, marked as where the party is, its mark lit
        await panel(); await part('places');
        const cellar = await dm.evaluate(() => { const li = document.querySelector('#ap-shown .ap-place[data-place="mill/cellar"]'); return { here: li?.classList.contains('ap-here'), open: li?.querySelector('.ap-ph').getAttribute('aria-expanded'), words: li?.querySelector('.ap-ph').textContent, shown: /shown to 1/.test(li?.textContent ?? '') }; });
        if (!cellar.here || cellar.open !== 'true' || !/The party is here/.test(cellar.words) || !cellar.shown) throw new Error(`Places on arrival: ${JSON.stringify(cellar)}`);
        if (!(await dm.evaluate(() => document.querySelector('.place-mark[data-key="mill/cellar"]')?.classList.contains('lit')))) throw new Error('the cellar\'s mark is not lit');
        await thumbs('on arrival'); await shot('7a-places-here');
        await closeMenu(dm);
        await waitShown(dm, '#ap-ask');
        const r = await dm.evaluate(() => { const b = document.getElementById('ap-ask').getBoundingClientRect(), W = innerWidth, H = innerHeight; return { cx: W / 2 > b.left && W / 2 < b.right && H / 2 > b.top && H / 2 < b.bottom, top: b.top, h: H, left: b.left, right: b.right, w: W, small: [...document.querySelectorAll('#ap-ask button')].filter((x) => x.getBoundingClientRect().height < 43.5).length }; });
        if (r.cx || r.top < r.h / 2 || r.left < 0 || r.right > r.w + 1) throw new Error(`the card is in the way: ${JSON.stringify(r)}`);
        if (r.small) throw new Error('a button of the card is not a thumb high');
        if (await shown(pia, '#ap-ask') || await shown(quin, '#ap-ask')) throw new Error('a player is shown the DM\'s card');
        await shot('7-asked');
        await tap(dm, '#ap-ask [data-do="ask-no"]');
        await wait(dm, () => document.getElementById('ap-ask').hidden, null, 5000);
        await sleep(400);
        if (await asked()) throw new Error('asked again for the same entry');
        await walkTo('yard');
        await walkTo('cellar');
        await wait(dm, () => { const c = document.getElementById('ap-ask'); return c && !c.hidden && c.getClientRects().length > 0; }, null, 10000);
      });
      await run.do('Start the fight on the card says first that it shows the hidden rats, then begins the fight with the rats and the party in it, and the card goes', async () => {
        // With the party in the cellar the rats' row offers Start the fight (KT53: the party is on its level).
        await panel(); await part('encounters');
        await wait(dm, () => document.querySelector('#ap-shown [data-k="encounters/cellar-rats"] [data-do="fight"]'), null, 10000);
        await thumbs('with Start the fight');
        await closeMenu(dm);
        await tap(dm, '#ap-ask [data-do="ask-fight"]');
        // #2078: the rats are staged hidden; the card says that starting shows them, with Start the fight and Not yet, and nothing is sent before the DM answers.
        await wait(dm, () => /Starting shows the \d+ hidden ones(, [^.]+?| and [^.]+?)? to the players\./.test(document.getElementById('ap-ask').textContent), null, 10000);
        if (await dm.evaluate(() => !!window.hextable.state.encounter)) throw new Error('the fight began before the DM answered');
        if (!(await dm.$('#ap-ask [data-do="ask-back"]'))) throw new Error('no Not yet on the question');
        await tap(dm, '#ap-ask [data-do="ask-go"]');
        await wait(dm, () => window.hextable.state.encounter, null, 15000);
        const r = await D((st) => { const rats = Object.values(st.entities).filter((e) => e.enc === 'flooded-mill/cellar-rats'); return { n: rats.length, in: rats.filter((e) => st.encounter.order.some((o) => o.id === e.id)).length, party: Object.values(st.entities).filter((e) => e.side === 'party' && e.kind === 'pc' && st.encounter.order.some((o) => o.id === e.id)).length }; });
        if (r.n !== 6 || r.in !== 6 || r.party < 1) throw new Error(JSON.stringify(r));
        await wait(dm, () => !/is staged here/.test(document.getElementById('ap-ask').textContent), null, 5000);
        if (await shown(pia, '#ap-ask')) throw new Error('a player is shown the DM\'s card');
        await calmed(); await shot('8-fight');
      });
      // #1814: the goblins are staged hidden in the loft, a room the party has not been shown: the fight began without them and said nothing. #2078: they are another encounter's, of another room, so the card
      // does not offer them by itself; once the DM shows them (Reveal), they are foes left out, the card says so in one line, and Show it shows the loft and brings them in.
      await run.do('the fight left the goblins out: not offered as another room\'s; shown by the DM, the card tells the DM alone, Show it shows the loft and they join', async () => {
        await sleep(600);
        if (/wait unseen/.test(await asked() ?? '')) throw new Error(`the card offers another room's goblins: ${await asked()}`);
        const apart = await D((st) => Object.values(st.entities).filter((e) => e.enc === 'flooded-mill/loft-goblins' && (st.encounter.apart ?? []).includes(e.id)).map((e) => e.id));
        if (!apart.length) throw new Error('no goblin is left out as another room\'s');
        for (const id of apart) {
          for (let k = 0; k < 10; k++) {                                   // a tap while beats play is dropped: ask again until it takes
            await calmed();
            await dm.evaluate(([who]) => { if (window.hextable.state.entities[who]?.hidden) window.hextable.act({ type: 'reveal', actor: who, hidden: false }); }, [id]);
            if (await wait(dm, ([who]) => !window.hextable.state.entities[who].hidden, [id], 2500).then(() => true, () => false)) break;
          }
        }
        await wait(dm, () => { const c = document.getElementById('ap-ask'); return c && !c.hidden && /wait unseen/.test(c.textContent); }, null, 10000);
        const t = await asked();
        const left = Number(/^(\d+) wait unseen in .+\. They join when you show that room/.exec(t)?.[1]);       // the goblins that stand in the loft (the others of the encounter are out of the arena)
        if (!left || !/Show it/.test(t)) throw new Error(t);
        const inFight = () => dm.evaluate(() => { const st = window.hextable.state; return Object.values(st.entities).filter((e) => e.enc === 'flooded-mill/loft-goblins' && st.encounter?.order.some((o) => o.id === e.id)).length; });
        const before = await inFight();
        if ((await dm.evaluate(() => document.getElementById('ap-ask').querySelector('p').textContent.length)) > 160) throw new Error('more than one line');
        for (const [pg, who] of [[pia, 'Pia'], [quin, 'Quin']]) if (await shown(pg, '#ap-ask') || (await seen(pg, ['wait unseen', 'loft-goblins'])).length) throw new Error(`${who} is shown the note of the foes left out`);
        await dm.evaluate(() => window.hextable.state.encounter.order.length).then((n) => { if (n < 7) throw new Error(`the fight has ${n} in its order`); });
        await shot('8a-waiting');
        const joined = (ms) => wait(dm, ([n]) => { const st = window.hextable.state; return st.encounter && Object.values(st.entities).filter((e) => e.enc === 'flooded-mill/loft-goblins' && st.encounter.order.some((o) => o.id === e.id)).length === n; }, [before + left], ms);
        for (let k = 0; k < 5; k++) {                                      // a tap while beats play is answered "One moment" and sends nothing: tap again until they have joined
          await calmed();
          if (await dm.$('#ap-ask:not([hidden]) [data-do="wait-show"]')) await tap(dm, '#ap-ask [data-do="wait-show"]');
          if (await joined(3000).then(() => true, () => false)) break;
        }
        await joined(5000);
        await calmed();                                                    // the card goes when the beats of their initiative rolls have played
        await wait(dm, () => document.getElementById('ap-ask').hidden, null, 10000);
        await calmed();
        for (let k = 0; k < 10 && await dm.evaluate(() => !!window.hextable.state.encounter); k++) {       // a tap while beats play is dropped (`act` waits for them): ask again until it takes
          await dm.evaluate(() => { if (window.hextable.state.encounter) window.hextable.act({ type: 'endEncounter' }); });
          await wait(dm, () => !window.hextable.state.encounter, null, 2500).catch(() => {});
        }
        if (await dm.evaluate(() => !!window.hextable.state.encounter)) throw new Error('the fight could not be ended');
        await calmed();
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
        await part('next');
        await wait(dm, () => document.querySelector('#ap-shown [data-do="begin"]'), null, 10000);       // the first module's link to the chapel is now "Go on"
        await tap(dm, '#ap-shown [data-do="begin"][data-alias="drowned-chapel"]');
        await wait(dm, () => window.hextable.state.map.from === 'drowned-chapel/mill', null, 15000);
        await calmed();
        for (const [pg, who] of [[quin, 'Quin'], [pia, 'Pia']]) {
          const found = (await seen(pg, CANARIES)).filter((w) => !(who === 'Pia' && w === 'ledger'));
          if (found.length) throw new Error(`${who}'s screen holds ${found.join(', ')}`);
        }
        await panel(); await thumbs('with two modules'); await shot('6-second');
        // #2055: the mill is no longer the map in play: its rows say Go there first, which asks by a second tap before the party moves.
        await tap(dm, '#ap-mods li[data-alias="flooded-mill"] [data-do="pick"]');
        await part('handouts');
        const first = '#ap-shown [data-k="handouts/ledger"] [data-do="gofirst"]';
        if ((await text(dm, first)) !== 'Go there first') throw new Error(await text(dm, first));
        await tap(dm, first);
        await wait(dm, (s) => /Tap again/.test(document.querySelector(s)?.textContent ?? ''), first, 5000);
        if ((await D((st) => st.map.from)) !== 'drowned-chapel/mill') throw new Error('one tap moved the party');
        await thumbs('asking before it goes'); await shot('6a-gofirst');
        await tap(dm, first);
        await wait(dm, () => window.hextable.state.map.from === 'flooded-mill/mill', null, 15000);
        await calmed();
      });
      await sleep(100);
    } finally { await ctx.close(); }
  });
}

// ---------- #1728: a game night in one step, at a table ----------
// The DM hosts, adds a module that carries a pack and two heroes (the dialog lists them), and begins with the module's heroes from the panel: the ready-made party goes, the module's two come,
// the pack is the table's own, the camera is on the party, and the valley's own goblins are no "Left behind" card. A phone joins and claims one of the heroes. The taps from Host to ready
// are counted (`SMOKE_TAPS=1` prints them): a thumb's own, the file picker and the typing not among them.
async function nightPass(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, tag = touch ? 'phone' : 'wide';
    const dir = process.env.SMOKE_SHOTS; if (dir) mkdirSync(dir, { recursive: true });
    const ctx = await browser.newContext(opts), pctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    let taps = 0;
    try {
      const dm = await ctx.newPage(), ph = await pctx.newPage();
      run.watch(dm, ' (DM)'); run.watch(ph, ' (phone)');
      const shot = (n) => (dir ? dm.screenshot({ path: `${dir}/adventure-night-${n}-${tag}.png` }).catch(() => {}) : null);
      const tap = (pg, sel) => { taps++; return touch || pg === ph ? pg.tap(sel) : pg.click(sel); };
      const night = await zipOf('gatehouse-night', 'The Gatehouse Night', { night: true });
      const D = (fn, arg) => dm.evaluate(`(${fn})(window.hextable.state, ${JSON.stringify(arg ?? null)})`);
      const calmed = () => calm(dm, 20000);
      let code;

      await run.do('the DM hosts a table; the valley and its ready-made party are there', async () => {
        await open(dm, url);
        await dm.fill('#lobby-name', 'Smoke DM'); await tap(dm, '#lobby-host');
        await wait(dm, () => document.querySelector('#dm-table code')?.textContent.length === 6 || window.hextable?.state, null, 15000);
        await wait(dm, () => window.hextable.state?.entities?.fighter, null, 15000);
        code = await dm.evaluate(() => document.querySelector('#dm-table code').textContent);
      });
      await run.do('Add a module lists the module\'s heroes and its pack before anything is kept', async () => {
        await openTab(dm, 'dm'); await waitShown(dm, '#dm'); await waitShown(dm, '#dm-table-module');
        taps++;
        const [fc] = await Promise.all([dm.waitForEvent('filechooser'), touch ? dm.tap('#dm-table-module') : dm.click('#dm-table-module')]); await fc.setFiles(night);
        await waitShown(dm, '#mi-name', true, 20000);
        const counts = await text(dm, '#mi-counts'), report = await text(dm, '#mi-report');
        if (!/2 ready-made heroes/.test(counts) || !/1 homebrew pack/.test(counts) || /characters/.test(counts)) throw new Error(`counts: ${counts}`);
        if (!/Brings 2 ready-made heroes: Brannoch, Isolt/.test(report) || !/Carries 1 homebrew pack: The gatehouse pack \(gatehouse, version 1\)/.test(report)) throw new Error(`report: ${report}`);
        if (await dm.$('#mi-report li.mi-bad')) throw new Error(`a refusal: ${report}`);
        if (await dm.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) throw new Error('the page scrolls sideways');
        if ((await D((st) => (st.packs ?? []).length)) !== 0) throw new Error('the pack was the table\'s before the DM said so');
        // A16: a private module's sharing verdict is one folded line; the reasons are behind a tap.
        const folded = await dm.$eval('#mi-share', (d) => ({ tag: d.tagName, open: d.open, line: d.querySelector('summary')?.textContent, high: d.querySelector('summary')?.getBoundingClientRect().height }));
        if (folded.tag !== 'DETAILS' || folded.open || folded.line !== 'Could not be shared as it is' || folded.high < 44) throw new Error(`sharing: ${JSON.stringify(folded)}`);
        await tap(dm, '#mi-share summary'); await waitShown(dm, '#mi-share li');
        const why = await text(dm, '#mi-share');
        if (!/marked private/.test(why) || !/homebrew pack/.test(why)) throw new Error(`sharing reasons: ${why}`);
        await shot('1-dialog');
        await tap(dm, '#mi-go'); await waitShown(dm, '#mi-done', true, 20000);
        await wait(dm, () => window.hextable.state.campaign.modules['gatehouse-night'] && (window.hextable.state.packs ?? []).some((p) => p.id === 'gatehouse'), null, 15000);
        await tap(dm, '#mi-done'); await waitShown(dm, '#modimport', false);
      });
      await run.do('the panel offers the module\'s heroes first and Begin with this party second; the heroes are named', async () => {
        await openMenu(dm, ['dm', 'scenes']); await waitShown(dm, '#ap-shown');
        await wait(dm, () => document.querySelector('#ap-mods [data-heroes="1"]'), null, 15000);
        const btns = await dm.$$eval('#ap-mods .ap-btns button', (l) => l.map((b) => [b.textContent.trim(), b.dataset.heroes === '1', b.getBoundingClientRect().height]));
        if (btns[0][0] !== 'Play with the module\'s 2 heroes' || !btns[0][1] || btns[1][0] !== 'Begin with this party') throw new Error(JSON.stringify(btns));
        if (btns.some((b) => b[2] < 43.5)) throw new Error(`a button is too short: ${JSON.stringify(btns)}`);
        if (!/Brannoch, Isolt/.test(await text(dm, '#ap-mods .ap-heroes'))) throw new Error('the heroes are not named');
        await shot('2-panel');
      });
      await run.do('Play with the module\'s heroes replaces the ready-made party, sets the table down in the mill, and looks at the party', async () => {
        // A ready-made hero is selected (it is about to go) and the view is elsewhere: the camera must come to the party, not stay where it was.
        await dm.evaluate(() => { window.hextable.select('fighter'); const c = window.hextable.R.cam; c.x += 150; c.z += 150; c.goal = null; });
        await tap(dm, '#ap-mods [data-heroes="1"]');
        await wait(dm, () => window.hextable.state.map.from === 'gatehouse-night/mill', null, 15000);
        await calmed();
        const r = await D((st) => ({ party: Object.values(st.entities).filter((e) => e.side === 'party').map((e) => e.name).sort(), foes: Object.values(st.entities).filter((e) => e.side !== 'party' && !e.enc).length, spell: Object.values(st.entities).find((e) => e.name === 'Isolt')?.sheet?.spells?.includes('hb-gatehouse-cinder-lash') }));
        if (r.party.join() !== 'Brannoch,Isolt') throw new Error(JSON.stringify(r));
        if (r.foes) throw new Error(`${r.foes} creatures of the valley are still here`);
        if (!r.spell) throw new Error('Isolt has no Cinder Lash: the pack is not the table\'s');
        // The camera is on the party (it was at the valley's heroes): within a few hexes of one of them.
        await wait(dm, () => { const R = window.hextable.R, cam = R.cam; return [...R.actors.values()].some((a) => Math.hypot(a.x - cam.x, a.z - cam.z) < 4); }, null, 10000)
          .catch(async () => { throw new Error(`the camera is not on the party: ${await dm.evaluate(() => { const R = window.hextable.R; return JSON.stringify({ cam: [R.cam.x, R.cam.z], at: [...R.actors.values()].map((a) => [a.x, a.z]) }); })}`); });
        await shot('3-begun');
      });
      await run.do('the valley\'s own goblins and wolf leave no "Left behind" card on the new table', async () => {
        const cards = await D((st) => (st.todo?.cards ?? []).map((c) => c.name));
        if (cards.includes('Left behind')) throw new Error(`the engine notes the untouched valley's own foes (${cards.join()})`);       // #2200: the engine says nothing of an untouched valley; the client's filter (todo.js) still takes out the note of one partly played, and of a table saved before
        await openMenu(dm, ['dm']);
        if (/Left behind/.test(await dm.evaluate(() => document.getElementById('todo-mount')?.innerText ?? '')) || await shown(dm, '#todo-mount')) throw new Error('the card is shown');
        if (/to-do card/.test(await dm.evaluate(() => document.getElementById('menu-waiting')?.innerText ?? ''))) throw new Error('the badge counts it');
        await closeMenu(dm);
      });
      await run.do('a phone joins, is let in, and claims one of the module\'s heroes with two taps', async () => {
        await open(ph, url);
        await ph.fill('#lobby-name', 'Smoke Player'); await ph.fill('#lobby-code', code); await tap(ph, '#lobby-join');
        await wait(ph, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        await openMenu(dm, ['dm']); await waitShown(dm, '#dm');
        taps++; await dm.click('#dm-table button:has-text("Let in")');
        await waitShown(ph, '#lobby', false);
        await wait(ph, () => Object.values(window.hextable.state?.entities ?? {}).some((e) => e.name === 'Brannoch'), null, 15000);
        await closeMenu(dm);
        await wait(ph, () => window.hextable.drawer.isOpen && window.hextable.drawer.arc);
        await waitShown(ph, '#menu-pick');
        const rows = await ph.$$eval('#pick-list button', (l) => l.map((b) => b.textContent)), id = await ph.evaluate(() => Object.values(window.hextable.state.entities).find((e) => e.name === 'Brannoch').id);
        if (rows.join() !== "Play as Brannoch,Play as Isolt") throw new Error(`the phone is offered ${rows.join()}`);
        await tap(ph, `#pick-list button[data-pick="${id}"]`); await tap(ph, `#pick-list button[data-pick="${id}"]`);
        await wait(ph, (i) => !!window.hextable.state.entities[i].owner, id, 10000);
        await wait(dm, (i) => !!window.hextable.state.entities[i].owner, id, 10000);
        if (await ph.evaluate(() => JSON.stringify(window.hextable.state).includes('Left behind'))) throw new Error('the phone was sent the DM\'s note');
        if (process.env.SMOKE_TAPS) console.log(`adventure night (${tag}): ${taps} taps from Host to a phone playing a hero (the DM's menu path excluded)`);
      });
      // A13: the module's heroes are the DM's stable. One is taken out of play and given back to the phone's player from where the DM adds a character.
      await run.do('the DM gives a stable hero to the phone\'s player from Creatures, Characters; the Adventure box lists the same heroes', async () => {
        const isolt = await dm.evaluate(() => Object.values(window.hextable.state.entities).find((e) => e.name === 'Isolt').id);
        await dm.evaluate((id) => window.hextable.act({ type: 'remove', actor: id }), isolt);
        await wait(dm, (id) => !window.hextable.state.entities[id], isolt, 10000);
        await calmed();
        await openMenu(dm, ['dm', 'scenes']); await waitShown(dm, '#ap-shown');
        await tap(dm, '#ap-shown .ap-tab[data-part="heroes"]');
        await wait(dm, () => document.querySelectorAll('#ap-part .ap-hero').length === 2 && document.querySelector('#ap-part .ap-hero [data-do="hero"]'), null, 10000);
        await openMenu(dm, ['dm', 'creatures']);
        await tap(dm, '#dm-fold-qe'); await waitShown(dm, '#dm-stable .ap-give');
        const rows = await dm.$$eval('#dm-stable .ap-hero', (l) => l.map((li) => ({ name: li.querySelector('b').textContent, up: /in the party/.test(li.textContent), high: [...li.querySelectorAll('button, select')].map((b) => b.getBoundingClientRect().height) })));
        if (rows.map((r) => `${r.name}:${r.up}`).join() !== 'Brannoch:true,Isolt:false') throw new Error(JSON.stringify(rows));
        if (rows[1].high.length !== 2 || rows[1].high.some((h) => h < 43.5)) throw new Error(`the stable's controls are not a thumb high: ${JSON.stringify(rows)}`);
        if (await dm.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) throw new Error('the page scrolls sideways');
        await dm.$eval('#dm-stable', (e) => e.scrollIntoView({ block: 'center' }));
        await shot('4-stable');
        await dm.selectOption('#dm-stable .ap-give', { label: 'Smoke Player' });
        await wait(ph, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Isolt' && e.owner), null, 10000);
        await wait(dm, () => /in the party/.test(document.querySelectorAll('#dm-stable .ap-hero')[1]?.textContent ?? ''), null, 10000);
        await closeMenu(dm);
      });
      await sleep(100);
    } finally { await ctx.close(); await pctx.close(); }
  });
}

// ---------- Save as module (A9, adventureexport.js) ----------
// A DM's painted map with a handout, three hidden goblins, one in plain sight and a loot package is saved from the editor, and the file is started as a new solo game on a device with nothing kept: the goblins are
// where they were, hidden or seen, and the loot waits in the module's market. The dialog says what goes in before the save, and opens filled: from the last save, and from the module the game started from (#2303).
async function savePass(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, tag = touch ? 'phone' : 'wide';
    const dir = process.env.SMOKE_SHOTS; if (dir) mkdirSync(dir, { recursive: true });
    const ctx = await browser.newContext(opts), fresh = await browser.newContext(opts);
    try {
      const page = await ctx.newPage(), next = await fresh.newPage();
      run.watch(page); run.watch(next);
      const tap = (sel) => (touch ? page.tap(sel) : page.click(sel));
      const room = ['3,0', '4,0', '5,0', '3,1', '4,1'], tiles = {};
      for (const h of gridOf({ grid: 'hex' }).range({ q: 0, r: 0 }, 6)) tiles[col(h)] = { t: 'stone' };
      const map = newMap({ id: 'new-map', name: 'The old cellar', levels: [{ id: 'ground', name: 'Ground', z: 0, tiles }], regions: [{ id: 'cellar', name: 'Cellar', level: 'ground', hexes: room, revealed: false }], starts: [{ q: -2, r: 0, z: 0 }] });
      let file;
      const openSave = async (p) => {
        await openTab(p, 'dm'); await waitShown(p, '#dm');
        await openMenu(p, ['dm', 'map']); await (touch ? p.tap('#dm-edit') : p.click('#dm-edit')); await waitShown(p, '#editor');
        await (touch ? p.tap('#ed-tools [data-tool="file"]') : p.click('#ed-tools [data-tool="file"]'));
        await (touch ? p.tap('#ed-savemodule') : p.click('#ed-savemodule')); await waitShown(p, '#savemod-go', true, 15000);
      };
      const filled = (p) => p.evaluate(() => { const f = document.querySelector('#savemod form'); return { title: f.title.value, read: f.readAloud.value, notes: f.notes.value, from: document.querySelector('#savemod-from').textContent }; });

      await run.do('the DM paints a map, writes a handout, hides three goblins, shows one, makes a loot package, reads what goes in, and saves', async () => {
        await open(page, url);
        await tap('#lobby-solo'); await wait(page, () => window.hextable?.state?.entities);
        await page.evaluate(async ([m]) => {
          const h = window.hextable, idle = () => h.timeline.whenIdle();
          const canvas = document.createElement('canvas'); canvas.width = canvas.height = 8; canvas.getContext('2d').fillRect(0, 0, 4, 4);
          const asset = (await h.assets.upload(new File([await new Promise((res) => canvas.toBlob(res, 'image/png'))], 'deed.png', { type: 'image/png' }))).id;
          for (const a of [{ type: 'loadMap', map: m }, { type: 'handout', handout: { title: 'The deed', text: 'Signed in red.', asset } }, ...[3, 4, 5].map((q) => ({ type: 'spawn', monster: 'goblin-warrior', at: { q, r: 0, z: 0 }, hidden: true })), { type: 'spawn', monster: 'goblin-warrior', at: { q: 0, r: -5, z: 0 } },
            { type: 'openShop', kind: 'loot', name: 'Goblin stash' }]) { await idle(); h.act(a); }
        }, [map]);
        await wait(page, () => Object.values(window.hextable.state.entities).filter((e) => e.tpl === 'goblin-warrior' && e.hidden && e.pos.q >= 3).length === 3 && window.hextable.state.handouts.length === 1);
        await openSave(page);
        const will = await text(page, '#savemod-will'), bring = await text(page, '#savemod-bringrow');
        if (!/Goes in: .*3 hidden creatures, 1 foe the players can see.*1 loot package/.test(will) || !/characters are not in the module/.test(will) || !/Bring the 1 foe the players can see/.test(bring)) throw new Error(`${bring} | ${will}`);
        await tap('#savemod input[name="bring"]');
        if (!/1 creature the players can see is not in the module/.test(await text(page, '#savemod-will'))) throw new Error(await text(page, '#savemod-will'));
        await tap('#savemod input[name="bring"]');
        if (dir) await page.screenshot({ path: `${dir}/adventure-save-open-${tag}.png` }).catch(() => {});
        await page.fill('#savemod input[name="title"]', 'The Old Cellar');
        await page.fill('#savemod textarea[name="readAloud"]', 'It is damp.');
        await page.fill('#savemod textarea[name="notes"]', 'They flee.');
        const [down] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), tap('#savemod-go')]);
        if (down.suggestedFilename() !== 'the-old-cellar.hextable-adventure.zip') throw new Error(down.suggestedFilename());
        file = { name: down.suggestedFilename(), mimeType: 'application/zip', buffer: readFileSync(await down.path()) };
        const read = await readModuleZip(new Uint8Array(file.buffer));
        if (!read.ok || read.found.join() !== 'a-1' || read.data.handouts[0].asset !== 'a-1') throw new Error(`the handout's picture is not in the file: ${JSON.stringify(read.problems ?? read.found)}; ${await text(page, '#savemod-said')}`);
        const thumbs = await page.$$eval('#savemod button', (l) => l.map((b) => b.getBoundingClientRect().height));
        if (thumbs.some((h) => h < 44)) throw new Error(`a button is under 44 px: ${thumbs}`);
        if (!(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))) throw new Error('the page scrolls sideways');
        if (dir) await page.screenshot({ path: `${dir}/adventure-save-${tag}.png` }).catch(() => {});
        // Leaving a field after an edit keeps what was said: nothing redraws, so nothing moves under the tap.
        const kept = () => page.evaluate(() => `${document.querySelector('#savemod-said').textContent}|${Math.round(document.querySelector('#savemod-close').getBoundingClientRect().top)}`);
        await page.fill('#savemod input[name="title"]', 'The Old Cellar 2');
        const unmoved = await kept();
        await page.focus('#savemod input[name="by"]');
        if (await kept() !== unmoved || !/Saved as the-old-cellar/.test(unmoved)) throw new Error(`leaving a field changed the form: ${unmoved} -> ${await kept()}`);
        await tap('#savemod-close');
        await tap('#ed-savemodule'); await waitShown(page, '#savemod-go', true, 15000);
        const again = await filled(page);
        if (again.title !== 'The Old Cellar' || again.read !== 'It is damp.' || again.notes !== 'They flee.' || !/last save of this table/.test(again.from)) throw new Error(JSON.stringify(again));
      });

      await run.do('the file starts a new solo game: the goblins where they were, hidden or seen, and the loot package in the market', async () => {
        await open(next, url);
        await waitShown(next, '#lobby-module');
        const [fc] = await Promise.all([next.waitForEvent('filechooser'), touch ? next.tap('#lobby-module') : next.click('#lobby-module')]);
        await fc.setFiles(file);
        await waitShown(next, '#mi-go', true, 20000);
        await (touch ? next.tap('#mi-go') : next.click('#mi-go'));
        await wait(next, () => window.hextable?.state?.campaign?.modules?.['the-old-cellar'], null, 20000);
        const r = await next.evaluate(() => {
          const st = window.hextable.state, rats = Object.values(st.entities).filter((e) => e.tpl === 'goblin-warrior' && e.enc === 'the-old-cellar/cellar');
          const seen = Object.values(st.entities).filter((e) => e.tpl === 'goblin-warrior' && !e.hidden).map((e) => `${e.pos.q},${e.pos.r}`);
          return { n: rats.length, hidden: rats.every((e) => e.hidden), at: rats.map((e) => `${e.pos.q},${e.pos.r}`).sort(), room: st.map.regions.find((x) => x.id === 'cellar')?.hexes, seen, loot: st.markets?.flatMap((m) => m.loot.map((t) => t.name)) };
        });
        if (r.n !== 3 || !r.hidden || !r.at.every((k) => r.room?.includes(k)) || r.seen.join() !== '0,-5' || r.loot?.join() !== 'Goblin stash') throw new Error(JSON.stringify(r));
      });

      await run.do('saving that game again opens the form filled from the module it started from', async () => {
        await openSave(next);
        const f = await filled(next);
        if (f.title !== 'The Old Cellar' || f.read !== 'It is damp.' || f.notes !== 'They flee.' || !/module this table started from, The Old Cellar/.test(f.from)) throw new Error(JSON.stringify(f));
        if (dir) await next.screenshot({ path: `${dir}/adventure-save-again-${tag}.png` }).catch(() => {});
      });
    } finally { await ctx.close(); await fresh.close(); }
  });
}

export default async function (browser, url) {
  await savePass(browser, url, 'adventure save: wide', { viewport: { width: 1280, height: 800 } });
  await savePass(browser, url, 'adventure save: phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await pass(browser, url, 'adventure: wide', { viewport: { width: 1280, height: 800 } });
  await pass(browser, url, 'adventure: phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await panelPass(browser, url, 'adventure panel: wide', { viewport: { width: 1280, height: 800 } });
  await panelPass(browser, url, 'adventure panel: phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await nightPass(browser, url, 'adventure night: wide', { viewport: { width: 1280, height: 800 } });
  await nightPass(browser, url, 'adventure night: phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
}
