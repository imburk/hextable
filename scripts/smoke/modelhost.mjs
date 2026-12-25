import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { writeModelZip } from '../../packages/client/modulezip.js';
import { scenario, wait, sleep, open, calm, spawnNear, openMenu, closeMenu, openTab, waitShown, openAdvanced } from './lib.mjs';

// ---------- a DM's model pack at a hosted table (docs/specs/model-packs.md, Decisions 2 and 4; #1844) ----------
// A DM on a desktop and a player (at 1280x800, then at 390x844 with touch) at one table. The DM loads a small pack made here from the shipped CC0 files, through the panel under DM
// tools, "Table file": its list goes to the server, and the files for the creatures in play follow, the hidden ones too. The player is sent a sheet of their own view by the table: the
// model of a wolf they can see is drawn, and the page never asks for the file of a hidden creature (a bandit with a model of its own) until the DM shows it. The player's page holds no
// list of the pack, and what the server answers the player for the hidden file is the 404 of a file that is not there. No page error.
const shipped = (p) => new Uint8Array(readFileSync(fileURLToPath(new URL(`../../assets/models/${p}`, import.meta.url))));
const CLIPS = { idle: 'Idle_A', walk: 'Walking_A', run: 'Running_A', hit: 'Hit_A', die: 'Death_A', attack: 'Throw', cast: 'Use_Item' };
const PACK = {
  format: 'hextable-models', v: 1, id: 'smoke-host', name: 'Smoke host pack', version: 1, defaults: { clips: CLIPS }, rigs: { medium: 'rig-medium.glb' },
  models: { wolf: { file: 'wolf.glb', rig: 'medium' }, bandit: { file: 'bandit.glb', rig: 'medium' }, skel: { file: 'skel.glb', rig: 'medium' } },
  byId: { wolf: 'wolf', bandit: 'bandit' }, byType: { undead: 'skel' },
};
const packZip = async () => Buffer.from(await writeModelZip({ manifest: PACK, files: { 'wolf.glb': shipped('kaykit-adventurers/Knight.glb'), 'bandit.glb': shipped('kaykit-adventurers/Barbarian.glb'), 'skel.glb': shipped('kaykit-adventurers/Mage.glb'), 'rig-medium.glb': shipped('kaykit-rig-medium/Rig_Medium.glb') } })).toString('base64');
const HELP = () => { window.__R = () => window.hextable.R.inner ?? window.hextable.R; };
const seat = (page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('hextable.session')));

