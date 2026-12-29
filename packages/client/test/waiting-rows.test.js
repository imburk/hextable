// The DM sees at once who waits and what for (#2293).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostWords } from '../hostcard.js';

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
