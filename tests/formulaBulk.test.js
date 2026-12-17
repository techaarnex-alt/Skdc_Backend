const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { reviewMappings } = require('../src/services/formulaMappingPlan');
const Formula = require('../src/models/Formula');
const Config = require('../src/models/ParameterConfiguration');
const Test = require('../src/models/Test');
const Group = require('../src/models/TestGroup');
const Laboratory = require('../src/models/Laboratory');
const lab = '0123456789abcdef01234567';
const definition = require('../src/constants/formulaDrafts').find(d => d.key === 'mcv');
const group = { laboratoryId: lab, tests: [{ id: 'cbc', name: 'CBC', parameters: [
  { id: 'h', name: 'HCT', unit: '%' }, { id: 'r', name: 'RBC', unit: 'million/uL' },
  { id: 'm', name: 'MCV', unit: 'fL' },
] }] };

test('bulk review separates lab ownership, ambiguity, units and protected targets', () => {
  const f = { _id: 'f', laboratoryId: lab, key: 'mcv', versions: [{ number: 1, definition }] };
  const review = (g, formula = f) => reviewMappings([g], [], [], [formula], lab)[0]?.status;
  assert.equal(review(group, { ...f, laboratoryId: 'different' }), 'labMismatch');
  assert.equal(review(group), 'ready');
  const g = structuredClone(group);
  const parameters = g.tests[0].parameters;
  parameters.push({ ...parameters[1], id: 'duplicate' });
  assert.equal(review(g), 'ambiguous');
  parameters.pop();
  parameters[1].unit = '%';
  assert.equal(review(g), 'unitMismatch');
  parameters[2].measured = true;
  assert.equal(review(g), 'validation');
  parameters[2] = { id: 'p', name: 'Procalcitonin', shortName: 'PCT', unit: '%' };
  assert.equal(review(g, { ...f, key: 'pct' }), 'validation');
});

test('bulk activation uses the reviewer, preserves versions, refreshes disabled snapshots and prevents duplicates', async t => {
  const audit = require('../src/services/audit.service');
  t.mock.method(audit, 'logAuditEvent', async () => {});
  const { apply, review } = require('../src/services/bulkFormula.service');
  const actor = { _id: lab, role: 'pathologist' };
  const formula = new Formula({ laboratoryId: lab, key: 'mcv', versions: [{ number: 1, definition }], __v: 0 });
  let stored;
  const query = value => ({
    session() { return this; }, sort() { return this; }, select() { return this; },
    lean() { return value; }, then(resolve) { resolve(value); },
  });
  t.mock.method(mongoose.connection, 'transaction', fn => fn(null));
  t.mock.method(Laboratory, 'findById', () => query({ code: 'SKDC' }));
  t.mock.method(Group, 'find', () => query([group]));
  t.mock.method(Test, 'find', () => query([]));
  t.mock.method(Formula, 'find', () => query([formula.toObject()]));
  t.mock.method(Formula, 'findOne', () => query(formula));
  t.mock.method(Formula.prototype, 'save', async function () { await this.validate(); this.__v++; });
  t.mock.method(Config, 'exists', () => query(false));
  t.mock.method(Config, 'find', () => query(stored ? [stored.toObject()] : []));
  t.mock.method(Config, 'findOne', () => query(stored));
  t.mock.method(Config, 'updateOne', async () => ({}));
  t.mock.method(Config.prototype, 'save', async function () { await this.validate(); stored = this; });
  const plan = await review(lab);
  assert.equal(plan.active, 0);
  const request = { laboratoryId: lab, user: actor, body: { confirmed: true, tokens: [plan.rows[0].token] } };
  await assert.rejects(apply({ ...request, body: { tokens: ['invalid'] } }), /changed/);
  const result = await apply(request);
  assert.equal(result.assigned.length, 1);
  assert.equal(formula.activeVersion, 1);
  assert.equal(String(formula.versions[0].approvedBy), actor._id);
  assert.equal(stored.approved.formula.bindings[1].parameterId, 'r');
  assert.equal((await review(lab)).rows[0].status, 'already');
  await assert.rejects(apply(request), /changed/);
  assert.equal(stored.approvalHistory.length, 1);
  assert.equal(formula.versions.length, 1);
  const row = { bookableTestId: 'cbc', parameterDefId: 'm', value: '',
    formulaSnapshot: { formulaId: 'missing', version: 1, disabled: true } };
  const { snapshotConfigurations } = require('../src/services/parameterConfiguration.service');
  assert.equal(await snapshotConfigurations(lab, [row], null, { formulasOnly: true }), 1);
  assert.equal(row.formulaSnapshot.disabled, false);
  assert.equal(await snapshotConfigurations(lab, [row], null, { formulasOnly: true }), 0);

  const second = { ...group.tests[0], id: 'cbc2', parameters: group.tests[0].parameters.slice(0, 2) };
  const standalone = { id: 'standalone', name: 'MCV', unit: 'fL' };
  Group.find.mock.mockImplementation(() => query([{ ...group, tests: [...group.tests, second, standalone] }]));
  const updated = await review(lab);
  const choices = updated.rows.filter(row => row.status === 'chooseSource');
  assert.equal(choices.length, 2);
  const choose = tokens => apply({ laboratoryId: lab, user: actor, body: { confirmed: true, tokens } });
  await assert.rejects(choose(choices.map(row => row.token)), /exactly one/);
  const chosen = choices[1];
  const outcome = await choose([chosen.token]);
  assert.equal(outcome.assigned.length, 1, JSON.stringify(outcome.failures));
  assert.equal(stored.approved.formula.bindings[0].sourceTestId, chosen.sourcePanelId);
});

test('manual draft review also identifies incompatible P-LCC output units', () => {
  const panel = { laboratoryId: lab, tests: [{ id: 'cbc', name: 'CBC',
    parameters: [{ id: 'p', name: 'P-LCC ', unit: '%' }] }] };
  const draft = { laboratoryId: lab, testId: 'cbc', parameterId: 'p', draft: { formula: null } };
  const f = { _id: 'f', laboratoryId: lab, key: 'plcc', versions: [{ number: 1,
    definition: { ...definition, name: 'P-LCC', outputUnit: 'thou/mm3' } }] };
  const [row] = reviewMappings([panel], [], [draft], [f], lab);
  assert.equal(row.status, 'unitMismatch');
  assert.match(row.reason, /draft.*thou.mm3.*%/);
  assert.equal(row.token, undefined);
});
