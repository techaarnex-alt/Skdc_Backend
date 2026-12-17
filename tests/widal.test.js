const test = require('node:test');
const assert = require('node:assert/strict');
const Report = require('../src/models/Report');
const { updateResultsSchema } = require('../src/validators/report.validator');
const lab = '123456789012345678901234';
const actor = { role: 'pathologist', _id: lab };
test('Widal draft, complete panel, finalisation and correction retain each dilution', async t => {
  t.mock.method(require('../src/services/audit.service'), 'logAuditEvent', async () => {});
  const service = require('../src/services/report.service');
  const report = new Report({ laboratoryId: lab, status: 'Draft', version: 1,
    bookedServices: [{ serviceId: 'w', name: 'Widal Test' }],
    items: ['B, H (BH)', 'O (TO)', 'H (TH)', 'A, H (AH)'].map(name => ({
      bookedServiceId:'w', testNameSnapshot: 'Widal Salmonella typhi ' + name, inputType: 'numeric'
    })) });
  t.mock.method(Report, 'findOne', async () => report);
  t.mock.method(report, 'save', async () => {});
  const items = report.items.map((row, i) => ({ reportItemId: String(row._id),
    widal: { cells: ['+', '-', '+', '-', '+', ''], result: i === 1 ? 'Negative' : '' } }));
  const parsed = updateResultsSchema.validate({ items });
  assert.ifError(parsed.error);
  await service.updateResults(lab, report.id, parsed.value, actor);
  const finish = () => service.finalizeReport(lab, report.id, { expectedVersion:report.version, allowPartial:true, confirmPartial:true }, actor);
  await assert.rejects(finish(), /Complete all Widal/);
  for (const item of items) item.widal.cells[5] = '-';
  await service.updateResults(lab, report.id, items, actor);
  await finish();
  assert.equal(report.finalResultIds.length, 4);
  await service.reopenReport(lab, report.id, { reason:'Test correction' }, actor);
  const restored = Report.hydrate(report.toObject());
  assert.equal(restored.items[1].widal.result, 'Negative');
  assert.deepEqual([...restored.items[0].widal.cells], items[0].widal.cells);
  items[0].widal.cells[1] = 'invalid';
  assert.ok(updateResultsSchema.validate({ items }).error);
  report.bookedServices[0].name = 'Other test';
  await assert.rejects(service.updateResults(lab, report.id, items, actor), /Invalid Widal panel/);
});
