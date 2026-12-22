import { openChar, sleep, scenario, wait, state, shown, open, playSolo, tapAt, onCanvas, closePanels, panelTab, chip, spawnNear, waitDie, waitShown } from './lib.mjs';

// ---------- a species' features, played (DEBT T121 (1), T122 (7); issue #1055) ----------
// (The pass `species` is the build screen's species picker; this one is the species at the table.) A level 5 Dragonborn (red; made with `derive`, added through `act`) stands in a fight with an ogre in sight.
// 1. The Features tab has Breath Weapon; its card offers the Cone and the Line. The Cone is armed with its own 15 ft area (the hint says so), a tap on the ogre lights the area over it, the die (touch) or a
//    second tap sends `{ type: 'feature', mode: 'cone', hex }`: a save line for the ogre, a use spent, the Attack action taken (its second attack left). The Line is the same with the 30 ft line.
// 2. On her next turn Draconic Flight is a button in the Features tab; the effect shows as a pill, the pill's card says how it ends, "End it" sends `endEffect` and the pill is gone (the creature's owner may).
// SMOKE_SHOTS saves screenshots. Registered in scripts/smoke.mjs as SMOKE_ONLY=speciesplay.
const SIZES = [['1280x800', { viewport: { width: 1280, height: 800 } }], ['390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]];
const BW = 'species-red-breath-weapon', DF = 'species-draconic-flight';

export default async function speciesplay(browser, url) {
  for (const [name, opts] of SIZES) {
    await scenario(`a Dragonborn's Breath Weapon and Draconic Flight at ${name}`, async (run) => {
      const touch = !!opts.hasTouch, ctx = await browser.newContext(opts), tap = (sel) => (touch ? page.locator(sel).tap() : page.click(sel));
      let page;
      try {
        page = await ctx.newPage();
        run.watch(page);
        const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/speciesplay-${n}-${touch ? 'phone' : 'desktop'}.png` }); };
        const idle = () => wait(page, () => !window.hextable.timeline.busy(), null, 20000);
        const turn = () => state(page, (S) => S.encounter?.order[S.encounter.turn]?.id);
        const view = () => page.evaluate(() => { const h = window.hextable, hl = (h.R.inner ?? h.R).hl; return { hint: document.getElementById('hint-text')?.textContent, die: document.getElementById('btn-menu').classList.contains('waiting'), kind: h.mode.kind, area: h.mode.area ?? null, mode: h.mode.extra?.mode ?? null, pinned: !!h.mode.pinned, lit: (hl.area ?? []).length }; });
        const tapHex = async (h) => {
          await page.evaluate(async (t) => { const G = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = G.toWorld(t); R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 22; }, h);
          await sleep(600);
          const pt = await page.evaluate((t) => window.hextable.R.screenOf(t), h);
          if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`hex ${JSON.stringify(h)} is not on screen where a tap can reach it: ${JSON.stringify(pt)}`);
          await tapAt(page, touch, pt.x, pt.y);
        };
        const toHerTurn = async (who) => {
          for (let i = 0; i < 40; i++) {
            const cur = await turn();
            if (cur === who && (await state(page, (S) => S.encounter.budget.action + S.encounter.budget.bonus)) > 0) return;
            await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), cur);
            await idle();
          }
          throw new Error('it never became her turn');
        };
        let hero, ogre, spot;
        // One breath: arm a mode from the card, mark the ogre's hex, send by the die or a second tap; the engine's answer is read from the state.
        const breathe = async (mode, area) => {
          await closePanels(page); await chip(page, 'Drax');
          await panelTab(page, 'features');
          const row = await page.evaluate((f) => { const r = document.querySelector(`#ap-features [data-row="feat:${f}"]`); return r ? { text: r.textContent.replace(/\s+/g, ' '), off: r.getAttribute('aria-disabled'), shown: r.getClientRects().length > 0 } : null; }, BW);
          if (!row || !row.shown) throw new Error(`no Breath Weapon row for the ${mode}: ${JSON.stringify(row)}; rows now: ${await page.evaluate(() => [...document.querySelectorAll('#ap-body [data-row]')].map((r) => `${r.closest('[id^=ap-]')?.id}:${r.dataset.row}`).join(' '))}`);
          if (row.off === 'true') throw new Error(`the row is greyed for the ${mode}: ${JSON.stringify(row)}`);
          await tap(`#ap-features [data-row="feat:${BW}"]`);
          await waitShown(page, '#cp .cp-card');
          const modes = await page.$$eval('#cp .cp-mode', (b) => b.map((x) => [x.dataset.mode, x.getBoundingClientRect().height]));
          if (modes.map((m) => m[0]).join() !== 'cone,line' || modes.some((m) => m[1] < 40)) throw new Error(`the card's modes: ${JSON.stringify(modes)}`);
          await shot(`1-card-${mode}`);
          await tap(`#cp .cp-mode[data-mode="${mode}"]`);
          await wait(page, () => window.hextable.mode.kind === 'feature');
          let v = await view();
          if (v.mode !== mode || !v.area || v.area.shape !== area.shape || v.area.size !== area.size || !new RegExp(`${area.size} ft ${area.shape}`).test(v.hint ?? '')) throw new Error(`armed: ${JSON.stringify(v)}`);
          await closePanels(page);
          await tapHex(spot);
          await wait(page, () => window.hextable.mode.pinned);
          await sleep(300);
          v = await view();
          if (!v.die || !v.lit || v.mode !== mode || !/catches (.*, )?Target\b/.test(v.hint ?? '')) throw new Error(`marked: ${JSON.stringify(v)}`);
          await shot(`2-marked-${mode}`);
          const before = await state(page, (S, a) => ({ n: S.timeline.length, uses: S.entities[a].uses['species-red-breath-weapon'], attacks: JSON.stringify(S.encounter.budget.attacks), action: S.encounter.budget.action }), hero);
          await idle(); await sleep(500);
          if (touch) { await waitDie(page); await page.locator('#btn-menu').tap(); } else await tapHex(spot);
          await wait(page, ([n, i, u]) => window.hextable.state.entities[i].uses['species-red-breath-weapon'] < u, [before.n, hero, before.uses], 15000);
          await idle();
          const got = await state(page, (S, [n, i, t]) => {
            const ev = S.timeline.slice(n);
            return { saves: ev.filter((e) => e.type === 'save' && e.id === t).length, manual: ev.some((e) => e.type === 'manual'), uses: S.entities[i].uses['species-red-breath-weapon'], action: S.encounter.budget.action, attacks: JSON.stringify(S.encounter.budget.attacks) };
          }, [before.n, hero, ogre]);
          if (got.saves !== 1 || got.manual || got.uses !== before.uses - 1) throw new Error(`the breath: ${JSON.stringify([got, before])}`);
          if (got.action !== 0 && got.attacks === before.attacks) throw new Error(`the attack was not spent: ${JSON.stringify([got, before])}`);
          await wait(page, () => window.hextable.mode.kind !== 'feature', null, 8000);
        };

        await run.do('a level 5 red Dragonborn, an ogre in sight, a fight on her turn', async () => {
          await open(page, url); await playSolo(page);
          await page.evaluate(async () => {
            const D = await import('./shared/derive.js'), h = window.hextable;
            const rec = D.derive({ name: 'Drax', class: 'fighter', level: 5, subclass: 'champion', abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 8 }, skills: ['athletics', 'perception'], choices: { 'fighting-style': 'defense' }, armour: 'chain-mail', weapons: ['longsword'], species: { id: 'dragonborn', lineage: 'red' } }).record;
            h.act({ type: 'addCharacter', record: rec, at: { q: -4, r: 3, z: 0 } });
          });
          await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Drax'));
          hero = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Drax').id);
          ogre = await spawnNear(page, 'ogre', { near: hero, radius: 3, min: 2, sightFrom: hero, name: 'Target' });
          spot = await state(page, (S, id) => S.entities[id].pos, ogre);
          await page.evaluate((t) => { document.getElementById('dm-auto').checked = false; window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[t].pos, radius: 14 }); }, ogre);
          await wait(page, () => window.hextable.state.encounter, null, 8000);
          await idle();
          await toHerTurn(hero);
          const f = await state(page, (S, i) => (S.entities[i].feats ?? []).map((x) => x.id), hero);
          if (!f.includes(BW) || !f.includes(DF)) throw new Error(`the features: ${f}`);
        });

        await run.do('the Cone: armed with its own 15 ft area, marked on the ogre, sent; a save for it, a use and the attack spent', () => breathe('cone', { shape: 'cone', size: 15 }));
        await run.do('the Line: its own 30 ft line, the same way, in place of the second attack', () => breathe('line', { shape: 'line', size: 30 }));

        await run.do('on her next turn Draconic Flight is a button in the Features tab; a tap raises the wings (a Bonus Action, an effect)', async () => {
          await toHerTurn(hero);
          await closePanels(page); await chip(page, 'Drax');
          await panelTab(page, 'features');
          const row = await page.evaluate((f) => { const r = document.querySelector(`#ap-features [data-row="feat:${f}"]`); return r ? { text: r.textContent.replace(/\s+/g, ' '), off: r.getAttribute('aria-disabled') } : null; }, DF);
          if (!row || row.off === 'true') throw new Error(`no usable row: ${JSON.stringify(row)}`);
          await shot('3-flight-row');
          await tap(`#ap-features [data-row="feat:${DF}"]`);
          await wait(page, (f) => window.hextable.state.effects.some((x) => x.feature === f), DF, 10000);
          await idle();
          const left = await state(page, (S, i) => S.entities[i].uses['species-draconic-flight'], hero);
          if (left !== 0) throw new Error(`the use was not spent: ${left}`);
        });

        await run.do('the effect is a pill; its card says how it ends and has "End it"; a tap ends it and the pill is gone', async () => {
          await closePanels(page); await chip(page, 'Drax');
          await openCardPill();
          await shot('4-flight-card');
          const fx = await state(page, (S, f) => S.effects.find((x) => x.feature === f).id, DF);
          const btn = await page.$eval('#ap-how [data-end]', (b) => ({ end: b.dataset.end, h: b.getBoundingClientRect().height }));
          if (btn.end !== fx || (touch && btn.h < 40)) throw new Error(`End it: ${JSON.stringify([btn, fx])}`);
          await tap('#ap-how [data-end]');
          await wait(page, (f) => !window.hextable.state.effects.some((x) => x.feature === f), DF, 10000);
          await wait(page, () => !document.querySelector('#c-res [data-how^="fx:"]'), null, 8000);
          // The line has no time chips now (the filters carry the budget, #2020), so with nothing left to say it is empty; the head it stands in stays.
          if (!(await shown(page, '#c-name')) || (await page.$('#c-res [data-how^="fx:"]'))) throw new Error('the head of the sheet is gone, or the pill is back');
        });

        // The Features tab and the pill both sit behind the character screen; the pill is in the status line of the card.
        async function openCardPill() {
          await openChar(page);
          await waitShown(page, '#c-res [data-how^="fx:"]', true, 8000);
          await tap('#c-res [data-how^="fx:"]');
          await waitShown(page, '#ap-how [data-end]', true, 8000);
        }
      } finally { await ctx.close(); }
    });
  }
}
