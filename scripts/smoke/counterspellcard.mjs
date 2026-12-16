import { scenario, wait, state, waitShown, open, playSolo, placeBeside, closeMenu } from './lib.mjs';

// Run by scripts/smoke/reactions.mjs (SMOKE_ONLY=reactions): #1857. The question before a spell, for a wizard with Counterspell set to Ask, carries the standing answers the engine has for it (`always`, `leveled`, `never`,
// rules reactions.js) in words that say what the engine will do, and nothing of the spell: the card does not carry its level. One is taken on the card; the next spell does not ask. At 1280x800 (always: this spell is
// countered, so is the next, a cantrip too) and at 390x844 with touch (leveled: this one is let go, the next cantrip is let go unasked, and a level 3 spell after it is countered unasked). SMOKE_SHOTS=<dir> saves screenshots.
const shot = (page, name) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }).catch(() => {}) : null);
const SIZES = [['1280x800', { viewport: { width: 1280, height: 800 } }, 'always'], ['390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, 'leveled']];
const WORDS = { leveled: 'Not this one. Counter spells of level 1 or higher by itself (lowest slot)', always: 'Counter every spell by itself, cantrips too (lowest slot)', never: 'Never use Counterspell' };

export default async function counterspellcard(browser, url) {
  for (const [name, opts, pick] of SIZES) {
    await scenario(`the Counterspell question's standing answers at ${name}: ${pick}`, async (run) => {
      const touch = !!opts.hasTouch, tag = touch ? 'phone' : 'wide', ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage(); run.watch(page);
        const idle = () => wait(page, () => window.hextable.waiting === 0, null, 20000);
        let wren, mage;
        // The Archmage's turn, then it casts `spell` (Light, a cantrip; Fly, level 3). Says whether a question waits and whether Wren's Counterspell was cast.
        const casts = async (spell) => {
          for (let k = 0; k < 40; k++) {
            const cur = await state(page, (S) => S.encounter?.order[S.encounter.turn]?.id);
            if (cur === mage) break;
            await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur); await idle();
          }
          const n0 = await state(page, (S) => S.timeline.length);
          await page.evaluate(([m, sp]) => window.hextable.act({ type: 'cast', actor: m, spell: sp, target: m }), [mage, spell]);
          await idle();
          return page.evaluate(([n, W]) => { const S = window.hextable.state, ev = S.timeline.slice(n); return { asked: !!S.pending, countered: ev.some((x) => x.type === 'reaction' && x.id === W && x.reaction === 'counterspell') }; }, [n0, wren]);
        };
        const instruction = () => state(page, (S, W) => S.entities[W].reactions?.counterspell ?? null, wren);

        await run.do('a level 5 wizard who knows Counterspell, set to Ask, played by a player, in a fight with an Archmage in sight', async () => {
          await open(page, url); await playSolo(page); await closeMenu(page);
          await page.evaluate(async () => {
            const D = await import('./shared/derive.js'), h = window.hextable;
            const rec = D.derive({ name: 'Wren', class: 'wizard', level: 5, abilities: { str: 8, dex: 14, con: 14, int: 16, wis: 12, cha: 10 }, skills: ['arcana', 'history'], spells: ['fire-bolt', 'counterspell'] }).record;
            h.act({ type: 'addCharacter', record: rec, at: { q: 0, r: 0, z: 0 } });
          });
          await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Wren'));
          wren = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Wren').id);
          await page.evaluate(() => { document.getElementById('dm-auto').checked = false; window.hextable.act({ type: 'spawn', monster: 'archmage', name: 'Archmage', at: window.hextable.state.entities[Object.keys(window.hextable.state.entities)[0]].pos }); });
          await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Archmage'));
          mage = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Archmage').id);
          await placeBeside(page, wren, mage);
          await page.evaluate((W) => { const h = window.hextable; h.act({ type: 'reactions', actor: W, set: { counterspell: 'ask' } }); h.act({ type: 'claim', entity: W, user: 'smoke-player', userName: 'Smoke player' }); }, wren);
          await wait(page, (W) => { const e = window.hextable.state.entities[W]; return !!e.owner && e.reactions?.counterspell === 'ask'; }, wren);
          await page.evaluate(() => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[Object.keys(window.hextable.state.entities)[0]].pos })); await idle();
        });

        await run.do('a spell asks: the card is compact, the caster stays in view, and it offers the three standing answers in the engine\'s words and says where to change them', async () => {
          const r = await casts('light');
          if (!r.asked) throw new Error('no question was asked');
          await waitShown(page, '#rp .rp-card'); await page.waitForTimeout(700);
          await shot(page, `counterspellcard-${tag}`);
          const c = await page.evaluate(() => {
            const rp = document.getElementById('rp'), card = rp.querySelector('.rp-card'), r = card.getBoundingClientRect(), probe = document.elementFromPoint(innerWidth / 2, Math.max(8, r.top / 2));
            const box = (b) => { const x = b.getBoundingClientRect(); return { text: b.textContent.trim(), h: Math.round(x.height), inside: x.left >= -1 && x.right <= innerWidth + 1 && x.bottom <= innerHeight + 1 }; };
            const f = window.hextable.state.pending.ask.by, at = f !== undefined ? window.hextable.R.screenOf(window.hextable.state.entities[f].pos) : null;
            return { compact: rp.classList.contains('rp-low'), top: r.top, h: r.height, vh: innerHeight, probe: probe?.id ?? probe?.tagName, text: card.innerText, stand: [...rp.querySelectorAll('[data-stand]')].map((b) => ({ key: b.dataset.stand, ...box(b) })),
              no: box(rp.querySelector('.rp-foot .rp-no')), scroll: document.documentElement.scrollWidth > innerWidth + 1, at: at ? { x: at.x, y: at.y } : null, vw: innerWidth };
          });
          if (!c.compact) throw new Error('the question is not the compact card');
          if (c.h > c.vh * 0.55) throw new Error(`the card covers ${Math.round(100 * c.h / c.vh)}% of the screen`);
          if (c.probe !== 'gl') throw new Error(`the map is not in view above the card: ${c.probe}`);
          if (c.scroll) throw new Error('the page scrolls sideways');
          if (c.stand.map((b) => b.key).join() !== 'leveled,always,never') throw new Error(`standing answers: ${JSON.stringify(c.stand)}`);
          if (c.stand.some((b, i) => b.text !== WORDS[['leveled', 'always', 'never'][i]])) throw new Error(`the words: ${JSON.stringify(c.stand.map((b) => b.text))}`);
          if (/level|cantrip/i.test(c.text.split('From now on')[0])) throw new Error(`the card tells more of the spell than before: ${c.text}`);
          if (!/Change it on (your|the character's) sheet, under Reactions\./.test(c.text)) throw new Error(`the card does not say where to change it: ${c.text}`);
          for (const b of [...c.stand, c.no]) if (!b.inside || b.h < 36) throw new Error(`a button is off the screen or too small: ${JSON.stringify(b)}`);
          if (touch && !(c.at && c.at.y < c.top - 4 && c.at.y > 0 && c.at.x > 0 && c.at.x < c.vw)) throw new Error(`the Archmage is not in the clear part of the map: ${JSON.stringify(c.at)} against a card from ${c.top}`);
        });

        await run.do(`"${WORDS[pick]}" answers this spell and sets the instruction`, async () => {
          if (touch) await page.locator(`#rp [data-stand="${pick}"]`).tap(); else await page.locator(`#rp [data-stand="${pick}"]`).click();
          await wait(page, () => !window.hextable.state.pending, null, 8000);
          await wait(page, ([W, p]) => window.hextable.state.entities[W].reactions?.counterspell === p, [wren, pick], 8000);
          await idle();
          const done = await state(page, (S, W) => S.timeline.some((x) => x.type === 'reaction' && x.id === W && x.reaction === 'counterspell'), wren);
          if (done !== (pick === 'always')) throw new Error(`this spell was ${done ? '' : 'not '}countered under "${pick}"`);
        });

        await run.do('the next spells do not ask, and are answered as the instruction says', async () => {
          const a = await casts('light');
          if (a.asked) throw new Error(`a question was asked again after "${pick}" was set`);
          if (a.countered !== (pick === 'always')) throw new Error(`a cantrip was ${a.countered ? '' : 'not '}countered under "${pick}"`);
          if (pick === 'leveled') {
            const b = await casts('fly');
            if (b.asked) throw new Error('a level 3 spell asked under "leveled"');
            if (!b.countered) throw new Error('a level 3 spell was not countered under "leveled"');
          }
          if (await waitShown(page, '#rp .rp-card', false, 1500).then(() => false, () => true)) throw new Error('a card is up');
          if (await instruction() !== pick) throw new Error(`the instruction is now ${await instruction()}`);
        });
      } finally { await ctx.close(); }
    });
  }
}
