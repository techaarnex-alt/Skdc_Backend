# SKDC formula verification

The read-only review found 32 local formulas in the formulas collection for SKDC (6afea89e3c0b9ae4477e9de8). All had a null activeVersion when checked. The report lists 49 proposed mappings across 19 distinct formula keys. No assignments or approvals were written during verification.

Open Test Catalogue → Formula Management → Apply All Formulas. Review methods, validation rules, precision, input sources and units. Deselect unverified mappings. Use Approve and apply selected to authorize the remaining versions and assignments together. Retry Pending Assignments reloads the current state. Previously approved matching assignments are preserved. Cross-service calculations require matching specimen details and inputs on the same report or verified calculation inputs. No additional tests are booked.

The authenticated GET /api/v1/formulas/mapping-plan?summary=1 returns the review. POST /api/v1/formulas/mapping-plan accepts confirmed and the selected review tokens. The server checks the current plan and uses one transaction per formula. A failed validation rolls back before the server retries the eligible subset. Draft versions receive the signed-in reviewer's ID and time only on explicit approval.

## Results by target

Pass means synthetic arithmetic and rejection of empty and nonnumeric inputs matched in the browser and backend engines. Proposed mappings also passed synthetic graph comparison, Mongoose report serialization and hydration, and clearing an input. This is an in-memory test. Live patient saves, browser rendering, PDF, print and reprint were not exercised. Skipped targets have no approved bindings. Repeated formula keys correspond to different catalogue entries, including standalone tests and embedded parameters.

