const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const request = require('supertest');

test('production cookie, credentialed CORS and CSRF checks without database access', async t => {
  Object.assign(process.env, {
    NODE_ENV: 'production', CLIENT_URL: 'https://app.example.test',
    JWT_SECRET: crypto.randomBytes(32).toString('hex'),
    AUTH_COOKIE_SECURE: 'false', AUTH_COOKIE_SAMESITE: 'lax',
  });
  const app = require('../src/app');
  const User = require('../src/models/User');
  const Session = require('../src/models/AuthSession');
  const AuditEvent = require('../src/models/AuditEvent');
  const user = new User({ name: 'Test', username: 'tester', role: 'administrator',
    laboratoryId: new (require('mongoose').Types.ObjectId)() });
  t.mock.method(User, 'findOne', () => ({ select: () => ({ populate: async () => user }) }));
  t.mock.method(user, 'comparePassword', async () => true);
  t.mock.method(user, 'save', async () => {});
  t.mock.method(Session.prototype, 'save', async () => {});
  t.mock.method(AuditEvent, 'create', async () => {});
  const login = origin => request(app).post('/api/v1/auth/login').set('Origin', origin)
    .send({ username: 'tester', password: 'example' });
  const result = await login(process.env.CLIENT_URL).expect(200);
  const cookie = result.headers['set-cookie'][0];
  assert.match(cookie, /^__Host-skdc-refresh=/);
  assert.match(cookie, /Path=\/; .*HttpOnly; Secure; SameSite=Lax/);
  assert.doesNotMatch(cookie, /Domain=/);
  assert.equal(result.headers['access-control-allow-origin'], process.env.CLIENT_URL);
  assert.equal(result.headers['access-control-allow-credentials'], 'true');
  const denied = await login('https://app.example.test.evil.invalid').expect(403);
  assert.equal(denied.headers['access-control-allow-origin'], undefined);
  await request(app).post('/api/v1/auth/logout').set('Cookie', cookie.split(';')[0]).expect(403);
  const preflight = await request(app).options('/api/v1/auth/refresh')
    .set('Origin', process.env.CLIENT_URL).set('Access-Control-Request-Method', 'POST')
    .set('Access-Control-Request-Headers', 'x-skdc-csrf,x-session-id').expect(204);
  assert.match(preflight.headers['access-control-allow-headers'], /X-SKDC-CSRF/);
});
