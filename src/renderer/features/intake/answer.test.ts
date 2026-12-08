import { describe, expect, it } from 'vitest';
import { answerFooter } from './answer';

describe('answerFooter', () => {
  it('says what was added and dropped, and nothing when neither happened', () => {
    expect(answerFooter({ added: 2, dropped: 1 })).toEqual(['Added 2 items to Pinned.', '1 item dropped.']);
    expect(answerFooter({ added: 1, dropped: 0 })).toEqual(['Added 1 item to Pinned.']);
    expect(answerFooter({ added: 0, dropped: 0 })).toEqual([]);
  });
});
