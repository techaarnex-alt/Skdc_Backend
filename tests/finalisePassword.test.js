const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const guard = require('../src/middlewares/finalisePassword');

test('finalisation requires a password and removes it before processing report data', async t => {
  const previous = process.env.REPORT_FINALISE_HASH;
  t.after(() => {
    if (previous === undefined) delete process.env.REPORT_FINALISE_HASH;
    else process.env.REPORT_FINALISE_HASH = previous;
  });
  const app = express();
  app.post('/finalize', express.json(), (req, res, next) => {
    req.user = { _id: 'reviewer' };
    next();
  }, ...guard, (req, res) => res.json(req.body));
  app.use((err, req, res, next) => res.sendStatus(err.statusCode || 500));
  const send = finalisationPassword => request(app).post('/finalize').send({ finalisationPassword, expectedVersion: 1 });
  delete process.env.REPORT_FINALISE_HASH;
  await send('sample').expect(500);
  process.env.REPORT_FINALISE_HASH = bcrypt.hashSync('sample', 4);
  await send().expect(403);
  await send('wrong').expect(403);
  await send('sample').expect(200, { expectedVersion: 1 });
  for (let i = 0; i < 8; i++) await send('wrong').expect(403);
  await send('wrong').expect(429);
});