async function host(browser, url, label, playerOpts) {
  await scenario(label, async (run) => {
    const touch = !!playerOpts.hasTouch, zip = await packZip();
    const dmCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } }, { pace: 'flow' });
    const plCtx = await browser.newContext(playerOpts, { pace: 'flow' });
    await dmCtx.addInitScript(HELP); await plCtx.addInitScript(HELP);
    try {
      const dm = await dmCtx.newPage(), pl = await plCtx.newPage();
      run.watch(dm, ' (dm)'); run.watch(pl, ' (player)');
      // The pack's list reaches the player's page before the DM's browser has sent every file (it sends them after the list), so the page may ask for a file the table does not
      // hold yet: the browser logs that 404, the model is a pawn meanwhile and the file is asked for again a little later (models.js). Those 404s are let through; that the page
      // never asks for a hidden creature's file is checked from the requests below.
      const pushProblem = run.problems.push.bind(run.problems);
      run.problems.push = (p) => (/\(player\)/.test(p) && /Failed to load resource: the server responded with a status of 404.*\/modelpack\/[A-Z0-9]{6}\/[0-9a-f]{64}/.test(p) ? run.problems.length : pushProblem(p));
      const asked = [];                                                // every address the player's page asks the table for under /modelpack/
      pl.on('request', (r) => { if (/\/modelpack\//.test(r.url())) asked.push({ url: r.url(), method: r.method(), token: r.headers()['x-hextable-token'] }); });
      const shot = async (page, n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/modelhost-${touch ? 'phone' : 'desktop'}-${n}.png` }); };
      let code, dmSeat, plSeat, wolf, bandit, wolfSha, banditSha;
      const call = async (who, path) => { const r = await fetch(`${url}modelpack/${code}${path}`, { headers: { 'x-hextable-token': who.token } }); return { status: r.status, body: Buffer.from(await r.arrayBuffer()) }; };

      await run.do('host a table; the player joins and is let in; the wolf the party sees is on the table', async () => {
        await open(dm, url);
        await dm.fill('#lobby-name', 'Smoke DM'); await dm.click('#lobby-host');
        await wait(dm, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        code = await dm.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(pl, url);
        await pl.fill('#lobby-name', 'Smoke Player'); await pl.fill('#lobby-code', code); await pl.click('#lobby-join');
        await wait(pl, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        await openTab(dm, 'dm');
        await dm.click('#dm-table button:has-text("Let in")');
        await waitShown(pl, '#lobby', false);
        await closeMenu(dm);
        await wait(pl, () => window.hextable.state?.entities?.fighter);
        await dm.evaluate(() => window.hextable.act({ type: 'setting', key: 'autoEngage', value: false }));
        dmSeat = await seat(dm); plSeat = await seat(pl);
        wolf = await spawnNear(dm, 'wolf', { near: 'fighter', sightFrom: 'fighter', range: 30, radius: 5, name: 'Biter' });
        await wait(pl, (id) => !!window.hextable.state.entities[id], wolf, 15000);
        if (asked.length) throw new Error(`the player's page asked for models with no pack: ${JSON.stringify(asked)}`);
      });

      await run.do('the DM loads the pack in its panel: the table is sent the list, and the files for the creatures in play', async () => {
        await openMenu(dm, 'dm/file'); await openAdvanced(dm);
        await wait(dm, () => !document.getElementById('dm-models').hidden && document.getElementById('mp-status')?.textContent, null, 10000);
        await dm.setInputFiles('#mp-file', { name: 'smoke-host.zip', mimeType: 'application/zip', buffer: Buffer.from(zip, 'base64') });
        await wait(dm, () => /will load/.test(document.getElementById('mp-status').textContent), null, 30000);
        await wait(dm, () => /The table has the models for the creatures in play/.test(document.getElementById('mp-send').textContent), null, 30000);
        const man = await dm.evaluate(() => window.hextable.models.manifest());
        wolfSha = man.manifest.models.wolf.sha256; banditSha = man.manifest.models.bandit.sha256;
        const list = JSON.parse((await call(dmSeat, '')).body.toString());
        if (!list.held.includes(wolfSha)) throw new Error('the table does not hold the wolf\'s file');
        if (list.held.includes(banditSha)) throw new Error('the bandit\'s file was sent with no bandit on the table');
        await shot(dm, '1-panel');
      });

      await run.do('the player\'s wolf is drawn with the DM\'s model, fetched by hash with the token in a header; the player\'s page holds no list', async () => {
        await wait(pl, (id) => window.__R().actors.get(id)?.pup?.id?.startsWith('table:'), wolf, 40000);
        const got = asked.filter((a) => a.method === 'GET');
        if (!got.length || !got.every((a) => a.token === plSeat.token)) throw new Error(`requests: ${JSON.stringify(got)}`);
        if (got.some((a) => a.url.includes(plSeat.token) || /\?/.test(a.url))) throw new Error('the token or a query is in an address');
        if (!got.some((a) => a.url.endsWith(`/modelpack/${code}/${wolfSha}`))) throw new Error(`the wolf's file was not asked for: ${got.map((a) => a.url)}`);
        if (asked.some((a) => a.method !== 'GET')) throw new Error('the player sent something other than a GET');
        if (asked.some((a) => a.url.endsWith(`/modelpack/${code}`))) throw new Error('the player asked for the list');
        const inside = await pl.evaluate(() => { const t = window.__R().tbl; return { fixed: !!t?.fixed, manifest: t?.manifest ?? null, files: Object.values(t?.pack.models ?? {}).map((m) => Object.keys(m)).flat() }; });
        if (!inside.fixed || inside.manifest !== null) throw new Error(`the player's renderer holds a pack: ${JSON.stringify(inside)}`);
        if (inside.files.some((k) => /name|id|sha256/.test(k))) throw new Error(`a model of the sheet carries more than the sheet says: ${inside.files}`);
        const list = await call(plSeat, '');
        if (list.status !== 404) throw new Error(`the player was answered ${list.status} for the list`);
        await calm(pl); await sleep(500);
        await shot(pl, '2-wolf');
      });

      await run.do('a hidden bandit with a model of its own: its file is on the table, the player is never sent it and the page never asks, and the table answers the 404 of a missing file', async () => {
        bandit = await spawnNear(dm, 'bandit', { near: 'fighter', min: 2, radius: 6, name: 'Lurker', extra: { hidden: true } });
        await wait(dm, (sha) => window.hextable.models.manifest().then(() => true), null, 5000);
        for (let i = 0; i < 60; i++) { const l = JSON.parse((await call(dmSeat, '')).body.toString()); if (l.held.includes(banditSha)) break; await sleep(500); if (i === 59) throw new Error('the bandit\'s file never reached the table'); }
        if (await pl.evaluate((id) => !!window.hextable.state.entities[id], bandit)) throw new Error('the player was sent the hidden bandit');
        const missing = await call(plSeat, `/${'0'.repeat(64)}`), hidden = await call(plSeat, `/${banditSha}`);
        if (hidden.status !== 404 || missing.status !== 404 || !hidden.body.equals(missing.body)) throw new Error(`hidden ${hidden.status} missing ${missing.status}`);
        await sleep(1500);
        if (asked.some((a) => a.url.includes(banditSha))) throw new Error('the player\'s page asked for the hidden creature\'s file');
        const dmGot = await call(dmSeat, `/${banditSha}`);
        if (dmGot.status !== 200) throw new Error(`the DM was answered ${dmGot.status} for the bandit's file`);
      });

      await run.do('shown to the party, the bandit is drawn with its model on the player\'s page, which asks for the file only now', async () => {
        await dm.evaluate((id) => window.hextable.act({ type: 'reveal', actor: id, hidden: false }), bandit);
        await wait(pl, (id) => window.hextable.state.entities[id]?.name === 'Lurker' && window.__R().actors.get(id)?.pup?.id?.startsWith('table:'), bandit, 40000);
        if (!asked.some((a) => a.url.endsWith(`/modelpack/${code}/${banditSha}`))) throw new Error('the bandit\'s file was not asked for after it was shown');
        await calm(pl); await sleep(500);
        await shot(pl, '3-bandit');
      });

      let saved = null;
      await run.do('the DM exports the table with the pack loaded: the file names the pack (id, name, version, hash) and carries no model file', async () => {
        const dl = dm.waitForEvent('download');
        await dm.evaluate(() => document.getElementById('dm-export').click());
        saved = readFileSync(await (await dl).path(), 'utf8');
        const rec = JSON.parse(saved).modelPack;
        if (!rec || rec.name !== 'Smoke host pack' || rec.version !== 1 || !/^[0-9a-f]{64}$/.test(rec.hash)) throw new Error(`the export's pack record: ${JSON.stringify(rec)}`);
        if (saved.includes('glTF') || saved.length > 2000000) throw new Error('the export carries model files');
      });

      await run.do('the DM takes the pack off the table: the player\'s models go back to the theme\'s and pawns', async () => {
        await openMenu(dm, 'dm/file'); await openAdvanced(dm);
        await dm.evaluate(() => document.getElementById('mp-remove').scrollIntoView({ block: 'center' }));
        await dm.click('#mp-remove'); await dm.click('#mp-remove');
        await wait(dm, () => /No model pack is loaded/.test(document.getElementById('mp-status').textContent), null, 15000);
        await wait(pl, (id) => !window.__R().tbl && !window.__R().actors.get(id)?.pup, wolf, 20000);
        for (let i = 0; i < 20; i++) { const l = await call(dmSeat, ''); if (l.status === 200 && JSON.parse(l.body.toString()).manifest === null && !JSON.parse(l.body.toString()).held.length) break; await sleep(250); if (i === 19) throw new Error('the table still holds the pack'); }
        await closeMenu(dm);
      });
      await run.do('the saved table is opened on a device with no pack: the panel says it was saved with the pack and to load it; loading the same pack takes the note away', async () => {
        const o = await plCtx.newPage(); run.watch(o, ' (saved table)');
        await open(o, url);
        const chooser = o.waitForEvent('filechooser');
        await (touch ? o.locator('#lobby-open').tap() : o.click('#lobby-open'));
        await (await chooser).setFiles({ name: `hextable-${code}-2026-12-15.json`, mimeType: 'application/json', buffer: Buffer.from(saved) });
        await wait(o, () => window.hextable?.state?.entities, null, 20000);
        await openMenu(o, 'dm/file'); await openAdvanced(o);
        await wait(o, () => !document.getElementById('dm-models').hidden && /Saved with Smoke host pack \(version 1\)\. Load it to see its models\./.test(document.getElementById('mp-saved')?.textContent ?? ''), null, 15000);
        const shown = await o.evaluate(() => { const e = document.getElementById('mp-saved'), r = e.getBoundingClientRect(); return { vis: !e.hidden && r.width > 0, over: document.documentElement.scrollWidth > innerWidth }; });
        if (!shown.vis || shown.over) throw new Error(`the note is not shown, or the page scrolls sideways: ${JSON.stringify(shown)}`);
        await shot(o, '4-saved-note');
        await o.setInputFiles('#mp-file', { name: 'smoke-host.zip', mimeType: 'application/zip', buffer: Buffer.from(zip, 'base64') });
        await wait(o, () => /will load/.test(document.getElementById('mp-status').textContent) && document.getElementById('mp-saved').hidden, null, 30000);
        await closeMenu(o);
      });
    } finally { await dmCtx.close(); await plCtx.close(); }
  });
}

export default async function (browser, url) {
  await host(browser, url, 'modelhost: a DM\'s pack at a table, 1280x800 player', { viewport: { width: 1280, height: 800 } });
  await host(browser, url, 'modelhost: a DM\'s pack at a table, 390x844 touch player', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
}
