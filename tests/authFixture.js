// Isolated mongod only. Never connect to the application's configured URI or run startup scripts.
const { spawn } = require('node:child_process');
const { mkdtemp } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createServer } = require('node:net');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const mongoose = require('mongoose');

async function fixture(run) {
  const dir = await mkdtemp(join(tmpdir(), 'skdc-auth-db-'));
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  probe.close();
  await once(probe, 'close');
  const child = spawn(process.env.MONGOD_PATH || 'mongod', [
    '--bind_ip', '127.0.0.1', '--port', String(port), '--dbpath', dir, '--wiredTigerCacheSizeGB', '0.25',
    '--replSet', 'isolatedTests'
  ], { windowsHide: true, stdio: ['ignore','pipe','inherit'] });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('mongod startup timeout')), 20000);
      child.on('error', reject);
      child.on('exit', code => { clearTimeout(timer); reject(Error('mongod exited: ' + code)); });
      child.stdout.on('data', data => {
        if (String(data).includes('Waiting for connections')) { clearTimeout(timer); resolve(); }
      });
    });
    const uri = 'mongodb://127.0.0.1:' + port + '/auth_test';
    const client = new mongoose.mongo.MongoClient(uri, { directConnection: true });
    try {
      await client.db('admin').command({ replSetInitiate: {
        _id: 'isolatedTests', members: [{ _id: 0, host: '127.0.0.1:' + port }],
      } });
    } finally {
      await client.close();
    }
    Object.assign(process.env, {
      MONGODB_URI: uri + '?replicaSet=isolatedTests', NODE_ENV: 'test',
      JWT_SECRET: randomBytes(32).toString('hex'), CLIENT_URL: 'http://localhost:5173',
      AUTH_COOKIE_SECURE: 'false', AUTH_COOKIE_SAMESITE: 'lax',
    });
    const app = require('../src/app');
    await mongoose.connect(process.env.MONGODB_URI);
    const lab = await mongoose.model('Laboratory').create({ name: 'Test', address: 'Test', code: 'TEST' });
    const credentials = { username: 'sessiontest', password: randomBytes(16).toString('hex') };
    const user = await mongoose.model('User').create({ laboratoryId: lab._id, name: 'Session test', ...credentials });
    await run({ app, credentials, user, Session: mongoose.model('AuthSession') });
  } finally {
    await mongoose.disconnect();
    child.kill();
  }
}
module.exports = fixture;
