const mongoose = require('mongoose');
const Formula = require('../models/Formula');
const Configuration = require('../models/ParameterConfiguration');
const TestGroup = require('../models/TestGroup');
const Test = require('../models/Test');
const Laboratory = require('../models/Laboratory');
const { reviewMappings } = require('./formulaMappingPlan');
const { validateDefinition } = require('./formula.service');
const { logAuditEvent } = require('./audit.service');
const ApiError = require('../utils/ApiError');

const selectable = row => ['ready', 'chooseSource'].includes(row.status);

async function review(laboratoryId, session = null) {
  const scope = { laboratoryId };
  const lab = await Laboratory.findById(laboratoryId).select('code').session(session).lean();
  if (!lab) throw ApiError.forbidden('Laboratory is unavailable.');
  // A single transaction session cannot execute concurrent queries.
  const groups = await TestGroup.find(scope).select('laboratoryId isActive tests panels').session(session).lean();
  const masters = await Test.find(scope).select('laboratoryId name investigation unit shortName aliases isActive').session(session).lean();
  const configs = await Configuration.find(scope).select('laboratoryId testId parameterId draft approved __v').session(session).lean();
  const formulas = await Formula.find({ ...scope, 'versions.0': { $exists: true } }).session(session).lean();
  const rows = reviewMappings(groups, masters, configs, formulas, laboratoryId);
  for (const row of rows.filter(selectable)) {
    try { validateDefinition(row.definition); }
    catch (error) { row.status = 'validation'; row.reason = error.message; }
  }
  return { laboratoryId, code: lab.code, total: formulas.length, rows,
    active: formulas.filter(f => f.versions.some(v => v.number === f.activeVersion && v.approvedAt && v.approvedBy)).length };
}

async function persist(req, row, session) {
  const { approveConfiguration, resolveTarget } = require('../routes/parameterConfiguration.routes');
  const { laboratoryId, user } = req;
  const { testId, paramId } = row;
  const scope = { laboratoryId, testId, parameterId: paramId };
  const formula = await Formula.findOne({ laboratoryId, _id: row.formulaId }).session(session);
  const revision = formula?.versions.find(v => v.number === row.version);
  if (!revision) throw ApiError.conflict('Version no longer exists.');
  const audit = (entityType, entityId, action, afterJson) => logAuditEvent({
    laboratoryId, actorId: user._id, actorRole: user.role, req, session, entityType, entityId, action, afterJson,
  });
  if (formula.activeVersion !== row.version) {
    if (formula.activeVersion != null || await Configuration.exists({ laboratoryId,
      'approved.formula.formulaId': row.formulaId, 'approved.formula.version': { $ne: row.version } }).session(session)) {
      throw ApiError.conflict('Another active or assigned version exists.');
    }
    if (!revision.approvedAt) {
      revision.approvedBy = user._id;
      revision.approvedAt = new Date();
      await audit('Formula', formula._id, 'APPROVE', { version: row.version });
    }
    if (!revision.approvedBy) throw ApiError.badRequest('Incomplete version approval.');
    formula.activeVersion = row.version;
    await formula.save({ session });
    await audit('Formula', formula._id, 'ACTIVATE', { version: row.version });
  }
  const config = await Configuration.findOne(scope).session(session) || new Configuration(scope);
  if ((config.__v ?? -1) !== row.expectedRevision) throw ApiError.conflict('Parameter configuration changed.');
  const context = { laboratoryId, user, params: { testId, paramId } };
  const target = await resolveTarget(context, session);
  const draft = structuredClone({ result: row.result, formula: row.formula });
  await approveConfiguration(context, draft, target, session, config);
  config.draft = draft;
  await config.save({ session });
  await audit('ParameterConfiguration', config._id, 'APPROVE_CONFIGURATION', { ...scope, ...draft });
}

// Recompute every reviewed binding from the authorized lab. Client input contains only review tokens.
async function applyVersion(req, batch) {
  const requested = new Set(batch.map(row => row.token));
  const failures = [];
  for (;;) {
    let current;
    try {
      const assigned = await mongoose.connection.transaction(async session => {
        const plan = await review(req.laboratoryId, session);
        const selected = plan.rows.filter(r => selectable(r) && requested.has(r.token));
        if (selected.length !== requested.size) throw ApiError.conflict('The reviewed plan changed. Refresh pending assignments.');
        for (const row of selected) {
          current = row;
          await persist(req, row, session);
          current = null;
        }
        return selected.map(r => ({ key: r.key, test: r.test, target: r.target }));
      });
      return { assigned, failures };
    } catch (error) {
      // A failed validation rolls back its activation and all writes before retrying the valid subset.
      if (!current || !error.isOperational || error.statusCode >= 500) throw error;
      failures.push({ key: current.key, test: current.test, target: current.target, reason: error.message });
      requested.delete(current.token);
      if (!requested.size) return { assigned: [], failures };
    }
  }
}
// One authorization, one short transaction per formula. Keep all its targets together
// so activating a draft cannot invalidate the other reviewed targets for that version.
async function apply(req) {
  const plan = await review(req.laboratoryId);
  const tokens = new Set(req.body.tokens);
  const selected = plan.rows.filter(row => selectable(row) && tokens.has(row.token));
  if (selected.length !== tokens.size) throw ApiError.conflict('The reviewed plan changed. Refresh pending assignments.');
  const targets = selected.map(row => JSON.stringify([row.testId, row.paramId]));
  if (new Set(targets).size !== targets.length) {
    throw ApiError.badRequest('Choose exactly one source panel per output.');
  }
  const assigned = [];
  const failures = [];
  for (const id of new Set(selected.map(row => row.formulaId))) {
    const batch = selected.filter(row => row.formulaId === id);
    try {
      const outcome = await applyVersion(req, batch);
      assigned.push(...outcome.assigned);
      failures.push(...outcome.failures);
    } catch (error) {
      const reason = error.isOperational ? error.message :
        error.code === 11000 || error instanceof mongoose.Error.VersionError ? 'Concurrent configuration change.' :
          'Transaction failed (' + (error.codeName || error.name) + '). Refresh to verify before retrying.';
      for (const row of batch) failures.push({ key: row.key, test: row.test, target: row.target, reason });
    }
  }
  return { assigned, failures };
}
module.exports = { review, apply };
