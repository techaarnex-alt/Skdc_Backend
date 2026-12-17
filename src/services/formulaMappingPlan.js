const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { matchFormulaTarget } = require('../utils/formulaTargets');
const { aliasesForDependency, normalizeClinicalName } = require('../utils/formulaDependency');
const { parameterId, resultParameters, resolveParameterUnit } = require('./catalogueParameters.service');
const { convert, convertFormulaOutput, outputPrecisionFor } = require('../utils/formulaUnits');

function names(p) {
  return [p.name, p.shortName, ...(Array.isArray(p.aliases) ? p.aliases : [])].filter(v => typeof v === 'string' && v.trim());
}
function catalogue(groups, masters) {
  const units = new Map(masters.map(m => [String(m._id), m.unit]));
  // As in report booking, categories contain separately bookable investigations.
  const tests = groups.flatMap(g => [...(g.tests || []), ...(g.panels || [])]);
  const ids = new Set(tests.map(parameterId));
  for (const m of masters) {
    if (!ids.has(parameterId(m)) && m.isActive !== false) tests.push({ ...m, name: m.name || m.investigation });
  }
  return tests.filter(t => parameterId(t) && t.isActive !== false).map(t => {
    const params = t.parameters?.length ? resultParameters(t.parameters) : [{ ...t, id: 'primary' }];
    return { ...t, parameters: params.filter(p => p.isActive !== false && parameterId(p))
      .map(p => ({ ...p, unit: resolveParameterUnit(p.unit, units.get(String(p.testId))) })) };
  });
}

