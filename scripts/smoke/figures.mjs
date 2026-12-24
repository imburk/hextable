import { scenario, wait, sleep, open, playSolo, calm, spawnNear, tapGuarded, settle, tapAt, onCanvas } from './lib.mjs';

// ---------- the shapes creatures stand as (#2111) ----------
// A creature with no model file is drawn as a figure built in code (packages/client/figures.js, chosen by bodyplans.js). Checked in a real page, at a desk and on a phone: the wolf of the
// valley is a beast and has no model; creatures of eight plans stand as theirs, two that look alike share one geometry and each is one draw; none passes its budget of triangles; a tap on
// the drawn body picks it, out on a wing too (#2116); a dead one is grey and lies down, and one Prone tips and gets up; one under a name that does not say what it is is a shape on the DM's screen and a pawn on a player's; a new
// theme draws them again; a page that could not fetch the shapes plays on with pawns; no page error. SMOKE_SHOTS=<dir> saves pictures.
const HELP = () => { window.__R = () => window.hextable.R.inner ?? window.hextable.R; };
const CAST = [['adult-red-dragon', 'dragon'], ['ogre-zombie', 'undead'], ['guard', 'humanoid'], ['ochre-jelly', 'ooze'], ['fire-elemental', 'elemental'], ['giant-spider', 'crawler'], ['giant-eagle', 'winged'], ['imp', 'fiend']];

