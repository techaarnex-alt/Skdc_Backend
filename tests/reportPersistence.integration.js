const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const fixture = require('./authFixture');

test('Widal stays Final after reads, refresh and rejected corrections', () => fixture(async ({ app, user, credentials }) => {
  const Report = require('../src/models/Report');
  user.role = 'pathologist';
  await user.save();
  process.env.REPORT_FINALISE_HASH = require('bcryptjs').hashSync('synthetic', 4);
  const api = request(app);
  const login = await api.post('/api/v1/auth/login').send(credentials).expect(200);
  const auth = req => req.auth(login.body.data.token, { type: 'bearer' });
  const report = await Report.create({
    laboratoryId: user.laboratoryId, patientId: user._id, reportNumber: 'WIDAL-01',
    patientSnapshot: { name: 'Synthetic', age: 35, gender: 'Male' },
    bookedServices: [{ serviceId:'w', bookableTestId:'widal', name:'Widal Test', rateSnapshot:0 }],
    items: ['O (TO)', 'H (TH)', 'A, H (AH)', 'B, H (BH)'].map(suffix => ({
      bookedServiceId:'w', testNameSnapshot:'Widal Salmonella typhi ' + suffix, inputType:'numeric'
    }))
  });
  const base = '/api/v1/reports';
  const url = base + '/' + report.id;
  const items = report.items.map((row, i) => ({ reportItemId:row.id,
    widal:{ cells:['+','-','+','-','+','-'], result:i ? '' : 'Negative' } }));
  const finish = (version, extra = {}) => auth(api.post(url + '/finalize')).send({
    items, expectedVersion:version, finalisationPassword:'synthetic', ...extra,
  });
  const first = (await finish(report.version).expect(200)).body.data;
  const check = async version => {
    const read = (await auth(api.get(url)).expect(200)).body.data;
    assert.equal(read.status, 'Final');
    assert.equal(read.version, version);
    assert.equal(read.items[0].widal.result, 'Negative');
    for (const status of ['Final', 'Draft']) {
      const list = (await auth(api.get(base).query({ status, page:1, limit:100 })).expect(200)).body.data;
      assert.equal(list.some(r => r._id === report.id), status === 'Final');
    }
  };
  await check(first.version);
  const correction = { correctFinal:true };
  await auth(api.post(url + '/results/preview')).send({ ...correction, items, expectedVersion:first.version }).expect(200);
  await finish(first.version, { ...correction, finalisationPassword:'wrong' }).expect(403);
  await finish(first.version, { ...correction, items:[{ ...items[0], widal:{ cells:Array(6).fill('') } }] }).expect(400);
  await check(first.version);
  items[1].widal.cells[1] = '+';
  const corrected = (await finish(first.version, correction).expect(200)).body.data;
  assert.equal(corrected.items[1].widal.cells[1], '+');
  assert.equal(corrected.finalizedRevisions[0].items[1].widal.cells[1], '-');
  await finish(first.version, correction).expect(409);
  await check(corrected.version);
}));
