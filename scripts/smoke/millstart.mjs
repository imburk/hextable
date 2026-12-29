import { mkdirSync } from 'node:fs';
import { sleep, scenario, wait, waitShown, shown, open, viewStill } from './lib.mjs';

// ---------- The Flooded Mill in one tap (#2112; packages/client/millstart.js) ----------
// Solo, at 1280x800 and at 390x844 with touch: Play offers it first; one tap opens the mill with the party in the yard, the opening read and the goal beside the menu button; then the guide's own buttons and
// nothing else take the party down the ladder, into the rats' fight, through the search, to the loft and its goblins, to the lever and to the ending, and "Back to the start page" goes back. The fights are won by the
// DM's hand (the foes' Hit Points set to 0): how a fight is fought is other passes' work. A reload goes on where the game was. A second start asks before it replaces the saved game.
// Hosted: Host offers it with no file to choose; the table opens on the mill, the gate scene has its opening in it and is not a blank panel, and a player who joins is sent that and nothing the module only prepared.
const text = (page, sel) => page.$eval(sel, (e) => e.textContent.trim().replace(/\s+/g, ' '));
const calmed = (page) => wait(page, () => !window.hextable.timeline.busy() && !window.hextable.state.encounter, null, 30000);
// Words of the module that are the DM's alone (notes, tactics, roleplay, what is not staged yet).
const HIDDEN = ['ashamed', 'Insight', 'loft-goblins', 'swarm whoever', 'torn ledger', 'Wedged under', 'sluice lever'];

