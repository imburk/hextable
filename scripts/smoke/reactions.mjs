
import hitcard from './hitcard.mjs';
import shieldcard from './shieldcard.mjs';
import counterspellcard from './counterspellcard.mjs';
import { scenario, wait, state, shown, waitShown, open, playSolo, closePanels, placeBeside, menuStill, chip, openMenu, panelTab, passTo, spawnNear } from './lib.mjs';

// ---------- reactions on the sheet ----------
// A wizard who knows Shield stands beside a goblin. Her sheet lists her reactions (and only those she has),
// Shield is set to "always" with the control, and when the goblin hits her Shield is used.
async function reactions(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch;
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      let wren, foe;
      const idle = () => wait(page, () => window.hextable.waiting === 0, null, 20000);
      const openSheet = async () => {
        await closePanels(page);
        await chip(page, 'Wren');
        await openMenu(page, 'sheet');
        await waitShown(page, '#sheet');
        await menuStill(page);
      };

      await run.do('a level 5 wizard who knows Shield, beside a goblin', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable;
          const rec = D.derive({ name: 'Wren', class: 'wizard', level: 5, abilities: { str: 8, dex: 14, con: 14, int: 16, wis: 12, cha: 10 }, skills: ['arcana', 'history'], spells: ['shield'] }).record;
          h.act({ type: 'addCharacter', record: rec, at: { q: 0, r: 0, z: 0 } });
        });
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Wren'));
        wren = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Wren').id);
        foe = await page.evaluate(() => {
          const h = window.hextable;
          document.getElementById('dm-auto').checked = false;
          return Object.values(h.state.entities).filter((e) => e.side === 'foe' && e.hp > 0 && !e.hidden && e.actions?.length)[0].id;
        });
        await placeBeside(page, wren, foe);
      });

      await run.do('the sheet lists her reactions and no others (the Opportunity Attack, for her Unarmed Strike, and Shield)', async () => {
        await openSheet();
        await waitShown(page, '#sheet-reactions');
        const ids = await page.$$eval('#sheet-reactions [data-rx-set]', (els) => els.map((x) => x.dataset.rxSet));
        if (ids.join() !== 'opportunity-attack,shield') throw new Error(`reactions listed: ${ids.join() || 'none'}`);
        const now = await page.$eval('#rx-shield', (x) => x.value);
        if (now !== 'never') throw new Error(`Shield should start on never, not ${now}`);
        const box = await page.$eval('#sheet-reactions .rx select', (x) => { const r = x.getBoundingClientRect(); return [r.left, r.right, innerWidth, r.height]; });
        if (box[0] < 0 || box[1] > box[2] || box[3] < 40) throw new Error(`the control does not fit or is too small to touch: ${JSON.stringify(box)}`);
      });

      await run.do('setting Shield to always sends the action and the engine keeps it', async () => {
        await page.selectOption('#rx-shield', 'always');
        await wait(page, (W) => window.hextable.state.entities[W].reactions?.shield === 'always', wren);
        await wait(page, () => document.getElementById('rx-shield')?.value === 'always');
      });

      // #1954 (player-screen.md, Decision 2)
      await run.do('out of a fight the Reactions tab is one line to a reaction and a Change button; Change opens the selects in place and Done folds them back', async () => {
        await chip(page, 'Wren');
        await panelTab(page, 'reactions');
        await waitShown(page, '#ap-reactions [data-rx-sum]');
        const lines = await page.$$eval('#ap-reactions [data-rx-line]', (els) => els.map((x) => x.textContent));
        if (lines.join('|') !== 'Opportunity Attack \u00b7 always|Shield \u00b7 always') throw new Error(`the summary: ${lines.join('|')}`);
        if (await page.$('#ap-reactions .rx select')) throw new Error('the selects are shown before Change');
        if (touch) await page.locator('#ap-reactions [data-rx-change="open"]').tap(); else await page.locator('#ap-reactions [data-rx-change="open"]').click();
        await waitShown(page, '#ap-reactions #ap-rx-shield');
        if (touch) await page.locator('#ap-reactions [data-rx-change="close"]').tap(); else await page.locator('#ap-reactions [data-rx-change="close"]').click();
        await waitShown(page, '#ap-reactions [data-rx-sum]');
        await waitShown(page, '#ap-reactions .rx select', false);
        await closePanels(page);
      });
      await run.do('the goblin attacks until it hits her, and Shield is used', async () => {
        await page.evaluate(() => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[Object.keys(window.hextable.state.entities)[0]].pos }));
        await idle();
        let used = false;
        for (let i = 0; i < 12 && !used; i++) {
          for (let k = 0; k < 40; k++) {                                          // walk the order round to the goblin's turn
            const cur = await state(page, (S) => S.encounter?.order[S.encounter.turn]?.id);
            if (cur === foe) break;
            await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur); await idle();
          }
          const before = await state(page, (S) => S.timeline.length);
          await page.evaluate(([f, w]) => {
            const S = window.hextable.state, def = S.entities[f].actions.find((a) => a.effects?.[0]?.attack === 'melee');
            const t = document.getElementById('toast'); t.textContent = 'Tap Animated Flying Sword 1: a hint left over from an aim'; t.className = 'info'; t.hidden = false;      // #1824: a stale toast must not stand over the question
            window.hextable.act({ type: 'act', actor: f, action: def.id, target: w });
          }, [foe, wren]);
          await idle();
          used = await (page.evaluate(([n, W]) => window.hextable.state.timeline.slice(n).some((ev) => ev.type === 'reaction' && ev.id === W && ev.reaction === 'shield'), [before, wren]));
          if (!used) { await page.evaluate((f) => window.hextable.act({ type: 'endTurn', actor: f }), foe); await idle(); }
        }
        if (!used) throw new Error('the goblin never hit her, or Shield was not used');
      });

      await run.do('the sheet shows her Reaction spent', async () => {
        await openSheet();
        await wait(page, () => document.querySelector('[data-rx-status]')?.dataset.rxStatus === 'spent');
      });
      // docs/specs/menu.md, Decision 4 (it was the order strip, #1954): the turn chip stands beside the menu button in a fight and says the round and who is up; a tap opens Turns, the one tracker.
      await run.do('the turn chip is at the top in a fight, says the round and that it is her turn, and a tap on it opens Turns', async () => {
        await closePanels(page); await passTo(page, wren); await closePanels(page);       // the step before leaves the goblin up: the chip's "Your turn" is read on hers
        const chip = await page.evaluate(() => { const c = document.getElementById('turn-chip'), r = c.getBoundingClientRect(), b = document.getElementById('menu-open').getBoundingClientRect(); return { shown: !c.hidden && r.height > 0, h: Math.round(r.height), top: Math.round(r.top), left: r.left >= b.right, text: c.dataset.text, mine: c.classList.contains('mine'), strip: !!document.getElementById('order') }; });
        if (!chip.shown || chip.h < 44 || chip.top > 24 || !chip.left || chip.strip) throw new Error(`the chip is not 44 px beside the menu button, or the strip is back: ${JSON.stringify(chip)}`);
        if (!/^Round \d+ \u00b7 Your turn: Wren$/.test(chip.text) || !chip.mine) throw new Error(`the chip's words: ${JSON.stringify(chip)}`);
        if (touch) await page.locator('#turn-chip').tap(); else await page.locator('#turn-chip').click();
        await wait(page, () => window.hextable.drawer.isOpen && document.getElementById('drawer').dataset.path.split('/')[0] === 'turns');
        await closePanels(page);
      });
      // M2 (Decision 2, one overlay at a time): a question that comes while the menu is open folds it; after the answer the screen is clean; one tap on the die returns to the same screen.
      await run.do('a reaction question with the menu open folds the menu, and after the answer the screen is clean until the die is tapped', async () => {
        await openSheet();
        await page.selectOption('#rx-shield', 'ask');
        await wait(page, (W) => window.hextable.state.entities[W].reactions?.shield === 'ask', wren);
        await page.evaluate((W) => window.hextable.act({ type: 'claim', entity: W, user: 'smoke-player', userName: 'Smoke player' }), wren);      // a creature nobody plays is the DM's: the engine does not ask for it
        await wait(page, (W) => !!window.hextable.state.entities[W].owner, wren);
        const before = await page.evaluate(() => ({ path: document.getElementById('drawer').dataset.path, open: window.hextable.drawer.isOpen }));
        if (!before.open || before.path.split('/')[0] !== 'sheet') throw new Error(`the menu is not open on the sheet before the question: ${JSON.stringify(before)}`);
        let asked = false;
        for (let i = 0; i < 16 && !asked; i++) {
          for (let k = 0; k < 40; k++) {                                          // walk the order round to the goblin's turn (Wren's turn gives her Reaction back)
            const cur = await state(page, (S) => S.encounter?.order[S.encounter.turn]?.id);
            if (cur === foe) break;
            await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur); await idle();
          }
          await page.evaluate(([f, w]) => {
            const S = window.hextable.state, def = S.entities[f].actions.find((a) => a.effects?.[0]?.attack === 'melee');
            window.hextable.act({ type: 'act', actor: f, action: def.id, target: w });
          }, [foe, wren]);
          await idle();
          asked = await state(page, (S) => !!S.pending);
          if (!asked) { await page.evaluate((f) => window.hextable.act({ type: 'endTurn', actor: f }), foe); await idle(); }
        }
        if (!asked) throw new Error('the goblin never hit her, so no question was asked');
        await waitShown(page, '#rp .rp-card');
        await page.waitForTimeout(400);                                           // the card's own entrance is over
        // #1824: the question is the compact card at the foot of the screen (the map in view above it, the refusal in reach), no toast over it, and on a phone the creature it speaks of is in the clear part of the map.
        const card = await page.evaluate(({ f }) => {
          const rp = document.getElementById('rp'), c = rp.querySelector('.rp-card'), r = c.getBoundingClientRect(), no = rp.querySelector('.rp-foot .rp-no')?.getBoundingClientRect();
          const probe = document.elementFromPoint(innerWidth / 2, Math.max(8, r.top / 2)), t = document.getElementById('toast');
          const at = window.hextable.R.screenOf(window.hextable.state.entities[f].pos);
          return { low: rp.classList.contains('rp-low'), top: r.top, h: r.height, vh: innerHeight, probe: probe?.id ?? probe?.tagName, bg: getComputedStyle(rp).backgroundColor, toast: !t.hidden && t.getClientRects().length > 0 ? t.textContent : '',
            no: no ? { top: no.top, bottom: no.bottom, h: no.height } : null, at: at ? { x: at.x, y: at.y } : null, vw: innerWidth };
        }, { f: foe });
        if (!card.low) throw new Error('the question is not the compact card');
        if (card.h > card.vh * 0.55) throw new Error(`the card covers ${Math.round(100 * card.h / card.vh)}% of the screen`);
        if (card.probe !== 'gl') throw new Error(`the map is not in view above the card: ${card.probe}`);
        if (!/^rgba\(0, 0, 0, 0\)|transparent/.test(card.bg)) throw new Error(`the screen is dimmed behind the card: ${card.bg}`);
        if (card.toast) throw new Error(`a toast stands over the question: ${card.toast}`);
        if (!card.no || card.no.bottom > card.vh + 1 || card.no.h < 44) throw new Error(`the refusal is not whole on the screen: ${JSON.stringify(card.no)}`);
        if (touch && !(card.at && card.at.y < card.top - 4 && card.at.y > 0 && card.at.x > 0 && card.at.x < card.vw)) throw new Error(`the creature the question speaks of is not in the clear part of the map: ${JSON.stringify(card.at)} against a card from ${card.top}`);
        const seen = () => page.evaluate(() => { const d = document.getElementById('drawer'); return { open: window.hextable.drawer.isOpen, cls: document.body.classList.contains('drawer-open'), drawer: !d.hidden && d.getClientRects().length > 0, scrim: !document.getElementById('drawer-scrim').hidden, rp: !document.getElementById('rp').hidden }; });
        const up = await seen();
        if (!up.rp || up.open || up.cls || up.drawer || up.scrim) throw new Error(`the menu did not fold under the question: ${JSON.stringify(up)}`);
        await page.waitForTimeout(800);                                           // a tap in the first 600 ms is taken for one meant for the map and answers nothing (reactionprompt.js ARM_MS)
        if (touch) await page.locator('#rp .rp-no').tap(); else await page.locator('#rp .rp-no').click();
        await waitShown(page, '#rp', false);
        await idle();
        await page.waitForTimeout(700);                                           // the menu must not come back by itself
        const clean = await seen();
        if (clean.rp || clean.open || clean.cls || clean.drawer || clean.scrim) throw new Error(`the screen is not clean after the answer: ${JSON.stringify(clean)}`);
        if (touch) await page.locator('#btn-menu').tap(); else await page.locator('#btn-menu').click();
        await waitShown(page, '#drawer');
        await menuStill(page);
        const back = await page.evaluate(() => ({ path: document.getElementById('drawer').dataset.path, arc: window.hextable.drawer.arc }));
        if (back.arc || back.path.split('/')[0] !== 'sheet') throw new Error(`one tap on the die did not return to the same screen: ${JSON.stringify(back)} (was ${before.path})`);
        await waitShown(page, '#sheet');
      });
      // #1837: an aim's hint bar does not stand over the question. The creature selected is the goblin (up on its own turn) and the DM's Place is armed on it; its attack on Wren asks her; the bar goes while the card waits and is back, the aim still on, after the answer.
      await run.do('an armed aim\'s hint bar goes while a question waits and comes back after the answer', async () => {
        let asked = false;
        for (let i = 0; i < 16 && !asked; i++) {
          for (let k = 0; k < 40; k++) {
            const cur = await state(page, (S) => S.encounter?.order[S.encounter.turn]?.id);
            if (cur === foe) break;
            await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur); await idle();
          }
          await closePanels(page);
          await page.evaluate((f) => { window.hextable.select(f); document.getElementById('dm-place').click(); }, foe);
          await wait(page, () => window.hextable.mode.kind === 'place' && !document.getElementById('hint').hidden, null, 5000);
          await page.evaluate(([f, w]) => {
            const S = window.hextable.state, def = S.entities[f].actions.find((a) => a.effects?.[0]?.attack === 'melee');
            window.hextable.act({ type: 'act', actor: f, action: def.id, target: w });
          }, [foe, wren]);
          await idle();
          asked = await state(page, (S) => !!S.pending);
          if (!asked) { await page.evaluate((f) => window.hextable.act({ type: 'endTurn', actor: f }), foe); await idle(); }
        }
        if (!asked) throw new Error('the goblin never hit her, so no question was asked');
        await waitShown(page, '#rp .rp-card');
        if (await shown(page, '#hint')) throw new Error(`the aim's hint bar stands over the question: ${await page.textContent('#hint-text')}`);
        await page.waitForTimeout(800);
        if (touch) await page.locator('#rp .rp-no').tap(); else await page.locator('#rp .rp-no').click();
        await waitShown(page, '#rp', false);
        await idle();
        await waitShown(page, '#hint', true, 5000);
        if (!/place/i.test(await page.textContent('#hint-text')) || (await page.evaluate(() => window.hextable.mode.kind)) !== 'place') throw new Error('the aim is not on after the answer');
        await page.click('#hint-cancel');
        await wait(page, () => window.hextable.mode.kind === 'move');
      });
      // #2074 (KT52 finding 5): two gladiators hit her up to six times between two of her turns.
      await run.do('after two "Do not react" in a round the card offers "Not this round": later hits are not asked, until her next turn', async () => {
        const two = [await spawnNear(page, 'gladiator', { near: wren }), await spawnNear(page, 'gladiator', { near: wren })];
        await page.evaluate((W) => window.hextable.act({ type: 'setAc', actor: W, ac: 1 }), wren); await idle();      // every attack but a natural 1 hits
        const up = () => state(page, (S) => S.encounter?.order[S.encounter.turn]?.id);
        const end = async () => { await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), await up()); await idle(); };
        const strike = async (f) => {
          await page.evaluate((W) => { const e = window.hextable.state.entities[W]; if (e.hp < e.maxHp) window.hextable.act({ type: 'setHp', actor: W, hp: e.maxHp }); }, wren); await idle();
          await page.evaluate(([f, w]) => { const def = window.hextable.state.entities[f].actions.find((a) => a.effects?.[0]?.attack === 'melee'); window.hextable.act({ type: 'act', actor: f, action: def.id, target: w }); }, [f, wren]);
          await idle();
        };
        const tap = (sel) => (touch ? page.locator(sel).tap() : page.locator(sel).click());
        for (let k = 0; k < 40 && (await up()) !== wren; k++) await end();
        await end();
        let asks = 0, off = false, unasked = 0;
        for (let k = 0; k < 40 && (await up()) !== wren; k++) {
          const cur = await up();
          if (two.includes(cur)) {
            await page.evaluate((f) => window.hextable.act({ type: 'act', actor: f, action: 'multiattack' }), cur); await idle();      // three Spear attacks to a turn
            for (let j = 0; j < 3; j++) {
              const n0 = await state(page, (S) => S.timeline.length);
              await strike(cur);
              if (off) {
                await wait(page, () => !window.hextable.state.pending, null, 10000);
                if (await shown(page, '#rp .rp-card')) throw new Error('asked again after "Not this round"');
                if (await page.evaluate(([n, W]) => window.hextable.state.timeline.slice(n).some((x) => x.type === 'attack' && x.target === W && x.hit), [n0, wren])) unasked++;
                continue;
              }
              if (!(await state(page, (S) => !!S.pending))) continue;      // a natural 1
              await waitShown(page, '#rp .rp-card'); asks++;
              const offered = !!(await page.$('#rp [data-quiet="round"]'));
              if (offered !== asks >= 3) throw new Error(`question ${asks}: "Not this round" offered: ${offered}`);
              await page.waitForTimeout(800);
              if (asks < 3) await tap('#rp .rp-foot .rp-no[data-take=""]');
              else {
                const box = await page.$$eval('#rp .rp-foot .rp-no', (bs) => bs.map((b) => { const r = b.getBoundingClientRect(); return r.height >= 43 && r.left >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1; }));
                if (box.length !== 2 || box.includes(false)) throw new Error(`the two answers do not fit: ${box}`);
                if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${touch ? 'phone' : 'desktop'}-not-this-round.png` });
                await tap('#rp [data-quiet="round"]'); off = true;
              }
              await waitShown(page, '#rp', false); await idle();
            }
          }
          await end();
        }
        if (!off || !unasked) throw new Error(`no hit went unasked: ${asks} questions, ${unasked} hits after`);
        await end();      // her turn ends: the next hit is asked about again
        let again = false;
        for (let k = 0; k < 40 && !again && (await up()) !== wren; k++) {
          if (two.includes(await up())) { const f = await up(); await page.evaluate((x) => window.hextable.act({ type: 'act', actor: x, action: 'multiattack' }), f); await idle(); for (let j = 0; j < 3 && !again; j++) { await strike(f); again = await state(page, (S) => !!S.pending); } }
          if (!again) await end();
        }
        if (!again) throw new Error('not asked again after her turn');
        await waitShown(page, '#rp .rp-card');
        if (await page.$('#rp [data-quiet="round"]')) throw new Error('"Not this round" is offered at the first question of a new round');
        await page.waitForTimeout(800);
        await tap('#rp .rp-foot .rp-no[data-take=""]'); await waitShown(page, '#rp', false); await idle();
      });
      // Heroic Inspiration (#1312): the DM gives it; her sheet lists its instruction (default Ask); a save she cannot make asks her to reroll; keeping the roll keeps it, rerolling spends it.
      await run.do('with Heroic Inspiration her sheet lists its instruction, a failed save asks to reroll, Keep the roll keeps it and a reroll spends it', async () => {
        await page.evaluate((W) => { const h = window.hextable; h.act({ type: 'reactions', actor: W, set: { shield: 'never' } }); h.act({ type: 'inspire', actor: W, on: true }); }, wren);
        await wait(page, (W) => window.hextable.state.entities[W].inspired === true, wren);
        await openSheet();
        await wait(page, () => !!document.getElementById('rx-heroic-inspiration'));
        const now = await page.$eval('#rx-heroic-inspiration', (x) => x.value);
        if (now !== 'ask') throw new Error(`Heroic Inspiration should start on ask, not ${now}`);
        const box = await page.$eval('#rx-heroic-inspiration', (x) => { const r = x.getBoundingClientRect(); return [r.left, r.right, innerWidth, r.height]; });
        if (box[0] < 0 || box[1] > box[2] || box[3] < 40) throw new Error(`the control does not fit or is too small to touch: ${JSON.stringify(box)}`);
        const save = () => page.evaluate((W) => window.hextable.act({ type: 'save', who: [W], ability: 'wis', dc: 40 }), wren);
        const tap = (sel) => (touch ? page.locator(sel).tap() : page.locator(sel).click());
        await save(); await idle();
        await waitShown(page, '#rp .rp-reroll');
        const words = await page.textContent('#rp-why');
        if (!/Wren: \d+ on the die, \d+ on the saving throw\.( It fails\.)? Reroll with Heroic Inspiration\?/.test(words)) throw new Error(`the question reads: ${words}`);
        if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${touch ? 'phone' : 'desktop'}-reroll.png` });
        if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) throw new Error('the page scrolls sideways');
        const small = await page.evaluate(() => [...document.querySelectorAll('#rp .rp-reroll button')].filter((b) => b.getBoundingClientRect().height < 43).length);
        if (small) throw new Error(`${small} answers under 44 px`);
        await page.waitForTimeout(800);                                           // ARM_MS: an early tap answers nothing
        await tap('#rp .rp-no'); await waitShown(page, '#rp', false); await idle();
        if (!await state(page, (S, W) => S.entities[W].inspired === true, wren)) throw new Error('keeping the roll spent it');
        await save(); await idle();
        await waitShown(page, '#rp .rp-reroll');
        await page.waitForTimeout(800);
        await tap('#rp .rp-take'); await waitShown(page, '#rp', false); await idle();
        if (await state(page, (S, W) => S.entities[W].inspired, wren)) throw new Error('the reroll did not spend it');
      });
    } finally { await ctx.close(); }
  });
}

// Registered in scripts/smoke.mjs as SMOKE_ONLY=reactions.
export default async function (browser, url) {
  await reactions(browser, url, 'reactions on the sheet at 1280x800', { viewport: { width: 1280, height: 800 } });
  await reactions(browser, url, 'reactions on the sheet at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await shieldcard(browser, url);      // the Shield question's standing answers (#1850; its own file, as hitcard is)
  await counterspellcard(browser, url);      // the Counterspell question's standing answers (#1857; its own file)
  await hitcard(browser, url);      // the question after a hit and the DM's card for a lasting area (#1819; its own file, run with this pass: scripts/smoke.mjs is not in that issue's files)
}
