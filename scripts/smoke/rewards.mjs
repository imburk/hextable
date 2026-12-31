
import { sleep, scenario, wait, state, shown, waitShown, open, closeMenu, openTab, calm, chip, openMenu, panelTab, freeHero } from './lib.mjs';

// ---------- rewards ----------
// The rewards after a won fight (packages/client/conclusion.js): a DM and a phone player. The phone is told only that rewards are pending
// until the DM publishes; then it sees the card with its XP. With the table setting `conclusion: off` nothing appears.
async function rewards(browser, url) {
  await scenario('rewards: a DM and a phone player', async (run) => {
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const host = await hostCtx.newPage(), phone = await phoneCtx.newPage();
      run.watch(host, ' (host)'); run.watch(phone, ' (phone)');
      let id, name, xp0;
      await run.do('a DM hosts and a phone player joins and claims a character', async () => {
        await open(host, url);
        await host.fill('#lobby-name', 'Smoke DM'); await host.click('#lobby-host');
        await wait(host, () => window.hextable?.state?.entities);
        await wait(host, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        const code = await host.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(phone, url);
        await phone.fill('#lobby-name', 'Smoke Player'); await phone.fill('#lobby-code', code); await phone.click('#lobby-join');
        await wait(phone, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        await openTab(host, 'dm');
        await host.click('#dm-table button:has-text("Let in")');
        await waitShown(phone, '#lobby', false);
        await wait(phone, () => window.hextable.state?.entities?.fighter);
        await closeMenu(host);
        const b = await freeHero(phone);
        name = b.name;
        id = await phone.evaluate((n) => Object.values(window.hextable.state.entities).find((e) => e.name === n).id, name);
        await b.claim(); await closeMenu(phone);
        await wait(host, (i) => !!window.hextable.state.entities[i].owner, id);
        xp0 = await phone.evaluate((i) => window.hextable.state.entities[i].xp, id);
        if (typeof xp0 !== 'number') throw new Error('a character has no XP');
      });
      await run.do('the DM wins a fight and settles the rewards; the phone is told only that they are pending', async () => {
        await host.evaluate(() => {
          const h = window.hextable; document.getElementById('dm-auto').checked = false;
          const foe = Object.values(h.state.entities).find((e) => e.side === 'foe' && e.hp > 0 && !e.hidden);
          h.act({ type: 'startEncounter', center: foe.pos, radius: 40 });
          for (const e of Object.values(h.state.entities)) if (e.side === 'foe' && e.hp > 0) h.act({ type: 'harm', actor: e.id, amount: 999 });
        });
        await waitShown(host, '#cc-chip');          // the DM's rewards wait as a line at the top, not over the map
        if (await shown(host, '#cc')) throw new Error('the rewards form opened over the map by itself');
        await host.click('#cc-chip');
        await waitShown(host, '#cc');
        if ((await host.textContent('#cc-title')).trim() !== 'The fight is won.') throw new Error('the DM card has the wrong title');
        await waitShown(phone, '#cc-wait');
        const said = (await phone.textContent('#cc-wait')).trim();
        if (said !== 'The fight is over. The DM is working out the rewards.') throw new Error(`the phone was told: ${said}`);
        if (await shown(phone, '#cc')) throw new Error('the phone shows a card before the rewards are published');
        const c = await state(phone, (S) => S.conclusion);
        if (Object.keys(c).sort().join() !== 'fight,id,pending') throw new Error(`the phone was sent: ${JSON.stringify(c)}`);
        const form = await host.textContent('#cc');
        if (!/XP/.test(form) || !/Foes/.test(form)) throw new Error('the DM form has no foes or XP');
      });
      await run.do('the DM gives the phone character Heroic Inspiration on the form; the phone is sent it and sees the star; the DM takes it off (#1309)', async () => {
        await host.click(`#cc [data-inspire="${id}"]`);
        await wait(host, (i) => window.hextable.state.entities[i].inspired === true, id);
        await wait(phone, (i) => window.hextable.state.entities[i].inspired === true, id);
        await wait(host, (i) => document.querySelector(`#cc [data-inspire="${i}"]`)?.getAttribute('aria-pressed') === 'true', id);
        if (!/Inspired/.test(await host.textContent('#cc'))) throw new Error('the form shows no star for an inspired character');
        await host.click(`#cc [data-inspire="${id}"]`);
        await wait(phone, (i) => !window.hextable.state.entities[i].inspired, id);
      });
      await run.do('the DM adds a bonus line with a reason and a loot line for the phone character', async () => {
        await host.fill('[data-nb-amt]', '50'); await host.fill('[data-nb-reason]', 'Freed the prisoner');
        await host.click('[data-badd]');
        await wait(host, () => window.hextable.state.conclusion?.xp.bonus.length === 1);
        if ((await host.inputValue('[data-nb-reason]')) !== '') throw new Error('the new-bonus row was not cleared');
        await host.fill('[data-nl-name]', 'Shortbow'); await host.selectOption('[data-nl-to]', id);
        await host.click('[data-ladd]');
        await wait(host, () => window.hextable.state.conclusion?.loot.length === 1);
        const c = await state(host, (S) => S.conclusion);
        if (c.loot[0].to === null || c.xp.bonus[0].reason !== 'Freed the prisoner') throw new Error(JSON.stringify(c));
        await sleep(400);
        const leak = await phone.evaluate(() => JSON.stringify(window.hextable.state.conclusion) + document.body.innerText.slice(0, 0));
        if (/Shortbow|Freed|bonus|loot|foes|per/.test(leak)) throw new Error(`the phone was sent ${leak}`);
      });
      await run.do('"Potion of Healing x2" typed as loot is a line of two potions (#2087)', async () => {
        await host.fill('[data-nl-name]', 'Potion of Healing x2'); await host.selectOption('[data-nl-to]', id);
        await host.click('[data-ladd]');
        await wait(host, () => window.hextable.state.conclusion?.loot.some((l) => l.name === 'Potion of Healing' && l.qty === 2 && l.item === 'potion-of-healing'));
      });
      await run.do('"20 gp" typed for the phone character says it goes into the purse, as it is typed and on its line (#2305)', async () => {
        await host.fill('[data-nl-name]', '20 gp'); await host.selectOption('[data-nl-to]', id);
        const want = `Coins: 20 GP into ${name}'s purse.`;
        await wait(host, (w) => document.querySelector('#cc [data-nl-says]')?.textContent === w, want);
        await host.click('[data-ladd]');
        await wait(host, (w) => [...document.querySelectorAll('#cc [data-says]')].some((x) => x.textContent === w), want);
      });
      await run.do('a refusal is shown in the engine\'s words', async () => {
        if (process.env.SMOKE_SHOTS) await host.screenshot({ path: `${process.env.SMOKE_SHOTS}/rewards-form-desktop.png` });
        await host.fill('[data-nb-amt]', '5'); await host.fill('[data-nb-reason]', '');
        await host.click('[data-badd]');
        await waitShown(host, '#cc-err');
        if (!/reason/i.test(await host.textContent('#cc-err'))) throw new Error(`refusal: ${await host.textContent('#cc-err')}`);
        await host.fill('[data-nb-amt]', '');
      });
      await run.do('a thing a dead foe carries is listed under "Carried by the foes", one tap adds it as loot and it shows added; the phone is told nothing (#1914)', async () => {
        await host.evaluate(() => { const S = window.hextable.state, f = S.conclusion.foes.find((x) => S.entities[x.id]?.hp <= 0); window.hextable.act({ type: 'give', actor: f.id, item: 'Rusty key' }); });
        await wait(host, () => !!document.querySelector('#cc [data-carry]'));
        const n0 = await state(host, (S) => S.conclusion.loot.length);
        await host.click('#cc [data-carry]');
        await wait(host, (n) => window.hextable.state.conclusion.loot.length === n + 1 && /Added/.test(document.querySelector('#cc .cc-carry')?.textContent ?? ''), n0);
        if (!(await state(host, (S) => S.conclusion.loot.some((l) => l.name === 'Rusty key' && l.from === undefined)))) throw new Error('the key was not added as a plain loot line');
        if (process.env.SMOKE_SHOTS) await host.screenshot({ path: `${process.env.SMOKE_SHOTS}/rewards-carried-desktop.png` });
        await sleep(400);
        const leak = await phone.evaluate(() => JSON.stringify(window.hextable.state.conclusion) + document.body.innerText);
        if (/Rusty key/.test(leak)) throw new Error('the phone was told of the foe\'s key');
        const lid = await state(host, (S) => S.conclusion.loot.find((l) => l.name === 'Rusty key').id);
        await host.click(`#cc [data-lrm="${lid}"]`);
        await wait(host, (n) => window.hextable.state.conclusion.loot.length === n, n0);
      });
      // #2382: what nobody holds is made a package in one tap, and the player takes from it.
      await run.do('one tap makes a loot package of the lines nobody holds, and the phone takes a thing from it (#2382)', async () => {
        const n0 = await state(host, (S) => S.conclusion.loot.length);
        for (const thing of ['45 gp', 'A silver locket']) {
          await host.fill('[data-nl-name]', thing); await host.selectOption('[data-nl-to]', '');
          await host.click('[data-ladd]');
          await wait(host, (t) => window.hextable.state.conclusion.loot.some((l) => l.name === t), thing);
        }
        await host.fill('[data-pk-name]', 'The spoils');
        await wait(host, () => !window.hextable.timeline.busy());
        await host.locator('#cc [data-pack]').scrollIntoViewIfNeeded();
        if (process.env.SMOKE_SHOTS) await host.screenshot({ path: `${process.env.SMOKE_SHOTS}/p8-rewards-form-desktop.png` });
        await host.click('#cc [data-pack]');
        await wait(host, (n) => window.hextable.state.shops.length === 1 && window.hextable.state.conclusion.loot.length === n, n0);
        await waitShown(phone, '#shop-toast', true, 10000); await phone.locator('#shop-look').tap(); await waitShown(phone, '#shop');
        await phone.locator('#shop [data-line]:has-text("silver locket")').tap();
        await phone.locator('#shop [data-sh="go"]:not([disabled])').waitFor();
        if (process.env.SMOKE_SHOTS) await phone.screenshot({ path: `${process.env.SMOKE_SHOTS}/p8-package-take-phone.png` });
        await phone.locator('#shop [data-sh="go"]').tap();
        await wait(phone, (i) => window.hextable.state.entities[i].gear.includes('A silver locket'), id);
        await wait(host, () => window.hextable.state.shops[0].lines.length === 0 && window.hextable.state.shops[0].coins.gp === 45);
        await phone.locator('#shop [data-sh="close"]').tap(); await waitShown(phone, '#shop', false);
      });
      await run.do('publishing shows the phone the card with its XP, the bonus line and the loot', async () => {
        await openTab(phone, 'log');          // M2: the menu is open when the card comes, and the card folds it
        await host.click('#cc [data-cc="publish"]');
        await waitShown(phone, '#cc');
        const up = await phone.evaluate(() => ({ open: window.hextable.drawer.isOpen, cls: document.body.classList.contains('drawer-open'), scrim: !document.getElementById('drawer-scrim').hidden }));
        if (up.open || up.cls || up.scrim) throw new Error(`the card came and the menu stayed up: ${JSON.stringify(up)}`);
        const t = await phone.textContent('#cc');
        const { per, xp1 } = await phone.evaluate((i) => ({ per: window.hextable.state.conclusion.xp.per[i], xp1: window.hextable.state.entities[i].xp }), id);
        if (!/Freed the prisoner/.test(t) || !/Shortbow/.test(t) || !t.includes(name) || !/50 XP in all/.test(t)) throw new Error(`card: ${t}`);
        if (!t.includes(`+${per.toLocaleString('en-US')}`) && !/each/.test(t)) throw new Error(`no XP on the card: ${t}`);
        if (xp1 !== xp0 + per) throw new Error(`XP ${xp0} + ${per} is not ${xp1}`);
        const m = await phone.evaluate(() => { const c = document.querySelector('.cc-card').getBoundingClientRect(); return { l: c.left, r: c.right, t: c.top, b: c.bottom, w: innerWidth, h: innerHeight }; });
        if (m.l < 0 || m.r > m.w || m.t < 0 || m.b > m.h) throw new Error(`the card is off the screen: ${JSON.stringify(m)}`);
        if (process.env.SMOKE_SHOTS) await phone.screenshot({ path: `${process.env.SMOKE_SHOTS}/rewards-card-phone.png` });
        await wait(phone, (i) => window.hextable.state.entities[i].coins?.gp >= 20, id);      // #2305: the coins are in the purse, not on the gear list
        if (await phone.evaluate((i) => window.hextable.state.entities[i].gear.includes('20 gp'), id)) throw new Error('the coins are a line on the gear list');
        const row = await phone.locator('#cc li.cc-line:has-text("Shortbow")').textContent();      // #2074: the loot's row says who got it
        if (!row.includes(name)) throw new Error(`the loot row does not name who holds it: ${row}`);
        const sent = await phone.evaluate(() => JSON.stringify(window.hextable.state.conclusion));
        if (/"tpl"|"base"|"xp":\d+/.test(sent.replace(/"per":\{[^}]*\}/, ''))) throw new Error(`the phone was sent more than the card: ${sent}`);
      });
      await run.do('the log and the sheet say it; Continue puts the card away on both screens', async () => {
        await phone.locator('#cc [data-cc="continue"]').tap();
        await waitShown(phone, '#cc', false);
        await host.click('#cc [data-cc="continue"]');
        await waitShown(host, '#cc', false);
        await sleep(700);                                                       // the folded menu must not come back by itself; one tap on the menu button, which carries the back mark, returns to where it was (menu.md, Decision 5)
        const clean = await phone.evaluate(() => ({ open: window.hextable.drawer.isOpen, cls: document.body.classList.contains('drawer-open'), scrim: !document.getElementById('drawer-scrim').hidden }));
        if (clean.open || clean.cls || clean.scrim) throw new Error(`the menu came back by itself after the card: ${JSON.stringify(clean)}`);
        if (!(await phone.evaluate(() => document.getElementById('menu-open').classList.contains('back')))) throw new Error('the menu button has no back mark after the card folded a page of the menu');
        await phone.locator('#menu-open').tap();
        await waitShown(phone, '#drawer');
        const back = await phone.evaluate(() => document.getElementById('drawer').dataset.path);
        if (back.split('/')[0] !== 'log') throw new Error(`one tap on the menu button did not return to the same screen: ${back}`);
        await closeMenu(phone);
        await openTab(phone, 'log');
        if (!/Experience: .* XP/.test(await phone.textContent('#log-list'))) throw new Error('the phone log has no line for the rewards');
        await phone.click('#log-rewards');
        await closeMenu(phone);
        await waitShown(phone, '#cc');
        await phone.locator('#cc [data-cc="continue"]').tap();
        await chip(phone, `${name}`);
        await openTab(phone, 'sheet');
        if (!/XP \d/.test(await phone.textContent('#sheet-body'))) throw new Error('no XP on the sheet');
        await closeMenu(phone);
        await panelTab(phone, 'items');      // #2087: the two potions are one row that counts them
        const potion = phone.locator('#ap-items [data-row]:has-text("Potion of Healing"):has-text("x2")').first();
        await potion.waitFor();
        await potion.scrollIntoViewIfNeeded();
        if (process.env.SMOKE_SHOTS) await phone.screenshot({ path: `${process.env.SMOKE_SHOTS}/rewards-potions-phone.png` });
        await closeMenu(phone);
        await openTab(host, 'dm');
        const chron = await host.$$eval('#chron-list li', (l) => l.map((x) => x.textContent).filter((t) => /A fight.*won/.test(t)).length);
        await closeMenu(host);
        if (chron !== 1) throw new Error(`fight chronicle entries in the DM's chronicle: ${chron}`);
      });
      // #2074 (KT52 finding 8): the DM sits down again on a device that remembers no card.
      await run.do('a DM who rejoins on a device that never saw the card is not shown the settled rewards; the Log still brings them back', async () => {
        await host.evaluate(() => localStorage.removeItem('hextable.conclusionSeen'));
        await host.reload();
        await wait(host, () => window.hextable?.state?.conclusion?.published === true);
        await calm(host); await sleep(700);
        if (await shown(host, '#cc') || await shown(host, '#cc-chip')) throw new Error('the settled rewards are replayed to the DM');
        await openTab(host, 'log'); await host.click('#log-rewards'); await closeMenu(host);
        await waitShown(host, '#cc');
        await host.click('#cc [data-cc="continue"]'); await waitShown(host, '#cc', false);
      });
      await run.do('with the rewards turned off, the next won fight shows nothing', async () => {
        await openTab(host, 'dm');
        await host.selectOption('#dm-conclusion', 'off');
        await wait(host, () => window.hextable.state.settings.conclusion === 'off');
        await closeMenu(host);
        const fight0 = await state(host, (S) => S.conclusion.fight);
        await host.evaluate(() => { for (const e of Object.values(window.hextable.state.entities)) if (e.side === 'foe') window.hextable.act({ type: 'setHp', actor: e.id, hp: e.maxHp }); });
        await wait(host, () => Object.values(window.hextable.state.entities).some((e) => e.side === 'foe' && e.hp > 0 && !e.hidden));
        await host.evaluate(() => {
          const h = window.hextable;
          const foe = Object.values(h.state.entities).find((e) => e.side === 'foe' && e.hp > 0 && !e.hidden);
          h.act({ type: 'startEncounter', center: foe.pos, radius: 40 });
          for (const e of Object.values(h.state.entities)) if (e.side === 'foe' && e.hp > 0) h.act({ type: 'harm', actor: e.id, amount: 999 });
        });
        await wait(host, () => !window.hextable.state.encounter);
        await calm(host); await calm(phone); await sleep(500);
        for (const [pg, who] of [[host, 'the DM'], [phone, 'the phone']]) {
          if (await shown(pg, '#cc') || await shown(pg, '#cc-wait') || await shown(pg, '#cc-chip')) throw new Error(`${who} is shown something`);
          if ((await state(pg, (S) => S.conclusion?.fight)) !== fight0) throw new Error(`${who} has a new conclusion`);
        }
      });
      await run.do('the party falls: the phone sees the card with no choices, the DM rewinds over the wire', async () => {
        await host.evaluate(() => {
          const h = window.hextable;
          for (const e of Object.values(h.state.entities)) if (e.side === 'foe') h.act({ type: 'setHp', actor: e.id, hp: e.maxHp });
        });
        await wait(host, () => Object.values(window.hextable.state.entities).some((e) => e.side === 'foe' && e.hp > 0 && !e.hidden));
        await host.evaluate(() => {
          const h = window.hextable, foe = Object.values(h.state.entities).find((e) => e.side === 'foe' && e.hp > 0 && !e.hidden);
          h.act({ type: 'startEncounter', center: foe.pos, radius: 40 });
        });
        await wait(host, () => !!window.hextable.state.encounter);
        for (let n = 0; n < 5; n++) {
          await host.evaluate(() => { const h = window.hextable; for (const e of Object.values(h.state.entities)) if (e.kind === 'pc' && !e.dead) h.act({ type: 'harm', actor: e.id, amount: Math.max(1, e.hp) }); });
          await sleep(300);
          if (await host.evaluate(() => !window.hextable.state.encounter)) break;
        }
        await waitShown(host, '#df'); await waitShown(phone, '#df');
        if (await phone.locator('#df .df-choice').count()) throw new Error('the phone is offered choices');
        if (!/The DM will decide what happens next/.test(await phone.textContent('#df'))) throw new Error('the phone card has no line about the DM');
        if (!(await host.locator('#df .df-choice').count())) throw new Error('the DM has no choices');
        await host.click('#df [data-df="fight"]');
        await host.click('#df [data-df="yes"]');
        await waitShown(host, '#df', false); await waitShown(phone, '#df', false);
        const up = await state(host, (S) => Object.values(S.entities).filter((e) => e.kind === 'pc' && !e.dead && e.hp > 0).length);
        if (up < 1) throw new Error('nobody is standing after the rewind');
      });
    } finally { await phoneCtx.close(); await hostCtx.close(); }
  });
}