async function solo(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, tag = touch ? 'phone' : 'wide', dir = process.env.SMOKE_SHOTS;
    if (dir) mkdirSync(dir, { recursive: true });
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const shot = (n) => (dir ? page.screenshot({ path: `${dir}/mill-${n}-${tag}.png` }).catch(() => {}) : null);
      const tap = (sel) => (touch ? page.locator(sel).first().tap() : page.click(sel));
      // The card of a step, up, whole on the screen, with its buttons high enough for a thumb.
      const card = async (step) => {
        await wait(page, (s) => { const c = document.getElementById('mill-card'); return c && !c.hidden && c.dataset.step === s && c.getClientRects().length > 0; }, step, 30000);
        const bad = await page.evaluate(() => {
          const c = document.getElementById('mill-card'), r = c.getBoundingClientRect(), out = [];
          if (r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight) out.push(`the card is off the screen: ${JSON.stringify(r)}`);
          if (c.scrollWidth > c.clientWidth + 1) out.push('it scrolls sideways');
          for (const b of c.querySelectorAll('button')) if (b.getBoundingClientRect().height < 44) out.push(`${b.textContent} is too low`);
          if (!c.innerText.trim()) out.push('it is blank');
          return out;
        });
        if (bad.length) throw new Error(`${step}: ${bad.join('; ')}`);
        await shot(step);
        return text(page, '#mill-card');
      };
      const press = (what) => tap(`#mill-card [data-mill="${what}"]`);
      const win = async (enc) => {
        await wait(page, () => !!window.hextable.state.encounter && !window.hextable.timeline.busy(), null, 30000);
        const n = await page.evaluate((k) => Object.values(window.hextable.state.entities).filter((e) => e.enc === `flooded-mill-solo/${k}` && !e.dead).length, enc);
        for (let i = 0; i < 40 && await page.evaluate(() => !!window.hextable.state.encounter); i++) {
          await page.evaluate((k) => { const h = window.hextable; if (h.timeline.busy()) return; const e = Object.values(h.state.entities).find((x) => x.enc === `flooded-mill-solo/${k}` && !x.dead); if (e) h.act({ type: 'setHp', actor: e.id, hp: 0 }); }, enc);
          await sleep(250);
        }
        await calmed(page);
        await waitShown(page, '#cc button[data-cc], #cc button', true, 15000);
        await page.locator('#cc button:has-text("Continue")').click();
        return n;
      };

      await run.do('Play offers The Flooded Mill first, and one tap opens it: the party in the yard, the opening read, the goal in a line, no blank scene over the map', async () => {
        await open(page, url);
        await waitShown(page, '#lobby-mill');
        const top = await page.evaluate(() => { const y = (i) => document.getElementById(i).getBoundingClientRect().top; return [y('lobby-mill'), y('lobby-solo')]; });
        if (!(top[0] < top[1])) throw new Error(`it is not first: ${top}`);
        await shot('0-play');
        await tap('#lobby-mill');
        const t = await card('gate');
        if (!/Water pours from under the mill door/.test(t)) throw new Error(t);
        if (!/climb down the ladder/.test(await text(page, '#mill-goal'))) throw new Error(await text(page, '#mill-goal'));
        const s = await page.evaluate(() => { const x = window.hextable.state; return { scene: x.scene, from: x.map.from, pcs: Object.values(x.entities).filter((e) => e.kind === 'pc').length, marks: document.querySelectorAll('.place-mark').length }; });
        if (s.scene || s.from !== 'flooded-mill-solo/mill' || s.pcs !== 4 || s.marks) throw new Error(JSON.stringify(s));
      });
      await run.do('the card folds away and the goal brings it back', async () => {
        await press('close'); await waitShown(page, '#mill-card', false);
        await tap('#mill-goal'); await card('gate');
      });
      // #2253 (T484): a walk of one beat is looked at where it ends, not where the walker set out.
      // #2306: a phone moves its view only if it must, so there the walker ends well inside the clear part of the map with the ground ahead of the walk showing; a desk looks at the walker as before.
      await run.do('the selected hero walks, and the view goes to where the walk ends', async () => {
        await calmed(page);
        const from = await page.evaluate(() => { const h = window.hextable, e = Object.values(h.state.entities).find((x) => x.kind === 'pc'); h.select(e.id); return { id: e.id, q: e.pos.q, r: e.pos.r, z: e.pos.z }; });
        const walk = async (to) => {
          await page.evaluate(([id, t]) => window.hextable.act({ type: 'move', actor: id, to: t }), [from.id, to]);
          return wait(page, ([id, t]) => { const e = window.hextable.state.entities[id]; return e.pos.q === t.q && e.pos.r === t.r; }, [from.id, to], 1500).then(() => true, () => false);
        };
        const drawn = () => page.evaluate((id) => { const R = window.hextable.R, a = R.actors.get(id); return { x: a.x, z: a.z, cam: [R.cam.x, R.cam.z] }; }, from.id);
        const before = await drawn();
        let to = null;
        for (const [dq, dr] of [[4, 0], [-4, 0], [0, 4], [0, -4], [4, -4], [-4, 4], [3, 0], [-3, 0], [0, 3], [0, -3]]) {
          const t = { q: from.q + dq, r: from.r + dr, z: from.z };
          if (await walk(t)) { to = t; break; }
        }
        if (!to) throw new Error('no walk was taken');
        await calmed(page);
        if (touch) {
          await viewStill(page);
          const bad = await page.evaluate(async ([id, was]) => {
            const [F, N] = await Promise.all([import('./fromabove.js'), import('./nexttarget.js')]), R = window.hextable.R, a = R.actors.get(id), body = R.bodyOf(id), U = Math.sqrt(3) / 5;
            const box = (s, more) => { const r = document.querySelector(s).getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, ...more }; };
            const clear = N.visibleRect({ vw: innerWidth, vh: innerHeight, covers: [box('#menu-open', { solid: true }), box('#btn-menu', { edge: 'bottom' }), box('#mill-goal'), box('#mill-card')] });       // the guide's card is up over the lower half
            const d = Math.hypot(a.x - was.x, a.z - was.z), k = F.AHEAD_FT * U / d, ahead = R.screenPoint((a.x + (a.x - was.x) * k) / U, (a.z + (a.z - was.z) * k) / U, window.hextable.state.entities[id].pos.z);
            const moved = Math.hypot(R.cam.x - was.cam[0], R.cam.z - was.cam[1]);
            const ok = N.bodyInView(body, F.wellInside(clear)) && ahead && document.elementFromPoint(ahead.x, ahead.y)?.id === 'gl' && moved > 1;
            return ok ? '' : JSON.stringify({ body, ahead, moved, clear });
          }, [from.id, before]);
          if (bad) throw new Error(`the walker is not well inside with the ground ahead showing, or the view was left where the walk set out: ${bad}`);
        } else {
          const off = (id) => { const R = window.hextable.R, a = R.actors.get(id); return Math.hypot(a.x - R.cam.x, a.z - R.cam.z); };
          await wait(page, (id) => { const R = window.hextable.R, a = R.actors.get(id); return Math.hypot(a.x - R.cam.x, a.z - R.cam.z) < 0.6; }, from.id, 8000)
            .catch(async () => { throw new Error(`the view is ${await page.evaluate(off, from.id)} from the walker`); });
        }
        await shot('1-walked');
        await walk({ q: from.q, r: from.r, z: from.z });
        await calmed(page);
      });
      await run.do('down the ladder together; the rats\' fight starts by its button', async () => {
        await press('cellar');
        if (!/giant rats/.test(await card('rats'))) throw new Error('the rats are not named');
        if (await shown(page, '#ap-ask')) throw new Error('the DM\'s own card is up as well');
        await press('rats');
        if ((await win('cellar-rats')) !== 4) throw new Error('not four rats');
      });
      await run.do('the search finds the ledger page, and a reload goes on from there', async () => {
        await card('search'); await press('search');
        if (!/for the loft/.test(await card('loft'))) throw new Error('the page is not read out');
        await page.reload(); await waitShown(page, '#lobby', true, 15000); await page.click('#lobby-solo');       // the save is written as the page goes (transport.js `flushSaves`)
        if (!/for the loft/.test(await card('loft'))) throw new Error('the reload lost the place, or the module\'s words');
      });
      await run.do('the loft, its goblins, the lever, and an ending that says so', async () => {
        await press('loft'); await card('goblins'); await press('goblins');
        if ((await win('loft-goblins')) !== 4) throw new Error('not four goblins');
        await card('lever'); await press('lever');
        const t = await card('end');
        if (!/The end/.test(t) || !/You have finished The Flooded Mill/.test(t)) throw new Error(t);
      });
      await run.do('Back to the start page goes back; starting it again asks before the saved game is replaced', async () => {
        await press('leave'); await waitShown(page, '#lobby', true, 10000);
        if (await shown(page, '#mill-goal') || await shown(page, '#mill-card')) throw new Error('the guide is still up in the lobby');
        await waitShown(page, '#lobby-mill');
        await tap('#lobby-mill');
        if (!/again/i.test(await text(page, '#lobby-mill'))) throw new Error('it did not ask');
        await tap('#lobby-mill'); await card('gate');
      });
    } finally { await ctx.close(); }
  });
}

