import { sleep, scenario, wait, open, playSolo, closePanels, spawnNear } from './lib.mjs';

// ---------- names in a heap of creatures (#1845, packages/client/labels.js) ----------
// Solo: the party and six foes put round one creature, so that the name labels would lie over each other. No two drawn names may meet (a name that gives way is
// drawn in no colour: `.label.nameless`, and its words stay in the page); the selected creature keeps its name; a place pill gives way to a name; the height tag of a
// creature whose name gave way is still on screen and still sends its tap. At 390x844 with touch and at 1280x800. SMOKE_SHOTS=<dir> saves a screenshot of each.
const SIZES = [['1280x800', { viewport: { width: 1280, height: 800 } }], ['390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]];

// The drawn labels, read from the page: for each, its name's box (null when it gave way, or the label is not shown), whether it gave way, its tag and its words.
const drawn = (page) => page.evaluate(() => [...document.querySelectorAll('#labels .label:not(.col-label)')].filter((l) => getComputedStyle(l).display !== 'none').map((l, i) => {
  const s = l.firstChild, r = s.getBoundingClientRect(), pill = l.querySelector('.lvl'), alt = l.querySelector('.alt');
  // #1851: the words and buttons a label draws that no name may lie under: the height tag, each mark ("Following" too, unless it is clear) and the level pill (unless it is clear). Bars may lie under a name: it is drawn over them.
  const seen = (x) => { if (!x || x.hidden) return null; const cs = getComputedStyle(x), q = x.getBoundingClientRect(); return cs.display === 'none' || cs.opacity === '0' || cs.visibility === 'hidden' || !q.width || !q.height ? null : [q.left, q.top, q.right, q.bottom]; };
  const parts = [seen(alt), seen(pill), ...[...l.querySelectorAll('.marks b')].map(seen)].filter(Boolean);
  return { i, words: s.textContent, gave: l.classList.contains('nameless'), box: [r.left, r.top, r.right, r.bottom], parts, pillShown: !pill.hidden && getComputedStyle(pill).opacity !== '0', alt: alt && !alt.hidden ? (({ left, top, width, height }) => ({ left, top, width, height }))(alt.getBoundingClientRect()) : null };
}));
const meets = (a, b) => a[0] < b[2] - 0.5 && b[0] < a[2] - 0.5 && a[1] < b[3] - 0.5 && b[1] < a[3] - 0.5;

export default async function labelheap(browser, url) {
  for (const [name, opts] of SIZES) {
    await scenario(`names in a heap at ${name}`, async (run) => {
      const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
      await ctx.addInitScript(() => { try { if (localStorage.getItem('hextable.seen.ring') === null) localStorage.setItem('hextable.seen.ring', 'true'); } catch { /* storage unavailable */ } });
      const page = await ctx.newPage();
      run.watch(page);
      const shot = (n) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/labelheap-${n}-${touch ? 'phone' : 'desktop'}.png` }).catch(() => {}) : null);
      let hero = null, heroName = null;
      try {
        await run.do('eight creatures in one heap, the camera on them', async () => {
          await open(page, url); await playSolo(page); await closePanels(page);
          hero = await page.evaluate(() => { const S = window.hextable.state; return Object.values(S.entities).find((e) => e.side === 'party').id; });
          for (let i = 0; i < 7; i++) await spawnNear(page, i % 2 ? 'imp' : i % 4 ? 'rat' : 'goblin-warrior', { near: hero, min: 1, radius: 2, name: `${i % 2 ? 'Imp' : 'Heap'} ${i + 1} of the long names` });
          // #1851: a gargoyle and an Archmage (a long bar of marks) in the heap, some of them following and one dodging: the marks over names.
          await spawnNear(page, 'gargoyle', { near: hero, min: 1, radius: 2, name: 'Gargoyle' }); await spawnNear(page, 'archmage', { near: hero, min: 1, radius: 2, name: 'Archmage 1' });
          heroName = await page.evaluate((id) => { const S = window.hextable.state, h = S.entities[id]; let n = 0; for (const e of Object.values(S.entities)) if (e.id !== id && e.side !== 'party' && n++ % 2 === 0) e.follow = id; Object.values(S.entities).find((e) => e.name === 'Gargoyle').cond.dodging = true; window.hextable.act({ type: 'advanceTime', minutes: 0.1 }); return h.name; }, hero);
          await page.evaluate((id) => { window.hextable.select(id); window.hextable.R.focus?.(id, true); window.hextable.R.zoom?.(1.6); }, hero);
          await sleep(1200);
          const n = (await drawn(page)).length;
          if (n < 10) throw new Error(`only ${n} labels are drawn`);
        });
        await run.do('where names would meet, some give way, and no two drawn names meet', async () => {
          await shot('after');
          const L = await drawn(page), named = L.filter((l) => !l.gave);
          console.log(`labelheap-count ${name}: ${named.length} of ${L.length} names kept`);
          if (!L.some((l) => l.gave)) throw new Error(`nothing gave way in this heap (is it a heap?): ${JSON.stringify(L.map((l) => [l.words, ...l.box.map(Math.round)]))}`);
          for (let i = 0; i < named.length; i++) for (let j = i + 1; j < named.length; j++) if (meets(named[i].box, named[j].box)) throw new Error(`the names "${named[i].words}" and "${named[j].words}" are drawn over each other: ${JSON.stringify([named[i].box, named[j].box])}`);
          for (const a of named) for (const b of L) if (a !== b) for (const q of b.parts) if (meets(a.box, q) && a.words !== heroName) throw new Error(`the name "${a.words}" is drawn under a bar, mark or tag of "${b.words}": ${JSON.stringify([a.box, q])}`);
          // What is really on top: with the labels made hit-testable, the element at points of a kept name is its own (a bar behind it is under it).
          const over = await page.evaluate(() => {
            const st = document.createElement('style'); st.textContent = '#labels, #labels * { pointer-events: auto !important; }'; document.head.append(st);
            const bad = [];
            for (const l of document.querySelectorAll('#labels .label:not(.col-label):not(.nameless)')) {
              if (getComputedStyle(l).display === 'none') continue;
              const r = l.firstChild.getBoundingClientRect();
              for (const [fx, fy] of [[0.15, 0.5], [0.5, 0.5], [0.85, 0.5], [0.3, 0.3], [0.7, 0.7]]) {
                const x = r.left + r.width * fx, y = r.top + r.height * fy;
                if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
                const e = document.elementFromPoint(x, y);
                if (e && !l.contains(e) && e.closest('#labels') && e.matches('.bar, .bar *, .breath, .breath *, .alt, .marks b:not(.followless .following), .lvl:not(.pillless .lvl), .label:not(.nameless) > span')) bad.push([l.firstChild.textContent, e.className || e.tagName, e.closest('.label')?.firstChild?.textContent]);
              }
            }
            st.remove(); return bad;
          });
          if (over.length) throw new Error(`a kept name has something drawn over it: ${JSON.stringify(over)}`);
          const sel = await page.evaluate((id) => { const nm = window.hextable.state.entities[id].name; const l = [...document.querySelectorAll('#labels .label')].find((x) => x.firstChild.textContent === nm); return !!l && !l.classList.contains('nameless'); }, hero);
          if (!sel) throw new Error('the selected creature lost its name');
        });
        await run.do('still: the same names the next frames (no flicker)', async () => {
          const key = async () => (await drawn(page)).map((l) => `${l.words}:${l.gave ? 0 : 1}`).sort().join('|');
          const a = await key(); await sleep(500); const b = await key();
          if (a !== b) throw new Error(`the names changed with nothing moving: ${a} / ${b}`);
        });
        await run.do('the words of a name that gave way stay in the page (a screen reader still has them)', async () => {
          const r = await page.evaluate(() => { const l = document.querySelector('#labels .label.nameless'); return l && { text: l.firstChild.textContent, color: getComputedStyle(l.firstChild).color, hidden: getComputedStyle(l.firstChild).visibility, display: getComputedStyle(l.firstChild).display }; });
          if (!r || !r.text || r.hidden !== 'visible' || r.display === 'none') throw new Error(`a name that gave way has no words left for a reader: ${JSON.stringify(r)}`);
        });
        await run.do('a height tag stays tappable when its creature\'s name gave way', async () => {
          // Flyers (imps) are lifted 5 ft; the one whose name gave way is the one asked.
          await page.evaluate(() => { const S = window.hextable.state; for (const e of Object.values(S.entities)) if (e.name.startsWith('Imp')) e.pos = { ...e.pos, z: e.pos.z + 5 }; window.hextable.act({ type: 'advanceTime', minutes: 0.1 }); });
          await sleep(900);
          const id = await page.evaluate(() => {
            const S = window.hextable.state; let pick = null;
            for (const l of document.querySelectorAll('#labels .label.nameless')) { const nm = l.firstChild.textContent; pick = Object.values(S.entities).find((e) => e.name === nm && e.name.startsWith('Imp') && e.pos.z > 0) ?? null; if (pick) break; }
            return pick?.id ?? null;
          });
          if (!id) throw new Error(`no flyer whose name gave way: ${JSON.stringify(await drawn(page).then((L) => L.filter((l) => /^Imp/.test(l.words)).map((l) => [l.words, l.gave, !!l.alt])))}`);
          const at = await page.evaluate((i) => { const nm = window.hextable.state.entities[i].name, l = [...document.querySelectorAll('#labels .label')].find((x) => x.firstChild.textContent === nm), a = l?.querySelector('.alt'); if (!a || a.hidden) return null; const r = a.getBoundingClientRect(); window.__tag = null; window.addEventListener('hextable-height-tag', (ev) => { window.__tag = ev.detail.id; }, { once: true }); return { x: r.left + r.width / 2, y: r.top + r.height / 2, gave: l.classList.contains('nameless'), on: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === a }; }, id);
          if (!at) throw new Error(`the height tag is not drawn: ${await page.evaluate((i) => JSON.stringify({ pos: window.hextable.state.entities[i].pos, el: [...document.querySelectorAll('#labels .label')].map((x) => [x.firstChild.textContent, x.querySelector('.alt').hidden, x.querySelector('.alt').textContent]) }), id)}`);
          await shot('tag');
          if (!at.on) throw new Error(`something else is over the height tag: ${JSON.stringify(at)}`);
          if (touch) await page.touchscreen.tap(at.x, at.y); else await page.mouse.click(at.x, at.y);
          await wait(page, (i) => window.__tag === i, id, 3000).catch(() => { throw new Error(`a tap on the height tag sent nothing (name gave way: ${at.gave})`); });
        });
      } finally { await ctx.close(); }
    });
  }

  // #1858: at Large on a phone, a name is whole on the screen, and Settings' first row is whole under the header of its open section.
  await scenario('names at the edge and Settings at Large, 390x844 with touch', async (run) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await ctx.addInitScript(() => { try { localStorage.setItem('hextable.seen.ring', 'true'); localStorage.setItem('hextable.uiSize', JSON.stringify('large')); } catch { /* storage unavailable */ } });
    const page = await ctx.newPage();
    run.watch(page);
    const shot = (n) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/labelheap-${n}.png` }).catch(() => {}) : null);
    try {
      await run.do('foes at both edges: every name whose creature is on the screen is whole, inside the margin', async () => {
        await open(page, url); await playSolo(page); await closePanels(page);
        const hero = await page.evaluate(() => Object.values(window.hextable.state.entities).find((e) => e.side === 'party').id);
        for (let i = 0; i < 6; i++) await spawnNear(page, i % 2 ? 'imp' : 'goblin-warrior', { near: hero, min: 3, radius: 6, name: `Armoured Flying Sword ${i + 1}` });
        await page.evaluate((id) => { window.hextable.select(id); window.hextable.R.focus?.(id, true); window.hextable.R.zoom?.(1.8); window.hextable.act({ type: 'advanceTime', minutes: 0.1 }); }, hero);
        await sleep(1500);
        await shot('edge-large');
        const r = await page.evaluate(() => {
          const vw = document.documentElement.clientWidth, e = window.hextable.ui.edge, R = window.hextable.R.inner ?? window.hextable.R, out = { vw, e, moved: 0, bad: [] };
          for (const a of R.actors.values()) {
            if (!a.at || a.el.style.display === 'none') continue;
            const q = a.el.firstChild.getBoundingClientRect(), x = a.at.x;
            if (a.dx) out.moved++;
            if (x >= 0 && x <= vw && (q.left < e.l - 1 || q.right > vw - e.r + 1)) out.bad.push([a.el.firstChild.textContent, Math.round(q.left), Math.round(q.right), Math.round(x)]);
          }
          return out;
        });
        if (r.bad.length) throw new Error(`names cut by the edge of the screen: ${JSON.stringify(r)}`);
        console.log(`labelheap-edge: ${r.moved} labels moved inward`);
        if (!r.moved) throw new Error('no label needed to move: the foes were not at the edges');
      });
      await run.do('Settings: a section opened again starts at its first row, whole below its header', async () => {
        await page.evaluate(async () => { await window.hextable.drawer.open('settings'); });
        await sleep(600);
        const first = () => page.evaluate(() => {
          const sec = document.querySelector('#settings > .acc-sec.open'), body = sec?.querySelector(':scope > .acc-body');
          if (!body) return null;
          const f = [...body.children].find((c) => c.getClientRects().length > 0), r = f.getBoundingClientRect();
          return { sec: sec.dataset.sec, rowTop: Math.round(r.top), bodyTop: Math.round(body.getBoundingClientRect().top), scrollTop: body.scrollTop, scrollable: body.scrollHeight > body.clientHeight + 4 };
        });
        for (const sec of ['display', 'dice', 'menu']) {
          await page.tap(`#settings .acc-bar[data-sec="${sec}"]`); await sleep(400);
          let r = await first();
          if (!r || r.rowTop < r.bodyTop - 1) throw new Error(`first open: the first row is under the header: ${JSON.stringify(r)}`);
          if (r.scrollable) {
            await page.evaluate(() => { document.querySelector('#settings > .acc-sec.open > .acc-body').scrollTop = 60; }); await sleep(200);
            await page.tap('#settings > .acc-sec.open > .acc-h > .acc-bar'); await sleep(400);       // shut it
            await page.tap(`#settings .acc-bar[data-sec="${sec}"]`); await sleep(400);               // open it again
            r = await first();
            if (!r || r.scrollTop !== 0 || r.rowTop < r.bodyTop - 1) { await shot(`settings-${sec}`); throw new Error(`opened again: the first row is under the header: ${JSON.stringify(r)}`); }
          }
          console.log(`labelheap-settings ${sec}: ${JSON.stringify(r)}`);
          await page.tap('#settings > .acc-sec.open > .acc-h > .acc-bar'); await sleep(300);
        }
        await page.tap('#settings .acc-bar[data-sec="display"]'); await sleep(400);
        await shot('settings-large');
      });
    } finally { await ctx.close(); }
  });
}