function reviewMappings(groups, masters, configs, formulas, laboratoryId) {
  const inLab = item => !laboratoryId || String(item.laboratoryId) === String(laboratoryId);
  const entries = formulas.map(f => {
    const revision = f.activeVersion == null ? f.versions.at(-1) : f.versions.find(v => v.number === f.activeVersion);
    return { key: f.key, definition: revision?.definition, version: revision?.number, f, revision };
  });
  const tests = catalogue(groups.filter(inLab), masters.filter(inLab));
  const contexts = [
    [['mcv','mch','mchc','anc','alc','aec','amc','abc','plcc','pct'], /^(cbc|completebloodcount(?:cbc)?)$/],
    [['nlr'], /^(differentialleukocytecountabsolutecount|absolutecounts|cbc|completebloodcountcbc)$/],
    [['globulin','ag-ratio','indirect-bilirubin','ast-alt'], /^(lft|liverfunctiontest(?:lft)?)$/],
    [['bun','bun-creatinine','urea-creatinine','egfr-category'], /^(kft|rft|kidneyfunctiontest(?:kft)?|renalfunctiontest(?:rft)?)$/],
    [['ldl','vldl','non-hdl','tg-hdl','tc-hdl','ldl-hdl'], /^lipidprofile$/],
    [['uibc','transferrin-saturation'], /^ironprofile$/],
  ];
  const rows = [];
  for (const { key, definition: d, version, f, revision } of entries) {
    const base = { key, activeVersion: f.activeVersion ?? null, version, formulaId: String(f._id),
      approved: Boolean(revision?.approvedAt && revision?.approvedBy), target: d?.name || key,
      dependencies: d?.dependencies?.map(dep => dep.variable) || [] };
    const skip = (status, reason, info = {}) => rows.push({ ...base, ...info, status, reason });
    if (!inLab(f)) { skip('labMismatch', 'Formula belongs to a different laboratory.'); continue; }
    if (!d || !Array.isArray(d.dependencies) || (f.activeVersion != null && !base.approved && laboratoryId)) {
      skip('validation', 'Missing definition or invalid active approval.'); continue;
    }
    if (d.requiredContext || ['egfr', 'uacr', 'urine-albumin-24h'].includes(key)) {
      skip('validation', 'Requires verified ' + (d.requiredContext || (key === 'egfr' ? 'collection demographics' : 'urine specimen metadata')) + '.');
      continue;
    }
    const context = contexts.find(([keys]) => keys.includes(key))?.[1];
    const panels = context ? tests.filter(t => context.test(normalizeClinicalName(t.name)) &&
      t.parameters.some(p => parameterId(p) !== 'primary')) : [];
    const start = rows.length;
    for (const test of tests) {
      const testId = parameterId(test);
      const targets = test.parameters.filter(p => names(p).some(label => {
        const name = /^average glucose$/i.test(label) && /hba1c|diabetes profile/i.test(test.name)
          ? 'Estimated Average Glucose' : label;
        return matchFormulaTarget(name, [{ key, definition: d }]);
      }));
      for (const target of targets) {
        const paramId = parameterId(target);
        const info = { testId, paramId, test: test.name, target: target.name, unit: target.unit || d.outputUnit };
        const reject = (status, reason) => skip(status, reason, info);
        const config = configs.find(c => inLab(c) && c.testId === testId && c.parameterId === paramId);
        const old = config?.approved?.formula;
        if (old && String(old.formulaId) === base.formulaId && old.version === version && f.activeVersion === version) {
          skip('already', 'Approved assignment kept.', { ...info, formula: old }); continue;
        }
        if (targets.length !== 1 || tests.filter(t => parameterId(t) === testId).length !== 1) {
          reject('ambiguous', 'Multiple matching targets or duplicate investigation ID.'); continue;
        }
        if (config && (!old || formulas.some(other => String(other._id) === String(old.formulaId)) ||
            !isDeepStrictEqual(config.draft, config.approved))) {
          const reason = old ? 'Existing formula assignment or pending edit.' :
            config.approved ? 'Manual configuration approved.' : 'Unapproved parameter draft.';
          try { convertFormulaOutput(1, d, target.unit); }
          catch (error) {
            reject('unitMismatch', reason + ' Formula output ' + d.outputUnit + ' is incompatible with ' +
              target.unit + '. Verify the unit in Test Edit before assigning.');
            continue;
          }
          reject('validation', reason + ' Review the parameter in Test Edit.'); continue;
        }
        if (target.measured || target.isMeasured || /\b(direct|measured)\b/i.test(target.name || '') ||
            (target.defaultResult != null && String(target.defaultResult).trim())) {
          reject('validation', 'Measured or prefilled target protected.'); continue;
        }
        if (key === 'pct' && !/plateletcrit/i.test(target.name) &&
            !(/^(cbc|completebloodcount(?:cbc)?|plateletindices)$/.test(normalizeClinicalName(test.name)) &&
              normalizeClinicalName(target.name) === 'pct')) {
          reject('validation', 'PCT requires a verified plateletcrit target.'); continue;
        }
        try { convertFormulaOutput(1, d, target.unit); }
        catch (error) { reject('unitMismatch', error.message); continue; }
        if (key === 'inr') {
          reject('validation', 'Approved MNPT and ISI method constants are required.'); continue;
        }
        if (!d.dependencies.length) { reject('validation', 'No mapped inputs.'); continue; }
        // Keep external inputs together. Never pick a panel by catalogue order.
        const sources = d.dependencies.map(dep => {
          const aliases = aliasesForDependency(dep.variable);
          const named = p => names(p).some(name => aliases.includes(normalizeClinicalName(name)));
          const local = test.parameters.filter(p => parameterId(p) !== paramId && named(p));
          return { dep, named, local };
        });
        const external = sources.filter(s => !s.local.length);
        const candidates = external.length ? panels.filter(panel => parameterId(panel) !== testId &&
          external.every(s => panel.parameters.some(s.named))) : [null];
        if (!candidates.length) {
          reject('missingDependency', 'No single compatible panel for ' + external.map(s => s.dep.variable).join(', ') + '.');
          continue;
        }
        for (const panel of candidates) {
          const bindings = [];
          const inputs = [];
          for (const { dep, named, local } of sources) {
            if (dep.source === 'constant') {
              reject('validation', 'Missing approved method constant ' + dep.variable + '.'); break;
            }
            const sourcePanel = local.length ? null : panel;
            const matches = sourcePanel ? sourcePanel.parameters.filter(named) : local;
            if (matches.length !== 1 || (sourcePanel &&
                tests.filter(t => parameterId(t) === parameterId(sourcePanel)).length !== 1)) {
              reject('ambiguous', dep.variable + ': multiple sources match.'); break;
            }
            const [source] = matches;
            try { convert(1, source.unit, dep.requiredUnit, dep); }
            catch (error) { reject('unitMismatch', error.message); break; }
            bindings.push({ variable: dep.variable, parameterId: parameterId(source),
              ...(sourcePanel ? { sourceType: 'cross-service', sourceTestId: parameterId(sourcePanel) } : {}) });
            inputs.push(dep.variable + ' = ' + (sourcePanel ? sourcePanel.name + ' / ' : '') + source.name +
              ' (' + source.unit + ' -> ' + dep.requiredUnit + ')');
          }
          if (bindings.length !== d.dependencies.length) continue;
          const row = { ...base, ...info, inputs, expectedRevision: config?.__v ?? -1,
            ...(candidates.length > 1 ? { sourcePanel: panel.name, sourcePanelId: parameterId(panel) } : {}),
            result: config?.approved?.result || { control: 'calculated', required: !target.optional, options: [] },
            formula: { formulaId: String(f._id), version, bindings, outputDecimalPlaces: outputPrecisionFor(d, target.unit) } };
          const token = createHash('sha256').update(JSON.stringify([laboratoryId, row, d, f.__v])).digest('hex');
          rows.push({ ...row, token, status: row.sourcePanelId ? 'chooseSource' : 'ready', definition: d });
        }
      }
    }
    if (rows.length === start) skip('missingTarget', 'No matching calculated output in this laboratory catalogue.');
  }
  for (const row of rows.filter(r => r.token)) {
    const competing = rows.filter(r => r.token && r.testId === row.testId && r.paramId === row.paramId);
    if (competing.some(r => r.formulaId !== row.formulaId) || (competing.length > 1 && !row.sourcePanelId)) {
      row.status = 'ambiguous';
      row.reason = 'Competing formula keys: ' + competing.map(r => r.key).join(', ');
    }
  }
  return rows;
}

function planMappings(...args) {
  return reviewMappings(...args).filter(r => r.status === 'ready');
}
module.exports = { planMappings, reviewMappings };
