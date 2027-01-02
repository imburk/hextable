import { sleep, scenario, wait, state, open, calm, closeMenu, tapAt, onCanvas, settle } from './lib.mjs';
import { mkdirSync } from 'node:fs';

// ---------- the group move (#1761, playtest finding dm4) ----------
// Solo as the DM at 1280x800 and at 390x844 with touch. The Party button on the map arms the walk (the hint says so);
// a tap on a hex sends the engine's `partyFollow` then the leader's `move`, and the whole party arrives and follows the leader; a tap the engine
// refuses (the leader's own hex) sends nothing and keeps the walk armed; the button is gone in a fight. SMOKE_SHOTS=<dir> saves screenshots.

async function pass(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, tag = touch ? 'phone' : 'wide';
    const dir = process.env.SMOKE_SHOTS; if (dir) mkdirSync(dir, { recursive: true });
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const shot = (n) => (dir ? page.screenshot({ path: `${dir}/groupmove-${n}-${tag}.png` }).catch(() => {}) : null);
      const party = () => state(page, (S) => Object.values(S.entities).filter((x) => x.side === 'party' && !x.dead).map((x) => ({ id: x.id, q: x.pos.q, r: x.pos.r, follow: x.follow ?? null })));
      const press = async () => { const b = page.locator('#cam-party'); await (touch ? b.tap() : b.click()); };

      await run.do('the Party button is on the map, inside the screen, clear of the camera buttons', async () => {
        await open(page, url, { grid: 'hex' });
        await page.click('#lobby-solo'); await wait(page, () => window.hextable?.state?.entities?.fighter);
        await page.evaluate(() => window.hextable.select('fighter'));
        await closeMenu(page); await calm(page); await sleep(300);
        const r = await page.evaluate(() => {
          const box = (id) => { const b = document.getElementById(id).getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, shown: !document.getElementById(id).hidden && b.width > 0 }; };
          return { party: box('cam-party'), cam: box('cam'), vw: innerWidth, vh: innerHeight };
        });
        if (!r.party.shown) throw new Error('no Party button');
        if (r.party.x < 0 || r.party.y < 0 || r.party.x + r.party.w > r.vw || r.party.y + r.party.h > r.vh) throw new Error(`off screen ${JSON.stringify(r.party)}`);
        if (r.party.h < 44 || r.party.w < 44) throw new Error(`too small to touch ${r.party.w}x${r.party.h}`);
        if (r.cam.shown && r.party.y + r.party.h > r.cam.y && r.party.x + r.party.w > r.cam.x) throw new Error('it overlaps the camera buttons ' + JSON.stringify(r));
        await shot('button');
      });

      // #1919 (replay KT32): a finger that comes down on the map a few pixels from the button is handed to it by the phone's touch adjustment; the tap was for the map and must not arm the walk.
      if (touch) await run.do('a tap on the map just beside the button goes to the map and does not arm the walk', async () => {
        const b = await page.evaluate(() => { const r = document.getElementById('cam-party').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
        await page.evaluate(() => { window.__mapTaps = 0; const R = window.hextable.R; window.__onTap = R.onTap; R.onTap = () => { window.__mapTaps++; }; });       // the map's tap is counted and not played: nobody walks or is picked here
        for (const [dx, dy] of [[-7, b.h - 1], [-3, b.h + 3], [b.w / 2, b.h + 6]]) {
          const x = Math.round(b.x + dx), y = Math.round(b.y + dy);
          if (!(await onCanvas(page, x, y))) throw new Error(`${x},${y} is not on the map`);
          await tapAt(page, touch, x, y); await sleep(400);
          if ((await page.evaluate(() => window.hextable.mode.kind)) === 'party') throw new Error(`a tap on the map at ${x},${y} armed the party walk`);
        }
        if ((await page.evaluate(() => window.__mapTaps)) < 3) throw new Error('the taps beside the button did not reach the map');
        await page.evaluate(() => { window.hextable.R.onTap = window.__onTap; });
      });

      await run.do('it arms the walk: the hint names the leader', async () => {
        await press();
        await wait(page, () => window.hextable.mode.kind === 'party');
        if ((await page.getAttribute('#cam-party', 'aria-pressed')) !== 'true') throw new Error('not shown as pressed');
        const hint = await page.textContent('#hint-text');
        if (!/walk the party/i.test(hint) || !/Fighter|fighter/i.test(hint) && !(await state(page, (S) => S.entities.fighter.name)).split(' ').some((w) => hint.includes(w))) throw new Error(`hint: ${hint}`);
        await shot('armed');
      });

      await run.do('a tap on the leader\'s own hex sends nothing and keeps the walk armed', async () => {
        const before = JSON.stringify(await party());
        const pt = await page.evaluate(() => window.hextable.R.screenOf(window.hextable.state.entities.fighter.pos));
        if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error('the leader is not on the map');
        await tapAt(page, touch, pt.x, pt.y); await sleep(400);
        if (JSON.stringify(await party()) !== before) throw new Error('something moved');
        if ((await page.evaluate(() => window.hextable.mode.kind)) !== 'party') throw new Error('the walk was put down');
      });

      await run.do('a tap on a free hex walks the whole party there; they follow the leader', async () => {
        const from = await party();
        let moved = false;
        for (let tries = 0; tries < 30 && !moved; tries++) {
          const pick = await page.evaluate((n) => {
            const h = window.hextable, S = h.state, f = S.entities.fighter, keys = [];
            for (let dq = -5; dq <= 5; dq++) for (let dr = -5; dr <= 5; dr++) keys.push(`${f.pos.q + dq},${f.pos.r + dr}`);
            const taken = new Set(Object.values(S.entities).filter((x) => x.pos).map((x) => `${x.pos.q},${x.pos.r}`));
            const cand = keys.map((k) => k.split(',').map(Number)).filter(([q, r]) => !taken.has(`${q},${r}`) && Math.hypot(q - f.pos.q, r - f.pos.r) >= 3).sort((a, b) => Math.hypot(a[0] - f.pos.q, a[1] - f.pos.r) - Math.hypot(b[0] - f.pos.q, b[1] - f.pos.r));
            const [q, r] = cand[n] ?? []; if (q === undefined) return null;
            const p = h.R.screenOf({ q, r, z: f.pos.z }); return p && { x: p.x, y: p.y, q, r };
          }, tries);
          if (!pick || pick.x < 5 || pick.y < 5 || !(await onCanvas(page, pick.x, pick.y))) continue;
          await settle(page, 'fighter');
          await page.evaluate(() => { document.getElementById('toast').textContent = ''; });
          await tapAt(page, touch, pick.x, pick.y);
          // #2455: a walk of more than one space first draws the way and says its length; the same hex again walks it.
          try { await wait(page, () => /ft by the way drawn/.test(document.getElementById('toast').textContent), null, 3000); } catch { continue; }       // that hex was not open: try another
          await sleep(400);
          if (JSON.stringify(await party()) !== JSON.stringify(from)) throw new Error('the first tap of a long walk moved the party');
          await tapAt(page, touch, pick.x, pick.y);
          try { await wait(page, (f) => { const p = window.hextable.state.entities.fighter.pos; return p.q !== f.q || p.r !== f.r; }, from.find((x) => x.id === 'fighter'), 3000); moved = true; } catch { /* that hex was not open: try another */ }
        }
        if (!moved) throw new Error('the leader did not move');
        await calm(page);
        const now = await party(), f = now.find((x) => x.id === 'fighter');
        for (const x of now) {
          if (x.id === 'fighter') continue;
          if (x.follow !== 'fighter') throw new Error(`${x.id} does not follow the leader`);
          const was = from.find((y) => y.id === x.id);
          if (was.q === x.q && was.r === x.r) throw new Error(`${x.id} stayed behind`);
          if (Math.hypot(x.q - f.q, x.r - f.r) > 6) throw new Error(`${x.id} is far from the leader (${x.q},${x.r} vs ${f.q},${f.r})`);
        }
        if ((await page.evaluate(() => window.hextable.mode.kind)) !== 'move') throw new Error('the walk stays armed after it was made');
        await shot('arrived');
      });

      await run.do('pressing the button again puts the walk down; in a fight there is no button', async () => {
        await press(); await wait(page, () => window.hextable.mode.kind === 'party');
        await press(); await wait(page, () => window.hextable.mode.kind === 'move');
        await press(); await wait(page, () => window.hextable.mode.kind === 'party');
        await page.evaluate(() => window.hextable.act({ type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }));
        await calm(page);
        await wait(page, () => window.hextable.mode.kind !== 'party' && document.getElementById('cam-party').hidden);
      });
    } finally { await ctx.close(); }
  });
}

export default async function (browser, url) {
  await pass(browser, url, 'group move at 1280x800', { viewport: { width: 1280, height: 800 } });
  await pass(browser, url, 'group move at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
}
