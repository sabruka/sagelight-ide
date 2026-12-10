// The Jira statuses Sagelight acts on, and what each board calls them. A ticket's badge always shows Jira's own name;
// these only decide what Sagelight does with it: Start or QA, Move Ticket to In Review, the green dot, finished work.

import type { IntakeItem } from './domain';

export const IDE_STATUSES = ['to-do', 'in-progress', 'in-review', 'in-qa', 'done', 'wont-do', 'icebox'] as const;
export type IdeStatus = (typeof IDE_STATUSES)[number];

/** Each status as Sagelight names it; a Jira status with this name always matches, whatever the translations say. */
export const IDE_STATUS_LABEL: Readonly<Record<IdeStatus, string>> = {
  'to-do': 'To Do',
  'in-progress': 'In Progress',
  'in-review': 'In Review',
  'in-qa': 'In QA',
  done: 'Done',
  'wont-do': "Won't Do",
  icebox: 'Icebox',
};

/** Other Jira names that mean each status, as typed in Settings → Status translations. */
export type StatusTranslations = Readonly<Record<IdeStatus, readonly string[]>>;

export const DEFAULT_STATUS_TRANSLATIONS: StatusTranslations = {
  'to-do': ['Backlog', 'Open', 'New', 'Ready', 'Todo', 'Selected for Development', 'Ready for Dev', 'Awaiting Triage'],
  'in-progress': [],
  'in-review': ['Code Review'],
  'in-qa': ['QA'],
  done: ['Closed', 'Resolved', 'Cancelled', 'Canceled'],
  'wont-do': [],
  icebox: [],
};

const normal = (name: string): string => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** Every Jira name for the status: Sagelight's own first, then its translations. */
export const statusNames = (status: IdeStatus, translations: StatusTranslations): string[] => [
  IDE_STATUS_LABEL[status],
  ...translations[status].filter((name) => normal(name) !== normal(IDE_STATUS_LABEL[status])),
];

/**
 * Where a Jira status name falls among the status's names: 0 for Sagelight's own, then each translation in its listed
 * order, so the best of several matching transitions can be chosen. -1 for a name that is not one of them.
 */
export const statusRank = (name: string, status: IdeStatus, translations: StatusTranslations): number =>
  statusNames(status, translations).findIndex((n) => normal(n) === normal(name));

/** The status a Jira status name means, ignoring case and spacing; null for one Sagelight has no meaning for. */
export function matchStatus(name: string, translations: StatusTranslations): IdeStatus | null {
  const wanted = normal(name);
  if (wanted === '') return null;
  return IDE_STATUSES.find((status) => statusNames(status, translations).some((n) => normal(n) === wanted)) ?? null;
}

const isIdeStatus = (value: unknown): value is IdeStatus => (IDE_STATUSES as readonly unknown[]).includes(value);

/**
 * A ticket's status as Sagelight reads it: the `ideStatus` main joined onto it with the owner's translations, else its
 * status read with the default ones. Null for a status Sagelight has no meaning for, or none.
 */
export function ideStatusOf(item: Pick<IntakeItem, 'metadata'>): IdeStatus | null {
  const { ideStatus, status } = item.metadata;
  if (isIdeStatus(ideStatus)) return ideStatus;
  if (ideStatus === null) return null;
  return typeof status === 'string' ? matchStatus(status, DEFAULT_STATUS_TRANSLATIONS) : null;
}

/** Where Move Ticket takes a ticket from each status that offers it. */
export const NEXT_STATUS: Readonly<Partial<Record<IdeStatus, MoveTarget>>> = {
  'in-progress': 'in-review',
  'in-review': 'in-qa',
  'in-qa': 'done',
};
export const MOVE_TARGETS = ['in-review', 'in-qa', 'done'] as const;
export type MoveTarget = (typeof MOVE_TARGETS)[number];
