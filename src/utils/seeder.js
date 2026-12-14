const mongoose = require('mongoose');
const Laboratory = require('../models/Laboratory');
const User = require('../models/User');
const Doctor = require('../models/Doctor');
const Test = require('../models/Test');
const TestGroup = require('../models/TestGroup');
const { ROLES } = require('../constants/roles');
const logger = require('./logger');
const env = require('../config/env');

const DEFAULT_DOCTORS = [];

const CURATED_TESTS = [];
const CURATED_GROUPS = [];

const seedInitialData = async () => {
  try {
    // Pinning the established laboratory ID preserves every existing test,
    // category, patient, report, and user attached to that tenant.
    let lab = null;
    if (env.LABORATORY_ID) {
      if (!mongoose.isValidObjectId(env.LABORATORY_ID)) {
        throw new Error('LABORATORY_ID must be a valid MongoDB ObjectId.');
      }
      lab = await Laboratory.findById(env.LABORATORY_ID);
      if (!lab) {
        const [legacyTestCount, legacyGroupCount] = await Promise.all([
          Test.countDocuments({ laboratoryId: env.LABORATORY_ID }),
          TestGroup.countDocuments({ laboratoryId: env.LABORATORY_ID }),
        ]);

        if (!legacyTestCount && !legacyGroupCount) {
          throw new Error(`Configured LABORATORY_ID ${env.LABORATORY_ID} was not found and has no existing catalogue data.`);
        }

        // The original catalogue still belongs to this ID, but the parent
        // Laboratory record was missing. Preserve the catalogue's tenant ID
        // and move only the accidental empty seed tenant's users to it.
        const emptySeedLab = await Laboratory.findOne({ code: 'SKDC' });
        if (emptySeedLab) {
          emptySeedLab.code = `SKDC-ORPHAN-${String(emptySeedLab._id).slice(-6).toUpperCase()}`;
          await emptySeedLab.save();
          await User.updateMany(
            { laboratoryId: emptySeedLab._id },
            { $set: { laboratoryId: new mongoose.Types.ObjectId(env.LABORATORY_ID) } }
          );
          logger.warn(`[Seeder] Moved users from empty seed laboratory ${emptySeedLab._id} to legacy laboratory ${env.LABORATORY_ID}.`);
        }

        lab = await Laboratory.create({
          _id: new mongoose.Types.ObjectId(env.LABORATORY_ID),
          name: 'Shree Krishna Diagnostic Center (SKDC)',
          code: 'SKDC',
          address: 'Shop No. 7, 8, BP Square, Kalyanipuram, Haibat Mau Mawaiya, Near SGPGI, Raebareli Road, Lucknow - 226014',
          phones: ['7380529916', '8188826799'],
          email: 'shreekrishnadiagnostic1feb2024@gmail.com',
          medicalCertificate: '',
          authorisedSignatory: 'Dr. Iqra Sheikh, M.B.B.S., M.D. (Path)',
          letterheadAssetUrl: '/skdc-report-letterhead.jpg',
          watermarkAssetUrl: '/skdc-report-watermark.jpg',
        });
        logger.info(`[Seeder] Repaired missing legacy laboratory ${env.LABORATORY_ID} with ${legacyTestCount} tests and ${legacyGroupCount} groups.`);
      }
    }

    if (!lab) lab = await Laboratory.findOne({ code: 'SKDC' });
    if (!lab) lab = await Laboratory.findOne({ code: 'CCPL' });
    const isLegacyLab = Boolean(lab && lab.code !== 'SKDC');

    if (!lab) {
      lab = await Laboratory.create({
        name: 'Shree Krishna Diagnostic Center (SKDC)',
        code: 'SKDC',
        address: 'Shop No. 7, 8, BP Square, Kalyanipuram, Haibat Mau Mawaiya, Near SGPGI, Raebareli Road, Lucknow - 226014',
        phones: ['7380529916', '8188826799'],
        email: 'shreekrishnadiagnostic1feb2024@gmail.com',
        medicalCertificate: '',
        authorisedSignatory: 'Dr. Iqra Sheikh, M.B.B.S., M.D. (Path)',
        letterheadAssetUrl: '/skdc-report-letterhead.jpg',
        watermarkAssetUrl: '/skdc-report-watermark.jpg',
      });
      logger.info('[Seeder] Default Laboratory SKDC created.');
    } else if (isLegacyLab) {
      lab.name = 'Shree Krishna Diagnostic Center (SKDC)';
      lab.code = 'SKDC';
      lab.address = 'Shop No. 7, 8, BP Square, Kalyanipuram, Haibat Mau Mawaiya, Near SGPGI, Raebareli Road, Lucknow - 226014';
      lab.phones = ['7380529916', '8188826799'];
      lab.email = 'shreekrishnadiagnostic1feb2024@gmail.com';
      lab.authorisedSignatory = 'Dr. Iqra Sheikh, M.B.B.S., M.D. (Path)';
      lab.letterheadAssetUrl = '/skdc-report-letterhead.jpg';
      lab.watermarkAssetUrl = '/skdc-report-watermark.jpg';
      await lab.save();
      logger.info('[Seeder] Legacy CCPL laboratory upgraded to SKDC.');
    }

    // Default admin user
    let admin = await User.findOne({ username: 'admin', laboratoryId: lab._id }).select('+password');
    if (!admin) {
      admin = await User.create({
        laboratoryId: lab._id,
        name: 'Super Administrator',
        username: 'admin',
        email: 'admin@skdc.in',
        password: 'skdc@2026', // Hashed by User model pre-save hook
        role: ROLES.ADMINISTRATOR,
      });
      logger.info('[Seeder] Default admin user (admin / skdc@2026) created.');
    } else {
      // Only migrate the known copied-demo password. Later administrator password
      // changes remain untouched on every server restart.
      const usesLegacyPassword = await admin.comparePassword('CCPL@2026');
      if (usesLegacyPassword) {
        admin.password = 'skdc@2026';
        admin.email = 'admin@skdc.in';
        await admin.save();
        logger.info('[Seeder] Legacy administrator credentials upgraded for SKDC.');
      }
    }

    // Default pathologist user
    let pathologist = await User.findOne({ username: 'pathologist', laboratoryId: lab._id });
    if (!pathologist) {
      pathologist = await User.create({
        laboratoryId: lab._id,
        name: 'Dr. Iqra Sheikh',
        username: 'pathologist',
        email: 'pathologist@skdc.in',
        password: 'skdc@2026',
        role: ROLES.PATHOLOGIST,
      });
      logger.info('[Seeder] Default pathologist user created.');
    }

    // Default doctors
    for (const doc of DEFAULT_DOCTORS) {
      const exists = await Doctor.findOne({ laboratoryId: lab._id, name: doc.name });
      if (!exists) {
        await Doctor.create({
          laboratoryId: lab._id,
          ...doc,
        });
      }
    }
    logger.info('[Seeder] Default doctors seeded.');

    // Default tests
    for (const testData of CURATED_TESTS) {
      const exists = await Test.findOne({ laboratoryId: lab._id, name: testData.name });
      if (!exists) {
        await Test.create({
          laboratoryId: lab._id,
          ...testData,
        });
      }
    }
    logger.info('[Seeder] Curated tests catalogue seeded.');

    // Default test groups
    for (const groupData of CURATED_GROUPS) {
      const exists = await TestGroup.findOne({ laboratoryId: lab._id, code: groupData.code });
      if (!exists) {
        const tests = await Test.find({
          laboratoryId: lab._id,
          name: { $in: groupData.testNames },
        }).select('_id');

        await TestGroup.create({
          laboratoryId: lab._id,
          code: groupData.code,
          name: groupData.name,
          description: groupData.description,
          category: groupData.category,
          testNames: groupData.testNames,
          testIds: tests.map((t) => t._id),
        });
      }
    }
    logger.info('[Seeder] Curated test groups seeded.');

    return lab;
  } catch (error) {
    logger.error('[Seeder] Error during seeding:', error);
    throw error;
  }
};

module.exports = {
  seedInitialData,
};
