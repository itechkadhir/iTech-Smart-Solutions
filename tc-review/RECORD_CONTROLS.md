# Sorting, filters and view preferences

## What changed

| Surface | Sorting, with the original default first | Multi-select filters | Views |
| --- | --- | --- | --- |
| Add Customer → Customer history | Serial descending or ascending, name A–Z or Z–A | None | List by default, Grid |
| New Ticket → Matching customers | Serial descending or ascending, name A–Z or Z–A | None | List by default, Grid when there are multiple matches |
| New Ticket → Ticket history | Ticket date newest or oldest, creation time latest or oldest, customer name A–Z or Z–A, priority, status | New, Pending, Completed and High, Normal | List by default, Grid |
| Customer details → Ticket history and View Tickets | Ticket date newest or oldest, creation time latest or oldest, priority, status | Same as Ticket history | Existing timeline and accordion |
| Tasks | Manual order, creation time latest or oldest, title A–Z or Z–A, priority, status | Open, Completed and High, Normal, Low | List by default, Grid |
| Calendar | Scheduled time, creation time latest or oldest, title A–Z or Z–A, priority | High, Normal, Low | Time grid by default, daily agenda as List |

Use **Filters** in the Ticket history header for the status previously available in Advanced search. Department, request type, customer search and dashboard group restrictions still apply. Multiple checked values within a group match any of those values. Each selected group must match. Uncheck an item to remove it or use **Reset filters** to clear the groups and retain the current sort.

The controls use the existing fonts, palette and Lucide icons. Each view switch has a tooltip, keyboard focus and pressed state. Switching views retains the current query, order, filters and expansion limits. The browser saves only the layout choice for each of the five switchable surfaces under separate `itech-view-*` keys. With storage blocked the choice lasts for the current mount. Long ticket descriptions expand in place on cards.

## Data and behavior

- Customers use the contact name when the business name is blank. Unnamed records sort last. Serial numbers are numeric. The directory continues to exclude hidden customers. Hiding a customer affects history visibility only.
- Ticket priority runs from High to Normal. Status follows New, Pending, Completed. The existing rule hiding the New badge remains in both views. Ticket date and creation time are separate choices. The server orders the complete result before selecting a page or returning expanded IDs. Customer and activity cursors include the final unique tie-breaker.
- Task sorting preserves list, Work, Personal, parent and Completed groups. Ties follow manual order. Missing creation dates go last. Reordering changes manual order as before. Starred still contains only open starred tasks. Task search orders and filters authorized matches before the 100-result cap. The board keeps its existing full snapshot for edits. Display changes request matching IDs and receive a refreshed snapshot if the revision has changed.
- Calendar shows scheduled open tasks. Sorting operates within each time slot in Grid and each day in List. Agenda rows retain schedule editing and movement to displayed entries. Use Grid for a blank time slot. A continuation is part of the same task.
- The server validates optional sort and filter values. Existing reads retain their defaults. A POST read on `/api/customers/:serial/history` supports filtered and sorted activity alongside the existing GET. No schema, data migration, package, permission, navigation or deployment changes were required.

## Decisions and limits

The customer table has no creation date or business status. Its visibility flag would misrepresent customer status. None of the collections has a reliable record-level modification date for **Recently updated**. The timestamp on a service report belongs to that report alone. Dashboard totals, individual forms, autocomplete suggestions, report printouts and workbook previews keep their existing presentation. No placeholder modules were added.

## Verification

All data checks used isolated synthetic MariaDB 10.11 staging. No production system or existing development database was changed.

| Check | Result |
| --- | --- |
| Frontend lint, whitespace checks and isolated Vite builds | Passed |
| 23 customer, workbook, service report, amount and shared-read tests plus 7 task, proxy and time zone tests | 30 passed |
| Large fixture with 4,999 customers, 1,500 tickets and 2,000 tasks | Passed ordering, equal names, blank names, missing dates, keyset pages, combined filters, invalid input, search cap and stale revision checks |
| Chrome browser checks | Passed view persistence, keyboard toggles, filter removal/reset, search and expansion retention, menu access, issue expansion, history, create/edit/delete, completion, report save and scrolling. The new control checks recorded no console or page errors. |
| Installed Chrome and Edge in headless mode | Passed navigation, task edits, read-only restrictions, search jumps, midnight continuation, drag, conflict refresh and revocation |
| Responsive checks | Passed at 320, 390, 768 and 1,440 CSS pixels for ticket, customer and task controls. Checked light and dark examples. Touch emulation at 390 × 844 covered scrolling and long-press reordering. |
| Authorization and regression checks | Passed workspace and member isolation, CSRF, revision conflicts, feature off/on/off and unchanged host schema and rows in the isolation suite |

Physical mobile devices, Safari, Firefox, older browsers without native popovers and live environments remain unverified. The suites exercise representative actions in both layouts. They do not cover every possible combination of records, actions, viewports and filters.

## Files changed for this enhancement

Paths are relative to the project root. Existing work from earlier phases is excluded.

| Area | Files |
| --- | --- |
| Shared | `shared/recordOptions.mjs`, `shared/tc/model.mjs`, `shared/tc/presentation.mjs` |
| API | `backend/server.js`, `backend/search.js`, `backend/readModels.js`, `backend/recordOrder.js`, `backend/tc/routes.mjs` |
| Reusable UI under `frontend/src/` | `RecordTools.jsx`, `RecordTools.css`, `RowWindow.jsx` |
| Customers under `frontend/src/` | `CustomerDirectory.jsx`, `CustomerDirectory.css`, `CustomerRow.jsx`, `CustomerHistory.jsx`, `CustomerMatches.jsx` |
| Tickets under `frontend/src/` | `ServiceTickets.jsx`, `tickets.css`, `TicketList.jsx`, `TicketList.css`, `TicketHistory.jsx`, `TicketHistory.css` |
| Tasks and Calendar under `frontend/src/tc/` | `Feature.jsx`, `adapter.js`, `index.mjs`, `module.css`, `rowGroups.mjs` |
| Staging under `tc-review/test/` | `stage.mjs`, `p2.mjs`, `p4.mjs`, `browser.mjs`, `run.mjs`, `recordControls.mjs` |
| Report | `tc-review/RECORD_CONTROLS.md` |
