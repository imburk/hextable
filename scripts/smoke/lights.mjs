import { scenario, wait, state, open, playSolo, tapAt, onCanvas, closePanels, panelTab, chip, tapDie, viewStill, passTo, calm } from './lib.mjs';

// ---------- aiming Dancing Lights (#2300; DEBT T505 (5)). Runs with cast-aims ----------
// In a fight, on the caster's turn, from the die: the sheet, Dancing Lights, the sheet brought back by the die and closed by a tap on the dimmed map (which puts no light down), four lights by taps, the die casts.
// On a later turn the Bonus Action row: a finger on a drawn orb picks that light up, a tap on a space sets it there, the die sends. On the turn after, cast again as the one form. 390x844 with touch and 1280x800.
const SIZES = [['390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }], ['1280x800', { viewport: { width: 1280, height: 800 } }]];
const SPOTS = [{ q: 0, r: 1 }, { q: 1, r: 1 }, { q: -1, r: 2 }, { q: -1, r: 1 }];

export default async function lights(browser, url) {
  for (const [name, opts] of SIZES) {
    await scenario(`Dancing Lights at ${name}`, async (run) => {
      const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage();
        run.watch(page);
        const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/lights-${n}-${touch ? 'phone' : 'desktop'}.png` }); };
        let ria;
        const lamps = () => state(page, (S) => (S.effects ?? []).find((x) => x.lamps)?.lamps ?? null);
        const die = () => (touch ? page.locator('#btn-menu').tap() : page.locator('#btn-menu').click());
        const sheetShut = () => wait(page, () => !window.hextable.drawer.isOpen || window.hextable.drawer.columns);
        // Tap a space of the ground, or (`up`, in feet) the point that far over it, where a hung light is drawn.
        const tapSpace = async (h, up = 0) => {
          await viewStill(page);
          const pt = await page.evaluate(([t, u]) => window.hextable.R.screenOf({ ...t, z: 0 }, u * Math.sqrt(3) / 5), [h, up]);
          if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`${JSON.stringify(h)} (up ${up} ft) is not where a tap can reach it: ${JSON.stringify(pt)}`);
          await tapAt(page, touch, pt.x, pt.y);
        };
        const armSpell = async () => {
          await die();       // the token in its ring: on my turn it pulls out my sheet
          await wait(page, () => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet');
          await panelTab(page, 'spells');
          const row = page.locator('#ap-spells [data-row="spell:dancing-lights"]');
          await (touch ? row.tap() : row.click());
          await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'dancing-lights');
        };

        await run.do('a meadow, a wizard with Dancing Lights, a fight and her turn', async () => {
          await open(page, url); await playSolo(page);
          await page.evaluate(async () => {
            const h = window.hextable, o = {}, N = 14; for (let q = -N; q <= N; q++) for (let r = Math.max(-N, -q - N); r <= Math.min(N, -q + N); r++) o[`${q},${r}`] = { t: 'grass' };
            const { newMap } = await import('./shared/map.js'), D = await import('./shared/derive.js');
            document.getElementById('dm-auto').checked = false;
            await h.act({ type: 'setting', key: 'autoEngage', value: false });
            await h.act({ type: 'loadMap', map: newMap({ id: 'meadow', name: 'Meadow', starts: [{ q: -4, r: 0 }, { q: -5, r: 1 }, { q: -5, r: 0 }, { q: -4, r: -1 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: o }] }) });
            await h.act({ type: 'addCharacter', record: D.derive({ name: 'Ria', class: 'wizard', level: 3, abilities: { str: 8, dex: 14, con: 14, int: 18, wis: 12, cha: 10 }, skills: [], spells: ['dancing-lights'] }).record, at: { q: -2, r: 3, z: 0 } });
          });
          await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Ria'));
          ria = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Ria').id);
          await calm(page);
          await page.evaluate(() => window.hextable.act({ type: 'spawn', monster: 'goblin-warrior', at: { q: 9, r: -4 } }));
          await calm(page);
          await page.evaluate(() => window.hextable.act({ type: 'startEncounter', center: { q: 0, r: 0 }, radius: 12 }));
          await wait(page, () => !!window.hextable.state.encounter);
          await passTo(page, ria);
          await closePanels(page);
          await chip(page, 'Ria');
        });

        await run.do('the sheet brought back over the aim is closed by a tap on the dimmed map, and that tap puts no light down', async () => {
          await armSpell();
          if (!touch) { await closePanels(page); return; }       // a wide screen has no dimmed map: the menu stands beside it
          await sheetShut();
          await die();
          await wait(page, () => window.hextable.drawer.isOpen && !!document.getElementById('ap-choices')?.getClientRects().length);
          const at = await page.evaluate(() => { for (let y = 20; y < 400; y += 6) for (let x = 90; x < 370; x += 20) if (document.elementFromPoint(x, y)?.id === 'drawer-scrim') return [x, y]; return null; });
          if (!at) throw new Error('no dimmed map is left to tap');
          await page.touchscreen.tap(...at);
          await wait(page, () => !window.hextable.drawer.isOpen);
          await viewStill(page);
          const n = await page.evaluate(() => window.hextable.mode.points?.length ?? 0);
          if (n !== 0) throw new Error(`the tap that closed the sheet put ${n} light down`);
        });

        await run.do('four taps place four lights and the die casts them', async () => {
          for (const [i, h] of SPOTS.entries()) { await tapSpace(h); await wait(page, (n) => window.hextable.mode.points?.length === n, i + 1); }
          await shot('1-aimed');
          await tapDie(page, touch);
          await wait(page, () => (window.hextable.state.effects ?? []).some((x) => x.lamps?.list.length === 4));
          await calm(page);
          await closePanels(page);
          await shot('2-cast');
        });

        await run.do('on a later turn a tap on a drawn orb picks that light up, a tap on a space sets it there, and the die sends it', async () => {
          await passTo(page, ria, { leave: true });
          await closePanels(page);
          await chip(page, 'Ria');
          await panelTab(page, 'bonus');
          const row = page.locator('#ap-body [data-row^="again:"]').first();
          await (touch ? row.tap() : row.click());
          await wait(page, () => window.hextable.mode.kind === 'spell' && !!window.hextable.mode.again);
          await closePanels(page);
          await tapSpace(SPOTS[3], 4);       // a finger on the orb as it is drawn (on a tilted view it is over the space behind, where no light is)
          await wait(page, () => window.hextable.mode.held === 4);
          await tapSpace({ q: -2, r: 3 });
          await wait(page, () => (window.hextable.mode.held ?? null) === null && window.hextable.mode.lamps?.[3].r === 3);
          await tapDie(page, touch);
          await wait(page, () => (window.hextable.state.effects ?? []).find((x) => x.lamps)?.lamps.list[3].r === 3);
          await calm(page);
          await shot('3-moved');
        });

        await run.do('cast again as the one form: one tap, the die, and the four give way to it', async () => {
          await passTo(page, ria, { leave: true });
          await closePanels(page);
          await chip(page, 'Ria');
          await armSpell();
          await sheetShut();
          if (!(await page.evaluate(() => window.hextable.drawer.isOpen))) await die();
          const form = page.locator('#ap-choices [data-ch="pick"][data-v="form"]');
          await (touch ? form.tap() : form.click());
          await wait(page, () => window.hextable.mode.choice === 'form');
          await closePanels(page);
          await tapSpace(SPOTS[0]);
          await wait(page, () => window.hextable.mode.points?.length === 1);
          await tapDie(page, touch);
          await wait(page, () => { const l = (window.hextable.state.effects ?? []).filter((x) => x.lamps); return l.length === 1 && l[0].lamps.form && l[0].lamps.list.length === 1; });
          await calm(page);
          await closePanels(page);
          await shot('4-form');
          if (!(await lamps())?.form) throw new Error('no form');
        });
      } finally { await ctx.close(); }
    });
  }
}
