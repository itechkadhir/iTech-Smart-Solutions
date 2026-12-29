# React frontend

Run these commands from the `frontend` directory with Node.js 24 and npm.

- `npm ci` installs dependencies from the lockfile on a fresh checkout.
- `npm run dev` starts Vite. Open the local URL printed in the terminal.
- `npm run lint` checks the source code.
- `node --test` checks customer import and search using sample workbooks.
- `npm run build` writes the production build to `dist/`.
- `npm run preview` serves the production build locally.

The dashboard shell lives in `src/App.jsx` and the navigation in `src/Sidebar.jsx`.

## Staff API target

Set `API_TARGET` in `frontend/.env`, then restart the portal from the project root with
`npm.cmd --prefix tools start`. The same setting applies to the development server
and Vite preview. An environment variable overrides the file. Vite also reads
mode-specific overrides for development (`dev`) and production (`start` and preview).

| Value | Launcher behavior |
| --- | --- |
| `http://127.0.0.1:3101` (default) | Starts the local backend and checks its health. |
| `https://api.example.com` (example) | Proxies staff traffic to that deployed API. Skips the local backend and database. |

Use a trusted origin without a path, credentials or trailing `/api`. All staff
routes use `/api`, including session, signing, Tasks and Calendar. Writes go to
the selected API. An unavailable upstream does not trigger a fallback.

The HTTPS endpoint must already support the application's routes, authentication,
origin checks, cookies and signing streams. Public customer signing uses its own
`/sign` address configured on the backend. This setting does not deploy services,
move data or change signing addresses. For a static deployment of `dist/`, configure
the hosting server to proxy `/api` to the same target. Vite's proxy runs only
while the portal, dev server or preview server is running.

## Add Customer

Select **Add Customer** beside **Import Excel**, enter the customer details, and choose **Save customer**. Serial numbers are automatic. The newest customers appear first.

Open the three-dot menu to the right of a customer in **Customer history**. **View** shows saved details and linked tickets. **Edit** updates the customer while keeping the same ID. **Disable** hides the customer from history and its search results. The customer remains selectable in **New Ticket**. Use **Undo** on the notice to restore the last customer hidden before leaving the page.

**Delete** permanently removes the customer and their linked tickets, service reports, signatures, feedback and ticket product details after confirmation. Ambiguous older tickets matching multiple customers are kept. Use **Disable** to hide a customer without deleting their history.

In **Customer Register**, select **Import Excel** and choose an .xlsx or .xls file up to 10 MB. Select the worksheet and the header row within the first 20 rows. The browser reads the workbook locally and sends the mapped customer fields and source row numbers to the API.

Check **Customer type** in the preview. The importer accepts **Company** and **Individual** in any letter case. Blank or unmapped values default to Company. Correct invalid types on the indicated Excel rows before importing.

Use a stable Customer ID when available. Store the ID as text or use an Excel number format that displays leading zeros. Repeated IDs with identical details are skipped. If the same ID has different details, the whole import stops for review. Without an ID, exact matches include the customer type and all contact and address fields. Changing those details can create a new customer. Importing never changes existing customers or creates tickets.

Use **Find a saved customer** in **New Ticket** to fill the form. Edits apply to that ticket only.

On **New Ticket**, open **Search** and enter all or part of a mobile number. Matching saved customers appear above ticket history, including customers without tickets. Choose **New Ticket** beside a match to start with their saved details. Status, department and request type filter ticket history only.

## Ticket request details

In **New Ticket**, select **Service request** and choose **Software**, **Hardware**, or **None** under **Type** to reveal the product, brand, model number and problem fields. **Product sales**, **Project** and **AMC** show those fields directly. The selection is optional. A saved service type appears in **View Tickets**. Changing the request to a different category clears the service type when you save.

## Service Report

In **Ticket history**, select **View Tickets**, expand the job and choose **Service Report**. The customer details and reported problem come from that ticket. The date, serial number and product start with the ticket values. New reports default to **On-Call Service**. Older reports keep their saved service type until you change it.

Enter the work done, recommendations and charges. **Add 18% GST** updates the total and the amount in words. The service engineer defaults to R. Kadhirvelan. Choose **Other** to enter a different name. The printed report reserves blank space for a handwritten signature and seal.

Select **Save Report** to store the entered details in the local database. Wait for **Report saved** before closing the form. Reopening the same ticket loads its saved report. Each ticket has one report, and saving again updates it without changing the ticket status.

**Save PDF** saves any changes and downloads an A4 copy. **Print** opens the current details for printing without saving edits. If the viewer does not start printing automatically, use its print button. Both exports include all 12 service terms on a separate page.
