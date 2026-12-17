const test = require('node:test');
const assert = require('node:assert/strict');
const Report = require('../src/models/Report');
const definitions = require('../src/constants/formulaDrafts');

test('draft save and reload persist the server snapshot and recalculate chained inputs without extra report rows', async t => {
  t.mock.method(require('../src/services/audit.service'), 'logAuditEvent', async () => {});
  const service = require('../src/services/report.service');
  const lab = '0123456789abcdef01234567';
  const actor = { role: 'technician', _id: lab };
  const items = ['protein', 'albumin', 'globulin', 'ag-ratio'].map((id, i) => {
    const definition = definitions.find(d => d.key === id);
    return { testNameSnapshot: id, bookedServiceId: 'lft', parameterDefId: id, unitSnapshot: i === 3 ? '' : 'g/dL',
      formulaSnapshot: definition && { formulaId: lab, version: 2, definition,
        bindings: definition.dependencies.map(({ variable }) => ({ variable, parameterId: variable })) } };
  });
  let saved = new Report({ laboratoryId: lab, items, version: 1, status: 'Draft' }).toObject();
  t.mock.method(Report, 'findOne', async () => Report.hydrate(saved));
  t.mock.method(Report.prototype, 'save', async function () { saved = this.toObject(); });
  const update = async values => service.updateResults(lab, saved._id, {
    expectedVersion: saved.version, items: values.map((value, i) => ({ reportItemId: String(saved.items[i]._id), value })),
  }, actor);
  await update(['7.5','4.5']);
  assert.equal(saved.items.length, 4);
  assert.equal(saved.items[3].resultDisplay, '1.50');
  assert.equal(saved.items[3].formulaSnapshot.version, 2);
  await update(['9']);
  assert.equal(saved.items[3].value, '1.00');
  await update(['']);
  assert.equal(saved.items[2].resultDisplay, '');
  assert.equal(saved.items[3].value, '');
  assert.equal(saved.items[1].value, '4.5');
});
