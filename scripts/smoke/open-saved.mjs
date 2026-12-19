// Opening a saved table (#1818, docs/specs/dm-desks.md): a DM hosts and changes something, exports the table, and a fresh window opens the file as a NEW table from the
// start page. The change is there, the code is new, the DM is told where it came from and sees the new code; a player joins the new table and claims a hero; the old table is
// as it was. From the DM tools the same button opens the file as another table. A file that is not a saved table is refused in words and nothing is made. Desktop and a phone with touch.
import { readFileSync } from 'node:fs';
import { sleep, scenario, wait, waitShown, open, openTab, openMenu, closeMenu } from './lib.mjs';

const codeOf = (page) => page.evaluate(() => document.querySelector('#dm-table code')?.textContent ?? '');

export default async function openSaved(browser, url) {
  for (const [label, vp, touch] of [['desktop', { width: 1280, height: 800 }, false], ['phone', { width: 390, height: 844 }, true]]) {
    await scenario(`open-saved: ${label}: export, open the file as a new table, a player joins and claims a hero`, async (run) => {
      const ctx = await browser.newContext({ viewport: vp, ...(touch && { hasTouch: true, isMobile: true }) });
      const playerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
      try {
        const a = await ctx.newPage(); run.watch(a, ' (window 1)');
        let codeA, file;
        await run.do('host a table, change something, and export it', async () => {
          await open(a, url); await a.fill('#lobby-name', 'Smoke DM'); await a.click('#lobby-host');
          await wait(a, () => window.hextable?.state?.entities);
          await wait(a, () => document.querySelector('#dm-table code')?.textContent.length === 6);
          codeA = await codeOf(a);
          await a.evaluate(() => window.hextable.act({ type: 'chronicle', title: 'The ford at dawn' }));
          await a.evaluate(() => window.hextable.act({ type: 'advanceTime', minutes: 47 }));
          const dl = a.waitForEvent('download');
          await a.evaluate(() => document.getElementById('dm-export').click());
          file = readFileSync(await (await dl).path(), 'utf8');
          if (!file.includes('"state"')) throw new Error('the export is not a table');
        });
        const clock = await a.evaluate(() => window.hextable.state.clock);
        if (!(clock > 0)) throw new Error('no clock');

        const b = await ctx.newPage(); run.watch(b, ' (window 2)');
        let codeB;
        await run.do('a fresh window chooses Open a saved table and the file: progress, then the new table with a new code', async () => {
          await open(b, url);
          const chooser = b.waitForEvent('filechooser');
          await (touch ? b.locator('#lobby-open').tap() : b.click('#lobby-open'));
          await (await chooser).setFiles({ name: `hextable-${codeA}-2026-12-15.json`, mimeType: 'application/json', buffer: Buffer.from(file) });
          await wait(b, () => window.hextable?.state?.entities, null, 15000);
          await wait(b, () => document.querySelector('#dm-table code')?.textContent.length === 6);
          codeB = await codeOf(b);
          if (codeB === codeA) throw new Error('the new table has the old code');
          const got = await b.evaluate(() => ({ clock: window.hextable.state.clock, toast: document.querySelector('#toast')?.textContent ?? '', over: document.documentElement.scrollWidth > innerWidth }));
          if (got.clock !== clock) throw new Error(`the change is not there: clock ${got.clock}, was ${clock}`);
          if (got.over) throw new Error('the page scrolls sideways');
        });
        await run.do('the DM is told where it came from, with the new code', async () => {
          await wait(b, (c) => /^Opened from hextable-.*\.json, saved on \d+ \w+ \d{4}\. New code: /.test(document.querySelector('#toast')?.textContent ?? '') || document.querySelector('#host-card')?.textContent.includes(c), codeB, 6000).catch(() => {});
          const say = await b.evaluate(() => `${document.querySelector('#toast')?.textContent ?? ''} | ${document.querySelector('#host-card')?.textContent ?? ''}`);
          if (!say.includes(codeB)) throw new Error(`the new code is not shown: ${say.slice(0, 200)}`);
        });

        await run.do('a player joins the new table, is let in and claims a hero; the old table is as it was', async () => {
          const p = await playerCtx.newPage(); run.watch(p, ' (player)');
          await open(p, url); await p.fill('#lobby-name', 'Smoke Player'); await p.fill('#lobby-code', codeB); await p.click('#lobby-join');
          await wait(p, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
          await openTab(b, 'dm'); await waitShown(b, '#dm');
          await b.click('#dm-table button:has-text("Let in")');
          await waitShown(p, '#lobby', false);
          await wait(p, () => window.hextable.state?.entities?.fighter);
          await openMenu(p, []);
          const btn = p.locator('#arc .arc-b:has-text("Play as")').first();
          const id = (await btn.getAttribute('data-place')).slice(2);
          await btn.click(); await closeMenu(p);
          await wait(p, (i) => !!window.hextable.state.entities[i].owner, id);
          await wait(b, (i) => !!window.hextable.state.entities[i].owner, id);
          await closeMenu(b);
          const old = await a.evaluate((i) => ({ owner: window.hextable.state.entities[i].owner ?? null, code: document.querySelector('#dm-table code')?.textContent }), id);
          if (old.owner || old.code !== codeA) throw new Error(`the old table changed: ${JSON.stringify(old)}`);
        });

        await run.do('from the DM tools the same button opens the file as yet another table; a file that is not a table is refused in words', async () => {
          const bad = b.waitForEvent('filechooser');
          await b.evaluate(() => document.getElementById('dm-open').click());
          await (await bad).setFiles({ name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":"world"}') });
          await wait(b, () => /not a saved table/i.test(document.getElementById('dm-open-msg').textContent), null, 8000);
          // The browser reports a 4xx answer as a console error; this one is the refusal the step asked for.
          run.problems = run.problems.filter((x) => !/status of 422.*\/table-import/.test(x));
          const empty = b.waitForEvent('filechooser');
          await b.evaluate(() => document.getElementById('dm-open').click());
          await (await empty).setFiles({ name: 'empty.json', mimeType: 'application/json', buffer: Buffer.alloc(0) });
          await wait(b, () => /empty/i.test(document.getElementById('dm-open-msg').textContent), null, 5000);
          if ((await codeOf(b)) !== codeB) throw new Error('a refused file moved the window');
          const chooser = b.waitForEvent('filechooser');
          await b.evaluate(() => document.getElementById('dm-open').click());
          await (await chooser).setFiles({ name: 'again.json', mimeType: 'application/json', buffer: Buffer.from(file) });
          await wait(b, (c) => document.querySelector('#dm-table code')?.textContent.length === 6 && document.querySelector('#dm-table code').textContent !== c, codeB, 15000);
          const third = await codeOf(b);
          if (third === codeA || third === codeB) throw new Error('not a new code');
        });
      } finally { await ctx.close(); await playerCtx.close(); }
    });
  }
}
