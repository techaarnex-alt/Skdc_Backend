# Formula configuration and verification

## Laboratory setup

1. Sign in as an administrator or pathologist. Open **Test Catalogue → Formula Management**. Search by key or select **Start with a sample formula**. Examples are templates with synthetic inputs. Saving creates an inactive laboratory draft. A duplicate key needs a different key.
2. Review the expression, input units, output unit, precision, rules and method. Choose **Test Formula** for the server result. Save the draft, open **View / History**, approve the reviewed version, review activation and enable the version.
3. Approval and activation make a formula available. Automatic calculation also requires a separately approved parameter assignment. The activation impact list reports only approved assignments on other versions. Review those assignments before switching versions. If necessary, remove the old binding through a reviewed manual result configuration before switching and reassigning. Avoid new bookings during that transition.
4. In **Formula assignment**, search for the output test and parameter. Open configuration, choose the requested formula and bind every input to its catalogue ID or enter the approved constant. Check units and precision. Save the configuration draft, then approve the saved configuration. A matching suggestion can also be reviewed directly in Formula Management.
5. Open a draft in **Result Entry**. Eligible blank rows load automatically. **Apply Approved Formulas** also refreshes eligible stale blank snapshots. Existing measurements, overrides and finalized results are protected. Use the formula detail control for the expression and source observations. Cross-test sources need matching specimen, method and collection context in the same report. Resolve ambiguity explicitly.
6. On a synthetic CBC with the sample precision, enter Hb 15, HCT 45 and RBC 5. Expect MCV 90.0, MCH 30.0 and MCHC 33.3. Clear RBC and confirm the first two outputs clear. For a chain, bind Globulin to total protein and albumin, then A/G to albumin and Globulin. Precision comes from the assignment or formula.
7. Administrators and pathologists can open **Manual override** on a calculated row, enter a value and reason, then save. To reverse it, select **Restore automatic calculation on save**, supply a reason and save. Changed inputs require review of an existing override.

## HTTP interface

All paths below use the authenticated /api/v1 prefix. The server takes the laboratory from the authenticated request.

| Method | Path |
| --- | --- |
| GET, POST | /formulas |
| GET | /formulas/examples, /formulas/mapping-plan |
| GET, PATCH | /formulas/:id |
| GET | /formulas/:id/versions, /formulas/:id/usages, /formulas/:id/activation-impact/:version |
| POST | /formulas/validate, /formulas/preview, /formulas/:id/validate, /formulas/:id/preview |
| POST | /formulas/:id/approve, /formulas/:id/activate, /formulas/:id/deactivate, /formulas/:id/restore, /formulas/:id/import-draft |
| GET | /reports/:id/results/formula-previews |
| POST | /reports/:id/results/apply-approved-formulas, /reports/:id/results/preview, /reports/:id/finalize |
| PATCH | /reports/:id/results, /reports/:id/results/calculation-inputs |

Parameter routes use /test-catalogue/tests/:testId/parameters/:paramId as their base. GET result-config, formula-config, formula-suggestions or dependency-candidates. PATCH configuration-draft for combined result and formula changes. POST approve-config to publish the saved draft.

Use expectedRevision from __v on formula and configuration changes, with -1 for a new configuration. Report requests use expectedVersion. Applying formulas accepts optional refreshStale and preserveItemIds. Submit manual observations by reportItemId. Omit calculated values. For override and restoration use the same preview and results endpoints with an item shaped like either example below.

```json
[
  {"reportItemId":"0123456789abcdef01234567","override":{"value":"91.0","reason":"Reviewed against the source record"}},
  {"reportItemId":"0123456789abcdef01234568","override":{"restore":true,"reason":"Verified corrected inputs"}}
]
```

## Storage and verification

No collection migration or backfill is needed. Formula stores laboratory-scoped keys, versions and activeVersion. ParameterConfiguration stores the target test and parameter IDs, approved and draft bindings and approval history. ReportItem embeds formulaSnapshot, calculation, calculationOverride and calculationOverrideHistory. New calculations include calculatedAt and overridden calculations include automaticValue. History now records action, originalCalculatedValue, previousValue, value, actorId, at, reason and formulaVersion. Historical records can lack these fields.

Run `node --test tests/formula*.test.js` in Skdc_Backend. In Skdc_Frontend run `node scripts/syncFormulaEngine.mjs --check`, `node --test tests/*.test.js` and `npm run build`. After changing shared engine modules regenerate browser copies with `node scripts/syncFormulaEngine.mjs`.

The isolated workflow suite uses mocked persistence. Verify authenticated browser interactions and transactions in a disposable laboratory before production use. The default backend runner seeds its configured database.

## Source files

Backend additions include FORMULA_WORKFLOW.md and tests/formulaWorkflow.test.js. The following paths cover the activation fix and workflow changes.

- src/controllers/report.controller.js
- src/routes/formula.routes.js and src/routes/report.routes.js
- src/services/formulaMappingPlan.js, src/services/parameterConfiguration.service.js and src/services/report.service.js
- src/utils/formulaDependency.js and src/utils/formulaGraph.js
- src/validators/report.validator.js
- tests/formulaMappingPlan.test.js

Frontend changes include the generated production build under dist and the following sources.

- scripts/syncFormulaEngine.mjs and tests/formulaParity.test.js
- src/api.js and src/utils/reportRows.js
- src/components/catalogue/TestCatalogue.jsx, FormulaManagement.jsx, FormulaEditor.jsx, FormulaMappingReview.jsx and ParameterConfigPanel.jsx
- src/components/results/ResultForm.jsx, useCalculationPreview.js and subcomponents/FormulaStatus.jsx
- src/utils/formulaEngine/formulaDependency.js and formulaGraph.js
