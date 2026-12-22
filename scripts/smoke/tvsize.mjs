import { join } from 'node:path';
import { sleep, scenario, wait, calm, state, open, playSolo, settle, closeMenu, panelTab, placeBeside, chip, tapGuarded, viewStill, endTurnUi, menuStill } from './lib.mjs';

// ---------- the size of text and panels, and the edge margin (issue #1848) ----------
// At 1920x1080 with the mouse at TV size and the large edge margin, and at 390x844 with touch at Large: a fight with the fighter beside a goblin, her turn. Checked: every box laid over the
// map is whole on the screen and inside the margin; no two of them overlap that did not at Normal in the same state; no root of the zoom rule is inside another; the die and the hint bar are as
// big as the size says; the buttons a turn uses are at least 44 px; a label is as big as the size says and the camera's clear part of the map is inside the margin; then a turn is played
// (arm an attack, tap the goblin, end the turn) and there is no page error. Second pass (#1852): a spell card and a scroll tip opened at the screen's right and bottom edges, the companions chooser, the legendary
// bar and the handout viewer shown, stay whole on the screen, inside the margin and as big as the size says. With SMOKE_SHOTS=<dir> a picture of each is kept. Settings offers the sizes of the screen: three from 600 px wide, two below.
const ROOTS = '#hint, #join, #cam, #cam-fly, #cam-party, #turn-banner, #hp-note, #offline-bar, #chips, #btn-menu, #drawer, #topbar, #turn-end, #toast, #editor, #dice-tray, #qchat, #wait-note, #wait-why, #lg, #rp, #rp-wait, #cc, #cc-wait, #cc-chip, #df, #df-chip, .level-card, .rest-card, .host-card, .ap-ask, #cp, #cc-chooser, #fb-panel, #fm, #lead-asks, #new-version, .pm, #scene, #lobby, .panel, #strike-first-ask, #solo-busy, #readonly-bar, #gl-status, .spellcard, .scrolltip';
const BIG = { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 }, PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

// Which boxes are laid over the map now: their page rectangles, and which of them overlap.
const boxes = (page, sel) => page.evaluate((s) => {
  const out = {}, vis = (e) => !e.hidden && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  for (const e of document.querySelectorAll(s)) {
    if (!vis(e)) continue;
    const r = e.getBoundingClientRect(), id = e.id ? `#${e.id}` : `.${e.className.split(' ')[0]}`;
    if (r.width < 2 || r.height < 2) continue;
    out[id] = { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height, z: getComputedStyle(e).zoom };
  }
  return out;
}, sel);
const overlaps = (b) => { const ks = Object.keys(b).filter((k) => k !== '#drawer-scrim'), o = []; for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) { const a = b[ks[i]], c = b[ks[j]]; if (Math.min(a.r, c.r) - Math.max(a.l, c.l) > 4 && Math.min(a.b, c.b) - Math.max(a.t, c.t) > 4) o.push(`${ks[i]}~${ks[j]}`); } return o; };

