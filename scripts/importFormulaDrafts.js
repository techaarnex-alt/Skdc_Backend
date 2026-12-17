const fs = require('node:fs');
const mongoose = require('mongoose');
const env = require('../src/config/env');
const Formula = require('../src/models/Formula');
const { definition } = require('../src/validators/formula.validator');
const { validateDefinition } = require('../src/services/formula.service');
const { planMappings } = require('../src/services/formulaMappingPlan');
require('../src/config/db');

async function run() {
  const [, , file, lab, flag] = process.argv;
  if (!lab || lab !== env.LABORATORY_ID) throw Error('Specify the configured laboratory ID.');
  const laboratoryId = new mongoose.Types.ObjectId(lab);
  const records = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const drafts = records.map(({ key, versions, activeVersion }) => {
    if (!/^[a-z][a-z0-9-]{0,79}$/.test(key)) throw Error('Invalid formula key');
    const source = versions.find(v => v.number === activeVersion);
    if (!source?.approvedAt || !source.definition) throw Error('Missing source version for ' + key);
    const { error } = definition.validate(source.definition);
    if (error) throw error;
    validateDefinition(source.definition);
    return { laboratoryId, key, versions: [{ number: 1, definition: source.definition }], activeVersion: null };
  });
  if (new Set(drafts.map(d => d.key)).size !== drafts.length) throw Error('Duplicate key');
  await mongoose.connect(env.MONGODB_URI, { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 5000 });
  const db = mongoose.connection.db;
  if (!await db.collection('laboratories').findOne({ _id: laboratoryId, code: 'SKDC' })) throw Error('Lab mismatch');
  const scope = { laboratoryId };
  const existing = await Formula.find(scope).lean();
  const missing = drafts.filter(d => !existing.some(f => f.key === d.key));
  if (flag === '--apply' && missing.length) {
    await mongoose.connection.transaction(async session => {
      if (await Formula.exists({ laboratoryId, key: { $in: missing.map(d => d.key) } }).session(session)) throw Error('Concurrent import');
      await Formula.insertMany(missing, { session, ordered: true });
    });
  }
  const formulas = await Formula.find(scope).lean();
  const configs = await db.collection('parameterconfigurations').find(scope).toArray();
  const plan = planMappings(await db.collection('testgroups').find(scope).toArray(),
    await db.collection('tests').find(scope).toArray(), configs, formulas);
  console.log({ validated: drafts.length, missingBefore: missing.length, stored: formulas.length,
    active: formulas.filter(f => f.activeVersion).length, candidates: plan.map(r => r.test + ' / ' + r.target) });
}
run().catch(e => { console.error(e.name, e.code || e.message.split('mongodb')[0]); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
