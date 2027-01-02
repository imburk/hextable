import { scenario, wait, state, open, playSolo, closeMenu, calm, waitShown, sleep, viewStill } from './lib.mjs';

// ---------- the camera from above, and a diver's depth (#2179) ----------
// At both sizes: the From above button takes the view nearly straight down and back, covering no other control; a tap on the ground still walks; a hero under water has "5 ft under" at its figure.
// On a phone, with two real touch points (CDP): both up or down tilt and neither zoom nor turn; a pinch and a turn do not tilt.
// #2306, on a phone: a walk moves the camera only if it must, and never under a finger or after the player has looked elsewhere; From above brings a lost hero back both ways; a hero's turn leaves no foe under the button.
const shot = (page, name) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }) : null);
const SIZES = [['wide', { viewport: { width: 1280, height: 800 } }], ['phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]];
const cam = (page) => page.evaluate(() => { const c = window.hextable.R.cam; return { pitch: c.pitch, yaw: c.yaw, dist: c.dist }; });
const near = (a, b) => Math.abs(a - b) < 0.02;

export default async function (browser, url) {
  for (const [tag, opts] of SIZES) {
    await scenario(`from above and a diver at ${tag}`, async (run) => {
      const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage(); run.watch(page);
        const cdp = touch ? await ctx.newCDPSession(page) : null;
        const tap = (x, y) => (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
        const top = async (up) => {
          if (touch) await page.tap('#cam-top'); else await page.click('#cam-top');
          await wait(page, (u) => document.getElementById('cam-top').getAttribute('aria-pressed') === String(u), up);
        };
        // A tap on a floor two or three hexes from the hero, clear of everything laid over the map, walks it there.
        const walk = async () => {
          const spot = await page.evaluate(() => {
            const h = window.hextable, S = h.state, at = S.entities.fighter.pos;
            for (const [dq, dr] of [[-2, 0], [0, -2], [-2, 2], [0, 2], [-3, 0], [-3, 2], [2, -2]]) {
              const c = { q: at.q + dq, r: at.r + dr, z: at.z ?? 0 }, p = h.R.screenOf(c);
              if (!['grass', 'forest'].includes(S.map.levels[0].tiles[`${c.q},${c.r}`]?.t)) continue;       // a rock or water in a random valley is no walk
              if (p && document.elementFromPoint(p.x, p.y)?.id === 'gl' && h.R.hitAt(p.x, p.y)?.id == null) return { c, p };
            }
            return null;
          });
          if (!spot) throw new Error('no floor to tap');
          const before = await state(page, (S) => `${S.entities.fighter.pos.q},${S.entities.fighter.pos.r}`);
          // #2455: two or more spaces off, the first tap only shows the way; the same floor again walks it.
          await page.evaluate(() => { document.getElementById('toast').textContent = ''; });
          await tap(spot.p.x, spot.p.y);
          await wait(page, () => /ft by the way drawn/.test(document.getElementById('toast').textContent));
          await sleep(400);
          if ((await state(page, (S) => `${S.entities.fighter.pos.q},${S.entities.fighter.pos.r}`)) !== before) throw new Error('the first tap of a long walk moved the fighter');
          const again = await page.evaluate((c) => window.hextable.R.screenOf(c), spot.c);
          await tap(again.x, again.y);
          await wait(page, (b) => { const p = window.hextable.state.entities.fighter.pos; return `${p.q},${p.r}` !== b; }, before);
          await calm(page);
        };

        await run.do('a solo game: From above is a 44 px button that lies on no other control', async () => {
          await open(page, url); await playSolo(page); await closeMenu(page);
          await page.evaluate(() => { window.hextable.state.settings.autoEngage = false; window.hextable.select('fighter'); });
          await waitShown(page, '#cam-top');
          const bad = await page.evaluate(() => {
            const r = (id) => document.getElementById(id)?.getBoundingClientRect(), a = r('cam-top');
            const over = ['hint', 'menu-open', 'btn-menu', 'cam-party', 'cam-fly', 'chips', 'lastline', 'turn-end'].filter((id) => { const b = r(id); return b?.width && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top; });
            if (innerWidth <= 480 && (a.width > 44.5 || innerWidth - a.right > 6)) return `not small at the edge: ${JSON.stringify(a)}`;       // #2352
            return a.height < 43.5 || a.width < 43.5 || a.left < 0 || a.right > innerWidth || over.length ? JSON.stringify({ h: a.height, l: a.left, r: a.right, over }) : '';
          });
          if (bad) throw new Error(bad);
          await shot(page, `camera-1-open-${tag}`);
        });

        await run.do('#2358: with no hero on the screen a button of 44 px on no figure or name goes back to the hero; with one on it there is none', async () => {
          if (await page.isVisible('#cam-home')) throw new Error('the button stands while the party is on the screen');
          const name = await state(page, (S) => S.entities.fighter.name);
          await page.evaluate(() => window.hextable.R.pan(4000, 4000));
          await waitShown(page, '#cam-home');
          const bad = await page.evaluate(() => {
            const a = document.getElementById('cam-home').getBoundingClientRect();
            const over = [...document.querySelectorAll('#labels .label > *, #btn-menu, #cam-top, #cam-party, #turn-end, #hint')].filter((e) => { const b = e.getClientRects().length && e.getBoundingClientRect(); return b && b.width && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top; }).map((e) => e.id || e.textContent);
            return a.height < 43.5 || a.width < 43.5 || a.left < 0 || a.right > innerWidth || a.top < 0 || a.bottom > innerHeight || over.length ? JSON.stringify({ a, over }) : '';
          });
          if (bad) throw new Error(bad);
          if ((await page.textContent('#cam-home')) !== `To ${name}`) throw new Error(`it says ${await page.textContent('#cam-home')}`);
          await shot(page, `camera-home-${tag}`);
          if (touch) await page.tap('#cam-home'); else await page.click('#cam-home');
          await wait(page, () => { const h = window.hextable, f = h.R.bodyOf('fighter'); return !!f && f.x > 0 && f.x < innerWidth && f.y > 0 && f.y < innerHeight && document.getElementById('cam-home').hidden; });
          await calm(page);
        });

        await run.do('one tap looks nearly straight down, a second goes back to the tilt before; neither zooms nor turns', async () => {
          const was = await cam(page);
          await top(true);
          await wait(page, () => window.hextable.R.cam.pitch > 1.43);
          await shot(page, `camera-2-above-${tag}`);
          const up = await cam(page);
          if (!near(up.yaw, was.yaw) || !near(up.dist, was.dist)) throw new Error(JSON.stringify({ was, up }));
          await top(false);
          await wait(page, (p) => Math.abs(window.hextable.R.cam.pitch - p) < 0.02, was.pitch);
        });

        await run.do('seen from above, a tap on the ground walks there', async () => {
          await top(true); await wait(page, () => window.hextable.R.cam.pitch > 1.43);
          await walk();
          await top(false);
        });

        if (touch) {
          const send = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
          const two = async (from, to, steps = 12) => {
            await send('touchStart', from);
            for (let i = 1; i <= steps; i++) { await send('touchMove', from.map(([x, y], k) => [x + ((to[k][0] - x) * i) / steps, y + ((to[k][1] - y) * i) / steps])); await sleep(16); }
            await send('touchEnd', []);
            await sleep(150);
          };
          const HIGH = [[130, 340], [260, 340]], LOW = [[130, 460], [260, 460]];

          await run.do('two fingers down tilt toward straight down, up toward the horizon; the view neither zooms nor turns', async () => {
            const was = await cam(page);
            await two(HIGH, LOW);
            const down = await cam(page);
            if (!(down.pitch > was.pitch + 0.3) || !near(down.dist, was.dist) || !near(down.yaw, was.yaw)) throw new Error(JSON.stringify({ was, down }));
            await two(LOW, HIGH); await two(LOW, HIGH);
            const up = await cam(page);
            if (!near(up.pitch, 0.45) || !near(up.dist, was.dist) || !near(up.yaw, was.yaw)) throw new Error(JSON.stringify({ was, up }));
          });
          await run.do('a spread zooms and a twist turns, and neither tilts', async () => {
            const was = await cam(page);
            await two([[165, 400], [225, 400]], [[95, 400], [295, 400]]);
            const spread = await cam(page);
            if (!(spread.dist < was.dist - 1) || !near(spread.pitch, was.pitch) || !near(spread.yaw, was.yaw)) throw new Error(JSON.stringify({ was, spread }));
            await two([[135, 400], [255, 400]], [[152, 358], [238, 442]]);
            const twist = await cam(page);
            if (!(Math.abs(twist.yaw - spread.yaw) > 0.5) || !near(twist.pitch, was.pitch)) throw new Error(JSON.stringify({ spread, twist }));
            // A pinch up and down the screen, which a tilt's fingers also move along.
            await two([[195, 320], [195, 480]], [[195, 360], [195, 440]]);
            const squeeze = await cam(page);
            if (!(squeeze.dist > twist.dist + 1) || !near(squeeze.pitch, was.pitch)) throw new Error(JSON.stringify({ twist, squeeze }));
          });
          await run.do('after the gestures, one tap on the ground still walks', async () => {
            await page.evaluate(() => window.hextable.R.focus('fighter', true));
            await sleep(300);
            await walk();
          });
        }

        if (touch) {
          const send = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
          const still = async () => { await calm(page); await viewStill(page); };
          const drag = async () => {
            await send('touchStart', [[340, 520]]);
            for (let i = 1; i <= 10; i++) { await send('touchMove', [[340 - 30 * i, 520]]); await sleep(16); }
            await sleep(150); await send('touchEnd', []); await sleep(400); await still();       // held still, then a moment: Chromium swallows a tap that comes right on a fling
          };
          // Where the fighter is drawn, and where the camera looks.
          const look = () => page.evaluate(() => { const h = window.hextable, b = h.R.bodyOf('fighter'); return { x: b.x, y: b.y, cam: [h.R.cam.x, h.R.cam.z] }; });
          const inside = (l) => l.x > 60 && l.x < 330 && l.y > 150 && l.y < 700;
          const to = async (q, r) => { await page.evaluate(([q, r]) => window.hextable.act({ type: 'move', actor: 'fighter', to: { q, r, z: 0 } }), [q, r]); await wait(page, ([q, r]) => { const p = window.hextable.state.entities.fighter.pos; return p.q === q && p.r === r; }, [q, r]); await still(); };
          const same = (a, b) => Math.hypot(a.cam[0] - b.cam[0], a.cam[1] - b.cam[1]) < 0.05;

          await run.do('a walk moves the view only if it must, to show the hero and the ground ahead', async () => {
            await page.evaluate(async () => {
              const h = window.hextable, o = {}, N = 14; for (let q = -N; q <= N; q++) for (let r = Math.max(-N, -q - N); r <= Math.min(N, -q + N); r++) o[`${q},${r}`] = { t: 'grass' };
              const { newMap } = await import('./shared/map.js'); document.getElementById('dm-auto').checked = false;
              await h.act({ type: 'loadMap', map: newMap({ id: 'meadow', name: 'Meadow', starts: [{ q: 0, r: 0 }, { q: -8, r: 1 }, { q: -8, r: 2 }, { q: -8, r: 3 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: o }] }) });
              for (const e of Object.values(h.state.entities)) if (e.id !== 'fighter') h.act({ type: 'remove', actor: e.id });
              h.select('fighter');
            });
            await wait(page, () => window.hextable.state.map.id === 'meadow' && Object.keys(window.hextable.state.entities).length === 1);
            await page.evaluate(() => window.hextable.R.focus('fighter', true)); await still();
            await to(4, 0);
            const far = await look();
            if (!inside(far) || !(far.x < 170)) throw new Error(`after a long walk to the right the hero is to stand left of the middle: ${JSON.stringify(far)}`);
            await shot(page, 'camera-4-walked-phone');
            await to(5, 0);
            const step = await look();
            if (!same(far, step)) throw new Error(`a step well inside moved the view: ${JSON.stringify({ far, step })}`);
          });
          await run.do('a walk moves no view under a finger, nor one the player has taken elsewhere', async () => {
            await page.evaluate(() => window.hextable.R.focus('fighter', true)); await still();
            const rest = await look();
            await send('touchStart', [[200, 620]]);
            await to(0, 0);
            const held = await look();
            await send('touchEnd', []);
            if (!same(rest, held)) throw new Error(`the view moved under a finger: ${JSON.stringify({ rest, held })}`);
            await page.evaluate(() => window.hextable.R.focus('fighter', true)); await still();
            await drag(); await drag();
            const away = await look();
            if (inside(away)) throw new Error(`the drag left the hero in view: ${JSON.stringify(away)}`);
            await to(4, 0);
            const after = await look();
            if (!same(away, after)) throw new Error(`a walk undid the player's own pan: ${JSON.stringify({ away, after })}`);
          });
          await run.do('From above brings a hero off the screen to the middle, going up and coming back', async () => {
            const middle = (l) => Math.abs(l.x - 195) < 30;
            await top(true); await still();
            let l = await look();
            if (!middle(l)) throw new Error(`going up: ${JSON.stringify(l)}`);
            await drag(); await drag();
            await top(false); await still();
            l = await look();
            if (!middle(l)) throw new Error(`coming back: ${JSON.stringify(l)}`);
          });
          await run.do('at the hero\'s turn a foe under the From above button is brought out from under it', async () => {
            await page.evaluate(() => window.hextable.R.focus('fighter', true)); await still();
            // The space drawn nearest the button, the hero in the middle.
            const spot = await page.evaluate(() => {
              const h = window.hextable, b = document.getElementById('cam-top').getBoundingClientRect(), at = h.state.entities.fighter.pos; let best = null;
              for (let q = -8; q <= 8; q++) for (let r = -8; r <= 8; r++) { const c = { q: at.q + q, r: at.r + r, z: 0 }, p = h.R.screenOf(c); if (!p) continue; const d = Math.hypot(p.x - b.left - 14, p.y - b.top - b.height / 2 - 22); if (!best || d < best.d) best = { c, d }; }
              return best.c;
            });
            await page.evaluate((at) => window.hextable.act({ type: 'spawn', monster: 'goblin-warrior', at }), spot);
            await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.side === 'foe'));
            await page.evaluate(() => window.hextable.act({ type: 'startEncounter', center: { q: 0, r: 0 }, radius: 12 }));
            await wait(page, () => !!window.hextable.state.encounter);
            for (let i = 0; i < 4; i++) {
              const cur = await state(page, (S) => S.encounter.order[S.encounter.turn].id);
              if (cur === 'fighter') break;
              await page.evaluate((actor) => window.hextable.act({ type: 'endTurn', actor }), cur); await still();
            }
            await wait(page, () => { const S = window.hextable.state; return S.encounter.order[S.encounter.turn].id === 'fighter'; });
            await closeMenu(page); await still();
            const bad = await page.evaluate(() => {
              const h = window.hextable, r = document.getElementById('cam-top').getBoundingClientRect(), foe = Object.values(h.state.entities).find((e) => e.side === 'foe');
              const under = (id) => { const b = h.R.bodyOf(id), l = Math.min(b.x, b.head.x) - b.r, rt = Math.max(b.x, b.head.x) + b.r; return l < 0 || rt > innerWidth || (l < r.right && rt > r.left && b.head.y < r.bottom && b.y > r.top) ? JSON.stringify({ id, l, rt, top: b.head.y, foot: b.y }) : ''; };
              return under('fighter') || under(foe.id);
            });
            await shot(page, 'camera-5-turn-phone');
            if (bad) throw new Error(`under the button or off the screen: ${bad}`);
            await page.evaluate(() => window.hextable.act({ type: 'endEncounter' }));
            await wait(page, () => !window.hextable.state.encounter);
          });
        }

        await run.do('a hero under water has its depth at its figure, and none at the surface', async () => {
          await page.evaluate(async () => {
            const o = {}; for (let q = -6; q <= 6; q++) for (let r = Math.max(-6, -q - 6); r <= Math.min(6, -q + 6); r++) o[`${q},${r}`] = q >= 1 && q <= 4 ? { t: 'water', depth: 20 } : { t: 'stone' };
            const { newMap } = await import('./shared/map.js');
            await window.hextable.act({ type: 'loadMap', map: newMap({ id: 'pool', name: 'Pool', starts: [{ q: -3, r: 0 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: o }] }) });
          });
          await wait(page, () => window.hextable.state.map.id === 'pool');
          await page.evaluate(() => {
            const S = window.hextable.state; for (const id of Object.keys(S.entities)) if (id !== 'fighter') delete S.entities[id];
            Object.assign(S.entities.fighter, { pos: { q: 2, r: 0, z: 0 } }); window.hextable.select('fighter'); window.hextable.R.focus('fighter', true);
          });
          await calm(page);
          if (await page.$('#labels .label .alt:not([hidden])')) throw new Error('a depth at the surface');
          await page.evaluate(() => window.hextable.act({ type: 'move', actor: 'fighter', to: { q: 2, r: 0, z: -5 } }));
          await wait(page, () => window.hextable.state.entities.fighter.pos.z === -5);
          await waitShown(page, '#labels .label .alt:not([hidden])');
          const says = await page.$eval('#labels .label .alt:not([hidden])', (e) => e.textContent);
          if (says !== '5 ft under') throw new Error(`the label says "${says}"`);
          await calm(page); await page.evaluate(() => window.hextable.R.focus('fighter', true)); await sleep(400);
          await shot(page, `camera-3-diver-${tag}`);
          await page.evaluate(() => window.hextable.act({ type: 'move', actor: 'fighter', to: { q: 2, r: 0, z: 0 } }));
          await wait(page, () => window.hextable.state.entities.fighter.pos.z === 0 && !document.querySelector('#labels .label .alt:not([hidden])'));
        });
      } finally { await ctx.close(); }
    });
  }
}
