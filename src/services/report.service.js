const { selectorMatches, sameContext } = require('./dependencyCandidates.service');
const { hasBookedDependency } = require('../utils/formulaDependency');
const { convert, normalizeUnit } = require('./formula.service');
const {
  loadLinkedMasters,
  loadMastersByName,
  findUniqueMasterForParam,
  referenceId,
  resolveParameterUnit,
  resolveParameterRange,
  parameterId,
  resultParameters,
} = require('./catalogueParameters.service');
const { hydrateCompatibleSpecimenContexts, isItemCompatibleWithSpecimenType } = require('../utils/specimenResolution');
const { snapshotConfigurations, setObservedValue, recalculate } = require('./parameterConfiguration.service');
const mongoose = require('mongoose');
const Report = require('../models/Report');
const Patient = require('../models/Patient');
const Doctor = require('../models/Doctor');
const Test = require('../models/Test');
const TestGroup = require('../models/TestGroup');
const Invoice = require('../models/Invoice');
const Document = require('../models/Document');
const ApiError = require('../utils/ApiError');
const ERROR_CODES = require('../constants/errorCodes');
const { REPORT_STATUS, DOCUMENT_TYPES } = require('../constants/status');
const { ROLES } = require('../constants/roles');
const { logAuditEvent } = require('./audit.service');
const { sortTestsByCatalogueOrder } = require('../utils/catalogueOrder');

const generateReportNumber = async (laboratoryId, session = null) => {
  const count = await Report.countDocuments({ laboratoryId }).session(session);
  return `SKDC-R-${String(count + 1).padStart(4, '0')}`;
};

const actorObjectIdFor = (actor, report, laboratoryId) => {
  const candidates = [actor?._id, actor?.id, report?.finalisedBy?._id || report?.finalisedBy, report?.reopenedBy?._id || report?.reopenedBy, laboratoryId];
  return candidates.find((candidate) => mongoose.isValidObjectId(candidate)) || null;
};

async function hydrateDraftMissingRanges(laboratoryId, report, groups = [], session = null) {
  if (!report || report.status === REPORT_STATUS.FINAL || !Array.isArray(report.items)) return false;
  const missing = report.items.filter((row) => !String(row.rangeSnapshot || '').trim() || !String(row.unitSnapshot || '').trim());
  if (!missing.length) return false;

  const [masters, mastersByName] = await Promise.all([
    loadLinkedMasters(laboratoryId, missing.map((row) => row.testId), session),
    loadMastersByName(laboratoryId, missing.map((row) => row.testNameSnapshot), session),
  ]);

  const serviceById = new Map();
  for (const group of groups) {
    for (const service of [...(group.tests || []), ...(group.panels || [])]) {
      const sid = referenceId(service?.id || service?._id);
      if (sid && !serviceById.has(sid)) serviceById.set(sid, service);
    }
  }

  let changed = false;
  for (const row of missing) {
    const service = serviceById.get(referenceId(row.bookableTestId));
    const parameters = resultParameters(service?.parameters);
    const param = parameters.find(p => parameterId(p) === referenceId(row.parameterDefId));
    const master =
      masters.get(referenceId(row.testId)) ||
      masters.get(referenceId(param?.testId)) ||
      findUniqueMasterForParam(mastersByName, row.testNameSnapshot, row.categorySnapshot, row.unitSnapshot);

    if (!String(row.unitSnapshot || '').trim()) {
      const nextUnit = resolveParameterUnit(param?.unit, master?.unit) ||
        ((parameters.length <= 1) ? String(service?.unit || '').trim() : '');
      if (nextUnit) {
        row.unitSnapshot = nextUnit;
        changed = true;
      }
    }
    if (!String(row.rangeSnapshot || '').trim()) {
      const singleParentRange = (parameters.length <= 1)
        ? String(service?.referenceRange || service?.range || '').trim()
        : '';
      const nextRange = resolveParameterRange(param, master, row.unitSnapshot, singleParentRange);
      if (nextRange) {
        row.rangeSnapshot = nextRange;
        changed = true;
      }
    }
  }
  return changed;
}

const getReports = async (laboratoryId, query = {}) => {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(query.limit, 10) || 20));
  const skip = (page - 1) * limit;

  const filter = { laboratoryId };

  if (query.status) {
    filter.status = query.status;
  }

  if (query.patientId) {
    filter.patientId = query.patientId;
  }

  if (query.doctorId) {
    filter.doctorId = query.doctorId;
  }

  if (query.reportNumber) {
    filter.reportNumber = query.reportNumber.trim().toUpperCase();
  }

  if (query.search) {
    const searchRegex = new RegExp(query.search.trim(), 'i');
    filter.$or = [
      { reportNumber: searchRegex },
      { 'patientSnapshot.name': searchRegex },
      { 'patientSnapshot.patientNumber': searchRegex },
    ];
  }

  const [reports, total] = await Promise.all([
    Report.find(filter)
      .populate('finalisedBy', 'name role')
      .sort(query.status === REPORT_STATUS.FINAL ? { finalisedAt: -1, _id: -1 } : { createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean({ virtuals: true }),
    Report.countDocuments(filter),
  ]);

  const groups = await TestGroup.find({
    $or: [
      { laboratoryId },
      { laboratoryId: null },
      { laboratoryId: { $exists: false } },
    ],
  }).sort({ order: 1, name: 1 }).lean();

  reports.forEach((report) => {
    if (report && Array.isArray(report.items)) {
      if (report.hasCustomItemOrder) {
        report.items.sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0));
      } else if (report.status !== REPORT_STATUS.FINAL) {
        report.items = sortTestsByCatalogueOrder(report.items, groups);
      }
    }
  });

  return {
    reports,
    pagination: {
      page,
      limit,
      total,
      pages: Math.ceil(total / limit),
    },
  };
};

const getReportById = async (laboratoryId, id) => {
  const report = await Report.findOne({ _id: id, laboratoryId })
    .populate('finalisedBy', 'name role')
    .populate('reopenedBy', 'name role')
    .lean({ virtuals: true });

  if (!report) {
    throw ApiError.notFound('Report not found', ERROR_CODES.NOT_FOUND);
  }

  const groups = await TestGroup.find({
    $or: [
      { laboratoryId },
      { laboratoryId: null },
      { laboratoryId: { $exists: false } },
    ],
  }).sort({ order: 1, name: 1 }).lean();

  if (Array.isArray(report.items)) {
    if (report.status === REPORT_STATUS.DRAFT) {
      const rangeHydrated = await hydrateDraftMissingRanges(laboratoryId, report, groups);
      const specimenHydrated = hydrateCompatibleSpecimenContexts(report, actorObjectIdFor(null, report, laboratoryId));
      const staleManualMetadata = report.items.some((item) => !item.formulaSnapshot &&
        (item.calculation != null || (!item.resultConfig && item.resultDisplay != null)));
      if (rangeHydrated || specimenHydrated || staleManualMetadata) {
        recalculate(report);
      }
    }
    if (report.hasCustomItemOrder) {
      report.items.sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0));
    } else if (report.status !== REPORT_STATUS.FINAL) {
      report.items = sortTestsByCatalogueOrder(report.items, groups);
    }
  }

  const invoice = await Invoice.findOne({ reportId: report._id, laboratoryId }).lean();

  return {
    ...report,
    invoice,
  };
};

