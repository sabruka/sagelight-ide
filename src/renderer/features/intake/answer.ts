import type { AssistantAnswer } from '@shared/ipc';

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;

/** The answer panel's closing lines: what was added to Pinned, and what failed the id rules. */
export function answerFooter({ added, dropped }: Pick<AssistantAnswer, 'added' | 'dropped'>): string[] {
  return [
    ...(added > 0 ? [`Added ${plural(added, 'item')} to Pinned.`] : []),
    ...(dropped > 0 ? [`${plural(dropped, 'item')} dropped.`] : []),
  ];
}