async function figures(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, ctx = await browser.newContext(opts, { pace: 'flow' });
    await ctx.addInitScript(HELP);
    try {
      const page = await ctx.newPage(), ids = {};
      run.watch(page);
      const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/figures-${touch ? 'phone' : 'desktop'}-${n}.png` }); };
      const planOf = (id) => page.evaluate((i) => window.__R().actors.get(i)?.fig?.spec.plan ?? null, id);
      const act = (a) => page.evaluate((x) => window.hextable.act(x), a);
      await run.do('the wolf of the valley, which has no model, stands as a beast', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(() => { const h = window.hextable; h.dice.show = 'off'; h.act({ type: 'setting', key: 'autoEngage', value: false }); });
        await wait(page, () => window.__R().actors.get('m4')?.fig?.spec.plan === 'beast', null, 20000);
        if (await page.evaluate(() => !!window.__R().actors.get('m4').pup)) throw new Error('the wolf was given a model');
        if (await page.evaluate(() => [...window.__R().actors].some(([id, a]) => a.fig && window.hextable.state.entities[id].kind === 'pc'))) throw new Error('a character was given a shape');
      });
      await run.do('each of eight creatures stands as its plan, within its budget', async () => {
        for (const [tpl] of CAST) ids[tpl] = await spawnNear(page, tpl, { near: 'fighter', radius: 14, min: 2 });
        await calm(page); await sleep(400);
        for (const [tpl, plan] of CAST) { const got = await planOf(ids[tpl]); if (got !== plan) throw new Error(`the ${tpl} stands as ${got}, not ${plan}`); }
        const fat = await page.evaluate(async () => { const { BUDGET } = await import('./figures.js'); return [...window.__R().actors.values()].filter((a) => a.fig && a.piece.n / 3 > BUDGET).map((a) => `${a.fig.spec.kind} ${a.piece.n / 3}`); });
        if (fat.length) throw new Error(`over the budget: ${fat.join(', ')}`);
        await page.evaluate((i) => { const R = window.hextable.R; R.focus(i, true); }, ids['adult-red-dragon']);
        await sleep(500); await shot('1-cast');
      });
      await run.do('two that look alike share one geometry', async () => {
        const again = await spawnNear(page, 'guard', { near: 'fighter', radius: 14, min: 2 }); await calm(page);
        const r = await page.evaluate(([a, b]) => { const A = window.__R().actors; return { same: A.get(a).piece.geom === A.get(b).piece.geom, own: A.get(a).piece.own }; }, [ids.guard, again]);
        if (!r.same || r.own) throw new Error(JSON.stringify(r));
      });
      await run.do('a tap on the drawn body picks the creature', async () => {
        for (const tpl of ['guard', 'giant-spider']) { await page.evaluate((i) => window.hextable.R.focus(i, true), ids[tpl]); await settle(page, ids[tpl]); await tapGuarded(page, touch, ids[tpl]); }
      });
      // #2116: each plan has its own size to a tap (figures.js PICK): a point beside a giant eagle's body, out on its wing, where a pawn of its size would not reach, is the eagle.
      await run.do('a tap out on a wing, past where a pawn would be, picks the creature', async () => {
        const id = ids['giant-eagle'], hits = [];
        for (const turn of [0, Math.PI / 2, -Math.PI / 2, Math.PI]) {
          await page.evaluate(([i, t]) => { const R = window.hextable.R; R.focus(i, true); R.face((window.__yawW ??= R.cameraAngles().yaw) + t, true); }, [id, turn]); await settle(page, id); await sleep(200);
          const pt = await page.evaluate((i) => {
            const R = window.__R(), a = R.actors.get(i), C = R.C, p = a.fig.pick, k = a.k, m = C.vp, d = Math.max(0.75 * p.r, 0.6 * k), r = Math.hypot(C.r[0], C.r[2]);
            const x = a.x + (C.r[0] / r) * d, y = a.y + 0.55 * p.h, z = a.z + (C.r[2] / r) * d, w = m[3] * x + m[7] * y + m[11] * z + m[15];
            window.__hits = []; window.__tapW ??= window.hextable.R.onTap; window.hextable.R.onTap = (h) => window.__hits.push(h.id ?? null);
            return { x: ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w * 0.5 + 0.5) * R.canvas.clientWidth, y: (1 - ((m[1] * x + m[5] * y + m[9] * z + m[13]) / w * 0.5 + 0.5)) * R.canvas.clientHeight, past: d > 0.5 * k, r: p.r, k };
          }, id);
          if (!pt.past || !(pt.r > 0.5 * pt.k)) throw new Error(`the eagle is ${pt.r} wide to a tap: no wider than a pawn (${0.5 * pt.k})`);
          if (pt.x < 5 || pt.y < 5 || !(await onCanvas(page, pt.x, pt.y))) { hits.push('off'); continue; }
          await tapAt(page, touch, pt.x, pt.y); await wait(page, () => window.__hits.length > 0, null, 3000).catch(() => {});
          const got = await page.evaluate(() => window.__hits[0] ?? null); hits.push(got); if (got === id) break;
        }
        await page.evaluate(() => { if (window.__tapW) window.hextable.R.onTap = window.__tapW; });
        if (!hits.includes(id)) throw new Error(`taps on the eagle's wing picked ${JSON.stringify(hits)}`);
      });
      await run.do('Prone tips it and standing lifts it; a dead one is grey and lies down', async () => {
        const tilt = (i) => page.evaluate((x) => window.__R().actors.get(x).tiltNow, i), g = ids.guard;
        await act({ type: 'condition', actor: g, condition: 'prone', on: true }); await wait(page, (i) => window.__R().actors.get(i).tiltNow > 0.85, g, 10000);
        await act({ type: 'condition', actor: g, condition: 'prone', on: false }); await wait(page, (i) => window.__R().actors.get(i).tiltNow < 0.05, g, 10000);
        await act({ type: 'setHp', actor: 'm4', hp: 0 }); await wait(page, () => window.hextable.state.entities.m4.dead && window.__R().actors.get('m4').tiltNow > 1.4, null, 10000);
        const grey = await page.evaluate(() => { const a = window.__R().actors.get('m4'), d = a.piece.geom.attributes.position.data.array, n = d.length - 10; return a.fig.spec.plan === 'beast' && d[n + 6] === d[n + 7] && d[n + 7] === d[n + 8]; });
        if (!grey) throw new Error(`the dead wolf is not grey (tilt ${await tilt('m4')})`);
        await page.evaluate(() => window.hextable.R.focus('m4', true)); await sleep(500); await shot('2-dead');
      });
      await run.do('a devil called Hooded stranger is a shape to the DM and a plain pawn to a player; a zombie by its own name is a shape to both', async () => {
        const who = await spawnNear(page, 'horned-devil', { near: 'fighter', radius: 14, min: 2, name: 'Hooded stranger' }); await calm(page);
        // The same renderer given the state as a player's screen gives it (app.js: `barRule.dm`), then as the DM's again.
        const as = (dm) => page.evaluate(([l, d]) => { const R = window.__R(), S = R.state; R.setState({ ...S, barRule: { ...S.barRule, dm: d } }, [], { instant: true }); return l.map((i) => { const a = R.actors.get(i); return { plan: a.fig?.spec.plan ?? null, n: a.piece.n }; }); }, [[who, ids['ogre-zombie']], dm]);
        const player = await as(false), dm = await as(true);
        if (player[0].plan !== null || !(player[0].n > 0) || player[1].plan !== 'undead') throw new Error(`a player's: ${JSON.stringify(player)}`);
        if (dm[0].plan !== 'fiend' || dm[1].plan !== 'undead') throw new Error(`the DM's: ${JSON.stringify(dm)}`);
      });
      await run.do('another theme draws them again', async () => {
        const was = await page.evaluate((i) => window.__R().actors.get(i).piece.geom.uuid, ids.guard);
        await page.evaluate(async () => { const { THEMES } = await import('./themes.js'); window.hextable.R.setTheme(THEMES.sunlit); });
        await wait(page, ([i, w]) => { const a = window.__R().actors.get(i); return a.fig && a.piece.geom && a.piece.geom.uuid !== w; }, [ids.guard, was], 10000);
        await sleep(300); await shot('3-sunlit');
      });
    } finally { await ctx.close(); }
  });
}
async function without(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const ctx = await browser.newContext(opts, { pace: 'flow' });
    await ctx.addInitScript(HELP);
    try {
      const page = await ctx.newPage(); run.watch(page);
      await page.route('**/figures.js', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: 'throw new Error("not here");' }));
      await run.do('the shapes cannot be had: the wolf is a pawn and the game plays', async () => {
        await open(page, url); await playSolo(page); await sleep(800);
        const a = await page.evaluate(() => { const w = window.__R().actors.get('m4'); return { fig: !!w.fig, n: w.piece.n }; });
        if (a.fig || !(a.n > 0)) throw new Error(JSON.stringify(a));
      });
    } finally { await ctx.close(); }
  });
}

// Run after models.mjs by SMOKE_ONLY=models (scripts/smoke.mjs): the two are the one question of what a creature is drawn as.
export default async function (browser, url) {
  await figures(browser, url, 'creature shapes at 1280x800', { viewport: { width: 1280, height: 800 } });
  await figures(browser, url, 'creature shapes at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await without(browser, url, 'no shapes to be had at 1280x800', { viewport: { width: 1280, height: 800 } });
}
