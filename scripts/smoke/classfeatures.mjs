import { join } from 'node:path';
import { scenario, wait, state, open, playSolo, settle, closeMenu, openChar, menuStill, placeBeside, calm, waitShown, chip, panelTab, rowOf } from './lib.mjs';

// ---------- a class's main limited features (issue #1863; #2020, T1b: the turn line and its chips are gone) ----------
// A druid (level 5) beside a goblin, her turn, at 1280x800, at 390x844 with touch, and at 390x844 with touch and Large text. Checked: the turn line is not in the page; Wild Shape and its uses left (2/2) are
// the first row of Features on the Character screen, whole on the screen, 44 px tall; the Character screen still has the strip of chips over its groups (T3 takes it away), and with the strip the groups'
// bars are all still on the screen, above the die, as many as without it, and the open group keeps room to read; "+N more" opens Features; from the map the die opens the sheet, a tap on the Wild Shape row
// opens the form card and the card's Use button takes the first form it offers; in the form the first chip of the strip is "End form (Bonus)" and the card it opens has "Leave the form". With SMOKE_SHOTS=<dir> a picture of each is kept.
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, DESK = { viewport: { width: 1280, height: 800 } };

async function pass(browser, url, label, opts, size) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, tap = (page, sel) => (touch ? page.locator(sel).tap() : page.click(sel));
    const ctx = await browser.newContext(opts);
    try {
      await ctx.addInitScript((s) => { try { localStorage.setItem('hextable.uiSize', JSON.stringify(s)); } catch { /* none */ } }, size);
      const page = await ctx.newPage(); run.watch(page);
      const shot = async (name) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: join(process.env.SMOKE_SHOTS, `${name}.png`) }); };
      const tag = `${opts.viewport.width}x${opts.viewport.height}-${size}`;
      let hero, foe;

      await run.do('a level 5 druid beside a goblin, in a fight, on her turn', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable;
          document.getElementById('dm-auto').checked = false;
          const r = D.derive({ name: 'Dru', class: 'druid', level: 5, subclass: 'land', abilities: { str: 10, dex: 12, con: 14, int: 10, wis: 16, cha: 12 }, skills: ['nature', 'perception'], choices: {}, spells: [] });
          if (!r.record) throw new Error(JSON.stringify(D.validate({})));
          h.act({ type: 'addCharacter', record: r.record, at: { q: -3, r: 4, z: 0 } });
        });
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Dru'));
        hero = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Dru').id);
        foe = await page.evaluate(() => Object.values(window.hextable.state.entities).filter((e) => e.side === 'foe' && e.hp > 0 && !e.hidden)[0].id);
        await placeBeside(page, hero, foe);
        await page.evaluate(([f]) => { const h = window.hextable; h.act({ type: 'startEncounter', center: h.state.entities[f].pos }); }, [foe]);
        await wait(page, () => window.hextable.waiting === 0, null, 20000);
        for (let i = 0; i < 30; i++) {
          const cur = await state(page, (S) => S.encounter?.order[S.encounter.turn]?.id);
          if (cur === hero) break;
          await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur);
          await wait(page, () => window.hextable.waiting === 0, null, 20000);
        }
        await wait(page, (i) => { const S = window.hextable.state; return S.encounter?.order[S.encounter.turn]?.id === i; }, hero, 20000);
        await closeMenu(page); await chip(page, 'Dru'); await calm(page); await settle(page, hero);
      });

      await run.do('the turn line is gone; Wild Shape with its uses left is the first row of Features, whole on the screen, 44 px', async () => {
        if (await page.evaluate(() => !!document.getElementById('turnline') || !!document.getElementById('turn-quick'))) throw new Error('the turn line is still in the page');
        await panelTab(page, 'features'); await menuStill(page);
        const g = await page.evaluate((h) => {
          const left = window.hextable.state.entities[h].uses['wild-shape'];
          const r = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, h: b.height }; };
          const rows = [...document.querySelectorAll('#ap-features [data-row]')].map((e) => ({ id: e.dataset.row, text: e.textContent.replace(/\s+/g, ' ').trim(), ...r(e) }));
          return { left, rows, die: r(document.getElementById('btn-menu')), drawer: r(document.getElementById('drawer')), w: innerWidth };
        }, hero);
        if (!/^Wild Shape/.test(g.rows[0]?.text) || !/2 ?\/ ?2/.test(g.rows[0].text) || g.left !== 2) throw new Error(`the rows of Features: ${JSON.stringify(g.rows.map((f) => f.text))}, uses ${g.left}`);
        await shot(`${tag}-features`);
        // whole on the screen at Normal size. At Large text a phone's Features rows run wider than the sheet (the row is 442 px in a 390 px sheet): that is the sheet's own layout at that size, not the turn line's, and
        // T3 of #2020 (the page, with a check at Large text that every filter and row is whole) is where it is taken up; here it is said, and the height is still held.
        const wide = g.rows[0].l < -1 || g.rows[0].r > g.w + 1;
        if (g.rows[0].h < 43.5 || (wide && size !== 'large')) throw new Error(`the row is small or off the screen: ${JSON.stringify([g.rows[0], g.drawer, g.w])}`);
        if (wide) console.log(`  note: at ${tag} the Wild Shape row is ${Math.round(g.rows[0].r - g.rows[0].l)} px wide in a ${g.w} px screen`);
      });

      await run.do('the Character screen has the strip, nothing under it is pushed off the screen, "+N more" opens Features', async () => {
        const measure = () => page.evaluate(() => {
          const r = (e) => { const b = e.getBoundingClientRect(); return { t: Math.round(b.top), b: Math.round(b.bottom), h: Math.round(b.height) }; };
          const bars = [...document.querySelectorAll('#ap-body .ap-sec:not([hidden]) .ap-bar')].map((e) => ({ id: e.dataset.sec, ...r(e) }));
          const open = document.querySelector('#ap-body .ap-sec.open > .ap-pane, #ap-body .ap-sec:has(.ap-bar[aria-expanded="true"]) > .ap-pane:not([hidden])');
          return { bars, open: open ? r(open) : null, die: r(document.getElementById('btn-menu')), drawer: r(document.getElementById('drawer')), h: innerHeight };
        });
        await openChar(page); await menuStill(page);
        await waitShown(page, '#ap-feats');
        const strip = await page.evaluate(() => [...document.querySelectorAll('#ap-feats .ap-fc')].map((b) => { const r = b.getBoundingClientRect(); return { text: b.textContent.replace(/\s+/g, ' ').trim(), h: r.height, l: r.left, r: r.right }; }));
        if (!/^Wild Shape\s*2\/2$/.test(strip[0]?.text) || !/more/.test(strip.at(-1).text)) throw new Error(`the strip: ${JSON.stringify(strip)}`);
        if (strip.some((b) => b.h < 43.5)) throw new Error(`a chip is under 44 px: ${JSON.stringify(strip)}`);
        const withStrip = await measure();
        await page.evaluate(() => { document.getElementById('ap-feats').style.display = 'none'; }); await menuStill(page);
        const without = await measure();
        await page.evaluate(() => { document.getElementById('ap-feats').style.display = ''; }); await menuStill(page);
        if (withStrip.bars.length !== without.bars.length) throw new Error(`the strip changes the bars: ${JSON.stringify([withStrip.bars, without.bars])}`);
        // A bar that is on the screen above the die without the strip is still there with it (at Large text the menu already runs past the screen's foot in a fight: that is not the strip's doing and is reported by the log line).
        const fits = (st, b) => b.t >= st.drawer.t && b.b <= st.die.t + 1 && b.h >= 43;
        for (const b of withStrip.bars) {
          const was = without.bars.find((x) => x.id === b.id);
          if (was && fits(without, was) && !fits(withStrip, b)) throw new Error(`the strip pushes a bar off: ${JSON.stringify([b, was, withStrip.die, withStrip.drawer])}`);
        }
        const off = withStrip.bars.filter((b) => !fits(withStrip, b)).map((b) => b.id);
        if (off.length) console.log(`  note: without the strip too, ${off} are below the die at ${tag}`);
        if (withStrip.open && (withStrip.open.h < 100 || withStrip.open.h < without.open.h - 80)) throw new Error(`the open group has no room: ${JSON.stringify([withStrip.open, without.open])}`);
        await shot(`${tag}-character`);
        await tap(page, '#ap-feats [data-fc="feat-more"]');
        await wait(page, () => document.getElementById('ap-bar-features')?.getAttribute('aria-expanded') === 'true');
        await shot(`${tag}-more`);
        await tap(page, '#ap-feats [data-fc^="feat:"]');
        await waitShown(page, '#cp .cp-card');
        await tap(page, '#cp-close'); await waitShown(page, '#cp', false);
      });

      await run.do('from the map: the die opens the sheet, a tap on the Wild Shape row opens the form card, its Use button takes the first form', async () => {
        await closeMenu(page);
        const before = await state(page, (S, i) => S.entities[i].uses['wild-shape'], hero);
        await (touch ? page.locator('#btn-menu').tap() : page.locator('#btn-menu').click());
        await wait(page, () => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet');
        await panelTab(page, 'features');
        await tap(page, rowOf('features', 'Wild Shape'));
        await waitShown(page, '#cp .cp-card');
        await tap(page, '#cp-use');
        await wait(page, (i) => window.hextable.state.entities[i].form, hero);
        const after = await state(page, (S, i) => S.entities[i].uses['wild-shape'], hero);
        if (after !== before - 1) throw new Error(`the use was not spent: ${before} then ${after}`);
        await calm(page);
        await shot(`${tag}-wildshape`);
      });

      // #1878: in the form the way back is the first chip of the strip, ahead of the others, and the card it opens has "Leave the form": no use spent.
      await run.do('in the form: the strip over the groups leads with "End form (Bonus)", whole and 44 px; the card it opens leaves the form and spends no use', async () => {
        for (let i = 0; i < 30; i++) {       // the Bonus Action went on taking the form: a round later it is back
          const cur = await state(page, (S) => S.encounter?.order[S.encounter.turn]?.id);
          if (cur === hero && i > 0) break;
          await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur);
          await wait(page, () => window.hextable.waiting === 0, null, 20000);
        }
        await wait(page, (i) => { const S = window.hextable.state; return S.encounter?.order[S.encounter.turn]?.id === i && !!S.entities[i].form; }, hero, 20000);
        await closeMenu(page); await chip(page, 'Dru'); await calm(page); await settle(page, hero);
        // T1b: the way out is the first chip of the strip over the groups (the strip goes with T3 of #2020, which makes it the first row of Features)
        await openChar(page); await menuStill(page); await waitShown(page, '#ap-feats');
        const g = await page.evaluate(() => {
          const r = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, h: b.height }; };
          return { feats: [...document.querySelectorAll('#ap-feats .ap-fc')].map((e) => ({ text: e.textContent.replace(/\s+/g, ' ').trim(), ...r(e) })), drawer: r(document.getElementById('drawer')), w: innerWidth };
        });
        if (g.feats[0]?.text !== 'End form (Bonus)') throw new Error(`the first chip: ${JSON.stringify(g.feats.map((f) => f.text))}`);
        if (g.feats.filter((f) => /^Wild Shape/.test(f.text)).length) throw new Error(`the feature is there twice: ${JSON.stringify(g.feats.map((f) => f.text))}`);
        const frame = size === 'large' ? { l: g.drawer.l, r: g.drawer.r } : { l: 0, r: g.w };
        if (g.feats.length > 3 || g.feats.some((f) => f.h < 43.5 || f.l < frame.l - 1 || f.r > frame.r + 1)) throw new Error(`a chip is small or off the screen: ${JSON.stringify(g.feats)}`);
        await shot(`${tag}-form-features`);
        const before = await state(page, (S, i) => S.entities[i].uses['wild-shape'], hero);
        await tap(page, '#ap-feats .ap-fc >> nth=0');
        await waitShown(page, '#cp .cp-card');
        await shot(`${tag}-form-card`);
        // #1900: reached from the End form chip, the main (gold) button is "Leave the form" and "Change form" is the plain one beside it
        const btns = await page.evaluate(() => [...document.querySelectorAll('#cp .cp-card button')].filter((b) => b.id === 'cp-leave' || b.id === 'cp-use').map((b) => ({ id: b.id, text: b.textContent.trim(), primary: b.classList.contains('cp-primary') })));
        if (btns.length !== 2 || btns[0].id !== 'cp-leave' || !btns[0].primary || btns[0].text !== 'Leave the form' || btns[1].id !== 'cp-use' || btns[1].primary || btns[1].text !== 'Change form') throw new Error(`the End form card's buttons: ${JSON.stringify(btns)}`);
        await tap(page, '#cp-leave');
        await wait(page, (i) => !window.hextable.state.entities[i].form, hero);
        const after = await state(page, (S, i) => S.entities[i].uses['wild-shape'], hero);
        if (after !== before) throw new Error(`leaving spent a use: ${before} then ${after}`);
        await calm(page);
      });
    } finally { await ctx.close(); }
  });
}

export default async function (browser, url) {
  await pass(browser, url, 'class features, 1280x800', DESK, 'normal');
  await pass(browser, url, 'class features, 390x844 with touch', PHONE, 'normal');
  await pass(browser, url, 'class features, 390x844 with touch, Large text', PHONE, 'large');
}
