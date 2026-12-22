import { join } from 'node:path';
import { scenario, wait, state, open, playSolo, settle, closeMenu, openChar, menuStill, placeBeside, calm, waitShown, chip, panelTab, rowOf, chooseFilter } from './lib.mjs';

// ---------- a class's main limited features (issue #1863; #2020, T1b: the turn line and its chips are gone) ----------
// A druid (level 5) beside a goblin, her turn, at 1280x800, at 390x844 with touch, and at 390x844 with touch and Large text. Checked: the turn line is not in the page; Wild Shape and its uses left (2/2) are
// the first row of Features on the Character screen, whole on the screen, 44 px tall; under All, Features is the section after Attack and there is no strip of chips over the list (#2020 T3); from the map
// the die opens the sheet, a tap on the Wild Shape row opens the form card and the card's Use button takes the first form it offers; in the form the first row of Features is "End form (Bonus)" and the
// card it opens has "Leave the form". With SMOKE_SHOTS=<dir> a picture of each is kept.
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
        // whole on the screen, at every size: at Large text a row wraps its words inside the sheet and does not run wider than it
        const wide = g.rows[0].l < -1 || g.rows[0].r > g.w + 1;
        if (g.rows[0].h < 43.5 || wide) throw new Error(`the row is small or off the screen: ${JSON.stringify([g.rows[0], g.drawer, g.w])}`);
      });

      await run.do('under All, Features is the section after Attack and there is no strip of chips over the list', async () => {
        await openChar(page); await chooseFilter(page, 'all'); await menuStill(page);
        const g = await page.evaluate(() => ({ strip: !!document.getElementById('ap-feats'), sections: [...document.querySelectorAll('#ap-body .ap-sec:not([hidden])')].map((x) => x.dataset.sec) }));
        if (g.strip || g.sections[0] !== 'attacks' || g.sections[1] !== 'features') throw new Error(`the sheet: ${JSON.stringify(g)}`);
        await shot(`${tag}-character`);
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

      // #1878: in the form the way back is the first row of Features, in place of the feature's own, and the card it opens has "Leave the form": no use spent.
      await run.do('in the form: Features leads with "End form (Bonus)", whole and 44 px; the card it opens leaves the form and spends no use', async () => {
        for (let i = 0; i < 30; i++) {       // the Bonus Action went on taking the form: a round later it is back
          const cur = await state(page, (S) => S.encounter?.order[S.encounter.turn]?.id);
          if (cur === hero && i > 0) break;
          await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur);
          await wait(page, () => window.hextable.waiting === 0, null, 20000);
        }
        await wait(page, (i) => { const S = window.hextable.state; return S.encounter?.order[S.encounter.turn]?.id === i && !!S.entities[i].form; }, hero, 20000);
        await closeMenu(page); await chip(page, 'Dru'); await calm(page); await settle(page, hero);
        await openChar(page); await chooseFilter(page, 'all'); await menuStill(page); await waitShown(page, '#ap-features');
        const g = await page.evaluate(() => {
          const r = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, h: b.height }; };
          return { rows: [...document.querySelectorAll('#ap-features [data-row]')].map((e) => ({ id: e.dataset.row, text: e.querySelector('.ap-t')?.textContent.trim(), ...r(e) })), drawer: r(document.getElementById('drawer')), w: innerWidth };
        });
        if (g.rows[0]?.text !== 'End form (Bonus)') throw new Error(`the first row: ${JSON.stringify(g.rows.map((f) => f.text))}`);
        if (g.rows.filter((f) => f.id === 'feat:wild-shape').length !== 1) throw new Error(`the feature is there twice: ${JSON.stringify(g.rows.map((f) => f.text))}`);
        if (g.rows[0].h < 43.5 || g.rows[0].l < -1 || g.rows[0].r > g.w + 1) throw new Error(`the row is small or off the screen: ${JSON.stringify(g.rows[0])}`);
        await shot(`${tag}-form-features`);
        const before = await state(page, (S, i) => S.entities[i].uses['wild-shape'], hero);
        await tap(page, '#ap-features [data-row="feat:wild-shape"]');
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
