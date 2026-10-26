import { describe, expect, it } from 'vitest';
import { suggestionView } from './outcome';

// The Sales Coordinator's reading of a reply, shown for a person to confirm (02 §3.8).

const options = [{ label: 'Option A' }, { label: 'Option B' }];
const stored = (over: Partial<Parameters<typeof suggestionView>[0] & object>) => ({
  outcome: 'won',
  optionIndex: 1,
  reason: null,
  quote: 'We go with option B',
  ...over,
});

describe('suggested outcome', () => {
  it('a win names the option and quotes the customer', () => {
    expect(suggestionView(stored({}), options)).toEqual({
      outcome: 'won',
      text: 'The reply reads as accepted (Option B). The customer wrote: “We go with option B”',
      optionIndex: 1,
      reason: null,
    });
  });

  it('an option the quote no longer has is dropped', () => {
    expect(suggestionView(stored({ optionIndex: 5 }), options)?.optionIndex).toBeNull();
  });

  it('a loss maps the reason onto the Mark lost reasons', () => {
    expect(
      suggestionView(stored({ outcome: 'lost', reason: 'price', optionIndex: null }), options),
    ).toMatchObject({
      outcome: 'lost',
      reason: 'price',
    });
    expect(
      suggestionView(stored({ outcome: 'lost', reason: 'went_with_competitor', quote: null }), options),
    ).toMatchObject({ reason: 'other', text: 'The reply reads as lost (something else).' });
  });

  it('nothing to show without a won or lost reading', () => {
    expect(suggestionView(null, options)).toBeNull();
    expect(suggestionView(stored({ outcome: 'still_open' }), options)).toBeNull();
  });
});
