import { describe, expect, it } from 'vitest';
import type { IntakeItem } from './domain';
import { heldByNobody, ownTicketUnderway } from './tickets';

const ticket = (metadata: IntakeItem['metadata']) => ({ kind: 'jira', metadata }) as IntakeItem;

describe('heldByNobody', () => {
  it('is true when Jira reports no assignee, or the ticket is ready to pick up', () => {
    expect(heldByNobody(ticket({ status: 'In Progress', assignment: 'assigned', noAssignee: true }))).toBe(true);
    expect(heldByNobody(ticket({ status: 'To Do', assignment: 'unassigned' }))).toBe(true);
  });

  it('is false for a ticket the owner or someone else holds, or one stored before Sagelight kept it', () => {
    expect(heldByNobody(ticket({ status: 'In Progress', assignment: 'assigned', noAssignee: false }))).toBe(false);
    expect(heldByNobody(ticket({ status: 'In QA', assignment: 'assigned', assignedTo: 'Ben' }))).toBe(false);
    expect(heldByNobody(ticket({ status: 'In Progress', assignment: 'assigned' }))).toBe(false);
  });
});

describe('ownTicketUnderway', () => {
  it('is false for an underway ticket nobody holds', () => {
    expect(ownTicketUnderway(ticket({ status: 'In Progress', assignment: 'assigned', noAssignee: true }))).toBe(false);
  });

  it('is true for an underway ticket the owner holds', () => {
    expect(ownTicketUnderway(ticket({ status: 'In Progress', assignment: 'assigned', noAssignee: false }))).toBe(true);
  });
});