// #1796 (hosted: a solo game has no card after Done): a fight won with a hero at 0 HP: on a phone the XP and the loot are in view without scrolling, Continue is reachable, the Dying block follows.
async function dyingCard(browser, url) {
  for (const [label, vp, touch, shot] of [['phone 390x844', { width: 390, height: 844 }, true, 'rewards-dying-phone'], ['desk 1280x800', { width: 1280, height: 800 }, false, 'rewards-dying-desk']]) {
    await scenario(`rewards: a won fight with a hero dying, ${label}`, async (run) => {
      const ctx = await browser.newContext({ viewport: vp, hasTouch: touch, isMobile: touch });
      try {
        const page = await ctx.newPage(); run.watch(page, '');
        await run.do('a hosted table: a foe is beaten, a hero is at 0 HP, an item is found', async () => {
          await open(page, url);
          await page.fill('#lobby-name', 'Smoke DM'); await page.click('#lobby-host');
          await wait(page, () => window.hextable?.state?.entities?.fighter);
          await wait(page, () => document.querySelector('#dm-table code')?.textContent.length === 6);
          await closeMenu(page);
          if (await shown(page, '#host-card')) await page.click('#host-card [data-hc="close"]');
          await waitShown(page, '#host-card', false);
          await page.evaluate(() => {
            const h = window.hextable; document.getElementById('dm-auto').checked = false;
            const foe = Object.values(h.state.entities).find((e) => e.side === 'foe' && e.hp > 0 && !e.hidden);
            h.act({ type: 'startEncounter', center: foe.pos, radius: 40 });
            for (const e of Object.values(h.state.entities)) if (e.side === 'foe' && e.hp > 0) h.act({ type: 'harm', actor: e.id, amount: 999 });
          });
          await waitShown(page, '#cc-chip'); await calm(page); await page.evaluate(() => document.getElementById('cc-chip').click()); await waitShown(page, '#cc');
          await page.fill('[data-nl-name]', 'Shortbow'); await page.click('[data-ladd]');
          await wait(page, () => window.hextable.state.conclusion?.loot.length === 1);
          await page.evaluate(() => { const h = window.hextable, p = Object.values(h.state.entities).find((e) => e.side === 'party' && e.kind === 'pc' && !e.dead); h.act({ type: 'setHp', actor: p.id, hp: 0 }); });
          await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.side === 'party' && e.kind === 'pc' && e.hp <= 0 && !e.dead));
          await page.click('#cc [data-cc="publish"]');
          await calm(page);
          await wait(page, () => document.querySelector('#cc .cc-dying') && document.querySelector('#cc [data-cc="continue"]'));
        });
        await run.do('the XP and the loot are in view, Continue is reachable, and the Dying block follows them', async () => {
          const m = await page.evaluate(() => {
            const card = document.querySelector('.cc-card'), cr = card.getBoundingClientRect(), box = (el) => el.getBoundingClientRect();
            const found = [...card.querySelectorAll('h3')].find((h) => /Found/.test(h.textContent)), xp = [...card.querySelectorAll('h3')].find((h) => /Experience/.test(h.textContent)), dying = card.querySelector('.cc-dying'), go = card.querySelector('[data-cc="continue"]');
            const inView = (el) => box(el).top >= cr.top && box(el).bottom <= cr.bottom && box(el).bottom <= innerHeight;
            return { found: !!found && inView(found), loot: (() => { const l = [...card.querySelectorAll('li')].find((x) => /Shortbow/.test(x.textContent)); return !!l && inView(l); })(), xp: !!xp && inView(xp), after: !!found && !!dying && !!(found.compareDocumentPosition(dying) & Node.DOCUMENT_POSITION_FOLLOWING), go: box(go).bottom <= innerHeight && box(go).top >= 0, scrollTop: card.scrollTop };
          });
          if (!m.xp || !m.found || !m.loot || !m.after || !m.go) throw new Error(`the card: ${JSON.stringify(m)}`);
          if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${shot}.png` });
          await (touch ? page.locator('#cc [data-cc="continue"]').tap() : page.click('#cc [data-cc="continue"]'));
          await waitShown(page, '#cc', false);
        });
      } finally { await ctx.close(); }
    });
  }
}

// Registered in scripts/smoke.mjs as SMOKE_ONLY=rewards.
export default async function (browser, url) {
  await rewards(browser, url);
  await dyingCard(browser, url);
}
