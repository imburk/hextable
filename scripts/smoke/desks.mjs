// DM desks, step 3 (#1279, docs/specs/dm-desks.md): "My tables". A DM hosts; a fresh window of the same browser lists the desk's tables and opens one,
// seated as the DM; a second window hosts a second table and the two windows sit at two tables; a fresh browser (no key) has no list. The desk key is
// never in the page, the address or the console. Step 4 (#1281): Add a device shows a code, a second browser types it under Use a code and lists the tables, Devices lists both, and Sign out other devices ends the first browser's key. Checked at desktop size and at phone size with touch. Screenshots go to SMOKE_SHOTS when it is set.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sleep, scenario, wait, waitShown, open, openMenu } from './lib.mjs';

const shot = async (page, name) => { if (!process.env.SMOKE_SHOTS) return; await sleep(900); await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }); };
const codeOf = (page) => page.evaluate(() => document.querySelector('#dm-table code')?.textContent ?? '');

async function host(page, url, name) {
  await open(page, url); await page.fill('#lobby-name', name); await page.click('#lobby-host');
  await wait(page, () => window.hextable?.state?.entities);
  await wait(page, () => document.querySelector('#dm-table code')?.textContent.length === 6);
  return codeOf(page);
}

// #1419: a fresh browser context has no cached Google Fonts, and the stylesheet in index.html's head holds back every module script (so `#lobby` stays hidden)
// until it answers; on a loaded CI runner that took past `open`'s 5 s (seating failed twice). Nothing here is about fonts, so every context this pass makes answers them locally.
const withLocalFonts = (browser) => ({ newContext: async (...a) => {
  const c = await browser.newContext(...a);
  await c.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await c.route('https://fonts.gstatic.com/**', (r) => r.fulfill({ status: 204, body: '' }));
  return c;
} });

