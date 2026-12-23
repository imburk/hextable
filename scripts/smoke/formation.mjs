import { sleep, scenario, wait, state, shown, waitShown, open, calm, panelTab, closeMenu } from './lib.mjs';
import { mkdirSync } from 'node:fs';

// ---------- the formation popup (docs/specs/table-ui.md, "E22: formations, client", issue #304) ----------
// Solo as the DM at 1280x800 and at 390x844 with touch, on hexes and on squares. Lead sends `partyFollow` and the popup opens with the
// leader fixed in front and a token for exactly those the engine says follow; a preset and OK send `formation { shape }`; a token dragged
// (mouse) or tapped and then a cell tapped (touch) sends `formation { slots }`; Cancel sends nothing; after the leader has walked, the
// places show as faint cells on the map; Lead the party falls in at once in three taps (#1828), the sheet one tap further; in a fight there is no Lead and no Change. Lead's second line (#1957): "Leading · <shape>" with Change, which opens the popup at once; and "<name> leads" with Take the lead for another member. SMOKE_SHOTS=<dir> saves screenshots.

const ids = (page) => state(page, (S) => Object.values(S.entities).filter((x) => x.side === 'party' && !x.dead && !x.hidden && x.follow === 'fighter').map((x) => x.id).sort());
const rowClick = async (page, id) => {
  const sel = `#ap-explore [data-row="${id}"]`;
  await panelTab(page, 'explore');                     // the Explore group of the Character screen (M4)
  if (!(await shown(page, sel))) { await page.click('#ap-explore .ap-more summary'); await waitShown(page, sel); }
  await page.click(sel);
};
const center = async (page, sel) => { const b = await page.locator(sel).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };

