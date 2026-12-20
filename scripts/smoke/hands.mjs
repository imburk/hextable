import { spawnNear, sleep, scenario, wait, state, open, playSolo, closePanels, openTab, panelTab, tapGuarded, placeBeside, chip, waitShown } from './lib.mjs';

// ---------- the Hands row (docs/specs/hands.md, Decision 11; stage R10c, #1998) ----------
// The DM turns the table rule `weaponsInHand` on from the table rules; a fighter (Hal: Longsword in hand, a Dagger and a Greatsword sheathed) in a fight on his turn has a Hands row at the top of Attack:
// a chip for each hand, one line, thumb-sized; the Dagger's row says "Draw and attack" and one tap on a foe draws and attacks; the Greatsword (two hands) is dimmed and a tap opens the row with the
// engine's sentence; a chip offers Stow and, on the empty hand, Draw with what each costs; the log says who drew or stowed what.
const RULE = { off: 'off', on: 'on' };

async function hands(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, tag = touch ? 'phone' : 'desktop';
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${tag}-hands-${n}.png` }); };
      const click = (sel) => (touch ? page.locator(sel).tap() : page.click(sel));
      const hal = () => page.evaluate(() => Object.values(window.hextable.state.entities).find((e) => e.name === 'Hal'));
      const logText = async () => { await closePanels(page); await openTab(page, 'log'); await waitShown(page, '#log-list'); await page.evaluate(() => { for (const d of document.querySelectorAll('#log-list .lg-fight details')) d.open = true; }); await sleep(300); const t = await page.evaluate(() => document.getElementById('log-list')?.textContent ?? ''); await closePanels(page); return t; };
      let id, foe;
      await run.do('the DM\'s table rules have Weapons in hand: off, a line saying what it does; On sets the rule', async () => {
        await open(page, url); await playSolo(page); await closePanels(page); await openTab(page, 'dm'); await waitShown(page, '#dm');
        if ((await page.inputValue('#dm-hands')) !== RULE.off) throw new Error('the rule is not off by default');
        const off = await page.textContent('#dm-hands-text');
        if (!/any weapon/.test(off) || off.length > 140) throw new Error(`the line for off: ${off}`);
        const h = await page.evaluate(() => document.getElementById('dm-hands').getBoundingClientRect().height);
        if (touch && h < 44) throw new Error(`the select is ${h}px high`);
        await page.locator('#dm-hands').scrollIntoViewIfNeeded();
        await shot('1-rule');
        await page.selectOption('#dm-hands', RULE.on);
        await wait(page, () => window.hextable.state.settings.weaponsInHand === 'on');
        const on = await page.textContent('#dm-hands-text');
        if (!/needs its weapon in hand/.test(on)) throw new Error(`the line for on: ${on}`);
      });
      await run.do('Hal (Longsword, Dagger, Greatsword) fights a foe beside him, on his turn', async () => {
        await closePanels(page);
        await page.evaluate(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable;
          const rec = D.derive({ name: 'Hal', class: 'fighter', level: 5, subclass: 'champion', abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 8 }, skills: ['athletics', 'perception'],
            choices: { 'fighting-style': 'defense' }, armour: 'chain-mail', weapons: ['longsword', 'dagger', 'greatsword'] }).record;
          h.act({ type: 'addCharacter', record: rec, at: { q: -4, r: 3, z: 0 } });
        });
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Hal'));
        id = (await hal()).id;
        foe = await spawnNear(page, 'ogre', { near: id, radius: 6, min: 3, sightFrom: id, name: 'Target' });       // an Ogre: a Dagger does not end the fight
        await placeBeside(page, foe, id);
        await page.evaluate((f) => { document.getElementById('dm-auto').checked = false; const S = window.hextable.state; window.hextable.act({ type: 'startEncounter', center: S.entities[f].pos, radius: 8 }); }, foe);
        await wait(page, () => window.hextable.state.encounter, null, 8000);
        await wait(page, () => window.hextable.waiting === 0, null, 20000);
        for (let i = 0; i < 30; i++) {
          const cur = await state(page, (S) => S.encounter?.order[S.encounter.turn]?.id);
          if (cur === id) break;
          await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), cur);
          await wait(page, () => window.hextable.waiting === 0, null, 20000);
        }
        await wait(page, (i) => window.hextable.state.encounter?.order[window.hextable.state.encounter.turn]?.id === i, id, 20000);
        await closePanels(page);
        await chip(page, 'Hal');
        const e = await hal();
        if (e.hands?.join() !== 'longsword') throw new Error(`Hal holds ${JSON.stringify(e.hands)}`);
      });
      await run.do('Attack opens on the Hands row: Longsword in one hand, the other empty, on one line with thumb-sized chips', async () => {
        await panelTab(page, 'attacks');
        await waitShown(page, '#ap-attacks .ap-hands');
        const v = await page.evaluate(() => {
          const r = document.querySelector('#ap-attacks .ap-hands'), b = [...r.querySelectorAll('.ap-hand')];
          return { chips: b.map((x) => x.querySelector('b').textContent), h: b.map((x) => Math.round(x.getBoundingClientRect().height)), tops: [...new Set(b.map((x) => Math.round(x.getBoundingClientRect().top)))], over: r.scrollWidth > r.clientWidth + 1, right: Math.round(r.getBoundingClientRect().right), vw: innerWidth };
        });
        if (v.chips.join() !== 'Longsword,empty' || v.h.some((h) => h < 44) || v.tops.length !== 1 || v.over || v.right > v.vw) throw new Error(`the Hands row: ${JSON.stringify(v)}`);
        await shot('2-row');
      });
      await run.do('the Dagger says "Draw and attack"; the Greatsword is dimmed, and a tap on it opens the row with the engine\'s sentence', async () => {
        const dag = await page.textContent('#ap-attacks [data-row="atk:dagger"]');
        if (!/Draw and attack/.test(dag)) throw new Error(`dagger: ${dag}`);
        const gw = await page.evaluate(() => { const b = document.querySelector('#ap-attacks [data-row="atk:greatsword"]'); return { text: b?.textContent ?? null, dim: b?.classList.contains('dim') }; });
        if (!gw.dim || !/Sheathed/.test(gw.text)) throw new Error(`greatsword: ${JSON.stringify(gw)}`);
        await click('#ap-attacks [data-row="atk:greatsword"]');
        await wait(page, () => document.querySelector('#ap-attacks [data-hand="empty"]')?.getAttribute('aria-expanded') === 'true');
        const offer = await page.textContent('#ap-attacks .ap-handoffer');
        if (!/Draw Greatsword[\s\S]*Greatsword is a Two-Handed weapon and needs both hands free/.test(offer)) throw new Error(`the offer: ${offer}`);     // not drawn beside the Longsword: the engine's sentence, not a cost
        if ((await page.getAttribute('#ap-attacks [data-wield="draw:greatsword"]', 'aria-disabled')) !== 'true') throw new Error('the Greatsword offer is not disabled');
        await shot('3-greatsword');
      });
      await run.do('the empty hand lists what is carried with each cost: the Dagger is the turn\'s free interaction; Stow on the Longsword says the same', async () => {
        const offer = await page.textContent('#ap-attacks .ap-handoffer');
        if (!/Draw Dagger[\s\S]*free: your one interaction/.test(offer)) throw new Error(`draw costs: ${offer}`);
        await click('#ap-attacks [data-hand="stow:longsword"]');
        await wait(page, () => document.querySelector('#ap-attacks [data-hand="stow:longsword"]')?.getAttribute('aria-expanded') === 'true');
        const stow = await page.textContent('#ap-attacks .ap-handoffer');
        if (!/Stow Longsword[\s\S]*free: your one interaction/.test(stow)) throw new Error(`stow cost: ${stow}`);
        await shot('4-stow');
        await click('#ap-attacks [data-hand="stow:longsword"]');        // the same chip again puts the offer away
        await wait(page, () => !document.querySelector('#ap-attacks .ap-handoffer'));
      });
      await run.do('"Draw and attack": the Dagger row arms the attack with the change, one tap on the foe sends both', async () => {
        await click('#ap-attacks [data-row="atk:dagger"]');
        await wait(page, () => window.hextable.mode.kind === 'attack' && window.hextable.mode.id === 'dagger' && window.hextable.mode.extra?.first?.draw === 'dagger');
        await tapGuarded(page, touch, foe);
        await wait(page, (i) => window.hextable.state.entities[i].hands?.includes('dagger'), id, 15000);
        const e = await hal();
        if (e.hands.join() !== 'longsword,dagger') throw new Error(`hands after: ${e.hands}`);
      });
      await run.do('the log says who drew what', async () => {
        const text = await logText();
        if (!/Hal draws their Dagger/.test(text)) throw new Error(`the log: ${text.slice(-300)}`);
      });
      await run.do('both hands are full: the chips say Stow, Utilize is what a stow costs now (the interaction came with the attack)', async () => {
        await sleep(300);
        await panelTab(page, 'attacks');
        await waitShown(page, '#ap-attacks .ap-hands');
        await click('#ap-attacks [data-hand="stow:dagger"]');
        await wait(page, () => document.querySelector('#ap-attacks .ap-handoffer')?.textContent.includes('Stow Dagger'));
        const stow = await page.textContent('#ap-attacks .ap-handoffer');
        if (!/Stow Dagger[\s\S]*(free: your one interaction|Utilize action)/.test(stow)) throw new Error(`stow: ${stow}`);
        await shot('5-two-weapons');
        await click('#ap-attacks [data-wield="stow:dagger"]');
        await wait(page, (i) => !window.hextable.state.entities[i].hands.includes('dagger'), id, 10000);
      });
      await run.do('the log says who stowed what; the sheet says what is in hand', async () => {
        const text = await logText();
        if (!/Hal stows their Dagger/.test(text)) throw new Error(`the log: ${text.slice(-300)}`);
        await panelTab(page, 'attacks');
        await click('#ap-bar-sheet');
        await waitShown(page, '#sheet-hands');
        const t = await page.textContent('#sheet-hands');
        if (!/In hand: Longsword\./.test(t)) throw new Error(`the sheet: ${t}`);
        await shot('6-sheet');
      });
      await run.do('a Greatsword fills both hands: one chip spanning the row, no empty hand to draw into, and a second weapon is not drawn beside it (the rule on)', async () => {
        await closePanels(page); await chip(page, 'Hal');
        await page.evaluate((x) => { const h = window.hextable; h.act({ type: 'wield', actor: x, stow: 'longsword', free: true }); h.act({ type: 'wield', actor: x, draw: 'greatsword', free: true }); }, id);
        await wait(page, (i) => window.hextable.state.entities[i].hands?.join() === 'greatsword', id, 10000);
        await panelTab(page, 'attacks');
        await waitShown(page, '#ap-attacks .ap-hands');
        const v = await page.evaluate(() => {
          const r = document.querySelector('#ap-attacks .ap-hands'), b = [...r.querySelectorAll('.ap-hand')], rr = r.getBoundingClientRect(), w = b[0]?.getBoundingClientRect();
          return { chips: b.map((x) => `${x.querySelector('b').textContent}|${x.querySelector('small').textContent}|${x.classList.contains('both')}`), empty: !!r.querySelector('[data-hand="empty"]'), h: Math.round(w?.height ?? 0), wide: w ? w.width / (rr.width - (r.querySelector('.ap-handl')?.getBoundingClientRect().width ?? 0)) : 0, over: r.scrollWidth > r.clientWidth + 1 };
        });
        if (v.chips.join() !== 'Greatsword|Stow · both hands|true' || v.empty || v.h < 44 || v.wide < 0.85 || v.over) throw new Error(`the Hands row with a Greatsword: ${JSON.stringify(v)}`);
        await page.evaluate((x) => window.hextable.act({ type: 'wield', actor: x, draw: 'dagger' }), id);
        await sleep(600);
        if ((await hal()).hands.join() !== 'greatsword') throw new Error(`a Dagger was drawn beside the Greatsword: ${(await hal()).hands}`);
        await shot('7-greatsword');
      });
      await run.do('the sheet says what is in hand: the Greatsword alone; the table rule off changes nothing about it', async () => {
        await page.evaluate(() => window.hextable.act({ type: 'setting', key: 'weaponsInHand', value: 'off' }));
        await wait(page, () => window.hextable.state.settings.weaponsInHand === 'off');
        await page.evaluate((x) => window.hextable.act({ type: 'wield', actor: x, draw: 'dagger' }), id);
        await sleep(600);
        if ((await hal()).hands.join() !== 'greatsword') throw new Error(`the rule off: a Dagger was drawn beside the Greatsword: ${(await hal()).hands}`);
        await panelTab(page, 'attacks');
        await click('#ap-bar-sheet');
        await waitShown(page, '#sheet-hands');
        const t = await page.textContent('#sheet-hands');
        if (!/In hand: Greatsword\./.test(t)) throw new Error(`the sheet: ${t}`);
      });
    } finally { await ctx.close(); }
  });
}

// Registered in scripts/smoke.mjs as SMOKE_ONLY=hands.
export default async function (browser, url) {
  await hands(browser, url, 'the Hands row at 1280x800', { viewport: { width: 1280, height: 800 } });
  await hands(browser, url, 'the Hands row at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
}
