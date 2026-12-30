import { join } from 'node:path';
import { sleep, scenario, wait, state, shown, waitShown, open, closeMenu, openTab, placeBeside, chip, chipPick, openMenu } from './lib.mjs';

// ---------- the reaction question ----------
// A DM, a phone player (Wren, a wizard who knows Shield) and a second player who watches. Wren's Shield is set to
// "ask" on her own sheet; a goblin attacks her until a hit reaches the question. The phone is asked, the other
// player is told only that the table waits, the DM sees the question; an answer the engine refuses is shown;
// the phone answers Shield, and later the DM answers for the phone.
async function prompt(browser, url) {
  await scenario('reaction question: a phone is asked, another player waits, the DM answers for the phone', async (run) => {
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const watchCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const host = await hostCtx.newPage(), phone = await phoneCtx.newPage(), watch = await watchCtx.newPage();
      run.watch(host, ' (host)'); run.watch(phone, ' (phone)'); run.watch(watch, ' (watcher)');
      let code, wren, foe;
      const idle = (p) => wait(p, () => window.hextable.waiting === 0, null, 20000);
      const join = async (page, nm) => {
        await open(page, url);
        await page.fill('#lobby-name', nm); await page.fill('#lobby-code', code); await page.click('#lobby-join');
        await wait(page, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        await openTab(host, 'dm'); await waitShown(host, '#dm');
        await host.click('#dm-table button:has-text("Let in")');
        await waitShown(page, '#lobby', false);
        await wait(page, () => window.hextable.state?.entities?.fighter);
        await closeMenu(host);
      };

      await run.do('host a table; a phone and a second player join', async () => {
        await open(host, url);
        await host.fill('#lobby-name', 'Smoke DM'); await host.click('#lobby-host');
        await wait(host, () => window.hextable?.state?.entities);
        await wait(host, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        code = await host.evaluate(() => document.querySelector('#dm-table code').textContent);
        await join(phone, 'Phone Player'); await join(watch, 'Watching Player');
      });

      await run.do('the DM adds Wren (Shield), the phone plays her, a goblin stands beside her', async () => {
        await host.evaluate(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable;
          h.act({ type: 'addCharacter', record: D.derive({ name: 'Wren', class: 'wizard', level: 5, abilities: { str: 8, dex: 14, con: 14, int: 16, wis: 12, cha: 10 }, skills: ['arcana', 'history'], spells: ['shield'] }).record, at: { q: 0, r: 0, z: 0 } });
        });
        // The host's own state, by the clock: the phone seeing her first says nothing about the host page, which the next read is of.
        const hasWren = () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Wren');
        await wait(host, hasWren, null, 20000);
        await wait(phone, hasWren, null, 20000);
        wren = await state(host, (S) => Object.values(S.entities).find((e) => e.name === 'Wren').id);
        await chipPick(phone, 'Play as Wren', 'tap');
        await wait(host, (W) => !!window.hextable.state.entities[W].owner, wren);
        foe = await host.evaluate(() => {
          const h = window.hextable;
          document.getElementById('dm-auto').checked = false;
          return Object.values(h.state.entities).filter((e) => e.side === 'foe' && e.hp > 0 && !e.hidden && e.actions?.length)[0].id;
        });
        await placeBeside(host, wren, foe);
      });

      await run.do("the phone sets Wren's Shield to ask on her sheet", async () => {
        await chip(phone, 'Wren');
        await openMenu(phone, 'sheet');
        await waitShown(phone, '#sheet-reactions');
        await phone.selectOption('#rx-shield', 'ask');
        await wait(phone, (W) => window.hextable.state.reactions?.[W]?.shield === 'ask', wren);
        await wait(host, (W) => window.hextable.state.entities[W].reactions?.shield === 'ask', wren);
        await closeMenu(phone);
      });

      // Walk the order to the goblin and have it attack Wren until a hit reaches the question.
      const provoke = async () => {
        await host.evaluate(() => { const h = window.hextable; if (!h.state.encounter) h.act({ type: 'startEncounter', center: h.state.entities[Object.keys(h.state.entities)[0]].pos }); });
        await idle(host);
        for (let i = 0; i < 16; i++) {
          for (let k = 0; k < 40; k++) {
            const cur = await state(host, (S) => S.encounter?.order[S.encounter.turn]?.id);
            if (cur === foe) break;
            await host.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur); await idle(host);
          }
          await host.evaluate(([f, w]) => {
            const S = window.hextable.state, def = S.entities[f].actions.find((a) => a.effects?.[0]?.attack === 'melee');
            window.hextable.act({ type: 'act', actor: f, action: def.id, target: w });
          }, [foe, wren]);
          await idle(host);
          if (await state(host, (S) => !!S.pending)) return;
          await host.evaluate((f) => window.hextable.act({ type: 'endTurn', actor: f }), foe); await idle(host);
        }
        throw new Error('the goblin never hit Wren, so no question was asked');
      };

      await run.do('a hit asks the phone: the question is on screen, big enough to touch and fits 390x844', async () => {
        await provoke();
        await waitShown(phone, '#rp .rp-card');
        const txt = await phone.$eval('#rp', (e) => e.innerText);
        if (!/Shield/.test(txt) || !/spell slot/i.test(txt) || !/Reaction/.test(txt)) throw new Error(`the prompt does not say what it is or costs: ${txt}`);
        const box = await phone.$eval('#rp .rp-card', async (e) => { await Promise.all(e.getAnimations().map((x) => x.finished.catch(() => {})));      // #1824: the card sits at the foot of the screen and slides up 14 px into place: measure it once it is there
          const r = e.getBoundingClientRect(); return [r.left, r.right, r.top, r.bottom, innerWidth, innerHeight]; });
        if (box[0] < 0 || box[1] > box[4] || box[2] < 0 || box[3] > box[5]) throw new Error(`the prompt does not fit the phone: ${JSON.stringify(box)}`);
        const btn = await phone.$$eval('#rp button', (bs) => bs.map((b) => b.getBoundingClientRect().height));
        if (btn.some((h) => h < 44)) throw new Error(`a button is too small to touch: ${btn}`);
        if (process.env.SMOKE_SHOTS) await phone.screenshot({ path: `${process.env.SMOKE_SHOTS}/prompt-phone.png` });
      });

      await run.do('the other player is told only that the table waits; the DM sees the question', async () => {
        await waitShown(watch, '#rp-wait');
        const got = await state(watch, (S) => JSON.stringify(S.prompt));
        if (got !== JSON.stringify({ waiting: true, who: wren })) throw new Error(`the other player was sent more than waiting and who: ${got}`);
        if (await shown(watch, '#rp')) throw new Error('the other player was shown the question');
        const t = await watch.$eval('#rp-wait', (e) => e.textContent);
        if (t !== 'Wren is choosing\u2026') throw new Error(`the waiting notice does not say who chooses, and only that: ${t}`);      // #2338
        const also = await watch.evaluate(() => ['wait-note', 'turn-chip'].map((i) => document.getElementById(i)).filter((x) => x && !x.hidden && /choos|waiting for/i.test(x.textContent)).map((x) => x.id));
        if (also.length) throw new Error(`the wait is said again in ${also}`);
        await waitShown(host, '#rp .rp-bar');      // #1996: a connected player is answering, so the desk gets a one-line bar, not the card
        if (!/Wren is choosing: use Shield\?/.test(await host.$eval('#rp', (e) => e.innerText))) throw new Error('the DM is not shown who is asked');
        if (await shown(host, '#rp .rp-card')) throw new Error('the DM was shown the whole card beside the bar');
        // #2026: the bar stands clear of the die and the chips (desk and phone size), and carries Undo.
        for (const [w, h] of [[1280, 800], [390, 844]]) {
          await host.setViewportSize({ width: w, height: h });
          await host.evaluate(() => { const up = () => { for (const id of ['btn-undo', 'btn-redo']) document.getElementById(id).hidden = false; }; up(); window.__chipsUp = setInterval(up, 40); });      // the chips are up for 8 s after an action: the worst case for the bar
          await sleep(300);
          if (process.env.SMOKE_SHOTS) await host.screenshot({ path: `${process.env.SMOKE_SHOTS}/prompt-bar-${w}.png` });
          const hit = await host.evaluate(() => {
            const b = document.querySelector('#rp .rp-bar').getBoundingClientRect(), over = (r) => r.width > 0 && r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top;
            const die = document.getElementById('btn-menu').getBoundingClientRect(), mid = document.elementFromPoint(die.left + die.width / 2, die.top + die.height / 2);
            return { die: over(die), dieTop: !!mid?.closest('#btn-menu'), chips: [...document.querySelectorAll('#chips button')].filter((x) => !x.hidden && over(x.getBoundingClientRect())).map((x) => x.id), fits: b.left >= 0 && b.right <= innerWidth && b.bottom <= innerHeight, undo: document.querySelector('#rp .rp-bar-undo')?.textContent, undoH: document.querySelector('#rp .rp-bar-undo')?.getBoundingClientRect().height };
          });
          if (hit.die || !hit.dieTop || hit.chips.length || !hit.fits) throw new Error(`the bar covers the die or the chips at ${w}x${h}: ${JSON.stringify(hit)}`);
          if (hit.undo !== 'Undo this' && hit.undo !== 'Undo the move') throw new Error(`the bar has no Undo at ${w}x${h}: ${JSON.stringify(hit)}`);
          if (hit.undoH < 44) throw new Error(`the bar's Undo is too small to touch at ${w}x${h}: ${hit.undoH}`);
        }
        await host.evaluate(() => clearInterval(window.__chipsUp));
        await host.setViewportSize({ width: 1280, height: 800 }); await sleep(200);
        await host.locator('#rp .rp-bar-open').click();      // Answer for them opens the card
        await waitShown(host, '#rp .rp-card');
        if (!/Wren can use a reaction/.test(await host.$eval('#rp', (e) => e.innerText))) throw new Error('the DM is not shown who is asked');
        if (await shown(host, '#rp-wait')) throw new Error('the DM was shown the waiting notice as well');
        if (process.env.SMOKE_SHOTS) { await host.screenshot({ path: `${process.env.SMOKE_SHOTS}/prompt-dm.png` }); await watch.screenshot({ path: `${process.env.SMOKE_SHOTS}/prompt-waiting.png` }); }
      });

      await run.do('the question is not dismissed by a tap outside it or Escape; a refused answer shows the engine\'s words', async () => {
        await phone.touchscreen.tap(4, 4);
        await phone.keyboard.press('Escape');
        await sleep(200);
        if (!(await shown(phone, '#rp .rp-card'))) throw new Error('the prompt went away without an answer');
        await phone.evaluate(() => window.hextable.act({ type: 'react', prompt: 999, take: null }));
        await wait(phone, () => document.querySelector('#rp-err') && !document.querySelector('#rp-err').hidden && document.querySelector('#rp-err').textContent.length > 5);
        if (!(await shown(phone, '#rp .rp-card'))) throw new Error('a refused answer closed the prompt');
      });

      await run.do('the phone answers Shield, and Shield is used', async () => {
        await sleep(700);
        const slots0 = await state(host, (S, W) => JSON.stringify(S.entities[W].slots), wren);
        await phone.locator('#rp .rp-take').tap();
        await waitShown(phone, '#rp', false);
        await wait(host, () => !window.hextable.state.pending);
        await wait(watch, () => document.querySelector('#rp-wait').hidden);
        const now = await state(host, (S, W) => ({ used: S.entities[W].reactionUsed, slots: JSON.stringify(S.entities[W].slots) }), wren);
        if (!now.used || now.slots === slots0) throw new Error(`Shield was not used after the phone answered: ${JSON.stringify(now)} (slots were ${slots0})`);
      });

      await run.do('asked again, the DM answers for the phone and the phone is released', async () => {
        // The next time Wren's turn comes round her Reaction is back.
        for (let k = 0; k < 40; k++) {
          const cur = await state(host, (S) => S.encounter?.order[S.encounter.turn]?.id);
          if (cur === wren) break;
          await host.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur); await idle(host);
        }
        await provoke();
        await waitShown(phone, '#rp .rp-card');
        await sleep(700);
        await waitShown(host, '#rp .rp-bar');
        // #2026: Undo on the bar takes the attack back, and nobody is left a question; the goblin attacks again and the DM answers for the phone.
        await host.locator('#rp .rp-bar-undo').click();
        await wait(host, () => !window.hextable.state.pending);
        await waitShown(phone, '#rp', false);
        await provoke();
        await waitShown(phone, '#rp .rp-card');
        await sleep(700);
        await waitShown(host, '#rp .rp-bar');
        await host.locator('#rp .rp-bar-open').click();
        await waitShown(host, '#rp .rp-card');
        await host.locator('#rp .rp-no').click();
        await waitShown(phone, '#rp', false);
        await wait(host, () => !window.hextable.state.pending);
        if (await state(host, (S, W) => S.entities[W].reactionUsed, wren)) throw new Error('the DM declined but a reaction was used');
      });
    } finally { await watchCtx.close(); await phoneCtx.close(); await hostCtx.close(); }
  });
}

