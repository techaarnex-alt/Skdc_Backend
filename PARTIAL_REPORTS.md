# Partial report workflow

The workspace contains SKDC. The implementation keeps the existing catalogue, report design, authentication, approval roles, specimen checks and billing model. The standard backend test runner calls a seed routine, so verification used isolated test files instead.

## Review findings

Booking already creates one billed service per investigation and stores individual result items. Flat parameter expansion missed nested groups. The form and API both blocked missing mandatory observations, formula pending states did not distinguish blank measurements from unresolved mappings, and printing used the full set of rows. Reopening previously reloaded the page.

## Backend changes

| File under Skdc_Backend | Change |
| --- | --- |
| src/services/catalogueParameters.service.js | Walk nested parameters and children in catalogue order. Containers contribute their leaves to the parent service. |
| src/models/Report.js | Add isPartial (Boolean, false) and finalResultIds (string array, absent by default). No backfill required. |
| src/validators/report.validator.js | Accept strict partial flags and optional expectedVersion on reopen. Reject client publication metadata. |
| src/services/report.service.js | Expand nested bookings, apply and recalculate all inputs, reject empty finals, enforce confirmation and role checks, retain all items, archive publication fields and reason, clear publication metadata on reopen. |
| src/utils/formulaGraph.js | Trace blank booked source IDs through local and cross-service dependencies after matching and specimen checks. |
| src/services/formula.service.js | Check units, limits, independently evaluable rules and denominators even when another input is missing. |
| tests/partialReport.test.js | Exercise synthetic bookings, pricing, saved drafts, revisions, cleared results, permissions, stale versions, dependency chains, mismatches and invalid inputs with mocked models. |

## Frontend changes

| File under Skdc_Frontend | Change |
| --- | --- |
| src/api.js | Send the current version when reopening. The existing finalise client forwards the request body. |
| src/context/AppContext.jsx | Carry publication metadata through load, save, refresh and finalisation. Submit explicit clears and confirmation flags. |
| src/components/results/ResultForm.jsx | Show booked names, parent labels, the partial switch and a modal warning with missing names and count. Require a finalisation reason. |
| src/components/results/ResultEntry.css | Style the switch, focus indicator and scrollable warning. |
| src/components/results/subcomponents/DynamicResultInput.jsx | Relax required fields in partial mode and support clearing radio selections. |
| src/components/reports/EditReportModal.jsx | Use the complete reopened response in the shared editor. Offer full result entry from drafts and omit unchanged fees from metadata edits. |
| src/components/reports/ReportDocument.jsx | Identify draft, partial and verified results on the shared report document. |
| src/components/reports/ReportList.jsx | Identify partial finals in history. |
| src/utils/reportPagination.js | Apply publication IDs before grouping and pagination. Keep the legacy path for reports without IDs. |
| src/utils/formulaEngine/formulaGraph.js | Synchronize dependency resolution with the server. |
| src/utils/formulaEngine/formulaCalculation.js | Synchronize validation and calculation with the server. |
| tests/reportPagination.test.js | Cover 5 of 20 results, zero, empty panels, drafts and legacy output. |
| tests/partial-browser.mjs | Exercise the shared form, warning, cancellation, confirmation, preview, PDF export, Chrome print and reopened editing with synthetic fixtures. |

## API

Use POST `/api/v1/reports/:id/finalize` for both original and amended reports. For example, a confirmed partial submission can contain

```json
{
  "expectedVersion": 3,
  "reportedOn": "16/12/2026",
  "finalisationReason": "Reviewed available observations for release.",
  "allowPartial": true,
  "confirmPartial": true,
  "items": [
    { "reportItemId": "000000000000000000000001", "value": "0", "remark": "" },
    { "reportItemId": "000000000000000000000002", "value": "", "remark": "" }
  ]
}
```

A trimmed finalisationReason (1 to 1000 characters) is required for every finalisation and archived with the revision when reopened. Both flags default to false. An empty string or empty optionIds array explicitly clears the corresponding observation. Calculated rows use the existing override contract. The server computes publication IDs from filled observations after recalculation. The report in the existing success envelope contains status Final, the incremented version, finalisedAt, reportedOn, isPartial, finalResultIds, bookedServices and all items. Missing optional rows alone do not set isPartial.

POST `/api/v1/reports/:id/reopen` accepts a reason of at least five characters and optional expectedVersion. It returns the complete draft. The prior final is preserved in finalizedRevisions. No direct status mutation through the metadata endpoint is needed.

## Verification boundaries

Run `node --test tests/formula*.test.js tests/partialReport.test.js` from the backend. From the frontend run `node --test tests/*.test.js`, `node scripts/syncFormulaEngine.mjs --check`, `node tests/partial-browser.mjs` and `npm.cmd run build -- --outDir .partial-build`. The browser test uses local Chrome or CHROME_PATH. It checks the rendered rows, export blob and printed page count. It does not inspect physical printer output or perform a live login. No database seed, live writes or migrations were used.
