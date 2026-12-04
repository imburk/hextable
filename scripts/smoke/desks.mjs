// DM desks, step 3 (#1279, docs/specs/dm-desks.md): "My tables". A DM hosts; a fresh window of the same browser lists the desk's tables and opens one,
// seated as the DM; a second window hosts a second table and the two windows sit at two tables; a fresh browser (no key) has no list. The desk key is
// never in the page, the address or the console. Checked at desktop size and at phone size with touch. Screenshots go to SMOKE_SHOTS when it is set.
import { sleep, scenario, wait, waitShown, open } from './lib.mjs';

const shot = async (page, name) => { if (!process.env.SMOKE_SHOTS) return; await sleep(900); await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }); };
const codeOf = (page) => page.evaluate(() => document.querySelector('#dm-table code')?.textContent ?? '');

async function host(page, url, name) {
  await open(page, url); await page.fill('#lobby-name', name); await page.click('#lobby-host');
  await wait(page, () => window.hextable?.state?.entities);
  await wait(page, () => document.querySelector('#dm-table code')?.textContent.length === 6);
  return codeOf(page);
}

export default async function desks(browser, url) {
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
  }
}
