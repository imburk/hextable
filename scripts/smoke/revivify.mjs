import { sleep, scenario, wait, state, open, playSolo, tapAt, onCanvas, closePanels, panelTab, chip, chipPick, openArc, tapDie } from './lib.mjs';

// ---------- a body is picked for the spells of the dead (#2387) ----------
// Revivify cast by taps alone: with its aim up a tap on the drawn body (under a living friend drawn over it) or on the hex it lies on picks the dead hero, and so does their row under Party; the die casts.
// With no aim, the body stays unpickable. SMOKE_SHOTS saves screenshots.
const SIZES = [['1280x800', { viewport: { width: 1280, height: 800 } }], ['390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]];

export default async function revivify(browser, url) {
  for (const [name, opts] of SIZES) {
    await scenario(`Revivify by taps at ${name}`, async (run) => {
      const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage();
        run.watch(page);
        const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/revivify-${n}-${touch ? 'phone' : 'desktop'}.png` }); };
        const id = (who) => state(page, (S, n) => Object.values(S.entities).find((e) => e.name === n).id, who);
        const look = async (h) => {       // the camera on the body, near enough to tap
          await page.evaluate(async (t) => {
            const G = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = G.toWorld(t);
            R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 18;
          }, h);
          await sleep(700);
        };
        const tap = async (pt) => {
          if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`not a point of the map a tap can reach: ${JSON.stringify(pt)}`);
          await tapAt(page, touch, pt.x, pt.y);
        };
        const view = () => page.evaluate(() => ({ mode: window.hextable.mode.kind, picked: window.hextable.mode.picked ?? [], hint: document.getElementById('hint-text')?.textContent ?? '', toast: document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent, lit: (window.hextable.R.inner ?? window.hextable.R).hl.allies }));
        const arm = async () => {
          await chip(page, 'Cora');
          await panelTab(page, 'spells');
          await page.click('#ap-spells [data-row="spell:revivify"]');
          await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'revivify');
          await closePanels(page);
        };
        const disarm = async () => { await page.keyboard.press('Escape'); await wait(page, () => window.hextable.mode.kind === 'move'); };
        // a point on the lying body, `t` of the way from its feet to its head
        const onBody = (who, t) => page.evaluate(([i, k]) => { const R = window.hextable.R, b = R.bodyOf(i), r = document.getElementById('gl').getBoundingClientRect(); return b && { x: r.left + b.x + (b.head.x - b.x) * k, y: r.top + b.y + (b.head.y - b.y) * k }; }, [who, t]);
        let cora, dane, hex;

        await run.do('an open meadow, a cleric with a diamond, and a dead hero beside her', async () => {
          await open(page, url); await playSolo(page);
          await page.evaluate(async () => {
            const o = {}, N = 8; for (let q = -N; q <= N; q++) for (let r = Math.max(-N, -q - N); r <= Math.min(N, -q + N); r++) o[`${q},${r}`] = { t: 'grass' };
            const { newMap } = await import('./shared/map.js');
            await window.hextable.act({ type: 'loadMap', map: newMap({ id: 'meadow', name: 'Meadow', starts: [{ q: -5, r: 0 }, { q: -4, r: 0 }, { q: -5, r: 1 }, { q: -6, r: 1 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: o }] }) });
          });
          await wait(page, () => window.hextable.state.map.id === 'meadow');
          await page.evaluate(async () => {
            const D = await import('./shared/derive.js'), h = window.hextable;
            const make = (c, at, gear) => { const rec = D.derive({ abilities: { str: 14, dex: 12, con: 14, int: 10, wis: 16, cha: 10 }, skills: [], ...c }).record; h.act({ type: 'addCharacter', record: gear ? { ...rec, gear } : rec, at }); };
            make({ name: 'Cora', class: 'cleric', level: 5, spells: ['revivify', 'healing-word'] }, { q: 0, r: 0, z: 0 }, ['Diamond (300 GP)', 'Diamond (300 GP)', 'Diamond (300 GP)']);
            make({ name: 'Dane', class: 'fighter', level: 1, spells: [] }, { q: 1, r: 0, z: 0 });
          });
          await wait(page, () => ['Cora', 'Dane'].every((n) => Object.values(window.hextable.state.entities).some((e) => e.name === n)));
          cora = await id('Cora'); dane = await id('Dane');
          await page.evaluate((i) => window.hextable.act({ type: 'harm', actor: i, amount: 999 }), dane);
          await wait(page, (i) => window.hextable.state.entities[i].dead, dane);
          hex = await state(page, (S, i) => S.entities[i].pos, dane);
          await closePanels(page);
        });

        await run.do('with no aim a tap on the body picks nobody', async () => {
          await chip(page, 'Cora'); await look(hex);
          await tap(await onBody(dane, 0.7));
          await sleep(400);
          const sel = await page.evaluate(() => document.getElementById('toast').textContent);
          if (/Selected Dane/.test(sel)) throw new Error(`the body was selected with no aim: ${sel}`);
          await closePanels(page);
          await wait(page, () => !window.hextable.timeline.busy(), null, 20000);
        });

        await run.do('the aim asks for a body, and marks the one in reach', async () => {
          await arm(); await look(hex);
          const v = await view();
          if (!/body/.test(v.hint) || !v.lit.includes(dane)) throw new Error(`the aim: ${JSON.stringify(v)}`);
          await shot('1-aim');
        });

        await run.do('a tap beside every body says a body is wanted, and the aim stays', async () => {
          await tap(await page.evaluate(() => window.hextable.R.screenOf({ q: 0, r: 2, z: 0 })));
          await wait(page, () => /No body there/.test(document.getElementById('toast').textContent));
          const v = await view();
          if (v.mode !== 'spell' || v.picked.length) throw new Error(`after the stray tap: ${JSON.stringify(v)}`);
        });

        for (const t of [0.2, 0.9]) await run.do(`a tap on the lying body, ${t} of the way to its head, picks it`, async () => {
          await disarm(); await arm(); await look(hex);
          await tap(await onBody(dane, t));
          await wait(page, (i) => (window.hextable.mode.picked ?? [])[0] === i, dane, 4000);
          await shot(`2-picked-${t}`);
        });

        await run.do('a tap on the fallen figure as it is drawn (its head, its middle) picks it', async () => {
          const spots = await page.evaluate((i) => {       // where the model's own bones are, by the camera: not by the renderer's pick
            const R = window.hextable.R.inner ?? window.hextable.R, a = R.actors.get(i), r = document.getElementById('gl'), box = r.getBoundingClientRect(), m = R.C.vp, out = {};
            a.pup?.body.traverse((o) => {
              const k = /^(head|chest|hips)$/i.exec(o.name)?.[1]?.toLowerCase(); if (!k || !o.isBone || out[k]) return;
              const [x, y, z] = [12, 13, 14].map((n) => o.matrixWorld.elements[n]), w = m[3] * x + m[7] * y + m[11] * z + m[15];
              out[k] = { x: box.left + ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w * 0.5 + 0.5) * r.clientWidth, y: box.top + (1 - ((m[1] * x + m[5] * y + m[9] * z + m[13]) / w * 0.5 + 0.5)) * r.clientHeight };
            });
            return { model: !!a.pup, out };
          }, dane);
          if (!spots.model || !spots.out.head) throw new Error(`the body is not drawn as a model with a head: ${JSON.stringify(spots)}`);
          for (const pt of Object.values(spots.out)) {
            await disarm(); await arm(); await look(hex);
            await tap(pt);
            await wait(page, (i) => (window.hextable.mode.picked ?? [])[0] === i, dane, 4000);
          }
          console.log(`      tapped ${Object.keys(spots.out).join(', ')}`);
        });

        await run.do('a tap on the hex it lies on picks it', async () => {
          await disarm(); await arm(); await look(hex);
          await tap(await page.evaluate((h) => window.hextable.R.screenOf(h), hex));
          await wait(page, (i) => (window.hextable.mode.picked ?? [])[0] === i, dane, 4000);
        });

        await run.do('a living friend drawn over the body does not take the tap', async () => {
          await disarm();
          // Ogre stands in the neighbouring hex nearest the camera, its figure over the body
          await page.evaluate(async (h) => {
            const G = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R;
            const near = G.neighbors(h).filter((c) => !Object.values(window.hextable.state.entities).some((e) => e.pos.q === c.q && e.pos.r === c.r)).sort((a, b) => R.screenOf({ ...b, z: 0 }).y - R.screenOf({ ...a, z: 0 }).y)[0];
            await window.hextable.act({ type: 'spawn', monster: 'ogre', at: { q: near.q, r: near.r, z: 0 }, name: 'Brute', side: 'party' });
          }, hex);
          await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Brute'));
          // a low camera, so the figure in front stands over the body; `covered` is where the body's middle falls inside that figure
          const low = async () => { await disarm(); await arm(); await look(hex); await page.evaluate(() => { window.hextable.R.cam.pitch = 0.4; }); await sleep(600); };
          await low();
          await shot('3-covered');
          const brute = await id('Brute');
          let covered = 0;
          for (const t of [0.1, 0.3, 0.5, 0.7, 0.9]) {
            await low();
            const pt = await onBody(dane, t);
            covered += await page.evaluate(([i, p]) => {
              const R = window.hextable.R, b = R.bodyOf(i), box = document.getElementById('gl').getBoundingClientRect(), x = p.x - box.left, y = p.y - box.top;
              const dx = b.head.x - b.x, dy = b.head.y - b.y, k = Math.max(0, Math.min(1, ((x - b.x) * dx + (y - b.y) * dy) / (dx * dx + dy * dy || 1)));
              return Math.hypot(x - b.x - k * dx, y - b.y - k * dy) <= b.r ? 1 : 0;
            }, [brute, pt]);
            await tap(pt);
            await wait(page, (i) => (window.hextable.mode.picked ?? [])[0] === i, dane, 4000);
          }
          if (!covered) throw new Error('the friend stands over no tapped point of the body');
          console.log(`      ${covered} of the 5 tapped points lie inside the friend's own figure`);
          await page.evaluate(() => window.hextable.act({ type: 'remove', actor: Object.values(window.hextable.state.entities).find((e) => e.name === 'Brute').id }));
        });

        await run.do('their row under Party picks them and keeps the aim', async () => {
          await disarm(); await arm();
          await openArc(page);
          const row = page.locator(`#menu-root #party .pr[data-id="${dane}"]`);
          await (touch ? row.tap() : row.click());
          await wait(page, (i) => window.hextable.mode.kind === 'spell' && (window.hextable.mode.picked ?? [])[0] === i, dane, 4000);
          await wait(page, () => !window.hextable.drawer.isOpen, null, 4000);
          await shot('4-row');
        });

        await run.do('for a spell of the living the row behaves as before: the hero is chosen and the aim dropped', async () => {
          await disarm(); await chip(page, 'Cora');
          await panelTab(page, 'spells');
          await page.click('#ap-spells [data-row="spell:healing-word"]');
          await wait(page, () => window.hextable.mode.id === 'healing-word');
          await closePanels(page); await look(hex);
          await tap(await onBody(dane, 0.6));       // nor does a tap on the body pick it for a spell of the living
          await sleep(400);
          if ((await view()).picked.includes(dane)) throw new Error(`a spell of the living picked the body: ${JSON.stringify(await view())}`);
          await chipPick(page, 'Dane');
          await wait(page, () => window.hextable.mode.kind === 'move');
        });

        await run.do('a tap on the body and the die: the hero lives', async () => {
          await arm(); await look(hex);
          await tap(await onBody(dane, 0.6));
          await wait(page, (i) => (window.hextable.mode.picked ?? [])[0] === i, dane, 4000);
          await shot('5-before-die');
          await tapDie(page, touch);
          await wait(page, (i) => { const e = window.hextable.state.entities[i]; return !e.dead && e.hp === 1; }, dane, 20000);
          await shot('6-risen');
        });
      } finally { await ctx.close(); }
    });
  }
}
