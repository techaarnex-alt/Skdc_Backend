const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const fixture = require('./authFixture');

test('text remarks retain multiline content and visibility across draft and final reads', () => fixture(async ({ app, user, credentials }) => {
  const Report = require('../src/models/Report');
  user.role = 'pathologist';
  await user.save();
  process.env.REPORT_FINALISE_HASH = require('bcryptjs').hashSync('synthetic', 4);
  const api = request(app);
  const login = await api.post('/api/v1/auth/login').send(credentials).expect(200);
  const auth = req => req.auth(login.body.data.token, { type: 'bearer' });
  const report = await Report.create({
    laboratoryId: user.laboratoryId, patientId: user._id, reportNumber: 'TEXT-01',
    patientSnapshot: { name: 'Synthetic', age: 35, gender: 'Male' },
    items: [{testNameSnapshot:'Count', inputType:'numeric'},
      {testNameSnapshot:'Picture', inputType:'text', optional:true}]
  });
  const url = '/api/v1/reports/' + report.id;
  const items = [{reportItemId:report.items[0].id, value:'3'},
    {reportItemId:report.items[1].id, value:'Line one\nLine two', showTextRemark:false}];
  const save = await auth(api.patch(url + '/results')).send({items, expectedVersion:report.version}).expect(200);
  const read = async () => (await auth(api.get(url)).expect(200)).body.data.items[1];
  assert.equal((await read()).showTextRemark, false);
  assert.equal((await read()).value, items[1].value);
  await auth(api.post(url + '/finalize')).send({items, expectedVersion:save.body.data.version,
    finalisationPassword:'synthetic'}).expect(200);
  assert.equal((await read()).showTextRemark, false);
  assert.equal((await read()).value, items[1].value);
}));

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
