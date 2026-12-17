const test = require('node:test');
const assert = require('node:assert/strict');
const Report = require('../src/models/Report');
const { finalizeReportSchema, reopenReportSchema } = require('../src/validators/report.validator');
const { calculateReport } = require('../src/utils/formulaGraph');
const lab = '123456789012345678901234';
const actor = { role: 'pathologist', _id: lab };
const partial = { allowPartial: true, confirmPartial: true };
const formula = parameterId => ({
  definition: { expression: 'x * 2', outputType: 'numeric', decimalPlaces: 0,
    dependencies: [{ variable: 'x', requiredUnit: 'mg/dL' }], outputUnit: 'mg/dL' },
  bindings: [{ variable: 'x', parameterId }],
});

test('mocked report lifecycle retains the full draft, revisions and approved dependency chain', async t => {
  const events = [];
  t.mock.method(require('../src/services/audit.service'), 'logAuditEvent', async e => events.push(e.action));
  const service = require('../src/services/report.service');
  await checkBooking(t, service);
  const report = new Report({ laboratoryId: lab, status: 'Draft', version: 1,
    items: ['manual','source','derived','chain'].map((name, i) => ({
      testNameSnapshot: name, parameterDefId: name, bookedServiceId: i ? 'b' : 'a',
      unitSnapshot: 'mg/dL', formulaSnapshot: i > 1 ? formula(i === 2 ? 'source' : 'derived') : undefined,
    })) });
  t.mock.method(Report, 'findOne', async query => {
    assert.equal(query.laboratoryId, lab);
    return report;
  });
  t.mock.method(report, 'save', async () => {});
  const ids = report.items.map(row => String(row._id));
  const enter = (i, value) => ({ reportItemId: ids[i], value });
  const finish = (data = {}, user = actor) => service.finalizeReport(lab, report.id,
    { expectedVersion: report.version, ...data }, user);
  const reopen = () => service.reopenReport(lab, report.id, { expectedVersion: report.version }, actor);
  await assert.rejects(finish({ ...partial, items: [{ ...enter(0, '   '), remark: 'Only remark' }] }), /at least one/);
  await assert.rejects(finish(partial, { role: 'staff' }), /authorized/);
  await assert.rejects(finish({ ...partial, expectedVersion: 999 }), /version conflict/);
  await assert.rejects(finish({ ...partial, items: [enter(0, 1), enter(0, 2)] }), /duplicate/);
  await service.updateResults(lab, report.id, { items: [enter(0, 0)] }, actor);
  assert.equal(report.items.length, 4);
  await assert.rejects(finish(), /Missing required/);
  await assert.rejects(finish({ allowPartial: true }), /Missing required/);
  report.items[1].unitSnapshot = 'cm';
  await assert.rejects(finish(partial), /Review calculations/);
  report.items[1].unitSnapshot = 'mg/dL';
  await finish(partial);
  assert.equal(report.isPartial, true);
  await assert.rejects(service.reopenReport(lab, report.id, {
    reason: 'Stale correction', expectedVersion: 1,
  }, actor), /Report changed/);
  assert.deepEqual([...report.finalResultIds], [ids[0]]);
  assert.ifError(reopenReportSchema.validate({ expectedVersion: report.version }).error);
  await assert.rejects(service.reopenReport(lab, report.id, {}, { role: 'technician' }), /authorized/);
  await reopen();
  assert.equal(report.reopenReason, '');
  assert.equal(report.items.length, 4);
  assert.equal(report.items[0].value, '0');
  assert.equal(report.finalResultIds, undefined);
  assert.equal(report.finalisationReason, undefined);
  assert.equal(report.finalizedRevisions[0].finalisationReason, undefined);
  assert.equal(report.finalizedRevisions[0].isPartial, true);
  assert.deepEqual([...report.finalizedRevisions[0].finalResultIds], [ids[0]]);
  await finish({ ...partial, items: [enter(1, '3')] });
  assert.equal(report.isPartial, false);
  assert.deepEqual([...report.finalResultIds], ids);
  assert.equal(report.items[3].value, '12');
  await reopen();
  await finish({ ...partial, items: [enter(1, '')] });
  assert.deepEqual([...report.finalResultIds], [ids[0]]);
  assert.equal(report.finalizedRevisions[1].items[3].value, '12');
  assert.equal(events.filter(action => action === 'FINALIZE').length, 3);
});

