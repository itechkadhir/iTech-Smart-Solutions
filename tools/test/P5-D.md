# P5-D responsive UI and device verification

30 December 2026 · Development revision `75b4d73` · Chrome on Windows

## Readability follow-up

Both findings below were fixed. In dark mode, the Calendar now uses the existing theme colors. Across the five tested widths, the measured contrast ratios were 15.26 to 1 for the current weekday, 10.32 to 1 for Today and 6.95 to 1 for the selected period. Both Day and 3-day retained these colors after reload.

New Ticket now shows “Search customers” when space is tight and retains the full search hint for assistive technology. The short hint measured 108 px in 122 px and 192 px of available space on the two phone sizes. A separate check selected and cleared a sample customer to verify the field with the Clear customer button.

The responsive suite now checks the Calendar colors and the New Ticket hint width and description in both themes. The findings and measurements below describe the original baseline.

## Original findings

The ten automated suites passed. A separate visual review and measurements identified two existing readability issues. The automated layout checks do not measure text contrast or the full length of input hints.

| Priority | Finding and evidence | Recommended follow-up |
|---|---|---|
| High | In dark mode, Calendar's current weekday nearly disappears against the light current-day column. The Today and selected 3-day controls also have little contrast. Reproduced at all five widths. | Use the existing dark palette consistently in the Calendar grid and toolbar. Check Day and 3-day after switching themes and after reload. |
| Minor | The New Ticket customer search hint ends early at 320 and 390 px. The input still accepts a query. The full hint needs about 291 px, with about 122 and 192 px available respectively. | Use a short hint such as “Search customers” on narrow screens and retain the full accessible description. |

In the dark Calendar, the approximate foreground/background contrast ratios were 1.04 to 1 for the weekday, 1.79 to 1 for Today and 1.21 to 1 for the selected period. These are computed from the rendered colors. No application style, label or behavior was changed.

## Screen coverage

| Viewport | Light | Dark | Layout checks per theme |
|---|---|---|---:|
| Desktop 1920 × 1080 | Passed | Passed | 79 |
| Laptop 1366 × 768 | Passed | Passed | 79 |
| Tablet 768 × 1024 | Passed | Passed | 88 |
| Mobile 390 × 844 | Passed | Passed | 88 |
| Small mobile 320 × 568 | Passed | Passed | 88 |

These are 844 layout observations across ten runs, including 90 page or catalog-tab visits, 250 dialog checks and 350 menu checks. Mobile navigation adds one drawer check per visit. The counts include repeated controls and states. They are not counts of unique features.

- Dashboard, Customer Register, Ticket History, Quotation History, AMC History, Master Data Products and Services, Tasks and Calendar were exercised in both themes. The tests used fresh browser contexts and touch emulation at widths up to 768 px.
- The matrix opened new, edit and view forms, customer and ticket history menus, service reports, product receipts and delivery challans. It exercised available list/grid switches, first and last row actions, expanded filters, calendar periods, task actions, Tab, Shift+Tab and Escape.
- The checker waits for popup placement, compares panels with the viewport and owner dialog, tests scrolling, samples control hit targets, and flags overlapping sibling buttons and clipped button text. It allows intentionally scrollable panels and excludes invisible controls. It cannot establish that every character is readable.
- The additional suites covered task focus and keyboard navigation, scheduling, product search, ticket variants, AMC actions, quotation history, signing terms, service report documents, approval filters, pagination and draft cancellation. Expected database errors in the product rollback scenarios were contained in the temporary database.
- Separate controls detected five intentionally broken layouts in a blank offline browser page. A normal button passed. The broken examples included a clipped button, overlapping buttons, an oversized row, an off-screen panel and a menu outside its dialog.
- The separate unit run passed 134 of 134 tests. All 25 frontend and 11 signing assets matched in-memory builds. Both synthetic product and service workbook checks passed.

## Isolation and limitations

The local business database was offline when the initial backup was attempted. It was left stopped. No fresh business database comparison was available. The tests used disposable MariaDB databases, synthetic customers, tickets and documents, and local Worker simulation. No real mail was sent. No production deployment, tunnel change or business database write was part of P5-D.

The responsive run used emulated viewports. It did not verify physical devices, native mobile keyboards, iOS Safari, every operating system dropdown or every possible combination of data. The visual spot check covered Ticket History, New Ticket and Calendar at 320, 390 and 768 px. The follow-up above covers both issues.

## Repeat

From the repository root on Windows with the existing test dependencies, run `npm.cmd --prefix tools run test:p5d`. The default run creates temporary test data and removes it after testing. It requires neither a live database nor a tunnel.

For the visual follow-up, open Calendar in grid mode, choose 3-day, return to today and toggle the theme. Inspect the current weekday and the controls in the date bar. Open New Ticket with no customer chosen at 320 and 390 px and check the entire search hint. These manual observations, the negative controls, workbook tests, unit run and build comparison are separate from the ten automated suites.
