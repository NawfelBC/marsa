import { describe, expect, it } from 'vitest';
import { matchRanges } from './highlight';

const marked = (text: string, query: string) => matchRanges(text, query).map(([s, e]) => text.slice(s, e));

describe('matchRanges', () => {
  it.each([
    ['Al Majid Trading', 'al majid', ['Al Majid']],
    ['Jebel Ali → Shanghai', 'al', ['Al']],
    ['Shanghai', 'hai', []],
    ['pending approval', 'al', []],
    ['KCS-10342', 'kcs 10342', ['KCS-10342']],
    ['KCS-10342', '10342', ['10342']],
    ['Al Majid Trading · Sea FCL', 'trading sea', ['Trading · Sea']],
    ['Al Majid Trading', 'majid al', ['Al Majid']],
    ['Rate sheets', '', []],
    ['Q-1194', 'q-11', ['Q-11']],
    ['Al Majid · Al Ain', 'al', ['Al', 'Al']],
    ['Jebel Ali → Mombasa · Al Noor Trading', 'al noor', ['Al Noor']],
    ['Ningbo pre-alert for Al Noor', 'al noor', ['Al Noor']],
    ['Jebel Ali → Mombasa', 'al noor', ['Al']],
  ])('%s for %s', (text, query, expected) => {
    expect(marked(text, query)).toEqual(expected);
  });
});
