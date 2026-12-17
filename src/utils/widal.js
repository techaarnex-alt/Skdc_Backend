const ApiError = require('./ApiError');
const titres = ['1/20', '1/40', '1/80', '1/160', '1/320', '1/640'];
const names = [
  /^(?:widalsalmonellatyphio(?:to)?|styphio)$/,
  /^(?:widalsalmonellatyphih(?:th)?|styphih)$/,
  /^(?:widalsalmonellatyphiah(?:ah)?|sparatyphiah)$/,
  /^(?:widalsalmonellatyphibh(?:bh)?|sparatyphibh)$/,
];

function panelFor(report, id) {
  const service = report.bookedServices?.find(s => s.serviceId === id);
  const rows = report.items.filter(r => r.bookedServiceId === id);
  if (!id || rows.length !== 4 || !/^widal test$/i.test((service?.name || rows[0].parentPanelName || '').trim()) ||
      rows.some(r => r.formulaSnapshot || ['calculated', 'radio', 'select', 'multi-select'].includes(r.resultConfig?.control))) {
    throw ApiError.badRequest('Invalid Widal panel.');
  }
  const panel = names.map(re => rows.find(r => re.test(r.testNameSnapshot.toLowerCase().replace(/[^a-z]/g, ''))));
  if (!panel.every(Boolean)) throw ApiError.badRequest('Invalid Widal parameters.');
  return panel;
}

function setWidal(report, row, input) {
  const panel = panelFor(report, row.bookedServiceId);
  const { cells, result = '' } = input.widal;
  if ((result && panel[0] !== row) || input.value !== undefined || input.optionIds || input.override ||
      !Array.isArray(cells) || cells.length !== 6 || cells.some(v => !['', '+', '-'].includes(v)) ||
      !['', 'Positive', 'Negative'].includes(result)) throw ApiError.badRequest('Invalid Widal observation.');
  row.widal = { cells, result };
  row.value = cells.map((v, i) => v && titres[i] + ': ' + v).filter(Boolean).join(', ');
}

function validateWidal(report, final = false) {
  for (const id of new Set(report.items.filter(r => r.widal).map(r => r.bookedServiceId))) {
    const panel = panelFor(report, id);
    if (panel.some(r => !r.widal && r.value)) throw ApiError.badRequest('Cannot mix Widal dilutions with legacy results.');
    if (final && panel.some(r => r.value || r.widal?.result) &&
        (!panel[0].widal?.result || panel.some(r => !r.widal || !r.widal.cells.every(Boolean)))) {
      throw ApiError.badRequest('Complete all Widal dilutions and select the result before finalising.');
    }
  }
}
module.exports = { setWidal, validateWidal };
