import { scenario, wait, state, waitShown, open, playSolo, placeBeside, closeMenu, closePanels, chip, openMenu, menuStill } from './lib.mjs';

// Run by scripts/smoke/reactions.mjs (SMOKE_ONLY=reactions): #1850. The question after a hit that offers Shield carries the standing answers the engine already has for it: "Use it by itself when it turns a hit" (the
// instruction `miss`) and "Never use Shield" (`never`), says where to change them (the sheet, under Reactions), and stays a compact card. One is taken on the card; the next hit that would have asked does not ask; the sheet shows
// the instruction and puts it back to Ask. At 1280x800 (the first) and at 390x844 with touch (the second). SMOKE_SHOTS=<dir> saves screenshots.
const shot = (page, name) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }).catch(() => {}) : null);
const SIZES = [['1280x800', { viewport: { width: 1280, height: 800 } }, 'miss'], ['390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, 'never']];

export default async function shieldcard(browser, url) {
  for (const [name, opts, pick] of SIZES) {
    await scenario(`the Shield question's standing answers at ${name}: ${pick}`, async (run) => {
      const touch = !!opts.hasTouch, tag = touch ? 'phone' : 'wide', ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage(); run.watch(page);
        const idle = () => wait(page, () => window.hextable.waiting === 0, null, 20000);
        let wren, foe;
        // The goblin's turn, then its attack on Wren. Says { asked } (a question waits) and { hit } (the attack hit), from what the timeline says of it.
        const goblinStrikes = async () => {
          for (let k = 0; k < 40; k++) {
            const cur = await state(page, (S) => S.encounter?.order[S.encounter.turn]?.id);
            if (cur === foe) break;
            await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur); await idle();
          }
          const n0 = await state(page, (S) => S.timeline.length);
          await page.evaluate(([f, w]) => { const S = window.hextable.state, def = S.entities[f].actions.find((a) => a.effects?.[0]?.attack === 'melee'); window.hextable.act({ type: 'act', actor: f, action: def.id, target: w }); }, [foe, wren]);
          await idle();
          const r = await page.evaluate(([n, W]) => { const S = window.hextable.state, ev = S.timeline.slice(n); return { asked: !!S.pending, hit: ev.some((x) => x.type === 'attack' && x.target === W && x.hit), shield: ev.some((x) => x.type === 'reaction' && x.id === W && x.reaction === 'shield') }; }, [n0, wren]);
          if (!r.asked) { await page.evaluate((f) => window.hextable.act({ type: 'endTurn', actor: f }), foe); await idle(); }
          return r;
        };
        const instruction = () => state(page, (S, W) => S.entities[W].reactions?.shield ?? null, wren);

        await run.do('a level 5 wizard who knows Shield, set to Ask, played by a player, beside a goblin in a fight', async () => {
          await open(page, url); await playSolo(page); await closeMenu(page);
          await page.evaluate(async () => {
            const D = await import('./shared/derive.js'), h = window.hextable;
            const rec = D.derive({ name: 'Wren', class: 'wizard', level: 5, abilities: { str: 8, dex: 14, con: 14, int: 16, wis: 12, cha: 10 }, skills: ['arcana', 'history'], spells: ['shield'] }).record;
            h.act({ type: 'addCharacter', record: rec, at: { q: 0, r: 0, z: 0 } });
          });
          await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Wren'));
          wren = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Wren').id);
          foe = await page.evaluate(() => { document.getElementById('dm-auto').checked = false; return Object.values(window.hextable.state.entities).filter((e) => e.side === 'foe' && e.hp > 0 && !e.hidden && e.actions?.length)[0].id; });
          await placeBeside(page, wren, foe);
          await page.evaluate((W) => { const h = window.hextable; h.act({ type: 'reactions', actor: W, set: { shield: 'ask' } }); h.act({ type: 'claim', entity: W, user: 'smoke-player', userName: 'Smoke player' }); }, wren);
          await wait(page, (W) => { const e = window.hextable.state.entities[W]; return !!e.owner && e.reactions?.shield === 'ask'; }, wren);
          await page.evaluate(() => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[Object.keys(window.hextable.state.entities)[0]].pos })); await idle();
        });

        await run.do('a hit asks: the card is compact, still says what Shield costs and the levels she can cast it at, and offers the two standing answers and where to change them', async () => {
          let asked = false;
          for (let i = 0; i < 16 && !asked; i++) asked = (await goblinStrikes()).asked;
          if (!asked) throw new Error('the goblin never hit her, so no question was asked');
          await waitShown(page, '#rp .rp-card'); await page.waitForTimeout(700);        // the card's entrance is over and it is armed (ARM_MS)
          await shot(page, `shieldcard-${tag}`);
          const c = await page.evaluate(() => {
            const rp = document.getElementById('rp'), card = rp.querySelector('.rp-card'), r = card.getBoundingClientRect(), probe = document.elementFromPoint(innerWidth / 2, Math.max(8, r.top / 2));
            const box = (b) => { const x = b.getBoundingClientRect(); return { text: b.textContent.trim(), h: Math.round(x.height), w: Math.round(x.width), inside: x.left >= -1 && x.right <= innerWidth + 1 && x.bottom <= innerHeight + 1 }; };
            const f = window.hextable.state.pending.ask.by, at = f !== undefined ? window.hextable.R.screenOf(window.hextable.state.entities[f].pos) : null;
            return { compact: rp.classList.contains('rp-low'), top: r.top, h: r.height, vh: innerHeight, probe: probe?.id ?? probe?.tagName, text: card.innerText, stand: [...rp.querySelectorAll('[data-stand]')].map((b) => ({ key: b.dataset.stand, ...box(b) })),
              no: box(rp.querySelector('.rp-foot .rp-no')), levels: [...rp.querySelectorAll('.rp-slots button')].map((b) => b.textContent.trim()), more: !!rp.querySelector('.rp-more'), take: rp.querySelector('.rp-take')?.textContent ?? '', scroll: document.documentElement.scrollWidth > innerWidth + 1, at: at ? { x: at.x, y: at.y } : null, vw: innerWidth };
          });
          if (!c.compact) throw new Error('the question is not the compact card');
          if (c.h > c.vh * 0.55) throw new Error(`the card covers ${Math.round(100 * c.h / c.vh)}% of the screen`);
          if (c.probe !== 'gl') throw new Error(`the map is not in view above the card: ${c.probe}`);
          if (c.scroll) throw new Error('the page scrolls sideways');
          if (!/Spends a spell slot \(level 1 to 3\)/.test(c.text) || !/Adds 5 to Armor Class/.test(c.text) || c.levels.length || !c.more || !/\(level 1\)/.test(c.take)) throw new Error(`the card does not say what Shield costs, or offers a row of levels for a spell a higher slot adds nothing to (one button on the lowest slot, \"Another slot\" beside it): ${c.text}`);
          if (c.stand.map((b) => b.key).join() !== 'miss,never') throw new Error(`standing answers: ${JSON.stringify(c.stand)}`);
          if (c.stand[0].text !== 'Use it by itself when it turns a hit (lowest slot)' || c.stand[1].text !== 'Never use Shield') throw new Error(`the words: ${JSON.stringify(c.stand.map((b) => b.text))}`);
          if (!/Change it on (your|the character's) sheet, under Reactions\./.test(c.text)) throw new Error(`the card does not say where to change it: ${c.text}`);
          for (const b of [...c.stand, c.no]) if (!b.inside || b.h < 44) throw new Error(`a button is off the screen or under 44 px: ${JSON.stringify(b)}`);
          if (touch && !(c.at && c.at.y < c.top - 4 && c.at.y > 0 && c.at.x > 0 && c.at.x < c.vw)) throw new Error(`the goblin is not in the clear part of the map: ${JSON.stringify(c.at)} against a card from ${c.top}`);
        });

        await run.do('"Another slot" opens the row of levels she can cast it at, and a level can be picked', async () => {
          if (touch) await page.locator('#rp .rp-more').tap(); else await page.locator('#rp .rp-more').click();
          await wait(page, () => document.querySelectorAll('#rp .rp-slots button').length === 3);
          const l = await page.$$eval('#rp .rp-slots button', (bs) => bs.map((b) => b.textContent.trim()));
          if (l.join() !== 'Level 1,Level 2,Level 3') throw new Error(`levels: ${l}`);
          await shot(page, `shieldcard-${tag}-slots`);
        });

        await run.do(`"${pick === 'miss' ? 'Use it by itself when it turns a hit' : 'Never use Shield'}" answers this hit and sets the instruction`, async () => {
          if (touch) await page.locator(`#rp [data-stand="${pick}"]`).tap(); else await page.locator(`#rp [data-stand="${pick}"]`).click();
          await wait(page, () => !window.hextable.state.pending, null, 8000);
          await wait(page, ([W, p]) => window.hextable.state.entities[W].reactions?.shield === p, [wren, pick], 8000);
          await idle();
        });

        await run.do('the next hit, with her Reaction back, does not ask', async () => {
          // Her own turn gives the Reaction back (the walk to the goblin's turn passes it). A hit under "never" is not answered; under "miss" it is answered by the engine, or let by if Shield would not turn it.
          let hit = null;
          for (let i = 0; i < 16 && !hit; i++) {
            const r = await goblinStrikes();
            if (r.asked) throw new Error(`a question was asked again after "${pick}" was set`);
            if (r.hit) hit = r;
          }
          if (!hit) throw new Error('the goblin never hit her again');
          if (await waitShown(page, '#rp .rp-card', false, 1500).then(() => false, () => true)) throw new Error('a card is up');
          if (pick === 'never' && hit.shield) throw new Error('Shield was used under "never"');
          if (await instruction() !== pick) throw new Error(`the instruction is now ${await instruction()}`);
        });

        await run.do('her sheet shows the instruction under Reactions, and putting it back to Ask there asks again', async () => {
          await closePanels(page); await chip(page, 'Wren'); await openMenu(page, 'sheet'); await waitShown(page, '#sheet'); await menuStill(page);
          await waitShown(page, '#sheet-reactions');
          if (await page.$eval('#rx-shield', (x) => x.value) !== pick) throw new Error('the sheet does not show the instruction the card set');
          await page.selectOption('#rx-shield', 'ask');
          await wait(page, (W) => window.hextable.state.entities[W].reactions?.shield === 'ask', wren);
          await closePanels(page);
          let asked = false;
          for (let i = 0; i < 16 && !asked; i++) asked = (await goblinStrikes()).asked;
          if (!asked) throw new Error('after it was put back to Ask the goblin never hit her to ask');
          await waitShown(page, '#rp .rp-card'); await page.waitForTimeout(700);
          await page.locator('#rp .rp-foot .rp-no').first()[touch ? 'tap' : 'click']();
          await wait(page, () => !window.hextable.state.pending, null, 8000);
        });
      } finally { await ctx.close(); }
    });
  }
}