| Formula key | Test and target | Mapped inputs or requirements | Active version | Assignment status | Synthetic test |
|---|---|---|---|---|---|
| mchc | Mean Cell Haemoglobin CON, MCHC / MCHC | hb = Complete Blood Count (CBC) / Haemoglobin (g/dL → g/dL); hct = Complete Blood Count (CBC) / Hematocrit(HCT) (% → %) | None | Awaiting review | Pass |
| mchc | RBC Indices / MCHC | hb = Complete Blood Count (CBC) / Haemoglobin (g/dL → g/dL); hct = Complete Blood Count (CBC) / Hematocrit(HCT) (% → %) | None | Awaiting review | Pass |
| mchc | Complete Blood Count (CBC) / MCHC | hb = Haemoglobin (g/dL → g/dL); hct = Hematocrit(HCT) (% → %) | None | Awaiting review | Pass |
| mchc | MCHC / MCHC | hb = Complete Blood Count (CBC) / Haemoglobin (g/dL → g/dL); hct = Complete Blood Count (CBC) / Hematocrit(HCT) (% → %) | None | Awaiting review | Pass |
| mcv | Mean Corpuscular Volume, MCV / MCV | hct = Complete Blood Count (CBC) / Hematocrit(HCT) (% → %); rbc = Complete Blood Count (CBC) / RBC Count (million/µL → million/uL) | None | Awaiting review | Pass |
| mcv | RBC Indices / MCV | hct = Complete Blood Count (CBC) / Hematocrit(HCT) (% → %); rbc = Complete Blood Count (CBC) / RBC Count (million/µL → million/uL) | None | Awaiting review | Pass |
| mcv | Complete Blood Count (CBC) / MCV | hct = Hematocrit(HCT) (% → %); rbc = RBC Count (million/µL → million/uL) | None | Awaiting review | Pass |
| mcv | MCV / MCV | hct = Complete Blood Count (CBC) / Hematocrit(HCT) (% → %); rbc = Complete Blood Count (CBC) / RBC Count (million/µL → million/uL) | None | Awaiting review | Pass |
| mch | Mean Cell Haemoglobin, MCH / MCH | hb = Complete Blood Count (CBC) / Haemoglobin (g/dL → g/dL); rbc = Complete Blood Count (CBC) / RBC Count (million/µL → million/uL) | None | Awaiting review | Pass |
| mch | RBC Indices / MCH | hb = Complete Blood Count (CBC) / Haemoglobin (g/dL → g/dL); rbc = Complete Blood Count (CBC) / RBC Count (million/µL → million/uL) | None | Awaiting review | Pass |
| mch | Complete Blood Count (CBC) / MCH | hb = Haemoglobin (g/dL → g/dL); rbc = RBC Count (million/µL → million/uL) | None | Awaiting review | Pass |
| mch | MCH / MCH | hb = Complete Blood Count (CBC) / Haemoglobin (g/dL → g/dL); rbc = Complete Blood Count (CBC) / RBC Count (million/µL → million/uL) | None | Awaiting review | Pass |
| anc | Differential Leukocyte Count (Absolute count) / Absolute Neutrophil Count | tlc = Complete Blood Count (CBC) / Total Leucocyte Count (TLC) (cells/cumm → cells/uL); neutrophilPercentage = Complete Blood Count (CBC) / Neutrophils (% → %) | None | Awaiting review | Pass |
| anc | Absolute Neutrophil Count / Absolute Neutrophil Count | tlc = Complete Blood Count (CBC) / Total Leucocyte Count (TLC) (cells/cumm → cells/uL); neutrophilPercentage = Complete Blood Count (CBC) / Neutrophils (% → %) | None | Awaiting review | Pass |
| alc | Differential Leukocyte Count (Absolute count) / Absolute Lymphocyte Count | tlc = Complete Blood Count (CBC) / Total Leucocyte Count (TLC) (cells/cumm → cells/uL); lymphocytePercentage = Complete Blood Count (CBC) / Lymphocytes (% → %) | None | Awaiting review | Pass |
| alc | Absolute Lymphocyte Count / Absolute Lymphocyte Count | tlc = Complete Blood Count (CBC) / Total Leucocyte Count (TLC) (cells/cumm → cells/uL); lymphocytePercentage = Complete Blood Count (CBC) / Lymphocytes (% → %) | None | Awaiting review | Pass |
| amc | Differential Leukocyte Count (Absolute count) / Absolute Monocyte Count | tlc = Complete Blood Count (CBC) / Total Leucocyte Count (TLC) (cells/cumm → cells/uL); monocytePercentage = Complete Blood Count (CBC) / Monocytes (% → %) | None | Awaiting review | Pass |
| amc | Absolute Monocyte Count / Absolute Monocyte Count | tlc = Complete Blood Count (CBC) / Total Leucocyte Count (TLC) (cells/cumm → cells/uL); monocytePercentage = Complete Blood Count (CBC) / Monocytes (% → %) | None | Awaiting review | Pass |
| aec | Differential Leukocyte Count (Absolute count) / Absolute Eosinophil Count | tlc = Complete Blood Count (CBC) / Total Leucocyte Count (TLC) (cells/cumm → cells/uL); eosinophilPercentage = Complete Blood Count (CBC) / Eosinophils (% → %) | None | Awaiting review | Pass |
| aec | Absolute Eosinophil Count / Absolute Eosinophil Count (AEC) | tlc = Complete Blood Count (CBC) / Total Leucocyte Count (TLC) (cells/cumm → cells/uL); eosinophilPercentage = Complete Blood Count (CBC) / Eosinophils (% → %) | None | Awaiting review | Pass |
| aec | Absolute Eosinophil Count / Absolute Eosinophil Count | tlc = Complete Blood Count (CBC) / Total Leucocyte Count (TLC) (cells/cumm → cells/uL); eosinophilPercentage = Complete Blood Count (CBC) / Eosinophils (% → %) | None | Awaiting review | Pass |
| aec | Absolute Eosinophil Count (AEC) / Absolute Eosinophil Count (AEC) | tlc = Complete Blood Count (CBC) / Total Leucocyte Count (TLC) (cells/cumm → cells/uL); eosinophilPercentage = Complete Blood Count (CBC) / Eosinophils (% → %) | None | Awaiting review | Pass |
| abc | Differential Leukocyte Count (Absolute count) / Absolute Basophil Count | tlc = Complete Blood Count (CBC) / Total Leucocyte Count (TLC) (cells/cumm → cells/uL); basophilPercentage = Complete Blood Count (CBC) / Basophils (% → %) | None | Awaiting review | Pass |
| abc | Absolute Basophil Count / Absolute Basophil Count | tlc = Complete Blood Count (CBC) / Total Leucocyte Count (TLC) (cells/cumm → cells/uL); basophilPercentage = Complete Blood Count (CBC) / Basophils (% → %) | None | Awaiting review | Pass |
| nlr | Neutrophil Lymphocyte Ratio | Required: anc, alc | None | No matching calculated output in this laboratory catalogue. | Pass |
| pct | Plateletcrit (PCT) | Required: plt, mpv | None | No matching calculated output in this laboratory catalogue. | Pass |
| plcc | Complete Blood Count (CBC) / P-LCC  | Required: plt, plcr | None | Incompatible unit for formula output: actual thou/mm³, expected %. | Pass |
| inr | Prothrombin time, PT/INR / INR | Required: patientPT, meanNormalPT, isi | None | Approved MNPT and ISI method constants are required. | Pass |
| inr | Coagulation Profile / INR | Required: patientPT, meanNormalPT, isi | None | Approved MNPT and ISI method constants are required. | Pass |
| inr | INR / INR | Required: patientPT, meanNormalPT, isi | None | Approved MNPT and ISI method constants are required. | Pass |
| globulin | Globulin / Globulin | totalProtein = Liver Function Test (LFT) / Serum Protein (g/dL → g/dL); serumAlbumin = Liver Function Test (LFT) / Serum Albumin (g/dL → g/dL) | None | Awaiting review | Pass |
| globulin | Liver Function Test (LFT) / Globulin | totalProtein = Serum Protein (g/dL → g/dL); serumAlbumin = Serum Albumin (g/dL → g/dL) | None | Awaiting review | Pass |
| globulin | Globulin / Globulin | totalProtein = Liver Function Test (LFT) / Serum Protein (g/dL → g/dL); serumAlbumin = Liver Function Test (LFT) / Serum Albumin (g/dL → g/dL) | None | Awaiting review | Pass |
| ag-ratio | A/G Ratio / A/G Ratio | serumAlbumin = Liver Function Test (LFT) / Serum Albumin (g/dL → g/dL); globulin = Liver Function Test (LFT) / Globulin (g/dL → g/dL) | None | Awaiting review | Pass |
| ag-ratio | Liver Function Test (LFT) / A/G Ratio | serumAlbumin = Serum Albumin (g/dL → g/dL); globulin = Globulin (g/dL → g/dL) | None | Awaiting review | Pass |
| ag-ratio | A/G Ratio / A/G Ratio | serumAlbumin = Liver Function Test (LFT) / Serum Albumin (g/dL → g/dL); globulin = Liver Function Test (LFT) / Globulin (g/dL → g/dL) | None | Awaiting review | Pass |
| ast-alt | SGOT/SGPT / AST:ALT Ratio | ast = Liver Function Test (LFT) / AST (SGOT) (U/L → U/L); alt = Liver Function Test (LFT) / ALT (SGPT) (U/L → U/L) | None | Awaiting review | Pass |
| ast-alt | AST:ALT Ratio / AST:ALT Ratio | ast = Liver Function Test (LFT) / AST (SGOT) (U/L → U/L); alt = Liver Function Test (LFT) / ALT (SGPT) (U/L → U/L) | None | Awaiting review | Pass |
| indirect-bilirubin | Serum Bilirubin (Indirect) / Indirect Bilirubin | totalBilirubin = Liver Function Test (LFT) / Total Bilirubin (mg/dL → mg/dL); directBilirubin = Liver Function Test (LFT) / Direct Bilirubin (mg/dL → mg/dL) | None | Awaiting review | Pass |
| indirect-bilirubin | Liver Function Test (LFT) / Indirect Bilirubin | totalBilirubin = Total Bilirubin (mg/dL → mg/dL); directBilirubin = Direct Bilirubin (mg/dL → mg/dL) | None | Awaiting review | Pass |
| indirect-bilirubin | Indirect Bilirubin / Indirect Bilirubin | totalBilirubin = Liver Function Test (LFT) / Total Bilirubin (mg/dL → mg/dL); directBilirubin = Liver Function Test (LFT) / Direct Bilirubin (mg/dL → mg/dL) | None | Awaiting review | Pass |
| bun | BUN / Blood Urea Nitrogen (BUN) | Required: serumUrea | None | serumUrea: multiple source panels (Renal Function Test (RFT), Kidney Function Test). | Pass |
| bun | Renal Function Test (RFT) / Blood Urea Nitrogen (BUN) | serumUrea = Blood Urea (mg/dL → mg/dL) | None | Awaiting review | Pass |
| bun | Kidney Function Test / Blood Urea Nitrogen (BUN) | Required: serumUrea | None | Existing manual setting, formula assignment or pending edit. | Pass |
| bun | Blood Urea Nitrogen (BUN) / Blood Urea Nitrogen (BUN) | Required: serumUrea | None | serumUrea: multiple source panels (Renal Function Test (RFT), Kidney Function Test). | Pass |
| bun-creatinine | BUN / Creatinine Ratio / BUN/Creatinine Ratio | Required: bun, serumCreatinine | None | bun: multiple source panels (Renal Function Test (RFT), Kidney Function Test). | Pass |
| bun-creatinine | BUN/Creatinine Ratio / BUN/Creatinine Ratio | Required: bun, serumCreatinine | None | bun: multiple source panels (Renal Function Test (RFT), Kidney Function Test). | Pass |
| urea-creatinine | Urea / Creatinine Ratio / Urea / Creatinine Ratio | Required: serumUrea, serumCreatinine | None | serumUrea: multiple source panels (Renal Function Test (RFT), Kidney Function Test). | Pass |
| egfr | eGFR CKD-EPI 2021 | Required: serumCreatinine, age, k, alpha, sexFactor | None | Requires verified collection-demographics. | Pass |
| egfr-category | eGFR Category / eGFR Category | Required: egfr | None | egfr: no unique source in this investigation or approved context. | Pass |
| eag | HbA1c (Glycosylated Hemoglobin) / Average Glucose | hba1c = HbA1c (% → %) | None | Awaiting review | Pass |
| eag | Diabetes Profile / Average Glucose | hba1c = HbA1c (% → %) | None | Awaiting review | Pass |
| ldl | Calculated LDL Cholesterol | Required: totalCholesterol, hdl, triglycerides | None | No matching calculated output in this laboratory catalogue. | Pass |
| vldl | VLDL Cholesterol / VLDL Cholesterol | triglycerides = Lipid Profile / Triglycerides (mg/dL → mg/dL) | None | Awaiting review | Pass |
| vldl | Lipid Profile / VLDL Cholesterol | triglycerides = Triglycerides (mg/dL → mg/dL) | None | Awaiting review | Pass |
| vldl | VLDL Cholesterol / VLDL Cholesterol | triglycerides = Lipid Profile / Triglycerides (mg/dL → mg/dL) | None | Awaiting review | Pass |
| non-hdl | Non-HDL cholesterol / Non-HDL Cholesterol | totalCholesterol = Lipid Profile / Total Cholesterol (mg/dL → mg/dL); hdl = Lipid Profile / HDL Cholesterol (mg/dL → mg/dL) | None | Awaiting review | Pass |
| non-hdl | Lipid Profile / Non-HDL Cholesterol | totalCholesterol = Total Cholesterol (mg/dL → mg/dL); hdl = HDL Cholesterol (mg/dL → mg/dL) | None | Awaiting review | Pass |
| non-hdl | Non-HDL Cholesterol / Non-HDL Cholesterol | totalCholesterol = Lipid Profile / Total Cholesterol (mg/dL → mg/dL); hdl = Lipid Profile / HDL Cholesterol (mg/dL → mg/dL) | None | Awaiting review | Pass |
| ldl-hdl | LDL / HDL / LDL / HDL | Required: ldl, hdl | None | ldl: no unique source in this investigation or approved context. | Pass |
| tc-hdl | Total Cholesterol/HDL Ratio | Required: totalCholesterol, hdl | None | No matching calculated output in this laboratory catalogue. | Pass |
| tg-hdl | TG / HDL / TG / HDL | triglycerides = Lipid Profile / Triglycerides (mg/dL → mg/dL); hdl = Lipid Profile / HDL Cholesterol (mg/dL → mg/dL) | None | Awaiting review | Pass |
| uibc | UIBC / UIBC | tibc = Iron Profile / Total Iron Binding Capacity (µg/dL → ug/dL); serumIron = Iron Profile / Iron (µg/dL → ug/dL) | None | Awaiting review | Pass |
| transferrin-saturation | Transferrin Saturation / Transferrin Saturation | serumIron = Iron Profile / Iron (µg/dL → ug/dL); tibc = Iron Profile / Total Iron Binding Capacity (µg/dL → ug/dL) | None | Awaiting review | Pass |
| transferrin-saturation | Iron Profile / Transferrin Saturation | serumIron = Iron (µg/dL → ug/dL); tibc = Total Iron Binding Capacity (µg/dL → ug/dL) | None | Awaiting review | Pass |
| transferrin-saturation | Transferrin Saturation / Transferrin Saturation | serumIron = Iron Profile / Iron (µg/dL → ug/dL); tibc = Iron Profile / Total Iron Binding Capacity (µg/dL → ug/dL) | None | Awaiting review | Pass |
| uacr | Urinary Albumin Creatinine Ratio | Required: urineAlbumin, urineCreatinine | None | Requires verified urine-specimen. | Pass |
| urine-albumin-24h | 24-hour Urinary Albumin | Required: urineAlbumin, totalUrineVolume | None | Requires verified urine-specimen. | Pass |

## Reproduce

- In Skdc_Backend run `node scripts/checkFormulaAssignments.js` for read-only MongoDB verification and `node --test tests/formula*.test.js` for isolated tests.
- In Skdc_Frontend run `node scripts/syncFormulaEngine.mjs --check`, `node --test tests/*.test.js` and `npm run build -- --configLoader runner`.