test('publication metadata cannot be supplied by the client', () => {
  const base = {};
  assert.ok(!finalizeReportSchema.validate({}).error);
  assert.ok(!finalizeReportSchema.validate({ finalisationReason: '   ' }).error);
  assert.equal(finalizeReportSchema.validate(base).value.allowPartial, false);
  for (const extra of [{ allowPartial: 'true' }, { isPartial: true }, { finalResultIds: [] }])
    assert.ok(finalizeReportSchema.validate({ ...base, ...extra }).error);
});

test('only a mapped and compatible blank across panels qualifies', () => {
  const specimenContext = { specimenId: 's', specimenType: 'blood', collectedAt: 'now', method: 'm' };
  const source = { _id: 'a', bookableTestId: 'panel', parameterDefId: 'x', specimenContext, unitSnapshot: 'mg/dL' };
  const output = { _id: 'b', formulaSnapshot: formula('x'), specimenContext };
  Object.assign(output.formulaSnapshot.bindings[0], { sourceType: 'cross-service', sourceTestId: 'panel' });
  const run = (...rows) => calculateReport({ items: [...rows, output] }).get('b');
  assert.equal(run(source).blankDependency, true);
  assert.equal(run(source, { ...source, _id: 'c' }).status, 'AMBIGUOUS_INPUT');
  assert.ok(!run().blankDependency);
  assert.ok(!run({ ...source, specimenContext: { ...specimenContext, method: 'other' } }).blankDependency);
  assert.equal(run({ ...source, value: '0' }).value, '0');
});

async function checkBooking(t, service) {
  const Invoice = require('../src/models/Invoice');
  const Patient = require('../src/models/Patient');
  const Group = require('../src/models/TestGroup');
  const query = rows => ({ sort() { return this; }, session() { return this; }, lean: async () => rows });
  t.mock.method(Patient, 'findOne', () => ({ session: async () => ({ _id: lab, name: 'Synthetic' }) }));
  for (const name of ['Test', 'Formula', 'ParameterConfiguration']) {
    t.mock.method(require('../src/models/' + name), 'find', () => query([]));
  }
  for (const model of [Report, Invoice]) {
    t.mock.method(model, 'countDocuments', () => ({ session: async () => 0 }));
    t.mock.method(model, 'create', async rows => model === Report ? rows.map(row => new Report(row)) : rows);
  }
  t.mock.method(Group, 'find', () => query([
    { _id: lab, name: 'Category A', panels: [{ id: 'panel', name: 'Profile', rate: 20,
      parameters: [{ name: 'Section', parameters: [{ id: 'p', name: 'One' }, { id: 'q', name: 'Two' }] }] }] },
    { _id: '123456789012345678901235', name: 'Category B', tests: [{ id: 'single', name: 'Other', rate: 5 }] },
  ]));
  const { report, invoice } = await service.createReport(lab, { patientId: lab,
    bookableTestIds: ['panel','single','panel'] }, actor, null, {});
  assert.deepEqual(report.items.map(row => row.testNameSnapshot), ['One','Two','Other']);
  assert.equal(report.bookedServices.length, 2);
  assert.equal(invoice.itemSnapshots.length, 2);
  assert.equal(invoice.grandTotal, 25);
}

test('a missing numerator cannot hide an invalid denominator or clinical review rule', () => {
  const { calculate } = require('../src/services/formula.service');
  const def = { expression: 'x / y', outputType: 'numeric', dependencies: [{variable:'x'}, {variable:'y'}] };
  assert.equal(calculate(def, { y:0 }).status, 'DIVISION_BY_ZERO');
  assert.equal(calculate(def, { y:'invalid' }).status, 'INVALID_INPUT');
  def.rules = [{ when:'y > 10', status:'REVIEW_REQUIRED', message:'Check input' }];
  assert.equal(calculate(def, { y:11 }).status, 'REVIEW_REQUIRED');
});
