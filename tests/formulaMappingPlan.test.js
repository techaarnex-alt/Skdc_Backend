const test = require('node:test');
const assert = require('node:assert/strict');
const { planMappings } = require('../src/services/formulaMappingPlan');
const source = { id: 'hb', name: 'Haemoglobin', unit: 'g/dL' };
const target = { id: 'out', name: 'MCHC', unit: 'g/dL' };
const definition = { name: 'MCHC', dependencies: [{ variable: 'hb', requiredUnit: 'g/dL' },
  { variable: 'hct', requiredUnit: '%' }], outputUnit: 'g/dL', decimalPlaces: 1 };
const f = { _id: 'new', key: 'mchc', versions: [{ number: 1, definition }] };

test('MCV mappings use the active definition and version even with a newer draft', () => {
  const mcv = { name: 'Mean Corpuscular Volume', outputUnit: 'fL', decimalPlaces: 1,
    dependencies: [{ variable: 'hct', requiredUnit: '%' }, { variable: 'rbc', requiredUnit: 'million/uL' }] };
  const rows = planMappings([{ tests: [{ id: 'cbc', parameters: [
    { id: 'out', name: 'MCV', unit: 'fL' }, { id: 'pcv', name: 'HCT', unit: '%' },
    { id: 'count', name: 'RBC Count', unit: 'million/uL' },
  ] }] }], [], [], [{ _id: 'id', key: 'mcv', activeVersion: 2,
    versions: [{ number: 2, definition: mcv }, { number: 3, definition }] }]);
  assert.equal(rows[0].formula.version, 2);
  assert.deepEqual(rows[0].formula.bindings.map(b => b.parameterId), ['pcv', 'count']);
});
const plan = (configs = [], extra = [], output = target) => planMappings([{ tests: [
  { id: 'cbc', parameters: [source, { id: 'hct', name: 'Hematocrit(HCT)', unit: '%' }, output, ...extra] },
] }], [], configs, [f]);

test('plans unique same-test inputs and rejects ambiguous inputs and incompatible outputs', () => {
  assert.deepEqual(plan()[0].formula.bindings.map(b => b.parameterId), ['hb', 'hct']);
  assert.equal(plan([], [{ ...source, id: 'other' }]).length, 0);
  assert.equal(plan([], [], { ...target, unit: '%' }).length, 0);
});
test('only proposes replacements for missing formulas without pending edits', () => {
  const approved = { result: { control: 'calculated' }, formula: { formulaId: 'missing' } };
  const config = { testId: 'cbc', parameterId: 'out', __v: 3, draft: approved, approved };
  assert.equal(plan([config])[0].expectedRevision, 3);
  assert.equal(plan([{ ...config, draft: {} }]).length, 0);
  assert.equal(plan([{ ...config, approved: undefined }]).length, 0);
  approved.formula.formulaId = 'new';
  assert.equal(plan([config]).length, 0);
});
