# P5-C PDF and document verification

30 December 2026 · Development · Starting application revision `5643e8c`

## Results

All 18 isolated workflow suites and 17 focused document tests passed. The 17 tests are included in the full run of 134 passing unit tests. No tests were skipped. In-memory builds matched all 25 staff and 11 signing files.

| Document | Files | Pages | Single terms pages | Sample coverage |
|---|---:|---:|---:|---|
| Tickets | 17 | 28 | 11 | Five request types before and after customer approval, plus seven form variants including new, existing and renewed AMC. Sales and Project tickets have no terms page. |
| Quotations | 2 | 13 | 2 | Signed quotation, tax and totals, 22 long item descriptions |
| Service reports | 4 | 12 | 4 | On-Call, Warranty and AMC with both signatures, plus a long engineer entry |
| Product receipts | 4 | 11 | 4 | Service, AMC coverage exceptions, Warranty and long multi-product descriptions |
| Delivery challans | 4 | 11 | 4 | After Service, New Product, partial Project delivery and long warranty handover |
| AMC contracts | 2 | 6 | 2 | Signed contract and renewal with 18 items |
| **Total** | **33** | **81** | **27** | |

## What the checks cover

- The test runner collects copies from the disposable browser and API workflows. It requires all 33 expected names. Missing, unexpected and duplicate files fail the run.
- PDF.js opens and renders each page. The checker looks for missing text, substantial overlaps between horizontal text runs, text outside the inner border, blank interiors and dark pixels in the outer margin. It checks rotated stamp text against the margins separately because the letters follow a circle.
- Each applicable document ends with one terms page. The checker compares its text with the original PDF or the ordered Service or Warranty clauses. It counts repeated item and paragraph markers across page breaks in all five long samples.
- Companion tests exercise previews, exports, print actions, signature and seal handling, approval changes, saved document retrieval, exact attachment bytes, historical records, stale revisions and financial values. The Project challan check also verifies the saved preview against the original bytes and checks that only the print copy has the Print action.
- A separate negative check detected four deliberate defects in disposable copies. These were a blank page, overlapping text, text beyond the border and a substituted terms page.
- A second rendering pass with Poppler produced page thumbnails for visual review. Poppler reported unavailable local display fonts for Symbol and ArialUnicode. The six terms templates use Times or embedded Calibri. No missing content was apparent in the thumbnails. The page checks are estimates and cannot rule out every glyph or image defect.

During test development, the initial page rule expected A4 everywhere. The source check below identified the original exception. The Project print assertion also needed to read the PDF.js action from its Map, and the collision check needed to account for circular seal lettering. These were verification changes only.

## Printing observation

The original After Service terms are US Letter (612 × 792 points). They follow A4 body pages in both applicable samples. The text and border fit the source page. Centering the sheet at actual size on A4 leaves roughly 7 mm between the outer rule and each paper edge. Use **Fit to printable area** on A4 printers. The verifier checks the original dimensions and prints a notice for these pages. It does not resize or rewrite issued documents.

The long receipt and AMC examples move the signature block to a separate page so that it stays together. Those pages contain signature fields and references, and passed the content check.

## Isolation and limits

The suites used disposable MariaDB databases, simulated email and local browser sessions. Before and after restore-verified backups matched across all 30 local tables by schema, row count and contents. P5-C changes only test tools and this report. Separate On-Call product edits appeared during the final workflow run, after the in-memory build comparison. They are excluded from this change and its verification claims. No customer email was sent. Physical printer output, every third-party viewer and individual previously issued customer files were outside this verification.

## Repeat

From the project root with the existing test dependencies, run `npm.cmd --prefix tools run test:p5c`. The default command removes the temporary sample folder after the checks. Append `-- --keep-pdfs` for local visual review. Keep sample exports out of Git.

The full unit run, build comparison, Poppler review, negative controls and [backup comparison](P4-F.md#database-comparison) were performed separately.
