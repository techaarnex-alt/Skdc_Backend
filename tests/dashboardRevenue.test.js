const test = require('node:test');
const assert = require('node:assert/strict');
const Payment = require('../src/models/Payment');
const Patient = require('../src/models/Patient');
const Report = require('../src/models/Report');
const Invoice = require('../src/models/Invoice');
const { getDashboardStats } = require('../src/services/dashboard.service');
const { getTodayReceived } = require('../src/services/billing.service');

test('dashboard uses all payments for the IST day, independent of recent reports', async t => {
  const lab = '123456789012345678901234';
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-16T19:00:00Z') });
  t.mock.method(Patient, 'countDocuments', async () => 0);
  for (const model of [Invoice, Report]) t.mock.method(model, 'aggregate', async () => []);
  t.mock.method(Report, 'find', () => ({
    populate() { return this; }, sort() { return this; }, limit() { return this; },
    select() { return this; }, lean: async () => [{ paid: 4950 }],
  }));
  let rows = [
    { amount: 4950, kind: 'payment' },
    ...Array.from({ length: 13 }, () => ({ amount: 100, kind: 'payment' })),
    { amount: 100, kind: 'refund' },
  ];
  t.mock.method(Payment, 'find', filter => {
    assert.deepEqual(filter, {
      laboratoryId: lab,
      paidAt: {
        $gte: new Date('2026-12-16T18:30:00.000Z'),
        $lte: new Date('2026-12-17T18:29:59.999Z'),
      },
    });
    return { select: () => ({ lean: async () => rows }) };
  });
  assert.equal((await getDashboardStats(lab)).metrics.todayReceived, 6150);
  rows = [];
  assert.equal(await getTodayReceived(lab), 0);
});