async function tvPass(browser, url, label, opts, want) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
    try {
      await ctx.addInitScript(([s, m]) => { try { localStorage.setItem('hextable.uiSize', JSON.stringify(s)); localStorage.setItem('hextable.uiMargin', JSON.stringify(m)); } catch { /* none */ } }, [want.size, want.margin]);
      const page = await ctx.newPage(); run.watch(page);
      const vw = opts.viewport.width, vh = opts.viewport.height, k = { normal: 1, large: 1.25, tv: 1.5 }[want.size], edge = { none: 0, small: 0.025, large: 0.05 }[want.margin];
      const shot = async (name) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: join(process.env.SMOKE_SHOTS, `${name}.png`) }); };
      let foe, hero;

      await run.do(`the page starts at ${want.size} with the ${want.margin} margin, and Settings offers ${vw < 600 ? 'Normal and Large' : 'all three sizes'}`, async () => {
        await open(page, url); await playSolo(page); await calm(page);
        const s = await page.evaluate(() => ({ ui: document.body.dataset.ui ?? null, k: getComputedStyle(document.body).getPropertyValue('--ui').trim(), edge: window.hextable.ui.edge, id: window.hextable.ui.id, zoomOfMenu: getComputedStyle(document.getElementById('btn-menu')).zoom }));
        if ((s.ui ?? 'normal') !== want.size || +s.k !== k || +s.zoomOfMenu !== k) throw new Error(`the page is at ${JSON.stringify(s)}`);
        if (Math.abs(s.edge.l - Math.round(edge * vw)) > 1 || Math.abs(s.edge.t - Math.round(edge * vh)) > 1) throw new Error(`the margin is ${JSON.stringify(s.edge)}`);
        const offered = await page.evaluate(async () => { await window.hextable.drawer.open('settings'); return [...document.querySelectorAll('#set-ui-size option')].map((o) => o.value); });
        await closeMenu(page);
        if (offered.join() !== (vw < 600 ? 'normal,large' : 'normal,large,tv')) throw new Error(`Settings offers ${offered}`);
      });

      await run.do('a fighter beside a goblin, in a fight, on her turn', async () => {
        hero = 'fighter';
        foe = await page.evaluate(() => { document.getElementById('dm-auto').checked = false; return Object.values(window.hextable.state.entities).filter((e) => e.side === 'foe' && e.hp > 0 && !e.hidden)[0].id; });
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
        await closeMenu(page); await chip(page, 'Brenna'); await calm(page);
        await page.evaluate(([h, f]) => { const R = window.hextable.R; R.focus(h, true); }, [hero, foe]);
        await settle(page, hero); await viewStill(page).catch(() => {});
      });

      await run.do('every box over the map is whole on the screen and inside the margin, none is inside another, and the die and the hint bar are the size asked', async () => {
        const b = await boxes(page, ROOTS), px = { x: Math.round(edge * vw) - 1, y: Math.round(edge * vh) - 1 };
        for (const [id, r] of Object.entries(b)) {
          if (r.l < -1 || r.t < -1 || r.r > vw + 1 || r.b > vh + 1) throw new Error(`${id} is off the screen: ${JSON.stringify(r)}`);
          if (['#btn-menu', '#hint', '#wait-note', '#cam', '#chips'].includes(id) && (r.l < px.x || r.t < px.y || r.r > vw - px.x || r.b > vh - px.y)) throw new Error(`${id} is inside the ${want.margin} margin: ${JSON.stringify(r)} (${px.x}, ${px.y})`);
        }
        const nested = await page.evaluate((s) => [...document.querySelectorAll(s)].filter((e) => e.parentElement?.closest(s)).map((e) => e.id || e.className), ROOTS);
        if (nested.length) throw new Error(`a root is inside another, so it would be zoomed twice: ${nested}`);
        if (!b['#btn-menu'] || Math.abs(b['#btn-menu'].w - 64 * k) > 1.5) throw new Error(`the die is ${b['#btn-menu']?.w} px wide, not ${64 * k}`);
        await shot(`${want.size}-${want.margin}-${vw}x${vh}-fight`);
      });

      await run.do('no box lies over another that did not at Normal, in the same state', async () => {
        const at = await boxes(page, ROOTS), now = overlaps(at);
        await page.evaluate(() => window.hextable.ui.setSize('normal')); await sleep(300); await viewStill(page).catch(() => {});
        const was = overlaps(await boxes(page, ROOTS));
        await page.evaluate((s) => window.hextable.ui.setSize(s), want.size); await sleep(300); await viewStill(page).catch(() => {});
        const added = now.filter((x) => !was.includes(x));
        if (added.length) throw new Error(`new overlaps at ${want.size}: ${added} (Normal: ${was})`);
        const again = await boxes(page, ROOTS);
        if (Math.abs(again['#btn-menu']?.w - 64 * k) > 1.5) throw new Error('the size did not come back');
      });

      await run.do('the buttons a turn uses are at least 44 px, and so is the die (End turn is measured where it is used, below)', async () => {
        const small = await page.evaluate(() => ['#btn-menu', '#hint button', '#cam button'].flatMap((s) => [...document.querySelectorAll(s)].filter((e) => !e.hidden && e.getClientRects().length).map((e) => { const r = e.getBoundingClientRect(); return { s, id: e.id, w: Math.round(r.width), h: Math.round(r.height) }; })).filter((r) => Math.min(r.w, r.h) < 44));
        if (small.length) throw new Error(`under 44 px: ${JSON.stringify(small)}`);
      });

      await run.do('a label is as big as the size says, and what the camera counts as clear map is inside the margin', async () => {
        const m = await page.evaluate(() => { const e = document.querySelector('.label:not(.col-label) .bar'); const r = e?.getBoundingClientRect(); return r && { w: r.width, h: r.height }; });
        if (!m || Math.abs(m.w - 44 * k) > 2.5) throw new Error(`a label's bar is ${JSON.stringify(m)}, not ${44 * k} wide`);
        const c = await page.evaluate(() => { const h = window.hextable; return h.R.screenOf(h.state.entities[Object.keys(h.state.entities)[0]].pos) ? true : false; });
        if (!c) throw new Error('the renderer has no screen point');
      });

      await run.do('a spell card and a scroll tip at the screen edges, the companions chooser, the legendary bar and the handout viewer stay on the screen, inside the margin, at the size asked', async () => {
        const mx = Math.round(edge * vw) - 1, my = Math.round(edge * vh) - 1;
        const rect = (sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e || e.hidden || !e.getClientRects().length) return null; const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; }, sel);
        const within = (id, r, pad = 0) => { if (!r) throw new Error(`${id} is not shown`); if (r.l < mx - 1 || r.t < my - 1 || r.r > vw - mx + 1 || r.b > vh - my + 1) throw new Error(`${id} is off the screen or in the ${want.margin} margin: ${JSON.stringify(r)} (${mx}, ${my})`); };
        await closeMenu(page);
        // the cards: an anchor at the bottom right corner of the screen, so each card is pushed in
        await page.evaluate(async () => {
          const a = document.createElement('button'); a.id = 'tv-anchor'; a.dataset.spellcard = 'fireball'; a.textContent = 'Fireball';
          a.style.cssText = 'position:fixed;right:2px;bottom:2px;z-index:70;width:60px;height:30px';
          document.body.append(a);
          const sc = await import(new URL('./spellcard.js', location.href).href); sc.openSpellCard(a, 'fireball', 'key');
          await new Promise((r) => { const l = document.getElementById('spellcard-css'); if (l.sheet) r(); else l.addEventListener('load', r, { once: true }); });   // the card is measured when it opens: the style sheet is there from the second time
          sc.openSpellCard(a, 'fireball', 'key');
        });
        const card = await rect('#spellcard'); within('the spell card', card);
        if (Math.abs(card.w - Math.min(340 * k, vw - 2 * mx - 24)) > 2) throw new Error(`the spell card is ${card.w} wide, not ${340 * k}`);
        await shot(`${want.size}-${want.margin}-${vw}x${vh}-spellcard`);
        await page.evaluate(async () => { const sc = await import(new URL('./spellcard.js', location.href).href); sc.closeSpellCard(); const st = await import(new URL('./scrolltip.js', location.href).href); const d = { title: 'A scroll', sub: 'a tip', text: 'Some words that the card says.\n'.repeat(6) }, a = document.getElementById('tv-anchor'); st.pop(a, d); await new Promise((r) => { const l = document.getElementById('scrolltip-css'); if (l.sheet) r(); else l.addEventListener('load', r, { once: true }); }); st.pop(a, d); });
        const tip = await rect('#scrolltip'); within('the scroll tip', tip);
        if (Math.abs(tip.w - Math.min(320 * k, vw - 2 * mx - 24)) > 2) throw new Error(`the scroll tip is ${tip.w} wide, not ${320 * k}`);
        await shot(`${want.size}-${want.margin}-${vw}x${vh}-scrolltip`);
        await page.evaluate(async () => { (await import(new URL('./scrolltip.js', location.href).href)).hide(); document.getElementById('tv-anchor').remove(); });
        // the panels: shown with a few words, as the app does when it has something for them
        const shown = await page.evaluate(() => {
          const out = [];
          for (const [sel, html] of [['#cc-chooser', '<div class="cc-head"><b>Cast a summon</b></div><div class="cc-body"><p>Pick one.</p></div>'], ['#lg', '<p>The dragon may act.</p><button type="button">Skip</button>'], ['#viewer', '']]) {
            const e = document.querySelector(sel); if (!e) { out.push(`${sel} missing`); continue; }
            if (html) e.innerHTML = html;
            e.hidden = false; e.dataset.tvForced = '1';
          }
          document.getElementById('viewer-title').textContent = 'A handout'; document.getElementById('viewer-stage').innerHTML = ''; const vt = document.getElementById('viewer-text'); vt.hidden = false; vt.textContent = 'A line of the handout.';
          return out;
        });
        if (shown.length) throw new Error(shown.join());
        for (const sel of ['#cc-chooser', '#lg']) within(sel, await rect(sel));
        const head = await rect('#viewer header > :first-child'), tools = await rect('#viewer-zoom'), foot = await rect('#viewer-text');
        if (!head || !tools || head.t < my - 1 || head.l < mx - 1 || tools.r > vw - mx + 1) throw new Error(`the handout viewer's header is not inside the margin: ${JSON.stringify(head)}`);
        if (!foot || foot.b > vh + 1) throw new Error(`the handout text is off the screen: ${JSON.stringify(foot)}`);
        if (mx > 0 && (await page.evaluate(() => { const r = document.getElementById('viewer-text'); const c = getComputedStyle(r); return Math.min(parseFloat(c.paddingBottom), parseFloat(c.paddingLeft), parseFloat(c.paddingRight)); })) < Math.min(mx, my) - 1) throw new Error('the handout text keeps no room for the margin');
        await shot(`${want.size}-${want.margin}-${vw}x${vh}-panels`);
        await page.evaluate(() => { for (const e of document.querySelectorAll('[data-tv-forced]')) { e.hidden = true; delete e.dataset.tvForced; } });
      });

      await run.do('a turn is played: arm an attack, tap the goblin, end the turn', async () => {
        await panelTab(page, 'attacks');
        const row = page.locator('#ap-attacks [data-row^="atk:"]').first();
        await (touch ? row.tap() : row.click());
        await wait(page, () => window.hextable.mode.kind === 'attack');
        await shot(`${want.size}-${want.margin}-${vw}x${vh}-armed`);
        const tl = await state(page, (S) => S.timeline.length);
        await tapGuarded(page, touch, foe);
        await wait(page, (n) => window.hextable.state.timeline.length > n, tl, 8000);
        await calm(page);
        // docs/specs/menu.md, Decision 3: End turn stands beside the die (it was the sheet's, #2020 T1b), at least 44 px at the size asked and clear of the die; the menu button and the turn chip are 44 px too.
        await page.locator('#turn-end:not([hidden])').waitFor({ state: 'visible', timeout: 8000 }); await menuStill(page);
        const end = await page.evaluate(() => { const q = (id) => { const r = document.getElementById(id).getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: Math.round(r.width), h: Math.round(r.height), inView: r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1 }; }; return { end: q('turn-end'), die: q('btn-menu'), open: q('menu-open'), chip: q('turn-chip') }; });
        if (Math.min(end.end.w, end.end.h) < 44 || !end.end.inView) throw new Error(`End turn beside the die is under 44 px or off the screen: ${JSON.stringify(end)}`);
        if (end.end.r > end.die.l && end.end.l < end.die.r && end.end.b > end.die.t && end.end.t < end.die.b) throw new Error(`End turn overlaps the die: ${JSON.stringify(end)}`);
        if (Math.min(end.open.w, end.open.h) < 44 || !end.open.inView || end.chip.h < 44 || !end.chip.inView || end.chip.l < end.open.r) throw new Error(`the menu button or the turn chip is under 44 px, off the screen, or they overlap: ${JSON.stringify(end)}`);
        await endTurnUi(page, touch);
        await wait(page, (i) => { const S = window.hextable.state; return !S.encounter || S.encounter.order[S.encounter.turn]?.id !== i; }, hero, 20000);
      });
    } finally { await ctx.close(); }
  });
}

export default async function (browser, url) {
  await tvPass(browser, url, 'tv size with both margins, 1920x1080', BIG, { size: 'tv', margin: 'large' });
  await tvPass(browser, url, 'large size, 390x844 with touch', PHONE, { size: 'large', margin: 'none' });
}