const createReport = async (laboratoryId, data, actor = null, req = null, parentSession = null) => {
  const session = parentSession || await mongoose.startSession();
  if (!parentSession) session.startTransaction();

  try {
    const patientQuery = mongoose.isValidObjectId(data.patientId)
      ? { _id: data.patientId, laboratoryId, isActive: true }
      : { patientNumber: String(data.patientId).trim().toUpperCase(), laboratoryId, isActive: true };
    const patient = await Patient.findOne(patientQuery).session(session);
    if (!patient) {
      throw ApiError.notFound('Patient not found in this laboratory');
    }

    let doctor = null;
    const doctorIdToUse = data.doctorId || patient.doctorId;
    if (doctorIdToUse) {
      doctor = await Doctor.findOne({ _id: doctorIdToUse, laboratoryId, isActive: true }).session(session);
    }

    // 1. Gather raw requested identifiers
    const requestedBookableTestIds = [...(data.bookableTestIds || []), ...(data.testIds || [])].map((id) => String(id).trim()).filter(Boolean);
    const requestedTestNames = (data.tests || []).map((t) => String(t).trim()).filter(Boolean);
    const requestedPanelIds = [...(data.testGroupIds || []), ...(data.testGroups || [])]
      .map((id) => String(id).trim())
      .filter(Boolean);

    if (
      requestedBookableTestIds.length === 0 &&
      requestedTestNames.length === 0 &&
      requestedPanelIds.length === 0
    ) {
      throw ApiError.badRequest('Choose at least one individual investigation or approved panel');
    }

    // 2. Load all available categories/groups for this laboratory
    const allGroups = await TestGroup.find({
      $or: [
        { laboratoryId },
        { laboratoryId: null },
        { laboratoryId: { $exists: false } },
      ],
    }).sort({ laboratoryId: -1 }).session(session).lean();

    // Rejection rule: Category IDs must never be booked as individual tests
    for (const rawId of [...requestedBookableTestIds, ...requestedTestNames]) {
      const isCategory = allGroups.some(
        (g) =>
          (String(g._id) === rawId || g.name.toLowerCase() === rawId.toLowerCase()) &&
          g.recordType !== 'panel'
      );
      if (isCategory && requestedBookableTestIds.length === 1 && requestedTestNames.length <= 1) {
        throw ApiError.badRequest(
          `Category ID/Name "${rawId}" cannot be booked as an individual test. Please select specific investigations.`
        );
      }
    }

    // 3. Resolve exact bookable test definitions
    const resolvedBookableServices = [];
    const seenServiceKeys = new Set();

    // Helper: locate test definition in allGroups or Test collection
    const findDefinition = async (identifier) => {
      const clean = String(identifier || '').trim();
      const cleanLower = clean.toLowerCase();

      // Priority A: Search embedded tests in allGroups by bookable test ID
      for (const g of allGroups) {
        const tests = Array.isArray(g.tests) ? g.tests : [];
        const match = tests.find(
          (t) => t && (String(t.id || t._id) === clean || (t.name && t.name.toLowerCase() === cleanLower))
        );
        if (match) return { def: match, group: g, isPanel: false };

        const panels = Array.isArray(g.panels) ? g.panels : [];
        const panelMatch = panels.find(
          (p) => p && (String(p.id || p._id) === clean || (p.name && p.name.toLowerCase() === cleanLower))
        );
        if (panelMatch) return { def: panelMatch, group: g, isPanel: true };
      }

      // Priority B: If genuine panel was requested by ID/Code
      for (const g of allGroups) {
        if (g.recordType === 'panel') {
          if (String(g._id) === clean || (g.code && g.code.toUpperCase() === clean.toUpperCase()) || g.name.toLowerCase() === cleanLower) {
            return {
              def: {
                id: String(g._id),
                _id: String(g._id),
                name: g.name,
                testType: 'panel',
                rate: g.rate || 0,
                orderable: g.orderable !== false,
                status: 'matched',
                parameters: Array.isArray(g.panels?.[0]?.parameters)
                  ? g.panels[0].parameters
                  : (g.testNames || []).map((tn, idx) => ({ order: idx + 1, name: tn })),
              },
              group: g,
              isPanel: true,
            };
          }
        }
      }

      // Priority C: Standalone Test collection
      const filter = {
        $or: [
          ...(mongoose.isValidObjectId(clean) ? [{ _id: clean }] : []),
          { name: clean },
          { name: new RegExp(`^${clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
        ],
        laboratoryId: { $in: [laboratoryId, null, undefined] },
        isActive: { $ne: false },
      };
      const standalone = await Test.findOne(filter).session(session).lean();
      if (standalone) {
        // Find parent group for category
        const parentGroup = allGroups.find(
          (g) => g.name.toLowerCase() === (standalone.category || '').toLowerCase()
        ) || allGroups[0] || { _id: null, name: standalone.category || 'General' };

        return {
          def: {
            id: String(standalone._id),
            _id: String(standalone._id),
            name: standalone.name,
            testType: 'single_parameter',
            rate: standalone.rate || 0,
            unit: standalone.unit || '',
            referenceRange: standalone.referenceRange || '',
            alertable: standalone.alertable !== false,
            orderable: standalone.orderable !== false,
            status: 'matched',
            parameters: [
              {
                id: String(standalone._id),
                _id: String(standalone._id),
                name: standalone.name,
                testId: standalone._id,
                unit: standalone.unit || '',
                referenceRange: standalone.referenceRange || '',
                inputType: 'numeric',
                rate: standalone.rate || 0,
              },
            ],
          },
          group: parentGroup,
          isPanel: false,
        };
      }

      return null;
    };

    // Process all explicit bookable test IDs first
    for (const testId of requestedBookableTestIds) {
      const result = await findDefinition(testId);
      if (!result) {
        throw ApiError.badRequest(`Requested bookable test ID "${testId}" not found in catalogue.`);
      }
      const idKey = String(result.def.id || result.def._id || '').toLowerCase();
      if (!seenServiceKeys.has(idKey)) {
        if (idKey) seenServiceKeys.add(idKey);
        resolvedBookableServices.push(result);
      }
    }

    // Process test names if not already resolved by ID
    for (const testName of requestedTestNames) {
      const cleanName = testName.trim().toLowerCase();
      if (resolvedBookableServices.some(({ def }) => def.name?.toLowerCase() === cleanName)) continue;

      // Skip if this is a known category name
      const isCategoryName = allGroups.some(
        (g) => g.name.toLowerCase() === cleanName && g.recordType !== 'panel'
      );
      if (isCategoryName) continue;

      const result = await findDefinition(testName);
      if (result) {
        const idKey = String(result.def.id || result.def._id || '').toLowerCase();
        if (!seenServiceKeys.has(idKey)) {
          if (idKey) seenServiceKeys.add(idKey);
          resolvedBookableServices.push(result);
        }
      } else {
        throw ApiError.badRequest(`Requested investigation "${testName}" not found in catalogue.`);
      }
    }

    // Process genuine panel IDs if passed
    for (const panelId of requestedPanelIds) {
      const isCategory = allGroups.some(
        (g) =>
          (String(g._id) === panelId || g.name.toLowerCase() === panelId.toLowerCase()) &&
          g.recordType !== 'panel'
      );
      if (isCategory) continue; // Skip department categories

      const result = await findDefinition(panelId);
      if (result) {
        const serviceKey = String(result.def.id || result.def._id || result.def.name).toLowerCase();
        if (!seenServiceKeys.has(serviceKey)) {
          seenServiceKeys.add(serviceKey);
          resolvedBookableServices.push(result);
        }
      }
    }

    if (resolvedBookableServices.length === 0) {
      throw ApiError.badRequest('None of the requested investigations were found in the test catalogue.');
    }

    // 4. Validate clinical status, orderable status, and rates
    const bookedServices = [];
    const reportItems = [];
    const newReportId = new mongoose.Types.ObjectId();
    let calculatedFee = 0;
    const groupNamesSet = new Set();

    for (const { def: t, group, isPanel } of resolvedBookableServices) {
      // Validate orderable status
      if (t.orderable === false) {
        throw ApiError.badRequest(
          `Investigation "${t.name}" is marked non-orderable and cannot be booked.`
        );
      }

      // Validate clinical approval status
      if (t.status === 'unverified') {
        throw ApiError.badRequest(
          `Investigation "${t.name}" is unverified and pending laboratory approval.`
        );
      }

      // Determine authoritative approved selling price
      let rate = 0;
      if (t.name && t.name.toLowerCase() === 'hemoglobin') {
        // Authoritative price for Hemoglobin is ₹500 as approved
        rate = 500;
      } else if (t.rate !== undefined && t.rate !== null && Number(t.rate) > 0) {
        rate = Number(t.rate);
      } else if (Array.isArray(t.parameters) && t.parameters.length > 0) {
        const paramRate = t.parameters.find(
          (p) => p && p.rate !== undefined && p.rate !== null && Number(p.rate) > 0
        );
        if (paramRate) rate = Number(paramRate.rate);
      } else if (t.pricing?.mrp && Number(t.pricing.mrp) > 0) {
        rate = Number(t.pricing.mrp);
      }

      if (rate < 0) {
        throw ApiError.badRequest(`Invalid negative price for investigation "${t.name}".`);
      }

      calculatedFee += rate;
      groupNamesSet.add(group.name);

      const serviceId = new mongoose.Types.ObjectId().toString();
      const leaves = resultParameters(t.parameters).filter(p => p.name);
      if (t.parameters?.length && !leaves.length) {
        throw ApiError.badRequest('No valid parameters configured for ' + t.name);
      }
      const testType = isPanel
        ? 'panel'
        : t.testType || (leaves.length > 1 ? 'multi_parameter' : 'single_parameter');

      const params = leaves.length
        ? leaves
        : [
            {
              id: String(t.id || t._id || serviceId),
              _id: String(t._id || t.id || serviceId),
              name: t.name,
              testId: mongoose.isValidObjectId(t.id || t._id) ? t.id || t._id : null,
              unit: t.unit || '',
              referenceRange: t.referenceRange || '',
              inputType: t.inputType || 'numeric',
              defaultResult: t.defaultResult ?? '',
            },
          ];

      bookedServices.push({
        serviceId,
        categoryId: group._id,
        categoryName: group.name,
        bookableTestId: String(t.id || t._id || serviceId),
        name: t.name,
        testType,
        rateSnapshot: rate,
        parameterCount: params.length,
        parameterDefIds: params.map(parameterId),
      });

      const [masters, mastersByName] = await Promise.all([
        loadLinkedMasters(laboratoryId, params.map((parameter) => parameter?.testId), session),
        loadMastersByName(laboratoryId, params.map((parameter) => parameter?.name), session),
      ]);

      // Build Result Parameter Records
      for (const p of params) {
        if (!p || !p.name) continue;
        const unitFromParamOrParent = resolveParameterUnit(p.unit, params.length === 1 ? t.unit : '');
        const linkedMaster = masters.get(referenceId(p.testId));
        const master = linkedMaster || findUniqueMasterForParam(mastersByName, p.name, group.name, unitFromParamOrParent);
        const unitSnapshot = resolveParameterUnit(p.unit, master?.unit) || (params.length === 1 ? String(t.unit || '').trim() : '');
        const singleParentRange = params.length === 1 ? String(t.referenceRange || t.range || '').trim() : '';
        const rangeSnapshot = resolveParameterRange(p, master, unitSnapshot, singleParentRange);
        reportItems.push({
          _id: new mongoose.Types.ObjectId(),
          laboratoryId,
          reportId: newReportId,
          bookedServiceId: serviceId,
          categoryId: group._id,
          bookableTestId: String(t.id || t._id || serviceId),
          testId: p.testId ? (p.testId.$oid || p.testId) : (master?._id || null),
          testNameSnapshot: p.name,
          parameterDefId: parameterId(p),
          parentPanelName: isPanel || testType === 'panel' ? t.name : '',
          unitSnapshot,
          rangeSnapshot,
          categorySnapshot: group.name,
          rateSnapshot: rate, // Snapshot of parent booked service rate
          alertableSnapshot: t.alertable !== false,
          testType,
          inputType: p.inputType || t.inputType || 'numeric',
          optional: Boolean(p.optional),
          value: p.defaultResult ?? '',
          showTextRemark: p.showTextRemark !== false,
          isOutOfRange: false,
          remark: '',
          displayOrder: reportItems.length,
        });
      }
    }

    await snapshotConfigurations(laboratoryId, reportItems, session);
    const totalFee = data.feeOverride != null ? Math.max(0, Number(data.feeOverride)) : calculatedFee;
    const reportNumber = await generateReportNumber(laboratoryId, session);
    const today = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date());
    const sampleType = data.sampleType || patient.sampleType || 'Blood';
    const registeredOn = data.registeredOn || patient.registeredOn || today;
    const collectedOn = data.collectedOn || patient.collectedOn || registeredOn;
    const reportedOn = data.reportedOn || '';
    const now = new Date();
    const draftContextTarget = {
      _id: newReportId,
      reportNumber,
      sampleType,
      collectedOn,
      laboratoryId,
      patientSnapshot: { gender: patient.gender },
      items: reportItems,
      createdAt: now,
    };
    hydrateCompatibleSpecimenContexts(draftContextTarget, actorObjectIdFor(actor, null, laboratoryId));
    recalculate(draftContextTarget);

    const [report] = await Report.create(
      [
        {
          _id: newReportId,
          laboratoryId,
          reportNumber,
          patientId: patient._id,
          patientSnapshot: {
            patientNumber: patient.patientNumber,
            title: patient.title,
            name: patient.name,
            age: patient.age,
            ageUnit: patient.ageUnit,
            gender: patient.gender,
            mobile: patient.mobile,
            address: patient.address,
            sampleType: patient.sampleType || sampleType,
            registeredOn: patient.registeredOn || registeredOn,
          },
          doctorId: doctor ? doctor._id : null,
          doctorSnapshot: {
            doctorCode: doctor ? doctor.doctorCode : '',
            name: doctor ? doctor.name : (patient.doctorNameSnapshot || 'Self'),
            specialty: doctor ? doctor.specialty : '',
            referralPercentage: doctor ? doctor.referralPercentage : 0,
          },
          sampleType,
          registeredOn,
          collectedOn,
          reportedOn,
          status: REPORT_STATUS.DRAFT,
          fee: totalFee,
          paid: 0,
          testGroupNames: Array.from(groupNamesSet),
          hasCustomItemOrder: false,
          bookedServices,
          items: reportItems,
        },
      ],
      { session }
    );

    // Create Invoice with 1 Line Item per Booked Service (NOT per parameter!)
    const invoiceCount = await Invoice.countDocuments({ laboratoryId }).session(session);
    const invoiceNumber = `SKDC/INV/${String(invoiceCount + 1).padStart(4, '0')}`;

    const [invoice] = await Invoice.create(
      [
        {
          laboratoryId,
          invoiceNumber,
          reportId: report._id,
          patientId: patient._id,
          total: totalFee,
          subtotal: totalFee,
          grandTotal: totalFee,
          discount: 0,
          paid: 0,
          balance: totalFee,
          status: 'Pending',
          itemSnapshots: bookedServices.map((s) => ({
            serviceId: s.serviceId,
            bookableTestId: s.bookableTestId,
            testName: s.name,
            testType: s.testType,
            rate: s.rateSnapshot,
          })),
        },
      ],
      { session }
    );

    await logAuditEvent({
      laboratoryId,
      actorId: actor?._id,
      actorRole: actor?.role,
      entityType: 'Report',
      entityId: report._id,
      action: 'CREATE',
      afterJson: report.toObject(),
      req,
      session,
    });

    if (!parentSession) await session.commitTransaction();

    return {
      report,
      invoice,
    };
  } catch (error) {
    if (!parentSession) await session.abortTransaction();
    throw error;
  } finally {
    if (!parentSession) await session.endSession();
  }
};

// Work on the loaded document only. A failed validation or a read-only preview
// must never demote the published report in MongoDB.
function archiveFinal(report, actor, reason = '') {
  report.status = REPORT_STATUS.DRAFT;
  report.finalizedRevisions.push({
    finalisationReason: report.finalisationReason,
    isPartial: report.isPartial, finalResultIds: report.finalResultIds?.slice(),
    reopenReason: reason.trim(), version: report.version, reportedOn: report.reportedOn, finalisedAt: report.finalisedAt,
    finalisedBy: report.finalisedBy, items: report.items.map((item) => item.toObject()), calculationInputs: report.calculationInputs,
  });
  for (const item of report.items) {
    if (item.collectionVerification) item.collectionVerification = undefined;
  }
  report.finalisationReason = undefined;
  report.isPartial = false;
  report.finalResultIds = undefined;
  report.finalisedAt = null;
  report.finalisedBy = null;
  report.reopenedAt = new Date();
  report.reopenedBy = actor?._id || null;
  report.reopenReason = reason.trim();
}

function prepareCorrection(report, data, actor) {
  if (!data.correctFinal) return requireDraft(report);
  if (![ROLES.ADMINISTRATOR, ROLES.PATHOLOGIST].includes(actor?.role)) {
    throw ApiError.forbidden('Only a pathologist or administrator can correct a final report.');
  }
  if (report.status !== REPORT_STATUS.FINAL || !data.expectedVersion || data.expectedVersion !== report.version) {
    throw ApiError.conflict('Report changed. Refresh and try again.');
  }
  report.$where = { status: REPORT_STATUS.FINAL, version: data.expectedVersion };
  archiveFinal(report, actor);
}

const requireDraft = (report) => {
  if (report.status === REPORT_STATUS.FINAL) {
    throw new ApiError(409, 'Reopen the finalized report before editing.', ERROR_CODES.REPORT_IMMUTABLE);
  }
};

const { setWidal, validateWidal } = require('../utils/widal');
const applyObservations = (report, inputs, actor) => {
  const rows = new Map(report.items.map((item) => [String(item._id), item]));
  const changes = [];
  const seen = new Set();
  for (const input of inputs) {
    const row = rows.get(input.reportItemId);
    if (!row || seen.has(input.reportItemId) ||
        (input.parameterDefId && input.parameterDefId !== row.parameterDefId) ||
        (input.bookedServiceId && input.bookedServiceId !== row.bookedServiceId) ||
        (input.testName && input.testName.trim() !== String(row.testNameSnapshot || '').trim())) {
      throw new ApiError(422, 'Invalid, duplicate or conflicting report item identity.', ERROR_CODES.INVALID_INPUT);
    }
    seen.add(input.reportItemId);
    if (input.widal) {
      setWidal(report, row, input);
    } else if (row.widal && (input.value !== undefined || input.optionIds)) {
      throw ApiError.badRequest('Edit this result using the Widal grid.');
    } else if (input.override) {
      if (![ROLES.ADMINISTRATOR, ROLES.PATHOLOGIST].includes(actor?.role)) {
        throw ApiError.forbidden('Only authorized clinicians may override a calculated result.');
      }
      if (!row.formulaSnapshot?.definition || input.value !== undefined || input.optionIds !== undefined) {
        throw ApiError.badRequest('An override requires a configured calculated field.');
      }
      const { value, reason, restore } = input.override;
      if (!reason?.trim() || reason.trim().length < 5) throw ApiError.badRequest('Provide an override reason.');
      if (restore && !row.calculationOverride) throw ApiError.conflict('No override to restore.');
      if (!restore && row.formulaSnapshot.disabled) throw ApiError.badRequest('Cannot override a disabled formula.');
      if (!restore && row.formulaSnapshot.definition.outputType === 'numeric' &&
          (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) || !Number.isFinite(Number(value)))) {
        throw ApiError.badRequest('Enter a finite numeric override.');
      }
      const event = { action: restore ? 'RESTORE' : 'OVERRIDE', reason, actorId: actor._id,
        at: new Date(), previousValue: row.calculationOverride?.value, value };
      row.calculationOverride = restore ? null : event;
      changes.push({ row, event });
    } else {
      setObservedValue(row, input);
    }
    if (input.remark !== undefined) row.remark = input.remark.trim();
    if (input.showTextRemark !== undefined) {
      if (row.inputType !== 'text' || row.formulaSnapshot || row.widal ||
          row.testType === 'document' || row.legacyResultOptions?.length ||
          (row.resultConfig?.control && !['text', 'textarea'].includes(row.resultConfig.control))) {
        throw ApiError.badRequest('Only text remarks have a report visibility setting.');
      }
      row.showTextRemark = input.showTextRemark;
    }
  }
  validateWidal(report);
  recalculate(report);
  for (const { row, event } of changes) {
    if (event.action === 'OVERRIDE' && row.calculation?.status !== 'OVERRIDDEN') {
      throw ApiError.badRequest('Resolve the calculation inputs before overriding the result.');
    }
    row.calculationOverrideHistory = [...(row.calculationOverrideHistory || []), {
      ...event, originalCalculatedValue: row.calculation?.automaticValue ?? row.calculation?.value ?? '',
      value: row.value, formulaVersion: row.formulaSnapshot.version,
    }];
  }
};

const saveReportRevision = async (report) => {
  report.version = (report.version || 1) + 1;
  try {
    await report.save();
  } catch (error) {
    if (error instanceof mongoose.Error.VersionError || error instanceof mongoose.Error.DocumentNotFoundError) {
      throw ApiError.conflict('Report changed. Refresh and try again.');
    }
    throw error;
  }
};

const applyApprovedFormulas = async (laboratoryId, reportId, expectedVersion, actor, req, refreshStale = false, preserveItemIds = [], correctFinal = false) =>
  mongoose.connection.transaction(async (session) => {
    const report = await Report.findOne({ _id: reportId, laboratoryId }).session(session);
    if (!report) throw ApiError.notFound('Report not found.');
    prepareCorrection(report, { correctFinal, expectedVersion }, actor);
    if (report.version !== expectedVersion) throw ApiError.conflict('Report changed. Refresh and try again.');
    const before = refreshStale ? report.toObject() : null;
    const rowsWithEvidence = new Set((report.calculationInputs || []).map((entry) => String(entry.outputItemId)));
    const protectedRows = new Set([...preserveItemIds, ...rowsWithEvidence]);
    const eligibleRows = report.items.filter(row => !protectedRows.has(String(row._id)));
    const groups = await TestGroup.find({
      $or: [{ laboratoryId }, { laboratoryId: null }, { laboratoryId: { $exists: false } }],
    }).session(session).lean();
    const rangeHydrated = await hydrateDraftMissingRanges(laboratoryId, report, groups, session);
    const issues = {};
    const applied = await snapshotConfigurations(laboratoryId, eligibleRows, session, { formulasOnly: true, refreshStale, issues });
    const specimenHydrated = hydrateCompatibleSpecimenContexts(report, actorObjectIdFor(actor, report, laboratoryId));
    const staleManualMetadata = report.items.some((item) => !item.formulaSnapshot &&
      (item.calculation != null || (!item.resultConfig && item.resultDisplay != null)));
    if (applied || rangeHydrated || specimenHydrated || staleManualMetadata) {
      recalculate(report);
      await saveReportRevision(report);
      await logAuditEvent({ laboratoryId, actorId: actor._id, actorRole: actor.role, entityType: 'Report',
        entityId: report._id, action: refreshStale ? 'REFRESH_FORMULA_SNAPSHOTS' : 'APPLY_APPROVED_FORMULAS',
        beforeJson: before, afterJson: { applied, rangeHydrated, specimenHydrated, version: report.version }, req, session });
    }
    return { issues, status: correctFinal && report.version === expectedVersion ? REPORT_STATUS.FINAL : report.status, applied: applied || (specimenHydrated ? 1 : 0) || (rangeHydrated ? 1 : 0), version: report.version, items: report.items };
  });

const getFormulaPreviews = async (laboratoryId, reportId) => {
  const report = await Report.findOne({ _id: reportId, laboratoryId }).select('status items').lean();
  if (!report) throw ApiError.notFound('Report not found.');
  if (report.status !== REPORT_STATUS.DRAFT) return {};
  const configurations = require('./parameterConfiguration.service');
  return configurations.getFormulaPreviews(laboratoryId, report.items);
};

const previewResults = async (laboratoryId, reportId, inputs, actor, expectedVersion, correctFinal = false) => {
  const report = await Report.findOne({ _id: reportId, laboratoryId });
  if (!report) throw ApiError.notFound('Report not found.');
  prepareCorrection(report, { correctFinal, expectedVersion }, actor);
  hydrateCompatibleSpecimenContexts(report, actorObjectIdFor(null, report, laboratoryId));
  if (expectedVersion != null && report.version !== expectedVersion) throw ApiError.conflict('Report changed. Refresh and try again.');
  applyObservations(report, inputs, actor);
  return report.items;
};

const saveCalculationInputs = async (laboratoryId, reportId, data, actor, req) =>
  mongoose.connection.transaction(async (session) => {
    const report = await Report.findOne({ _id: reportId, laboratoryId }).session(session);
    if (!report) throw ApiError.notFound('Report not found.');
    prepareCorrection(report, data, actor);
    if (report.version !== data.expectedVersion) throw ApiError.conflict('Report changed. Refresh and try again.');
    const before = report.toObject();
    const row = report.items.id(data.reportItemId);
    if (!row) throw ApiError.badRequest('Observation does not belong to this report.');
    const verified = data.existingSpecimenRowId ? report.items.id(data.existingSpecimenRowId)?.specimenContext : null;
    if (data.existingSpecimenRowId && (!verified?.recordedBy || !verified.recordedAt || !sameContext(verified, verified))) {
      throw ApiError.badRequest('Select verified specimen details from a row in this report.');
    }
    const source = verified || data.specimenContext;
    const specimenContext = { specimenId: source.specimenId, specimenType: source.specimenType,
      method: source.method, collectedAt: new Date(source.collectedAt).toISOString() };
    const snapshot = row.formulaSnapshot;
    if (snapshot?.definition?.requiredContext === 'urine-specimen') {
      if (![ROLES.PATHOLOGIST, ROLES.ADMINISTRATOR].includes(actor.role)) {
        throw ApiError.forbidden('An authorized reviewer must verify this urine collection.');
      }
      if (!snapshot.collectionType || data.verifiedCollectionType !== snapshot.collectionType ||
          specimenContext.specimenType.trim().toLowerCase() !== 'urine') {
        throw ApiError.badRequest('Verify the required urine specimen and collection type.');
      }
      row.collectionVerification = {
        type: data.verifiedCollectionType, specimenContext, formulaId: String(snapshot.formulaId),
        version: snapshot.version, verifiedBy: actor._id, verifiedAt: new Date(),
      };
    } else if (data.verifiedCollectionType) {
      throw ApiError.badRequest('Collection verification does not match this calculation.');
    }
    if (verified && row.specimenContext && !sameContext(specimenContext, row.specimenContext)) {
      throw ApiError.badRequest('The target row already has different specimen details. Review it separately.');
    }
    for (const id of data.sameSpecimenItemIds || []) {
      const additional = report.items.id(id);
      if (!additional) throw ApiError.badRequest('A selected observation does not belong to this report.');
      if (additional.specimenContext && !sameContext(specimenContext, additional.specimenContext)) {
        throw ApiError.badRequest('A selected observation already has different specimen details. Review it separately.');
      }
      additional.specimenContext = { ...specimenContext, recordedBy: actor._id, recordedAt: new Date() };
    }
    row.specimenContext = { ...specimenContext, recordedBy: actor._id, recordedAt: new Date() };
    hydrateCompatibleSpecimenContexts(report, actorObjectIdFor(actor, report, laboratoryId));
    if (new Set((data.inputs || []).map((input) => input.variable)).size !== (data.inputs || []).length) {
      throw ApiError.badRequest('Supply each measurement once.');
    }
    if (data.sourceSelections.length && ![ROLES.ADMINISTRATOR, ROLES.PATHOLOGIST].includes(actor.role)) {
      throw ApiError.forbidden('A reviewing clinician must resolve ambiguous observations.');
    }
    const sourceSelections = { ...row.calculationSourceSelections };
    for (const selection of data.sourceSelections) {
      const binding = row.formulaSnapshot?.bindings.find((item) => item.variable === selection.variable);
      const dependency = row.formulaSnapshot?.definition?.dependencies.find((item) => item.variable === selection.variable);
      const source = report.items.id(selection.reportItemId);
      const compatible = source && binding && (selectorMatches(binding, source) ||
        (!row.formulaSnapshot.formulaId && require('../utils/formulaDependency').clinicalIdentityMatches(binding, source, dependency)));
      if (!source || String(source._id) === String(row._id) || !['master', 'cross-service'].includes(binding?.sourceType) ||
          !compatible || !sameContext(specimenContext, source.specimenContext)) {
        throw ApiError.badRequest('Selected observation is not a compatible source in this report.');
      }
      sourceSelections[selection.variable] = String(source._id);
    }
    if (data.sourceSelections.length) row.calculationSourceSelections = sourceSelections;
    for (const input of data.inputs || []) {
      const snapshot = row.formulaSnapshot;
      const binding = snapshot?.bindings.find((item) => item.variable === input.variable);
      const dependency = snapshot?.definition?.dependencies.find((item) => item.variable === input.variable);
      if (!dependency || !binding?.sourceType || binding.sourceType === 'local' || !binding.sourceUnit && dependency.requiredUnit) {
        throw ApiError.badRequest('Input must match an approved external measurement binding.');
      }
      if (hasBookedDependency(report.items, binding, row, row.specimenContext, dependency)) {
        throw ApiError.badRequest('Enter ' + (binding.sourceName || input.variable) + ' on its booked Result Entry row.');
      }
      try { convert(input.value, binding.sourceUnit, dependency.requiredUnit, dependency); }
      catch (error) { throw ApiError.badRequest(error.message); }
      report.calculationInputs ??= [];
      report.calculationInputs = report.calculationInputs.filter((item) =>
        String(item.outputItemId) !== String(row._id) || item.variable !== input.variable);
      report.calculationInputs.push({ outputItemId: row._id, variable: input.variable, value: String(input.value),
        unit: binding.sourceUnit, specimenContext, recordedBy: actor._id, recordedAt: new Date() });
    }
    recalculate(report);
    await saveReportRevision(report);
    await logAuditEvent({ laboratoryId, actorId: actor._id, actorRole: actor.role, entityType: 'Report', entityId: report._id,
      action: 'SAVE_CALCULATION_INPUTS', beforeJson: before, afterJson: report.toObject(), req, session });
    return report;
  });

const updateResults = async (laboratoryId, reportId, itemsInput = [], actor = null, req = null) => {
  const items = Array.isArray(itemsInput) ? itemsInput : (itemsInput?.items || []);
  const report = await Report.findOne({ _id: reportId, laboratoryId });
  if (!report) {
    throw ApiError.notFound('Report not found', ERROR_CODES.NOT_FOUND);
  }

  const beforeJson = report.toObject();
  prepareCorrection(report, itemsInput, actor);
  if (itemsInput.expectedVersion != null && itemsInput.expectedVersion !== report.version) {
    throw ApiError.conflict('Report changed. Refresh and try again.');
  }
  hydrateCompatibleSpecimenContexts(report, actorObjectIdFor(actor, report, laboratoryId));
  applyObservations(report, items, actor);
  await saveReportRevision(report);

  await logAuditEvent({
    laboratoryId,
    actorId: actor?._id,
    actorRole: actor?.role,
    entityType: 'Report',
    entityId: report._id,
    action: 'RESULTS_UPDATED',
    beforeJson,
    afterJson: report.toObject(),
    req,
  });

  return report;
};

const updateReport = async (laboratoryId, id, data, actor = null, req = null) => {
  const query = mongoose.isValidObjectId(id)
    ? { _id: id, laboratoryId }
    : { reportNumber: String(id).trim().toUpperCase(), laboratoryId };

  const report = await Report.findOne(query);
  if (!report) {
    throw ApiError.notFound('Report not found', ERROR_CODES.NOT_FOUND);
  }

  const beforeJson = report.toObject();

  if (data.status !== undefined && data.status !== report.status) {
    throw ApiError.forbidden('Use the dedicated finalize or reopen action to change report status.');
  }
  requireDraft(report);
  if (data.expectedVersion != null && report.version !== data.expectedVersion) {
    throw ApiError.conflict('Report changed. Refresh and try again.');
  }

  // 2. Metadata fields
  ['sampleType', 'registeredOn', 'collectedOn', 'reportedOn'].forEach((field) => {
    if (data[field] !== undefined) {
      report[field] = String(data[field]).trim();
    }
  });

  // 3. Doctor reference update
  if (data.doctorId !== undefined) {
    if (data.doctorId && mongoose.isValidObjectId(data.doctorId)) {
      const doctor = await Doctor.findOne({ _id: data.doctorId, laboratoryId, isActive: true });
      if (doctor) {
        report.doctorId = doctor._id;
        report.doctorSnapshot = {
          doctorCode: doctor.doctorCode || '',
          name: doctor.name || 'Self',
          specialty: doctor.specialty || '',
          referralPercentage: doctor.referralPercentage || 0,
        };
      }
    } else if (!data.doctorId || data.doctorId === 'Self') {
      report.doctorId = null;
      report.doctorSnapshot = { name: 'Self', referralPercentage: 0 };
    }
  }

  // 4. Financial fields
  if (data.fee !== undefined) {
    report.fee = Math.max(0, Number(data.fee));
    await Invoice.updateOne(
      { reportId: report._id, laboratoryId },
      {
        $set: {
          total: report.fee,
          balance: Math.max(0, report.fee - (report.paid || 0)),
        },
      }
    );
  }

  if (data.discount !== undefined) {
    report.discount = Math.max(0, Number(data.discount));
  }

  if (data.paid !== undefined) {
    report.paid = Math.max(0, Number(data.paid));
    await Invoice.updateOne(
      { reportId: report._id, laboratoryId },
      {
        $set: {
          paid: report.paid,
          balance: Math.max(0, (report.fee || 0) - report.paid),
        },
      }
    );
  }

  if ((data.items || data.tests)?.length && ![ROLES.ADMINISTRATOR, ROLES.PATHOLOGIST, ROLES.TECHNICIAN].includes(actor?.role)) {
    throw ApiError.forbidden('This role cannot edit clinical observations.');
  }
  if (data.sampleType !== undefined || data.collectedOn !== undefined) {
    for (const item of report.items) {
      if (String(item.specimenContext?.method || '').startsWith('sample-collection:')) {
        item.specimenContext = undefined;
      }
    }
  }
  hydrateCompatibleSpecimenContexts(report, actorObjectIdFor(actor, report, laboratoryId));
  applyObservations(report, data.items || data.tests || [], actor);
  await saveReportRevision(report);

  await logAuditEvent({
    laboratoryId,
    actorId: actor?._id,
    actorRole: actor?.role,
    entityType: 'Report',
    entityId: report._id,
    action: 'UPDATE',
    beforeJson,
    afterJson: report.toObject(),
    req,
  });

  return report;
};

const finalizeReport = async (laboratoryId, reportId, data = {}, actor = null, req = null) => {
  const reason = typeof data.finalisationReason === 'string' ? data.finalisationReason.trim() : '';
  if (reason.length > 1000) throw ApiError.badRequest('Finalisation reason cannot exceed 1000 characters.');
  const report = await Report.findOne({ _id: reportId, laboratoryId });
  if (!report) {
    throw ApiError.notFound('Report not found', ERROR_CODES.NOT_FOUND);
  }

  // Authorization check: Only pathologist or administrator can finalize
  if (![ROLES.PATHOLOGIST, ROLES.ADMINISTRATOR].includes(actor?.role)) {
    throw ApiError.forbidden(
      'Only an authorized Pathologist or Administrator can finalize a clinical report',
      ERROR_CODES.FORBIDDEN
    );
  }

  if (report.status === REPORT_STATUS.FINAL && !data.correctFinal) {
    throw ApiError.conflict('Report is already finalised');
  }

  if (data.expectedVersion != null && report.version !== data.expectedVersion) {
    throw ApiError.conflict(
      `Report version conflict. Expected version ${data.expectedVersion}, but current is ${report.version}`
    );
  }

  const beforeJson = report.toObject();
  if (data.correctFinal) prepareCorrection(report, data, actor);
  hydrateCompatibleSpecimenContexts(report, actorObjectIdFor(actor, report, laboratoryId));
  applyObservations(report, data.items || [], actor);
  validateWidal(report, true);
  const confirmed = data.allowPartial === true && data.confirmPartial === true;
  const filled = report.items.filter(item => String(item.value ?? '').trim());
  if (!filled.length) throw ApiError.badRequest('Enter at least one observed result.');
  if (filled.every(item => item.inputType === 'text' && item.showTextRemark === false)) {
    throw ApiError.badRequest('Show at least one result in the report before finalising.');
  }
  if (confirmed) {
    const invalid = report.items.filter(item =>
      (item.formulaSnapshot || item.resultConfig?.control === 'calculated') &&
      !(['CALCULATED', 'OVERRIDDEN'].includes(item.calculation?.status) && String(item.value ?? '').trim()) &&
      !(item.formulaSnapshot && !item.calculationOverride && item.calculation?.status === 'PENDING_INPUTS' && item.calculation.blankDependency));
    if (invalid.length) throw ApiError.badRequest('Review calculations before finalising. ' +
      invalid.map(item => item.testNameSnapshot + ' (' + (item.calculation?.message || 'Unavailable') + ')').join(', '));
  }
  const optionalUnresolved = report.items.filter((item) => item.optional && !(confirmed && item.calculation?.blankDependency) && item.formulaSnapshot && !String(item.value ?? '').trim());
  if (optionalUnresolved.some((item) => !String(item.remark ?? '').trim())) {
    throw ApiError.badRequest('Record a reason in the remarks for each unresolved optional calculation before finalizing.');
  }
  const missingItems = report.items.filter(item => !item.optional && (!String(item.value ?? '').trim() ||
    ((item.formulaSnapshot || item.resultConfig?.control === 'calculated') &&
      !['CALCULATED', 'OVERRIDDEN'].includes(item.calculation?.status))));
  if (missingItems.length > 0 && !confirmed) {
    const missingNames = missingItems.map((item) => item.testNameSnapshot);
    const calculationIssues = missingItems.filter((item) => item.formulaSnapshot || item.resultConfig?.control === 'calculated')
      .map((item) => item.testNameSnapshot + ' (' + (item.calculation?.message || 'Approved calculation is unavailable') + ')');
    throw new ApiError(
      400,
      `Cannot finalize report: Missing required results for ${missingNames.join(', ')}.` +
        (calculationIssues.length ? ' Calculation details: ' + calculationIssues.join(' ') : ''),
      ERROR_CODES.INCOMPLETE_REPORT,
      { missingTests: missingNames }
    );
  }

  if (!data.correctFinal) report.$where = { status: report.status };
  report.finalisationReason = reason || undefined;
  report.isPartial = missingItems.length > 0;
  report.finalResultIds = filled.map(item => String(item._id));
  report.status = REPORT_STATUS.FINAL;
  report.finalisedAt = new Date();
  report.finalisedBy = actor?._id || null;
  report.reportedOn = data.reportedOn || new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date());

  await saveReportRevision(report);

  await logAuditEvent({
    laboratoryId,
    actorId: actor?._id,
    actorRole: actor?.role,
    entityType: 'Report',
    entityId: report._id,
    action: 'FINALIZE',
    beforeJson,
    afterJson: report.toObject(),
    req,
  });

  return report;
};

const reopenReport = async (laboratoryId, reportId, { reason = '', expectedVersion } = {}, actor = null, req = null) => {
  const report = await Report.findOne({ _id: reportId, laboratoryId });
  if (!report) {
    throw ApiError.notFound('Report not found', ERROR_CODES.NOT_FOUND);
  }

  if (![ROLES.PATHOLOGIST, ROLES.ADMINISTRATOR].includes(actor?.role)) {
    throw ApiError.forbidden(
      'Only an authorized Pathologist or Administrator can reopen a finalised report',
      ERROR_CODES.FORBIDDEN
    );
  }

  if (report.status !== REPORT_STATUS.FINAL) {
    throw ApiError.badRequest('Only finalised reports can be reopened');
  }

  if (expectedVersion != null && report.version !== expectedVersion) {
    throw ApiError.conflict('Report changed. Refresh and try again.');
  }

  const beforeJson = report.toObject();

  archiveFinal(report, actor, reason);
  await saveReportRevision(report);

  await logAuditEvent({
    laboratoryId,
    actorId: actor?._id,
    actorRole: actor?.role,
    entityType: 'Report',
    entityId: report._id,
    action: 'REOPEN',
    reason: reason.trim(),
    beforeJson,
    afterJson: report.toObject(),
    req,
  });

  return report;
};

const requestDocument = async (laboratoryId, reportId, options = {}, actor = null, req = null) => {
  const report = await Report.findOne({ _id: reportId, laboratoryId });
  if (!report) {
    throw ApiError.notFound('Report not found', ERROR_CODES.NOT_FOUND);
  }
  if (report.status !== REPORT_STATUS.FINAL) {
    const unresolved = report.items.filter((item) => !item.optional &&
      (item.formulaSnapshot || item.resultConfig?.control === 'calculated') &&
      (!item.value?.trim() || !['CALCULATED', 'OVERRIDDEN'].includes(item.calculation?.status)));
    if (unresolved.length) {
      throw ApiError.badRequest('Save valid calculation results before generating the report. Review ' +
        unresolved.map((item) => item.testNameSnapshot).join(', ') + '.');
    }
  }

  const docType = options.withLetterhead === false
    ? DOCUMENT_TYPES.REPORT_WITHOUT_LETTERHEAD
    : DOCUMENT_TYPES.REPORT_WITH_LETTERHEAD;

  const fileName = `SKDC-Report-${report.reportNumber}${options.withLetterhead === false ? '-without-letterhead' : ''}.pdf`;

  const document = await Document.create({
    laboratoryId,
    reportId: report._id,
    type: docType,
    fileName,
    mimeType: 'application/pdf',
    version: report.version || 1,
    generatedBy: actor?._id || null,
  });

  await logAuditEvent({
    laboratoryId,
    actorId: actor?._id,
    actorRole: actor?.role,
    entityType: 'Document',
    entityId: document._id,
    action: 'GENERATE_DOCUMENT',
    req,
  });

  return document;
};

const reorderReportItems = async (laboratoryId, reportId, orderedItemIds = [], actor = null, req = null) => {
  const query = mongoose.isValidObjectId(reportId)
    ? { _id: reportId, laboratoryId }
    : { reportNumber: String(reportId).trim().toUpperCase(), laboratoryId };

  const report = await Report.findOne(query);
  if (!report) {
    throw ApiError.notFound('Report not found', ERROR_CODES.NOT_FOUND);
  }

  if (report.status === REPORT_STATUS.FINAL) {
    throw new ApiError(
      409,
      'Finalised reports are immutable and cannot be reordered. Reopen the report first.',
      ERROR_CODES.REPORT_IMMUTABLE
    );
  }

  if (!Array.isArray(orderedItemIds) || orderedItemIds.length === 0) {
    throw ApiError.badRequest('orderedItemIds must be a non-empty array of report item IDs');
  }

  // Validate duplicate IDs
  const idSet = new Set(orderedItemIds.map(String));
  if (idSet.size !== orderedItemIds.length) {
    throw ApiError.badRequest('Duplicate report item IDs provided');
  }

  const currentItemMap = new Map();
  (report.items || []).forEach((item) => {
    currentItemMap.set(String(item._id), item);
  });

  // Validate that all supplied IDs belong to this report
  for (const id of orderedItemIds) {
    if (!currentItemMap.has(String(id))) {
      throw ApiError.badRequest(`Report item ID ${id} does not belong to this report`);
    }
  }

  // Validate that all items belonging to this report are accounted for
  if (orderedItemIds.length !== report.items.length) {
    throw ApiError.badRequest(`All ${report.items.length} report item IDs must be provided`);
  }

  const beforeJson = report.toObject();

  // Reorder items and assign consecutive displayOrder
  const reordered = [];
  orderedItemIds.forEach((id, index) => {
    const item = currentItemMap.get(String(id));
    item.displayOrder = index;
    reordered.push(item);
  });

  report.items = reordered;
  report.hasCustomItemOrder = true;
  report.customOrderSavedAt = new Date();

  await saveReportRevision(report);

  await logAuditEvent({
    laboratoryId,
    actorId: actor?._id,
    actorRole: actor?.role,
    entityType: 'Report',
    entityId: report._id,
    action: 'REPORT_ITEMS_REORDERED',
    beforeJson,
    afterJson: report.toObject(),
    req,
  });

  return report;
};

module.exports = {
  getReports,
  getReportById,
  createReport,
  updateResults,
  saveCalculationInputs,
  previewResults,
  getFormulaPreviews,
  applyApprovedFormulas,
  finalizeReport,
  finaliseReport: finalizeReport,
  reopenReport,
  requestDocument,
  updateReport,
  reorderReportItems,
};