async function pass(browser, url, label, opts, grid) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, tag = `${grid}-${touch ? 'phone' : 'wide'}`;
    const dir = process.env.SMOKE_SHOTS; if (dir) mkdirSync(dir, { recursive: true });
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const shot = (n) => (dir ? page.screenshot({ path: `${dir}/formation-${n}-${tag}.png` }).catch(() => {}) : null);
      const shape = () => state(page, (S) => S.entities.fighter.formation?.shape ?? null);
      const slots = () => state(page, (S) => S.entities.fighter.formation?.slots ?? null);

      await run.do('Lead opens the popup: the leader in front, one token for each follower the engine lists', async () => {
        await open(page, url, { grid });
        await page.click('#lobby-solo'); await wait(page, () => window.hextable?.state?.entities?.fighter);
        await page.evaluate(() => window.hextable.select('fighter'));
        await rowClick(page, 'lead');
        await sleep(400);
        if (await shown(page, '#fm')) throw new Error('Lead opened the sheet: the shape is one further tap (#1828)');
        await rowClick(page, 'formation');
        await waitShown(page, '#fm');
        const want = await ids(page);
        const got = await page.$$eval('#fm .fm-tok:not(.lead)', (t) => t.map((x) => x.dataset.id).sort());
        if (JSON.stringify(want) !== JSON.stringify(got) || !want.length) throw new Error(`tokens ${got}, engine followers ${want}`);
        if ((await page.$$('#fm .fm-tok.lead')).length !== 1) throw new Error('no leader token');
        if ((await shape()) !== 'held') throw new Error(`shape ${await shape()}, not held`);
        if ((await page.getAttribute('#fm [data-shape="held"]', 'aria-checked')) !== 'true') throw new Error('held is not shown as chosen');
        const g = await page.getAttribute('#fm-board', 'data-grid'); if (g !== grid) throw new Error(`the board is drawn for ${g}`);
        await shot('open');
      });

      await run.do('a preset and OK send the shape; the popup closes', async () => {
        await page.click('#fm [data-shape="pairs"]'); await shot('pairs');
        await page.click('#fm-ok');
        await waitShown(page, '#fm', false);
        await wait(page, () => window.hextable.state.entities.fighter.formation?.shape === 'pairs');
      });

      // #1828: from a hero selected outside a fight, Lead is the die, the hero, Lead: three taps. The party falls in at once in the shape last used, the
      // sheet stays shut (also after Done), and the shape is one tap on the row that is then there.
      await run.do('Lead the party in three taps, in the shape last used; the shape is one tap further and the sheet stays shut after Done', async () => {
        const unfollow = async () => { await page.evaluate(() => { const h = window.hextable; for (const x of Object.values(h.state.entities)) if (x.side === 'party' && x.follow) h.act({ type: 'follow', actor: x.id, leader: null }); }); await wait(page, () => !Object.values(window.hextable.state.entities).some((x) => x.side === 'party' && x.follow)); };
        const aTap = async (sel) => { await (touch ? page.locator(sel).first().tap() : page.locator(sel).first().click()); await sleep(700); };
        const leadByTaps = async () => {
          await closeMenu(page); await page.evaluate(() => window.hextable.select('fighter')); await sleep(300);
          let taps = 0;
          await aTap('#btn-menu'); taps++; await waitShown(page, '#ap-explore [data-row="lead"]');       // menu.md, Decision 2: the die is the selected character's sheet (it was the arc, then the character's symbol)
          if (!(await shown(page, '#ap-explore [data-row="lead"]'))) { await aTap('#ap-explore .ap-more summary'); taps++; }
          await aTap('#ap-explore [data-row="lead"]'); taps++;
          return taps;
        };
        await unfollow();
        const first = await leadByTaps();
        await wait(page, () => window.hextable.state.entities.fighter.formation?.shape && Object.values(window.hextable.state.entities).filter((x) => x.follow === 'fighter').length >= 2);
        if (await shown(page, '#fm')) throw new Error('the sheet opened after Lead');
        if (first > 3) throw new Error(`Lead took ${first} taps`);
        if ((await shape()) !== 'pairs') throw new Error(`the party fell in as ${await shape()}, not in the shape last used (pairs)`);
        // The shape is one tap further: the row that is there now; pick Wedge and Done (the shape is remembered for the next Lead).
        await aTap('#ap-explore [data-row="formation"]'); await waitShown(page, '#fm');
        await page.click('#fm [data-shape="wedge"]'); await page.click('#fm-ok'); await waitShown(page, '#fm', false);
        await wait(page, () => window.hextable.state.entities.fighter.formation?.shape === 'wedge');
        await sleep(600);
        if (await shown(page, '#fm')) throw new Error('the sheet is open after Done');
        await unfollow();
        const again = await leadByTaps();
        await wait(page, () => window.hextable.state.entities.fighter.formation?.shape === 'wedge' && Object.values(window.hextable.state.entities).filter((x) => x.follow === 'fighter').length >= 2);
        await sleep(600);
        if (await shown(page, '#fm')) throw new Error('the sheet opened after the second Lead');
        if (again > 3) throw new Error(`the second Lead took ${again} taps`);
        console.log(`    taps ${tag}: Lead ${first}, again ${again}, shape 1 more`);
        await closeMenu(page);
      });

      await run.do('after the leader walks, the places show on the map as cells', async () => {
        await page.evaluate(() => { const h = window.hextable, S = h.state, p = S.entities.fighter.pos; for (const n of h.R.G.neighbors(p)) { const before = JSON.stringify(h.state.entities.fighter.pos); h.act({ type: 'move', actor: 'fighter', to: { ...n, z: p.z } }); if (JSON.stringify(h.state.entities.fighter.pos) !== before) return; } });
        await calm(page);
        if (!(await page.evaluate(() => Number.isInteger(window.hextable.state.entities.fighter.formation?.face)))) throw new Error('the leader has no facing after a walk');
        await rowClick(page, 'formation'); await waitShown(page, '#fm');
        await sleep(300);
        const n = await page.evaluate(() => window.hextable.R.hl?.move?.length ?? -1);
        if (n < 1) throw new Error(`no ghost cells on the map (${n})`);
        await shot('ghosts');
      });

      await run.do(touch ? 'tap a token, then a cell: OK sends the places' : 'drag a token to a cell: OK sends the places', async () => {
        const id = (await ids(page))[0];
        const cell = '#fm .fm-cell[data-back="3"][data-side="-2"]', tok = `#fm .fm-tok[data-id="${id}"]`;
        if (touch) { await page.locator(tok).tap(); await page.locator(cell).tap(); }
        else {
          const a = await center(page, tok), b = await center(page, cell);
          await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 }); await page.mouse.move(b.x, b.y, { steps: 4 }); await page.mouse.up();
        }
        await sleep(150);
        const at = await page.$eval(tok, (t) => [t.getAttribute('aria-label')]);
        if (!/3 behind, 2 left/.test(at[0])) throw new Error(`the token is at: ${at}`);
        await shot('moved');
        await page.click('#fm-ok'); await waitShown(page, '#fm', false);
        await wait(page, () => window.hextable.state.entities.fighter.formation?.shape === 'custom');
        const s = await slots();
        if (s[id]?.back !== 3 || s[id]?.side !== -2) throw new Error(`slot ${JSON.stringify(s[id])}`);
      });

      await run.do('Cancel sends nothing', async () => {
        const before = JSON.stringify(await state(page, (S) => S.entities.fighter.formation));
        await rowClick(page, 'formation'); await waitShown(page, '#fm');
        await page.click('#fm [data-shape="wedge"]'); await page.click('#fm-cancel'); await waitShown(page, '#fm', false);
        await sleep(200);
        if (JSON.stringify(await state(page, (S) => S.entities.fighter.formation)) !== before) throw new Error('Cancel changed the formation');
      });

      // Decision 6 (#1957): Lead's second line, both ways. Change is the one tap to the popup; another member sees who leads and may take the lead.
      await run.do('Lead\'s second line: "Leading · shape · Change" opens the popup at once; another member sees "Name leads · Take the lead"', async () => {
        await panelTab(page, 'explore');
        const line = () => page.$eval('#ap-explore .ap-lead2', (d) => ({ t: d.textContent.replace(/\s+/g, ' ').trim(), h: Math.round(d.querySelector('button').getBoundingClientRect().height) }));
        const l = await line();
        if (!/^Leading · .+ Change$/.test(l.t) || l.h < 44) throw new Error(`the line while leading: ${JSON.stringify(l)}`);
        const verbs = await page.$$eval('#ap-explore .ap-verbs [data-row]', (b) => b.map((x) => x.dataset.row));
        if (JSON.stringify(verbs) !== JSON.stringify(['search', 'hide', 'follow', 'lead'])) throw new Error(`verbs ${verbs}`);
        if ((await page.$$('#ap-explore [data-row="formation"]')).length !== 1 || !(await page.$('#ap-explore .ap-lead2 [data-row="formation"]'))) throw new Error('Formation is not only the second line\'s Change');
        await page.click('#ap-explore .ap-lead2 [data-row="formation"]'); await waitShown(page, '#fm'); await shot('change');
        await page.click('#fm-cancel'); await waitShown(page, '#fm', false);
        const who = await state(page, (S) => S.entities.fighter.name);
        await page.evaluate(() => window.hextable.select('rogue')); await sleep(300);
        await panelTab(page, 'explore');
        const o = await page.$eval('#ap-explore .ap-lead2', (d) => d.textContent.replace(/\s+/g, ' ').trim());
        if (o !== `${who} leads Take the lead`) throw new Error(`the line for another: ${o}`);
        await page.click('#ap-explore .ap-lead2 [data-row="takeLead"]');
        await wait(page, () => Object.values(window.hextable.state.entities).filter((x) => x.follow === 'rogue').length >= 2);
        await panelTab(page, 'explore');
        if (!/^Leading · /.test(await page.$eval('#ap-explore .ap-lead2', (d) => d.textContent))) throw new Error('the rogue leads and the line does not say so');
        await page.evaluate(() => { const h = window.hextable; h.select('fighter'); h.act({ type: 'partyFollow', leader: 'fighter' }); });
        await wait(page, () => Object.values(window.hextable.state.entities).filter((x) => x.follow === 'fighter').length >= 2);
        await closeMenu(page);
      });

      await run.do('the DM\'s marching order has the control, and in a fight neither Lead nor Formation is offered', async () => {
        const b = await page.evaluate(() => [...document.querySelectorAll('#dm-march .fm-march')].map((x) => `${x.textContent}:${x.disabled}`));
        if (!b.length) throw new Error('no formation control in the marching order');
        await page.evaluate(() => window.hextable.act({ type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }));
        await calm(page);
        // In a fight the panel leaves Explore; whatever the hidden pane still holds is not on screen.
        const r = await page.$$eval('#ap-explore [data-row]', (x) => x.filter((y) => y.getClientRects().length).map((y) => y.dataset.row));
        if (r.includes('lead') || r.includes('formation')) throw new Error(`offered in a fight: ${r}`);
      });
    } finally { await ctx.close(); }
  });
}

export default async function (browser, url) {
  const wide = { viewport: { width: 1280, height: 800 } }, phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
  await pass(browser, url, 'formation popup on hexes at 1280x800', wide, 'hex');
  await pass(browser, url, 'formation popup on hexes at 390x844 with touch', phone, 'hex');
  await pass(browser, url, 'formation popup on squares at 1280x800', wide, 'square');
  await pass(browser, url, 'formation popup on squares at 390x844 with touch', phone, 'square');
}