// ---------- the one question at a roll (docs/specs/prompts.md, stage P2) ----------
// A DM and a player who runs a level 9 Fighter (Indomitable) holding Heroic Inspiration and a Bard's die. The DM calls a save nobody can make: the card
// offers each by name at 390x844 and 1280x800, the DM sees it, a reroll brings the card back without it, and Let it stand spends nothing more.
async function atRoll(browser, url) {
  await scenario('choices after a roll: the card at a failed save, its sheet rows, and the DM\'s card', async (run) => {
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const host = await hostCtx.newPage(), phone = await phoneCtx.newPage();
      run.watch(host, ' (host)'); run.watch(phone, ' (phone)');
      let brom;
      const idle = (p) => wait(p, () => window.hextable.waiting === 0, null, 20000);
      const shot = async (page, name) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/roll-${name}.png` }); };
      // The card is inside the window, its buttons are big enough to touch, and nothing scrolls sideways.
      const fits = async (page, where) => {
        const got = await page.$eval('#rp .rp-card', async (e) => { await Promise.all(e.getAnimations().map((x) => x.finished.catch(() => {})));
          const r = e.getBoundingClientRect(); return { out: r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight || document.documentElement.scrollWidth > innerWidth + 1, small: [...e.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().height < 43).length }; });
        if (got.out || got.small) throw new Error(`the card does not fit or has small buttons (${where}): ${JSON.stringify(got)}`);
      };

      await run.do('host a table; a player joins and plays a Fighter with Inspiration and a Bardic die', async () => {
        await open(host, url);
        await host.fill('#lobby-name', 'Smoke DM'); await host.click('#lobby-host');
        await wait(host, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        const code = await host.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(phone, url);
        await phone.fill('#lobby-name', 'Phone Player'); await phone.fill('#lobby-code', code); await phone.click('#lobby-join');
        await wait(phone, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        await openTab(host, 'dm'); await waitShown(host, '#dm');
        await host.click('#dm-table button:has-text("Let in")');
        await waitShown(phone, '#lobby', false);
        await wait(phone, () => window.hextable.state?.entities?.fighter);
        await closeMenu(host);
        await host.evaluate(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable, abilities = { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 14 };
          h.act({ type: 'addCharacter', record: D.derive({ name: 'Brom', class: 'fighter', level: 9, abilities, skills: ['athletics', 'perception'] }).record, at: { q: 0, r: 0, z: 0 } });
          h.act({ type: 'addCharacter', record: D.derive({ name: 'Lark', class: 'bard', level: 5, abilities, skills: ['arcana', 'history', 'insight'] }).record, at: { q: 1, r: 0, z: 0 } });
        });
        const has = () => ['Brom', 'Lark'].every((n) => Object.values(window.hextable.state.entities).some((e) => e.name === n));
        await wait(host, has, null, 20000); await wait(phone, has, null, 20000);
        const ids = await state(host, (S) => Object.fromEntries(Object.values(S.entities).map((e) => [e.name, e.id])));
        brom = ids.Brom;
        await chipPick(phone, 'Play as Brom', 'tap');
        await wait(host, (W) => !!window.hextable.state.entities[W].owner, brom);
        await host.evaluate(([b, l]) => { const h = window.hextable; h.act({ type: 'inspire', actor: b, on: true }); h.act({ type: 'feature', actor: l, feature: 'bardic-inspiration', target: b }); }, [brom, ids.Lark]);
        await idle(host);
        await wait(phone, (W) => window.hextable.state.effects?.some((f) => f.parts.some((p) => p.target === W && p.modifier?.onFail)), brom);
      });

      await run.do('the sheet lists an instruction for each choice, Ask by default', async () => {
        await chip(phone, 'Brom');
        await openMenu(phone, 'sheet');
        await waitShown(phone, '#sheet-reactions');
        for (const id of ['indomitable', 'bardic-die', 'heroic-inspiration']) {
          const got = await phone.$eval(`#rx-${id}`, (x) => ({ now: x.value, all: [...x.options].map((o) => o.value).sort().join() }));
          if (got.now !== 'ask' || got.all !== 'always,ask,never') throw new Error(`${id}: ${JSON.stringify(got)}`);
        }
        await phone.locator('#rx-bardic-die').scrollIntoViewIfNeeded();
        await shot(phone, 'sheet-phone');
        await phone.setViewportSize({ width: 1280, height: 800 }); await sleep(300);
        await phone.locator('#rx-bardic-die').scrollIntoViewIfNeeded();
        await shot(phone, 'sheet-desk');
        await phone.setViewportSize({ width: 390, height: 844 });
        await closeMenu(phone);
      });

      await run.do('a failed save puts every choice on one card, on a phone and a desktop; the DM sees it', async () => {
        await host.evaluate((W) => window.hextable.act({ type: 'save', who: [W], ability: 'wis', dc: 40 }), brom);
        await waitShown(phone, '#rp .rp-reroll');
        const txt = await phone.$eval('#rp', (e) => e.innerText);
        for (const re of [/Brom: \d+ on the die, \d+ on the saving throw/, /Heroic Inspiration/, /Indomitable/, /Spends 1 of 1/, /Bardic Inspiration die/, /Let it stand/]) if (!re.test(txt)) throw new Error(`the card does not say ${re}: ${txt}`);
        await fits(phone, 'phone'); await shot(phone, 'card-phone');
        await phone.setViewportSize({ width: 1280, height: 800 }); await sleep(300);
        await fits(phone, 'desk'); await shot(phone, 'card-desk');
        await phone.setViewportSize({ width: 390, height: 844 });
        await waitShown(host, '#rp .rp-bar');
        await host.locator('#rp .rp-bar-open').click();
        await waitShown(host, '#rp .rp-reroll');
        if (!/Brom: the roll/.test(await host.$eval('#rp', (e) => e.innerText))) throw new Error('the DM is not shown whose roll it is');
        await fits(host, 'DM desk'); await shot(host, 'dm-desk');
        await host.setViewportSize({ width: 390, height: 844 }); await sleep(300);
        await fits(host, 'DM phone'); await shot(host, 'dm-phone');
        await host.setViewportSize({ width: 1280, height: 800 });
      });

      await run.do('Indomitable brings the card back without it, and Let it stand spends nothing more', async () => {
        await sleep(700);
        await phone.locator('#rp .rp-take[data-take="indomitable"]').tap();
        await wait(phone, () => !!document.querySelector('#rp .rp-reroll') && !document.querySelector('#rp [data-take="indomitable"]'));
        await sleep(700);
        await phone.locator('#rp .rp-no').tap();
        await waitShown(phone, '#rp', false);
        await wait(host, () => !window.hextable.state.pending);
        const now = await state(host, (S, W) => ({ die: S.effects.some((f) => f.parts.some((p) => p.target === W && !p.ended && p.modifier?.onFail)), inspired: !!S.entities[W].inspired }), brom);
        if (!now.die || !now.inspired) throw new Error(`Let it stand spent something: ${JSON.stringify(now)}`);
      });
    } finally { await phoneCtx.close(); await hostCtx.close(); }
  });
}

// Registered in scripts/smoke.mjs as SMOKE_ONLY=prompt.
export default async function (browser, url) {
  await prompt(browser, url);
  await atRoll(browser, url);
}