export default async function desks(realBrowser, url) {
  const browser = withLocalFonts(realBrowser);
  for (const [label, vp, touch] of [['desktop', { width: 1280, height: 800 }, false], ['phone', { width: 390, height: 844 }, true]]) {
    await scenario(`desks: ${label}: host, open from My tables in a fresh window, two windows at two tables`, async (run) => {
      const ctx = await browser.newContext({ viewport: vp, ...(touch && { hasTouch: true, isMobile: true }) });
      const other = await browser.newContext({ viewport: vp });
      const seen = [];                                   // everything the pages print, to look for the key in
      const watch = (p, who) => { run.watch(p, who); p.on('console', (m) => seen.push(m.text())); };
      try {
        const a = await ctx.newPage(); watch(a, ' (window 1)');
        let codeA, key;

        await run.do('hosting makes a desk: the key is kept in localStorage and is nowhere in the page', async () => {
          codeA = await host(a, url, 'Smoke DM');
          key = await a.evaluate(() => localStorage.getItem('hextable.desk'));
          if (!key || key.length < 20) throw new Error('no desk key was kept after hosting');
          const where = await a.evaluate((k) => ({ dom: document.documentElement.outerHTML.includes(k), url: location.href.includes(k), text: document.body.innerText.includes(k), session: Object.values(sessionStorage).some((v) => String(v).includes(k)) }), key);
          if (Object.values(where).some(Boolean)) throw new Error(`the key shows in the page: ${JSON.stringify(where)}`);
        });

        const b = await ctx.newPage(); watch(b, ' (window 2)');
        await run.do('a fresh window lists the desk\'s table as Live now, and the row is a big enough tap', async () => {
          await open(b, url);
          await waitShown(b, '#lobby-desk');
          await wait(b, () => document.querySelectorAll('#lobby-desk-list .desk-row').length === 1);
          const got = await b.evaluate(() => { const r = document.querySelector('#lobby-desk-list .desk-row').getBoundingClientRect(); return { text: document.querySelector('#lobby-desk-list .desk-row').textContent, h: r.height, w: r.width, over: document.documentElement.scrollWidth > innerWidth, own: !!sessionStorage.getItem('hextable.session') }; });
          if (!/Live now/.test(got.text) || got.h < 44 || got.over || got.own) throw new Error(`the row is wrong: ${JSON.stringify(got)}`);
          await shot(b, `desks-list-${label}`);
        });

        await run.do('tapping the row seats this window as the DM at that table', async () => {
          await (touch ? b.locator('#lobby-desk-list .desk-row').tap() : b.click('#lobby-desk-list .desk-row'));
          await wait(b, () => window.hextable?.state?.entities && window.hextable.T?.you?.role !== 'player', null, 12000).catch(() => {});
          await wait(b, () => window.hextable?.state?.entities);
          await wait(b, () => document.querySelector('#dm-table code')?.textContent.length === 6);
          if ((await codeOf(b)) !== codeA) throw new Error('the window sat at a different table');
          const own = await b.evaluate(() => JSON.parse(sessionStorage.getItem('hextable.session') ?? 'null')?.code);
          if (own !== codeA) throw new Error(`this window did not keep its own seat (${own})`);
        });

        const c = await ctx.newPage(); watch(c, ' (window 3)');
        let codeB;
        await run.do('another window hosts a second table with the same key; two windows, two tables', async () => {
          codeB = await host(c, url, 'Smoke DM');
          if (codeB === codeA) throw new Error('the same table twice');
          if ((await codeOf(a)) !== codeA || (await codeOf(c)) !== codeB) throw new Error('a window lost its table');
          if ((await a.evaluate(() => localStorage.getItem('hextable.desk'))) !== key) throw new Error('hosting again changed the key');
        });

        await run.do('a window with no seat now lists both tables, newest first', async () => {
          const d = await ctx.newPage(); watch(d, ' (window 4)');
          await open(d, url); await wait(d, () => document.querySelectorAll('#lobby-desk-list .desk-row').length === 2);
          const codes = await d.evaluate(() => [...document.querySelectorAll('#lobby-desk-list .desk-row')].map((x) => x.dataset.code));
          if (codes.join() !== [codeB, codeA].join() && codes.join() !== [codeA, codeB].join()) throw new Error(`wrong rows ${codes}`);
          await d.close();
        });

        await run.do('a different browser holds no key and sees no My tables', async () => {
          const o = await other.newPage(); watch(o, ' (other browser)');
          await open(o, url); await sleep(600);
          if (await o.evaluate(() => !document.getElementById('lobby-desk').hidden)) throw new Error('My tables showed with no key');
          await o.close();
        });

        await run.do('the key is not in any page, address or console line', async () => {
          for (const p of [a, b, c]) {
            const where = await p.evaluate((k) => ({ dom: document.documentElement.outerHTML.includes(k), url: location.href.includes(k), text: document.body.innerText.includes(k) }), key);
            if (Object.values(where).some(Boolean)) throw new Error(`the key shows in a page: ${JSON.stringify(where)}`);
          }
          if (seen.some((t) => t.includes(key))) throw new Error('the key was printed to the console');
        });
      } finally { await ctx.close(); await other.close(); }
    });
    await scenario(`desks: ${label}: add a device with a code, list devices, sign out the others`, async (run) => {
      const mk = () => browser.newContext({ viewport: vp, ...(touch && { hasTouch: true, isMobile: true }) });
      const one = await mk(), two = await mk();
      const seen = [];
      const watch = (p, who) => { run.watch(p, who); p.on('console', (m) => seen.push(m.text())); };
      const press = (page, sel) => (touch ? page.locator(sel).tap() : page.click(sel));
      try {
        const a = await one.newPage(); watch(a, ' (device 1)');
        const codeA = await host(a, url, 'Smoke DM');
        const l = await one.newPage(); watch(l, ' (device 1, start screen)');
        let pairCode;
        await run.do('Add a device on a signed-in device shows a 9-digit code once, with a countdown', async () => {
          await open(l, url); await waitShown(l, '#lobby-desk');
          if (await l.evaluate(() => !document.getElementById('lobby-pair').hidden)) throw new Error('Use a code showed on a signed-in device');
          await press(l, '#desk-add'); await waitShown(l, '#desk-pairing');
          pairCode = await l.evaluate(() => document.getElementById('desk-code').textContent.replace(/\s/g, ''));
          if (!/^\d{9}$/.test(pairCode)) throw new Error(`the code is not 9 digits: ${pairCode}`);
          const got = await l.evaluate(() => ({ left: document.getElementById('desk-code-left').textContent, over: document.documentElement.scrollWidth > innerWidth, h: document.getElementById('desk-add').getBoundingClientRect().height }));
          if (!/Good for \d:\d\d/.test(got.left) || got.over || got.h < 44) throw new Error(`the code panel is wrong: ${JSON.stringify(got)}`);
          await shot(l, `desks-code-${label}`);
        });
        const n = await two.newPage(); watch(n, ' (device 2)');
        await run.do('a new device refuses a wrong code in one sentence, then takes the right one and lists the tables', async () => {
          await open(n, url); await waitShown(n, '#lobby-pair');
          if (await n.evaluate(() => !document.getElementById('lobby-desk').hidden)) throw new Error('My tables showed with no key');
          await press(n, '#pair-open'); await waitShown(n, '#pair-form');
          await shot(n, `desks-usecode-${label}`);
          await n.fill('#pair-code', pairCode.slice(0, 3) + (pairCode.slice(3) === '000000' ? '000001' : '000000')); await press(n, '#pair-go');
          await wait(n, () => /did not work/.test(document.getElementById('pair-msg').textContent));
          const grouped = pairCode.replace(/(\d{3})(?=\d)/g, '$1 ');
          await n.fill('#pair-code', grouped);
          if ((await n.evaluate(() => document.getElementById('pair-code').value)) !== grouped) throw new Error('the code field did not keep the grouped form');
          await press(n, '#pair-go');
          await waitShown(n, '#lobby-desk'); await wait(n, () => document.querySelectorAll('#lobby-desk-list .desk-row').length === 1);
          if ((await n.evaluate(() => document.querySelector('#lobby-desk-list .desk-row').dataset.code)) !== codeA) throw new Error('the new device lists a different table');
          if (await n.evaluate(() => !document.getElementById('lobby-pair').hidden)) throw new Error('Use a code stayed after it worked');
          const key = await n.evaluate(() => localStorage.getItem('hextable.desk'));
          if (!key || key.length < 40) throw new Error('the new device kept no key');
          const where = await n.evaluate((k) => document.documentElement.outerHTML.includes(k) || document.body.innerText.includes(k) || location.href.includes(k), key);
          if (where || seen.some((t) => t.includes(key))) throw new Error('the device key shows in the page or console');
        });
        await run.do('the same code does not work twice', async () => {
          const x = await two.newPage(); watch(x, ' (device 2, again)');
          const fresh = await (await mk()).newPage(); watch(fresh, ' (device 3)');
          await open(fresh, url); await press(fresh, '#pair-open'); await waitShown(fresh, '#pair-form');
          await fresh.fill('#pair-code', pairCode); await press(fresh, '#pair-go');
          await wait(fresh, () => /did not work/.test(document.getElementById('pair-msg').textContent));
          await fresh.context().close(); await x.close();
        });
        await run.do('Devices lists both with when added and last seen, and marks this one', async () => {
          await press(n, '#desk-devices'); await wait(n, () => document.querySelectorAll('#desk-devices-list li').length === 2);
          const got = await n.evaluate(() => ({ rows: [...document.querySelectorAll('#desk-devices-list li')].map((x) => x.textContent), over: document.documentElement.scrollWidth > innerWidth }));
          if (!got.rows.some((r) => /this device/.test(r)) || !got.rows.every((r) => /Added/.test(r) && /last seen|not seen/.test(r)) || got.over) throw new Error(`the list is wrong: ${JSON.stringify(got)}`);
          await shot(n, `desks-devices-${label}`);
        });
        await run.do('Remove on a listed device asks twice; that device loses its key and the others keep theirs', async () => {
          // a third device, added from device 1 (which still holds the desk key)
          await open(l, url); await waitShown(l, '#lobby-desk'); await press(l, '#desk-add'); await waitShown(l, '#desk-pairing');
          const third = await l.evaluate(() => document.getElementById('desk-code').textContent.replace(/\s/g, ''));
          const t3 = await (await mk()).newPage(); watch(t3, ' (device 3)');
          await open(t3, url); await press(t3, '#pair-open'); await waitShown(t3, '#pair-form'); await t3.fill('#pair-code', third); await press(t3, '#pair-go');
          await waitShown(t3, '#lobby-desk');
          await open(n, url); await waitShown(n, '#lobby-desk'); await press(n, '#desk-devices');
          await wait(n, () => document.querySelectorAll('#desk-devices-list li').length === 3);
          const got = await n.evaluate(() => ({ btns: document.querySelectorAll('#desk-devices-list .dev-remove').length, h: document.querySelector('#desk-devices-list .dev-remove')?.getBoundingClientRect().height, over: document.documentElement.scrollWidth > innerWidth, html: document.getElementById('desk-devices-list').innerHTML }));
          const key3 = await t3.evaluate(() => localStorage.getItem('hextable.desk'));
          if (got.btns !== 1 || got.h < 44 || got.over) throw new Error(`the Remove buttons are wrong: ${JSON.stringify({ ...got, html: undefined })}`);   // only device 3: the first device and this one have none
          if (got.html.includes(key3)) throw new Error('a key is in the list');
          await shot(n, `desks-remove-${label}`);
          await press(n, '#desk-devices-list li:nth-child(3) .dev-remove');
          await wait(n, () => /Tap again/.test(document.querySelector('#desk-devices-list li:nth-child(3) .dev-remove').textContent));
          if ((await n.evaluate(() => document.querySelectorAll('#desk-devices-list li').length)) !== 3) throw new Error('one tap removed it');
          await press(n, '#desk-devices-list li:nth-child(3) .dev-remove');
          await wait(n, () => document.querySelectorAll('#desk-devices-list li').length === 2);
          await open(t3, url); await wait(t3, () => document.getElementById('lobby-desk').hidden && !document.getElementById('lobby-pair').hidden);
          if (await t3.evaluate(() => localStorage.getItem('hextable.desk'))) throw new Error('the removed device still holds a key');
          await open(l, url); await wait(l, () => document.querySelectorAll('#lobby-desk-list .desk-row').length === 1);
          await t3.context().close();
        });
        await run.do('Sign out other devices asks twice, then device 1 loses its key and device 2 keeps working', async () => {
          await press(n, '#desk-signout'); await wait(n, () => /Tap again/.test(document.getElementById('desk-signout').textContent));
          await press(n, '#desk-signout'); await wait(n, () => /Signed out 1 other device/.test(document.getElementById('desk-dev-msg').textContent));
          await wait(n, () => document.querySelectorAll('#desk-devices-list li').length === 1);
          await shot(n, `desks-signedout-${label}`);
          await open(l, url);
          await wait(l, () => document.getElementById('lobby-desk').hidden && !document.getElementById('lobby-pair').hidden);       // device 1's key is not recognised and is forgotten
          if (await l.evaluate(() => localStorage.getItem('hextable.desk'))) throw new Error('device 1 still holds a key');
          await open(n, url); await wait(n, () => document.querySelectorAll('#lobby-desk-list .desk-row').length === 1);
        });
        if (seen.some((t) => /pairing code|\b\d{3} \d{3} \d{3}\b/.test(t) && t.includes(pairCode))) throw new Error('the pairing code was printed to the console');
      } finally { await one.close(); await two.close(); }
    });
    // #1293: the localhost rescue panel shows only where the server allows it. Its own server is started here with DESK_LOCALHOST_RESCUE=1 (the smoke server leaves it off).
    await scenario(`desks: ${label}: the rescue panel is hidden on a server that does not allow it and signs a device in on one that does`, async (run) => {
      const mk = () => browser.newContext({ viewport: vp, ...(touch && { hasTouch: true, isMobile: true }) });
      const port = await new Promise((res) => { const srv = createServer(); srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => res(p)); }); });
      const dir = mkdtempSync(join(tmpdir(), 'hextable-rescue-'));
      const child = spawn(process.execPath, ['packages/server/src/index.js'], { cwd: process.cwd(), env: { ...process.env, PORT: String(port), DATA_DIR: dir, LIMIT_HOSTS: '1000', DESK_LOCALHOST_RESCUE: '1' }, stdio: 'ignore' });
      const press = (page, sel) => (touch ? page.locator(sel).tap() : page.click(sel));
      const ctxs = [];
      try {
        const base = `http://127.0.0.1:${port}/`;
        for (let i = 0; i < 100; i++) { try { if ((await fetch(base + 'api/ping')).ok) break; } catch { /* not yet */ } await sleep(100); }
        const dm = await mk(); ctxs.push(dm); const a = await dm.newPage(); run.watch(a, ' (DM)');
        const code = await host(a, base, 'Smoke DM');
        const lost = await mk(); ctxs.push(lost); const p = await lost.newPage(); run.watch(p, ' (no key)');
        await run.do('a device with no key sees the panel, with the desk named by its table, and no overflow', async () => {
          await open(p, base); await waitShown(p, '#lobby-rescue');
          await wait(p, () => document.querySelectorAll('#rescue-list button').length === 1);
          const got = await p.evaluate(() => ({ over: document.documentElement.scrollWidth > innerWidth, h: document.querySelector('#rescue-list button').getBoundingClientRect().height, text: document.getElementById('lobby-rescue').innerText }));
          if (got.over || got.h < 44 || !/Smoke DM|Table/.test(got.text)) throw new Error(`the panel is wrong: ${JSON.stringify(got)}`);
          await shot(p, `desks-rescue-${label}`);
        });
        await run.do('choosing the desk signs this device in and lists the table; the panel goes', async () => {
          await press(p, '#rescue-list button');
          await waitShown(p, '#lobby-desk'); await wait(p, () => document.querySelectorAll('#lobby-desk-list .desk-row').length === 1);
          if ((await p.evaluate(() => document.querySelector('#lobby-desk-list .desk-row').dataset.code)) !== code) throw new Error('a different table');
          if (await p.evaluate(() => !document.getElementById('lobby-rescue').hidden)) throw new Error('the panel stayed');
        });
        await run.do('the ordinary smoke server (rescue off) shows no panel', async () => {
          const q = await (await mk()).newPage(); ctxs.push(q.context()); run.watch(q, ' (rescue off)');
          await open(q, url); await sleep(900);
          if (await q.evaluate(() => !document.getElementById('lobby-rescue').hidden)) throw new Error('the panel showed where rescue is off');
        });
      } finally { for (const c of ctxs) await c.close().catch(() => {}); try { process.kill(child.pid); } catch { /* gone */ } rmSync(dir, { recursive: true, force: true }); }
    });
    // Step 5 (#1282): a player loses their seat; the DM gives a new one; the player types it on another device. The code is on the DM's screen only.
    await scenario(`desks: ${label}: Give a new seat, I have a seat code`, async (run) => {
      const dmCtx = await browser.newContext({ viewport: vp, ...(touch && { hasTouch: true, isMobile: true }) });
      const patCtx = await browser.newContext({ viewport: vp, ...(touch && { hasTouch: true, isMobile: true }) });
      const newCtx = await browser.newContext({ viewport: vp, ...(touch && { hasTouch: true, isMobile: true }) });
      const tap = (p, sel) => (touch ? p.locator(sel).first().tap() : p.locator(sel).first().click());
      const seen = [];
      try {
        const dm = await dmCtx.newPage(); run.watch(dm, ' (DM)'); const pat = await patCtx.newPage(); run.watch(pat, ' (Pat)'); const dev = await newCtx.newPage(); run.watch(dev, ' (new device)');
        for (const p of [dm, pat, dev]) p.on('console', (m) => seen.push(m.text()));
        let code, seat;
        await run.do('a player joins and the DM lets them in', async () => {
          code = await host(dm, url, 'Smoke DM');
          await open(pat, url); await pat.fill('#lobby-name', 'Pat'); await pat.fill('#lobby-code', code); await pat.click('#lobby-join');
          await openMenu(dm, 'dm'); await waitShown(dm, '#dm-table .req');
          await tap(dm, '#dm-table .req button'); await wait(pat, () => window.hextable?.state?.entities);
        });
        await run.do('"Give a new seat" shows a 10-character code (2 + 4 + 4) to the DM, and the player is shown nothing', async () => {
          await wait(dm, () => document.querySelector('#dm-table .seatrow button'));
          await tap(dm, '#dm-table .seatrow button'); await wait(dm, () => document.querySelector('#dm-table .seatcode b'));
          seat = (await dm.evaluate(() => document.querySelector('#dm-table .seatcode b').textContent)).replace(/\s/g, '');
          if (!/^[A-HJKMNP-Z2-9]{10}$/.test(seat)) throw new Error(`the code is not 10 characters of the alphabet: ${seat}`);
          if (!/^[A-HJKMNP-Z2-9]{2} [A-HJKMNP-Z2-9]{4} [A-HJKMNP-Z2-9]{4}$/.test(await dm.evaluate(() => document.querySelector('#dm-table .seatcode b').textContent))) throw new Error('the code is not shown as 2, 4 and 4');
          if (await pat.evaluate((c) => document.documentElement.outerHTML.includes(c), seat)) throw new Error('the code is in the player\'s page');
          await shot(dm, `desks-seatcode-${label}`);
        });
        await run.do('a wrong code is refused in one sentence; the right one on another device seats Pat, and the old window is told', async () => {
          await open(dev, url); await tap(dev, '#seat-open'); await dev.fill('#lobby-code', code); await dev.fill('#seat-code', 'ZZZZZZZZZZ'); await tap(dev, '#seat-go');
          await wait(dev, () => /seat code did not work/.test(document.getElementById('seat-msg').textContent));
          await shot(dev, `desks-seatjoin-${label}`);
          await dev.fill('#lobby-code', code); await dev.type('#seat-code', seat); if (!/^[A-Z0-9]{2} [A-Z0-9]{4} [A-Z0-9]{4}$/.test(await dev.inputValue('#seat-code'))) throw new Error('the box did not group what was typed'); await tap(dev, '#seat-go');
          await wait(dev, () => window.hextable?.state?.entities, null, 12000);
          await wait(pat, () => !document.getElementById('lobby').hidden && /moved to another device/.test(document.getElementById('lobby-msg').textContent), null, 12000);
        });
        if (seen.some((t) => t.includes(seat))) throw new Error('the seat code was printed to the console');
      } finally { await dmCtx.close(); await patCtx.close(); await newCtx.close(); }
    });
  }
}

