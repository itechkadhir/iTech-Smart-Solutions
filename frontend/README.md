# React frontend

Run these commands from the `frontend` directory with Node.js 24 and npm.

- `npm ci` installs dependencies from the lockfile on a fresh checkout.
- `npm run dev` starts Vite. Open the local URL printed in the terminal.
- `npm run lint` checks the source code.
- `node --test` checks customer import and search using sample workbooks.
- `npm run build` writes the production build to `dist/`.
- `npm run preview` serves the production build locally.

The dashboard shell lives in `src/App.jsx` and the navigation in `src/Sidebar.jsx`.

## Add Customer

Select **Add Customer** beside **Import Excel**, enter the customer details, and choose **Save customer**. Serial numbers are automatic. The newest customers appear first.

Open the three-dot menu to the right of a customer in **Customer history**. **View** shows saved details and linked tickets. **Edit** updates the customer while keeping the same ID. **Disable** hides the customer from history and its search results. The customer remains selectable in **New Ticket**. Use **Undo** on the notice to restore the last customer hidden before leaving the page.

**Delete** opens a confirmation showing the customer name and serial number. Confirming permanently removes the saved customer from history and the ticket picker. Existing tickets keep their details.

In **Add Customer**, select **Import Excel** and choose an .xlsx or .xls file up to 10 MB. Select the worksheet and the header row within the first 20 rows. Check the column matches and preview before importing. The browser reads the workbook locally and sends only mapped customer fields to the local API.

Use a stable customer ID when available. For a blank ID, the API generates one from the customer details. Changing those details in a later import can create a new customer. Importing never changes existing customers or creates tickets.

All customers and tickets use Company. Excel imports ignore legacy customer type columns. Use **Find a saved customer** in **New Ticket** to fill the form. Edits apply to that ticket only.

On **New Ticket**, open **Search** and enter all or part of a mobile number. Matching saved customers appear above ticket history, including customers without tickets. Choose **New Ticket** beside a match to start with their saved details. Status, department and request type filter ticket history only.

## Ticket request details

In **New Ticket**, select **Product sales** and choose **Software**, **Hardware**, or **None** under **Type** to browse the product catalog. **None** shows the full catalog. **Service request**, **Project**, **AMC** and **Warranty** use manual product names. Only **Warranty** shows product serial numbers. Enter one per unit, one per line. Older serial numbers on other request types remain stored. Existing tickets retain their saved product details and Type when edited without changing the request type.

## Service Report

In **Ticket history**, select **View Tickets**, expand the job and choose **Service Report**. The customer details and reported problem come from that ticket. The date, serial number and product start with the ticket values. New reports default to **On-Call Service**. Older reports keep their saved service type until you change it.

Enter the work done, recommendations and charges. **Add 18% GST** updates the total and the amount in words. The service engineer defaults to R. Kadhirvelan. Choose **Other** to enter a different name. The printed report reserves blank space for a handwritten signature and seal.

Select **Save Report** to store the entered details in the local database. Wait for **Report saved** before closing the form. Reopening the same ticket loads its saved report. Each ticket has one report, and saving again updates it without changing the ticket status.

**Save PDF** saves any changes and downloads an A4 copy. **Print** opens the current details for printing without saving edits. If the viewer does not start printing automatically, use its print button. Both exports include all 12 service terms on a separate page.