async function host(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, dir = process.env.SMOKE_SHOTS, ctx = await browser.newContext(opts), pctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const dm = await ctx.newPage(), pat = await pctx.newPage();
      run.watch(dm); run.watch(pat);
      const got = []; pat.on('websocket', (ws) => ws.on('framereceived', (f) => got.push(String(f.payload))));
      let code = '';
      await run.do('Host offers it with no file to choose, and the table opens on the mill with the opening in its scene', async () => {
        await open(dm, url); await dm.click('#start-host'); await waitShown(dm, '#host-mill');
        await (touch ? dm.locator('#host-mill').tap() : dm.click('#host-mill'));
        await wait(dm, () => window.hextable?.state?.map?.from === 'flooded-mill/mill' && document.querySelector('#dm-table code')?.textContent.length === 6, null, 25000);
        code = await dm.$eval('#dm-table code', (e) => e.textContent);
        await wait(dm, () => /Water pours from under the mill door/.test(document.getElementById('scene').textContent), null, 10000);
        if (await shown(dm, '#mill-card') || await shown(dm, '#mill-goal')) throw new Error('the solo guide is up at a table');
        if (await dm.evaluate(() => window.hextable.state.settings.autoEngage) !== false) throw new Error('a fight would start before the DM is asked');
        // #2253: the scene Begin opened has its card, for the DM; the host has said the opening, so it does not offer to read it again.
        await wait(dm, () => { const c = document.getElementById('ap-ask'); return c && !c.hidden && /Scene open:/.test(c.textContent) && !c.querySelector('[data-do="after-aloud"]'); }, null, 10000);
        if (dir) await dm.screenshot({ path: `${dir}/mill-host-${touch ? 'phone' : 'wide'}.png` }).catch(() => {});
      });
      await run.do('a player who joins sees the opening, and is sent none of the module\'s notes', async () => {
        await open(pat, url); await pat.fill('#lobby-name', 'Pat'); await pat.fill('#lobby-code', code); await pat.click('#lobby-join');
        await wait(dm, () => !!document.querySelector('#dm-table button') && [...document.querySelectorAll('#dm-table button')].some((b) => /Let in/.test(b.textContent)), null, 15000);
        await dm.evaluate(() => [...document.querySelectorAll('#dm-table button')].find((b) => /Let in/.test(b.textContent)).click());       // wherever the menu is: letting in is the multiplayer pass's
        await wait(pat, () => !!window.hextable?.state?.entities, null, 15000);
        await wait(pat, () => /Water pours from under the mill door/.test(document.getElementById('scene').textContent), null, 10000);
        const all = got.join('\n'), leaked = HIDDEN.filter((w) => all.includes(w));
        if (leaked.length) throw new Error(`the player was sent: ${leaked.join(', ')}`);
        if (await shown(pat, '#ap-ask')) throw new Error('a player is shown the DM\'s card');
        if (dir) await pat.screenshot({ path: `${dir}/mill-player.png` }).catch(() => {});
      });
    } finally { await ctx.close(); await pctx.close(); }
  });
}

// Registered in scripts/smoke.mjs beside newgame (one entry, one job of CI's matrix).
export default async function (browser, url) {
  await solo(browser, url, 'the mill, solo at 1280x800', { viewport: { width: 1280, height: 800 } });
  await solo(browser, url, 'the mill, solo at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await host(browser, url, 'the mill, hosted at 1280x800', { viewport: { width: 1280, height: 800 } });
}
