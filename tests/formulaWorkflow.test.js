const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');
const mongoose = require('mongoose');
const Formula = require('../src/models/Formula');
const Config = require('../src/models/ParameterConfiguration');
const Group = require('../src/models/TestGroup');
const Report = require('../src/models/Report');
const { snapshotConfigurations, recalculate } = require('../src/services/parameterConfiguration.service');
const { updateResultsSchema } = require('../src/validators/report.validator');
const lab = '0123456789abcdef01234567';
const actor = { _id: lab, role: 'pathologist' };
const query = value => ({
  session() { return this; }, sort() { return this; }, lean() { return value; },
  then(resolve) { resolve(value); },
});
const bindings = ['hct', 'rbc'].map(variable => ({ variable, parameterId: variable }));
const definition = require('../src/constants/formulaDrafts').find(d => d.key === 'mcv');
function fixture() {
  return { version: 1, status: 'Draft', items: ['hct', 'rbc', 'mcv'].map((id, i) => ({
    _id: id, parameterDefId: id, bookableTestId: 'cbc', bookedServiceId: 'service',
    value: ['45', '5', ''][i], unitSnapshot: ['%', 'million/uL', 'fL'][i],
    resultConfig: { control: 'numeric' },
  })) };
}

test('create, approve, activate and assign through routes, then apply to a blank draft', async t => {
  const auth = require('../src/middlewares/auth');
  t.mock.method(auth, 'authenticate', (req, res, next) => {
    req.user = actor;
    req.laboratoryId = lab;
    next();
  });
  t.mock.method(require('../src/services/audit.service'), 'logAuditEvent', async () => {});
  t.mock.method(mongoose.connection, 'transaction', fn => fn(null));
  let formula, config;
  t.mock.method(Formula, 'create', async ([data]) => {
    formula = new Formula({ ...data, __v: 0 });
    await formula.validate();
    return [formula];
  });
  t.mock.method(Formula.prototype, 'save', async function () { this.__v++; await this.validate(); });
  t.mock.method(Formula, 'findOne', filter => {
    assert.equal(filter.laboratoryId, lab);
    return query(formula);
  });
  t.mock.method(Config, 'exists', () => query(false));
  t.mock.method(Config, 'findOne', () => query(config));
  t.mock.method(Config, 'find', () => query(config?.approved ? [config] : []));
  t.mock.method(Config, 'updateOne', async () => ({}));
  t.mock.method(Config.prototype, 'save', async function () {
    this.__v = (this.__v ?? -1) + 1;
    await this.validate();
    config = this;
  });
  t.mock.method(Group, 'find', () => query([{ tests: [{ id: 'cbc',
    parameters: fixture().items.map(row => ({ id: row._id, unit: row.unitSnapshot })) }] }]));
  const app = express();
  app.use(express.json());
  app.use('/formulas', require('../src/routes/formula.routes'));
  app.use('/:testId/:paramId', require('../src/routes/parameterConfiguration.routes'));
  const api = request(app);
  const examples = await api.get('/formulas/examples').expect(200);
  assert.equal(examples.body.data.length, 9);
  const { calculate } = require('../src/services/formula.service');
  for (const item of examples.body.data) {
    const result = calculate(item.definition, item.sample.values);
    assert.equal(result.status, 'CALCULATED');
    assert.equal(Number(result.value), item.sample.expected);
  }
  const cbc = examples.body.data.filter(item => ['mcv', 'mch', 'mchc'].includes(item.key));
  assert.deepEqual(cbc.map(item => calculate(item.definition, { hb: 15, hct: 45, rbc: 5 }).value),
    ['90.0', '30.0', '33.3']);
  const example = examples.body.data.find(d => d.key === 'mcv');
  await api.post('/formulas').send({ key: example.key, definition: example.definition }).expect(200);
  assert.equal(formula.activeVersion, null);
  const path = '/formulas/' + formula._id;
  await api.post(path + '/approve').send({ expectedRevision: 0, version: 1 }).expect(200);
  await api.post(path + '/activate').send({ expectedRevision: 1, version: 1 }).expect(200);
  await api.patch('/cbc/mcv/configuration-draft').send({ expectedRevision: -1,
    result: { control: 'calculated' }, formula: { formulaId: String(formula._id), version: 1, bindings } }).expect(200);
  await api.post('/cbc/mcv/approve-config').send({ expectedRevision: 0 }).expect(200);
  t.mock.method(Formula, 'find', () => query([formula.toObject()]));
  const report = fixture();
  const manual = { ...report.items[2], value: '88' };
  assert.equal(await snapshotConfigurations(lab, [...report.items, manual], null, { formulasOnly: true }), 1);
  assert.equal(manual.value, '88');
  recalculate(report);
  assert.equal(report.items[2].value, '90.0');
  await api.patch(path).send({ definition: { ...example.definition, decimalPlaces: 3 }, expectedRevision: 2 }).expect(200);
  assert.equal(formula.versions.length, 2);
  assert.equal(report.items[2].formulaSnapshot.version, 1);
  assert.equal(report.items[2].formulaSnapshot.definition.decimalPlaces, 1);
});

test('override, changed inputs, restoration, permission checks and historical protection', async t => {
  const service = require('../src/services/report.service');
  const report = fixture();
  const output = report.items[2];
  output.formulaSnapshot = { definition, bindings, version: 1, formulaId: lab };
  t.mock.method(Report, 'findOne', async () => report);
  const preview = (input, user = actor) => service.previewResults(lab, lab,
    [{ reportItemId: 'mcv', ...input }], user, 1);
  const override = { value: '91', reason: 'Verified manually' };
  assert.ok(updateResultsSchema.validate({ items: [{ reportItemId: lab, override: { value: '91' } }] }).error);
  const restore = { restore: true, reason: 'Verified inputs' };
  assert.ifError(updateResultsSchema.validate({ items: [{ reportItemId: lab, override: restore }] }).error);
  await assert.rejects(preview({ override }, { role: 'technician' }), /authorized/);
  await assert.rejects(preview({ value: '900' }), /server/);
  await preview({ override });
  assert.equal(output.value, '91');
  assert.equal(output.calculationOverrideHistory[0].originalCalculatedValue, '90.0');
  assert.ok(output.calculation.calculatedAt instanceof Date);
  report.items[1].value = '6';
  await preview({});
  assert.equal(output.calculation.status, 'REVIEW_REQUIRED');
  await assert.rejects(preview({ override: restore }, { role: 'technician' }), /authorized/);
  await preview({ override: restore });
  assert.equal(output.value, '75.0');
  assert.equal(output.calculationOverrideHistory[1].action, 'RESTORE');
  assert.equal(output.calculationOverride, null);
  report.items[1].value = '';
  await assert.rejects(preview({ override }), /Resolve the calculation inputs/);
  // The rejected preview is discarded without saving.
  output.calculationOverride = null;
  report.items[1].value = '6';
  recalculate(report);
  report.status = 'Final';
  await assert.rejects(preview({ override }), /finalized/);
  assert.equal(output.value, '75.0');
});

test('managed assignments refuse a similarly named parameter with a different ID', () => {
  const report = fixture();
  report.items[1].testNameSnapshot = 'RBC';
  report.items[1].parameterDefId = 'different';
  report.items[2].formulaSnapshot = { formulaId: lab, version: 1, definition, bindings };
  recalculate(report);
  assert.equal(report.items[2].value, '');
});
