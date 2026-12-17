/* Read-only verification. No report or patient queries. */
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const env = require('../src/config/env');
require('../src/config/db');
const Formula = require('../src/models/Formula');
const { review } = require('../src/services/bulkFormula.service');
const { calculate } = require('../src/services/formula.service');

const values = {
  hb: 15, hct: 45, rbc: 5, tlc: 8000, neutrophilPercentage: 60, lymphocytePercentage: 30,
  monocytePercentage: 5, eosinophilPercentage: 4, basophilPercentage: 1, anc: 4800, alc: 2400,
  plt: 200, mpv: 10, plcr: 25, patientPT: 15, meanNormalPT: 10, isi: 1,
  totalProtein: 7.5, serumAlbumin: 4.5, globulin: 3, totalBilirubin: 1.2, directBilirubin: 0.2,
  ast: 30, alt: 20, serumUrea: 30, serumCreatinine: 1, bun: 14.01, egfr: 61, age: 18,
  k: 1, alpha: -0.3, sexFactor: 1, totalCholesterol: 200, hdl: 50, triglycerides: 150,
  ldl: 120, tibc: 300, serumIron: 90, urineAlbumin: 30, urineCreatinine: 100,
  totalUrineVolume: 1500, hba1c: 6,
};
const expected = {
  mchc: 33.3, mcv: 90, mch: 30, anc: 4800, alc: 2400, amc: 400, aec: 320, abc: 80,
  nlr: 2, pct: 0.2, plcc: 50, inr: 1.5, globulin: 3, 'ag-ratio': 1.5, 'ast-alt': 1.5,
  'indirect-bilirubin': 1, bun: 14.01, 'bun-creatinine': 14.01, 'urea-creatinine': 30,
  egfr: 127, 'egfr-category': 'G2', eag: 125.5, ldl: 120, vldl: 30, 'non-hdl': 150,
  'ldl-hdl': 2.4, 'tc-hdl': 4, 'tg-hdl': 3, uibc: 210, 'transferrin-saturation': 30,
  uacr: 30, 'urine-albumin-24h': 45,
};

async function run() {
  const browser = await import('../../Skdc_Frontend/src/utils/formulaEngine/formulaCalculation.js');
  await mongoose.connect(env.MONGODB_URI, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000 });
  const plan = await review(env.LABORATORY_ID);
  assert.equal(plan.code, 'SKDC');
  const formulas = await Formula.find({ laboratoryId: plan.laboratoryId }).lean();
  const browserGraph = await import('../../Skdc_Frontend/src/utils/formulaEngine/formulaGraph.js');
  const { calculateReport } = require('../src/utils/formulaGraph');
  const { recalculate } = require('../src/services/parameterConfiguration.service');
  const Report = require('../src/models/Report');
  console.log(plan.code, plan.total, 'formulas,', plan.active, 'active');
  const groups = await require('../src/models/TestGroup').find({ laboratoryId: plan.laboratoryId }).select('tests panels').lean();
  const masters = await require('../src/models/Test').find({ laboratoryId: plan.laboratoryId }).select('name unit').lean();
  const { parameterId, resultParameters } = require('../src/services/catalogueParameters.service');
  const catalogue = groups.flatMap(group => [...group.tests, ...group.panels]).concat(masters);
  if (process.argv.includes('--catalogue')) {
    const names = new Set();
    for (const service of catalogue) {
      for (const p of [service, ...resultParameters(service.parameters)]) {
        if (/ldl|hdl|cholest|neutro.*lymph|nlr|plateletcrit|p-lcc|pct|egfr|filtration|creatinine ratio|albumin.*24/i.test(p.name)) {
          names.add(p.name + ' [' + (p.unit || '') + ']');
        }
      }
    }
    console.log([...names]);
  }
  const passed = new Set();
  const mapped = new Set();
  let verified = 0;
  for (const key of Object.keys(expected)) {
    const formula = formulas.find(f => f.key === key);
    const rows = plan.rows.filter(row => row.key === key);
    let status = 'pass';
    try {
      assert.equal(String(formula.laboratoryId), String(plan.laboratoryId));
      const d = formula.versions.find(v => v.number === rows[0].version).definition;
      const result = calculate(d, values);
      assert.equal(result.status, 'CALCULATED');
      assert.equal(result.value, typeof expected[key] === 'string' ? expected[key] : expected[key].toFixed(d.decimalPlaces));
      assert.deepEqual(browser.calculate(d, values), result);
      for (const mapping of rows.filter(row => ['ready','chooseSource','already'].includes(row.status))) {
        const specimenContext = { specimenId: 'sample', specimenType: 'synthetic', method: 'fixture', collectedAt: 'fixture' };
        const items = mapping.formula.bindings.filter(b => b.constant == null).map(binding => {
          const testId = binding.sourceTestId || binding.masterTestId || mapping.testId;
          const service = catalogue.find(s => parameterId(s) === testId);
          const param = binding.parameterId && binding.parameterId !== 'primary'
            ? resultParameters(service?.parameters).find(p => parameterId(p) === binding.parameterId) : service;
          assert.ok(param, 'Missing catalogue input ' + binding.variable + ' for ' + mapping.test);
          const unit = param.unit || masters.find(m => parameterId(m) === String(param.testId))?.unit || binding.sourceUnit || '';
          return {
          testId: binding.masterTestId,
          _id: String(new mongoose.Types.ObjectId()), testNameSnapshot: binding.variable, specimenContext,
          bookableTestId: binding.sourceTestId || mapping.testId, bookedServiceId: binding.sourceTestId || 'booked',
          parameterDefId: binding.parameterId, value: String(values[binding.variable]),
          unitSnapshot: unit,
        };
        });
        const output = { _id: String(new mongoose.Types.ObjectId()), testNameSnapshot: mapping.target, specimenContext,
          bookableTestId: mapping.testId, bookedServiceId: 'booked', parameterDefId: mapping.paramId,
          unitSnapshot: mapping.unit, formulaSnapshot: { ...mapping.formula, definition: d } };
        items.push(output);
        const evaluated = calculateReport({ items }).get(output._id);
        assert.equal(evaluated.status, 'CALCULATED', mapping.test + ' ' + evaluated.message);
        assert.deepEqual(browserGraph.calculateReport({ items }).get(output._id), evaluated);
        const report = new Report({ items });
        recalculate(report);
        const restored = Report.hydrate(report.toObject());
        assert.equal(restored.items.at(-1).value, evaluated.value);
        assert.equal(restored.items.at(-1).formulaSnapshot.version, mapping.version);
        restored.items[0].value = '';
        recalculate(restored);
        assert.equal(restored.items.at(-1).value, '');
        if (mapping.status === 'already') verified++;
      }
      for (const dep of d.dependencies) {
        for (const bad of ['', 'invalid']) {
          const inputs = { ...values, [dep.variable]: bad };
          assert.equal(calculate(d, inputs).value, '');
          assert.equal(browser.calculate(d, inputs).value, '');
        }
      }
      passed.add(key);
      if (rows.some(row => row.status === 'already')) mapped.add(key);
    } catch (error) { status = error.message; process.exitCode = 1; }
    console.log(key, status, rows.map(row => row.status).join(','));
  }
  console.log(passed.size, 'arithmetic and parity checks passed,', mapped.size, 'approved formulas tested across', verified, 'targets');
}
run().catch(error => { console.error(error.name, error.code); process.exitCode = 1; }).finally(() => mongoose.disconnect());
