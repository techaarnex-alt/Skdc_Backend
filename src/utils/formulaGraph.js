const { selectorMatches, sameContext, referenceId, clinicalIdentityMatches } = require('./formulaDependency');
const { calculate } = require('../services/formula.service');

function calculateReport(report) {
  const results = new Map();
  const visiting = new Set();
  const anonIds = new WeakMap();
  let anonCounter = 0;
  const rowKey = (row) => {
    if (row?._id != null) return String(row._id);
    if (row?.reportItemId != null) return String(row.reportItemId);
    if (!anonIds.has(row)) anonIds.set(row, '__anon_' + (++anonCounter));
    return anonIds.get(row);
  };
  function derive(row) {
    const key = rowKey(row);
    if (results.has(key)) return results.get(key);
    if (visiting.has(key)) return { status: 'REVIEW_REQUIRED', message: 'Circular calculation.' };
    const snapshot = row.formulaSnapshot;
    if (!snapshot) return null;
    if (!snapshot.definition || !Array.isArray(snapshot.bindings) || snapshot.disabled) {
      return { status: 'DISABLED', message: 'This draft needs an active, approved formula snapshot.' };
    }
    const requiredContext = snapshot.definition.requiredContext;
    const verification = row.collectionVerification;
    const verifiedUrine = requiredContext === 'urine-specimen' && snapshot.formulaId &&
      ['spot', '24-hour'].includes(snapshot.collectionType) && verification?.type === snapshot.collectionType &&
      verification.verifiedBy && verification.verifiedAt && verification.version === snapshot.version &&
      verification.formulaId === String(snapshot.formulaId) &&
      row.specimenContext?.specimenType?.trim().toLowerCase() === 'urine' &&
      sameContext(row.specimenContext, verification.specimenContext);
    if (requiredContext && !verifiedUrine) {
      return { status: 'REVIEW_REQUIRED', message: 'The laboratory must verify the required collection metadata for this formula.' };
    }
    visiting.add(key);
    const values = Object.create(null);
    const sourceIds = {};
    const dependencyIssues = [];
    const blankSources = [];
    const externalBlanks = [];
    function trackBlank(candidate, upstream) {
      if (upstream?.blankDependency || (!upstream && candidate.resultConfig?.control !== 'calculated' &&
          !String(candidate.value ?? '').trim())) blankSources.push(rowKey(candidate));
    }
    for (const dependency of snapshot.definition.dependencies) {
      const binding = snapshot.bindings.find((item) => item.variable === dependency.variable);
      const label = binding?.sourceName || dependency.variable;
      if (!binding) {
        dependencyIssues.push({ variable: dependency.variable, message: 'Dependency mapping not found for ' + label + '.' });
        continue;
      }
      if (binding?.constant != null) {
        values[dependency.variable] = { value: binding.constant, unit: dependency.requiredUnit };
        continue;
      }
      const external = binding?.sourceType && binding.sourceType !== 'local';
      if (external) {
        if (!row.specimenContext) {
          dependencyIssues.push({ variable: dependency.variable, message: 'Record the verified specimen for this output and ' + label + '.' });
          continue;
        }
        const sameScope = (candidate) =>
          (!candidate.patientId || !row.patientId || String(candidate.patientId) === String(row.patientId)) &&
          rowKey(candidate) !== key &&
          sameContext(row.specimenContext, candidate.specimenContext) &&
          ((candidate.laboratoryId && row.laboratoryId ? String(candidate.laboratoryId) === String(row.laboratoryId) : true) &&
          (candidate.reportId && row.reportId ? String(candidate.reportId) === String(row.reportId) : true));
        const hasExactBooked = binding.sourceType !== 'required-measurement' &&
          report.items.some((candidate) => sameScope(candidate) && selectorMatches(binding, candidate));
        const booked = binding.sourceType === 'required-measurement' ? [] : report.items.filter((candidate) =>
          sameScope(candidate) &&
          (hasExactBooked || snapshot.formulaId ? selectorMatches(binding, candidate) : clinicalIdentityMatches(binding, candidate, dependency)));
        const matches = booked.filter(candidate => candidate.formulaSnapshot || String(candidate.value ?? '').trim());
        const selected = row.calculationSourceSelections?.[dependency.variable];
        const compatible = selected ? booked.filter((candidate) => rowKey(candidate) === selected) : matches;
        if (selected && !compatible.length) {
          dependencyIssues.push({ variable: dependency.variable, message: 'Previously selected observation is unavailable for ' + label + '.' });
          continue;
        }
        const evidence = (report.calculationInputs || []).find((entry) => String(entry.outputItemId) === key &&
          entry.variable === dependency.variable && sameContext(row.specimenContext, entry.specimenContext));
        if (!selected && !matches.length && !evidence) {
          compatible.push(...booked);
        }
        if (compatible.length > 1) {
          const ambiguous = { status: 'AMBIGUOUS_INPUT', message: 'Multiple compatible observations for ' + dependency.variable + '.',
            variable: dependency.variable, candidates: compatible.map((candidate) => rowKey(candidate)), value: '' };
          visiting.delete(key);
          results.set(key, ambiguous);
          return ambiguous;
        }
        if (compatible.length === 1) {
          const [candidate] = compatible;
          const upstream = resolve(candidate);
          trackBlank(candidate, upstream);
          if (!upstream && !String(candidate.value ?? '').trim()) externalBlanks.push(label);
          if (upstream && ['AMBIGUOUS_INPUT', 'REVIEW_REQUIRED'].includes(upstream.status)) {
            visiting.delete(key);
            results.set(key, upstream);
            return upstream;
          }
          sourceIds[dependency.variable] = rowKey(candidate);
          values[dependency.variable] = { value: upstream ? upstream.raw : candidate.value,
            unit: upstream?.unit ?? candidate.unitSnapshot, label: candidate.testNameSnapshot, parameterId: candidate.parameterDefId };
        } else if (evidence) {
          sourceIds[dependency.variable] = String(evidence._id);
          values[dependency.variable] = { value: evidence.value, unit: evidence.unit,
            label: binding.sourceName, parameterId: binding.parameterId || binding.masterTestId };
        } else {
          dependencyIssues.push({ variable: dependency.variable, message: 'Waiting for a booked measurement with matching specimen details for ' + label + '.' });
        }
        continue;
      }
      // Historical local bindings stay scoped to their booked service.
      const serviceId = referenceId(row.bookedServiceId);
      const bookedRows = serviceId ? report.items.filter((candidate) =>
        referenceId(candidate.bookedServiceId) === serviceId) : [];
      const exact = bookedRows.filter((candidate) =>
        referenceId(binding?.parameterId) && referenceId(candidate.parameterDefId) === referenceId(binding.parameterId));
      // A catalogue edit can replace the parameter ID while keeping the same measurement.
      const candidates = exact.length || snapshot.formulaId ? exact : bookedRows.filter((candidate) =>
        rowKey(candidate) !== key &&
        clinicalIdentityMatches({ ...binding, sourceType: 'local' }, candidate, dependency));
      if (candidates.length !== 1) {
        dependencyIssues.push({ variable: dependency.variable, ambiguous: candidates.length > 1,
          message: candidates.length ? 'Ambiguous dependency for ' + label + '.' : 'Matching booked parameter not found for ' + label + '.' });
        continue;
      }
      const [candidate] = candidates;
      if ((requiredContext && !candidate.specimenContext) ||
          (row.specimenContext && candidate.specimenContext && !sameContext(row.specimenContext, candidate.specimenContext))) {
        dependencyIssues.push({ variable: dependency.variable, message: 'Incompatible specimen details for ' + label + '.' });
        continue;
      }
      const upstream = resolve(candidate);
      trackBlank(candidate, upstream);
      if (upstream?.status === 'REVIEW_REQUIRED' && upstream.message === 'Circular calculation.') {
        visiting.delete(key);
        results.set(key, upstream);
        return upstream;
      }
      sourceIds[dependency.variable] = rowKey(candidate);
      values[dependency.variable] = {
        value: upstream ? upstream.raw : candidate.value, unit: upstream?.unit ?? candidate.unitSnapshot, label: candidate.testNameSnapshot, parameterId: candidate.parameterDefId,
      };
    }
    const result = dependencyIssues.length ? {
      status: dependencyIssues.some((issue) => issue.ambiguous) ? 'AMBIGUOUS_INPUT' : 'PENDING_INPUTS',
      value: '', message: dependencyIssues.map((issue) => issue.message).join(' '), dependencyIssues, inputs: values, sourceIds,
    } : { ...calculate(snapshot.definition, values, {
      targetUnit: row.unitSnapshot, outputDecimalPlaces: snapshot.outputDecimalPlaces,
    }), inputs: values, sourceIds };
    if (!dependencyIssues.length && blankSources.length && result.status === 'PENDING_INPUTS') {
      if (externalBlanks.length) result.message = 'Enter ' + externalBlanks.join(', ') + ' in Result Entry.';
      result.blankDependency = true;
      result.blankSourceIds = blankSources;
    }
    results.set(key, result);
    visiting.delete(key);
    return result;
  }
  function resolve(row) {
    const calculated = derive(row);
    if (!row.calculationOverride || calculated?.status !== 'CALCULATED') return calculated;
    const { value, inputSignature } = row.calculationOverride;
    const signature = JSON.stringify([calculated?.inputs, calculated?.sourceIds]);
    if (inputSignature != null && inputSignature !== signature) {
      return { ...calculated, status: 'REVIEW_REQUIRED', message: 'Calculation inputs changed after override. Review the override.', value: '', raw: undefined };
    }
    return { ...calculated, automaticValue: calculated?.value ?? '', status: 'OVERRIDDEN', value, unit: row.unitSnapshot,
      ...(inputSignature == null ? { overrideInputSignature: signature } : {}),
      raw: row.formulaSnapshot.definition.outputType === 'numeric' ? Number(value) : value };
  }
  return new Map(report.items.filter((row) => row.formulaSnapshot).map((row) => [rowKey(row), resolve(row)]));
}

module.exports = { calculateReport };
