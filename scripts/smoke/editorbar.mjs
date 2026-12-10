import { sleep, scenario, wait, state, waitShown, open, playSolo, closePanels, openTab } from './lib.mjs';

// #738: while the map editor is open its bar stands clear of the token and its undo and redo arrows. Every control of the bar, at its centre, is
// what a tap there reaches (elementFromPoint), not the token, a chip or anything else.
const SIZES = [['1280x800', { viewport: { width: 1280, height: 800 } }], ['390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }], ['2560x1440', { viewport: { width: 2560, height: 1440 } }]];

export default async function editorbar(browser, url) {
  for (const [name, opts] of SIZES) {
    await scenario(`editor bar clear of the token at ${name}`, async (run) => {
      const ctx = await browser.newContext(opts);
      await ctx.addInitScript(() => { try { if (localStorage.getItem('hextable.seen.ring') === null) localStorage.setItem('hextable.seen.ring', 'true'); } catch { /* storage unavailable */ } });
      const page = await ctx.newPage();
      run.watch(page);
      try {
        await run.do('open the editor', async () => {
          await open(page, url); await playSolo(page); await closePanels(page);
          await openTab(page, 'dm'); await waitShown(page, '#dm');
          await page.click('#dm-edit'); await waitShown(page, '#editor');
          await sleep(500);
        });
        await run.do('every visible control of the bar is on top at its centre, and the token and chips are not over the bar', async () => {
          const bad = await page.evaluate(() => {
            const ed = document.getElementById('editor'), out = [], eb = ed.getBoundingClientRect();
            for (const el of ed.querySelectorAll('button, select, input')) {
              const r = el.getBoundingClientRect(); if (!r.width || !r.height || el.closest('[hidden]')) continue;
              if (r.bottom <= eb.top || r.top >= eb.bottom || r.right <= eb.left || r.left >= eb.right) continue;       // scrolled out of the bar
              const x = r.left + r.width / 2, y = Math.min(Math.max(r.top + r.height / 2, eb.top + 1), eb.bottom - 1);
              if (y < r.top || y > r.bottom) continue;
              const top = document.elementFromPoint(x, y);
              if (top !== el && !el.contains(top) && !(top && top.closest('label') === el.closest('label') && top.closest('label'))) out.push(`${el.id || el.textContent.trim().slice(0, 20)} under ${top?.id || top?.tagName}`);
            }
            const over = (id) => { const e = document.getElementById(id); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.left < eb.right && r.right > eb.left && r.top < eb.bottom && r.bottom > eb.top; };
            for (const id of ['btn-menu', 'chips']) if (over(id)) out.push(`${id} overlaps the bar`);
            return out;
          });
          if (bad.length) throw new Error(bad.join('; '));
        });
      } finally { await ctx.close(); }
    });
  }
  // #1588: the Properties form's Links. A locked chest is linked to the Poisoned Needle beside it: "Sets it off" appears only for the state the needle goes off into,
  // "Only when opened with a tool" names the pick, the list says "When picked: ... goes off", and what is saved passes the linter (the engine takes the map edit only if it does).
  for (const [name, opts] of SIZES.slice(0, 2)) {
    await scenario(`a link that sets a needle off, from the editor, at ${name}`, async (run) => {
      const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
      await ctx.addInitScript(() => { try { if (localStorage.getItem('hextable.seen.ring') === null) localStorage.setItem('hextable.seen.ring', 'true'); } catch { /* storage unavailable */ } });
      const page = await ctx.newPage();
      run.watch(page);
      const tapHex = async (q, r) => {
        for (let i = 0; i < 3; i++) await page.evaluate(([q, r]) => {      // bring the hex to the middle of the strip above the editor
          const R = window.hextable.R, s = R.screenOf({ q, r, z: 0 }), top = document.querySelector('#editor').getBoundingClientRect().top;
          const a = R.planePoint(s.x, s.y, 0), b = R.planePoint(innerWidth / 2, Math.min(top, innerHeight) / 2, 0);
          R.cam.x += (a[0] - b[0]) * Math.sqrt(3) / 5; R.cam.z += (a[1] - b[1]) * Math.sqrt(3) / 5; R.cam.goal = null;
        }, [q, r]).then(() => sleep(400));
        const s = await page.evaluate(([q, r]) => window.hextable.R.screenOf({ q, r, z: 0 }), [q, r]);
        if (touch) await page.touchscreen.tap(s.x, s.y); else await page.mouse.click(s.x, s.y);
      };
      const chest = () => state(page, (S) => S.map.objects.find((o) => o.id === 'chest'));
      try {
        await run.do('load a map with a locked chest and a needle, open Properties, tap the chest', async () => {
          await open(page, url); await playSolo(page); await closePanels(page);
          await page.evaluate(async () => {
            const ring = (n) => { const o = {}; for (let q = -n; q <= n; q++) for (let r = Math.max(-n, -q - n); r <= Math.min(n, -q + n); r++) o[`${q},${r}`] = { t: 'stone' }; return o; };
            const { newMap } = await import('./shared/map.js');
            const map = newMap({ id: 'lk', name: 'Links', starts: [{ q: -3, r: 0 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: ring(5) }],
              objects: [{ id: 'chest', def: 'chest', level: 'ground', at: { q: 1, r: 0 }, state: 'locked' }, { id: 'needle', def: 'poisoned-needle', level: 'ground', at: { q: 1, r: -1 }, state: 'hidden' }] });
            await window.hextable.act({ type: 'loadMap', map });
          });
          await wait(page, () => window.hextable.state.map.id === 'lk');
          await openTab(page, 'dm'); await waitShown(page, '#dm');
          await page.click('#dm-edit'); await waitShown(page, '#editor');
          await page.click('#ed-tools [data-tool="props"]');
          await sleep(500);
          await tapHex(1, 0); await waitShown(page, '#ed-form select[name="state"]');
        });
        await run.do('pick the needle: Sets it off is offered for Sprung only, and the tool choice only once it is ticked', async () => {
          await page.click('#ed-picklink'); await tapHex(1, -1);
          await waitShown(page, '#ed-form select[name="sets"]');
          await page.selectOption('select[name="when"]', 'closed');
          for (const [st, want] of [['found', false], ['sprung', true]]) {
            await page.selectOption('select[name="sets"]', st); await sleep(150);
            if ((await page.$('input[name="fires"]') !== null) !== want) throw new Error(`Sets it off for "${st}" should be ${want ? 'offered' : 'absent'}`);
          }
          if (await page.$('input[name="only"]')) throw new Error('the tool choice shows before Sets it off is ticked');
          await page.check('input[name="fires"]'); await waitShown(page, 'input[name="only"]');
          await page.check('input[name="only"]'); await waitShown(page, '[data-use="pick"]');
          const names = await page.$$eval('[data-use]', (els) => els.map((e) => e.dataset.use));
          if (names.join() !== 'pick') throw new Error(`uses offered: ${names}`);
        });
        await run.do('every control is at least 44px to tap and the form does not scroll the page sideways', async () => {
          const bad = await page.evaluate(() => {
            const out = [];
            for (const el of document.querySelectorAll('#ed-form .ed-check, #ed-form #ed-addlink')) { const r = el.getBoundingClientRect(); if (r.height < 43 || r.right > innerWidth + 1) out.push(`${el.textContent.trim().slice(0, 24)} ${Math.round(r.width)}x${Math.round(r.height)}`); }
            if (document.documentElement.scrollWidth > innerWidth + 1) out.push('page scrolls sideways');
            return out;
          });
          if (bad.length) throw new Error(bad.join('; '));
        });
        await run.do('Add link: the list says "When picked: ... goes off"; Save: the map carries the link and the engine took it', async () => {
          await page.click('#ed-addlink');
          await wait(page, () => /When picked: .*Poisoned Needle.* goes off/.test(document.querySelector('#ed-form .ed-links li')?.textContent ?? ''));
          await page.click('#ed-form button.go');
          await wait(page, () => window.hextable.state.map.objects.find((o) => o.id === 'chest').links?.length === 1);
          const lk = (await chest()).links[0];
          if (JSON.stringify(lk) !== JSON.stringify({ object: 'needle', when: 'closed', sets: 'sprung', fires: true, uses: ['pick'] })) throw new Error(`link: ${JSON.stringify(lk)}`);
        });
      } finally { await ctx.close(); }
    });
  }
}
