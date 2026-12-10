# Assign To… and Unassigned — design (short)

Approved by the owner 2026-12-09.

## Intent
Reassign a Jira ticket from its Intake row without opening Jira, including handing it to nobody, and see at a glance
when a ticket the owner worked on has been left with nobody.

## Goals
1. **Assign To…** in the + menu of every Jira ticket row. Picker: **Unassigned** first, then the ticket's sprint board
   people (same read and filter as Move to In QA and Assign). Picking writes the assignee through the Jira API, Claude
   as fallback (same rule as every write: only a read before the first write may fall back), then re-reads the row.
2. **Move to In QA and Assign** gains **Unassigned**: moves the ticket and clears its assignee. "Move to In QA
   without assigning" stays and still leaves the assignee alone.
3. Every unassigned ticket carries a "nobody holds it" signal, from the API read and from the Claude reads, so it is
   never treated as the owner's: Jira alone never lights it green, though an open Claude session on it still does
   (owner's call, 2026-12-09). A ticket the owner worked on that nobody holds and is not finished
   is lit yellow and shows an **Assigned to: Unassigned** badge, styled like the other "Assigned to:" badges.

## Non-goals
- No "Assign to me" entry: the owner appears only when they hold an issue on that sprint board (owner's call accepted).
- No badge on unassigned tickets the owner never worked on (the sprint's ready tickets stay uncluttered).
- No change to which rows stay in Intake: a reassigned row leaves at the next refresh unless worked on or added.

## Anti-goals
- A write happening twice, or a Claude write after the API already wrote.
- Assigning to anyone not on the board just read (the IPC keeps checking the last board read).

## Approaches
- **Chosen:** a new `TicketActions.assignTicket` beside `moveTicket`, sharing the picker; `null` means Unassigned.
- Rejected: reusing `moveTicket` with no move (muddles its "one move" contract and the Claude gate).
- Rejected: a sentinel `assignedTo: 'Unassigned'` for the signal (collides with a person of that name, and would badge
  every unassigned ticket).

## Decided
- `null` assignee = clear the assignee; `undefined` = leave it alone.
- API: `PUT /issue/{key}/assignee {"accountId": null}` unassigns.
- Claude: `editJiraIssue` with `fields {"assignee": null}` unassigns; `{"assignee": {"accountId": …}}` assigns.
- Reading the board for Assign To… works from any status (not only In Review).

## Left to the builder
Names of the metadata field and helpers, the menu icon, and the picker's exact layout within the existing style.
