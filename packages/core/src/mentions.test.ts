import { describe, expect, it } from 'vitest';
import { mentionedUsers } from './mentions';

const TEAM = [
  { id: 'u1', name: 'Sara Ahmed' },
  { id: 'u2', name: 'Sara Khan' },
  { id: 'u3', name: 'Reema Nasser' },
  { id: 'u4', name: 'Omar Al Hashimi' },
];

describe('mentionedUsers (02 §2.13: a mention on a shipment note)', () => {
  it.each([
    ['@Reema can you call the shipper?', ['u3']],
    ['@reema and @omar please look', ['u3', 'u4']],
    // A full name picks one of two people with the same first name.
    ['@Sara Khan has the original B/L', ['u2']],
    // A first name two people share is nobody: a notification to the wrong person is worse than none.
    ['@Sara please check', []],
    ['@Omar Al Hashimi and @Omar again', ['u4']],
    ['email me at ops@khaleej.ae', []],
    ['no mentions here', []],
    ['@Reema, @Reema.', ['u3']],
  ])('%s', (text, ids) => expect(mentionedUsers(text, TEAM)).toEqual(ids));
});
