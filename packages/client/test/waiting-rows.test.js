// The DM sees at once who waits and what for (#2293).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostWords, arrivals, COPY_CARD } from '../hostcard.js';

const offer = { userId: 'u2', player: 'Pat', name: 'Kerrin', file: 'f1' };

test('the host card says a character is offered, before and after Let in', () => {
  const dm = { id: 'dm', name: 'DM', role: 'dm' };
  const before = hostWords('ABC123', { pending: [{ id: 'u2', name: 'Pat' }, { id: 'u3', name: 'Quin' }], offers: [offer], members: [dm] });
  assert.deepEqual(before.pending, [{ id: 'u2', name: 'Pat', offers: 'Kerrin' }, { id: 'u3', name: 'Quin' }]);
  assert.deepEqual(before.toReview, []);
  const after = hostWords('ABC123', { pending: [], offers: [offer], members: [dm, { id: 'u2', name: 'Pat', role: 'player' }] });
  assert.deepEqual(after.toReview, [{ id: 'u2', player: 'Pat', name: 'Kerrin' }]);
  assert.equal(after.says, '1 offered character to review');
});

test('an arrival, an offered character and a copy request are each said once; what was there at the first look is not', () => {
  const seen = new Set(), pending = [{ id: 'u3', name: 'Quin' }];
  assert.equal(arrivals(seen, { pending, offers: [] }), '', 'the first look');
  assert.equal(arrivals(seen, { pending: [...pending, { id: 'u4', name: 'Rae' }] }), 'Rae is waiting to join.');
  assert.equal(arrivals(seen, { offers: [offer] }), 'Pat offers a character: Kerrin. Review it in DM tools.');
  const card = { n: 4, kind: 'manual', name: COPY_CARD, actor: 'pc1', text: 'Wim asks to copy Alarm into the spellbook: 2 hours and 50 GP.' };
  assert.equal(arrivals(seen, { offers: [offer] }, [card]), 'Wim asks to copy Alarm. Answer it in the menu.');
  assert.equal(arrivals(seen, { pending, offers: [offer] }, [card]), '');
});
