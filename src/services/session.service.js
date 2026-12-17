const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const env = require('../config/env');
const Session = require('../models/AuthSession');
const User = require('../models/User');
const ApiError = require('../utils/ApiError');

const IDLE = 30 * 60 * 1000;
const MAX = 7 * 24 * 60 * 60 * 1000;
const secure = env.NODE_ENV === 'production' || process.env.AUTH_COOKIE_SECURE === 'true';
const name = secure ? '__Host-skdc-refresh' : 'skdc-refresh';
const options = { path: '/', httpOnly: true, secure, sameSite: process.env.AUTH_COOKIE_SAMESITE || 'lax' };
if (!['strict', 'lax', 'none'].includes(options.sameSite) || (!secure && options.sameSite === 'none')) {
  throw new Error('Invalid AUTH_COOKIE_SAMESITE. Cross-site cookies require HTTPS.');
}
const hash = token => crypto.createHash('sha256').update(token).digest('hex');
// Authenticate the family identifier before using a stale token as evidence of replay.
const mac = value => crypto.createHmac('sha256', env.JWT_SECRET).update('refresh:' + value).digest('base64url');
const invalid = () => ApiError.unauthorized('Session expired or invalid', 'SESSION_INVALID');
const active = now => ({ revokedAt: null, expiresAt: { $gt: now }, idleUntil: { $gt: now } });

function read(req) {
  const prefix = name + '=';
  const token = req.headers.cookie?.split(/;\s*/).find(c => c.startsWith(prefix))?.slice(prefix.length);
  if (!token || !/^[a-f0-9]{24}\.[\w-]{43}\.[\w-]{43}$/.test(token)) return null;
  const [sid, nonce, signature] = token.split('.');
  if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(mac(sid + '.' + nonce)))) return null;
  return { sid, tokenHash: hash(token) };
}

function generate(sid) {
  const value = sid + '.' + crypto.randomBytes(32).toString('base64url');
  return value + '.' + mac(value);
}

function issue(res, session, user, token) {
  const sid = String(session._id);
  const access = jwt.sign({
    id: user._id, username: user.username, role: user.role,
    laboratoryId: user.laboratoryId?._id || user.laboratoryId, sid,
  }, env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '15m', jwtid: crypto.randomUUID() });
  res.cookie(name, token, { ...options, expires: session.expiresAt });
  return { token: access, sessionId: sid, ...deadlines(session) };
}

function deadlines(session) {
  return { idleUntil: +session.idleUntil, expiresAt: +session.expiresAt, serverTime: Date.now() };
}

async function start(req, res, user) {
  const previous = read(req);
  if (previous) await revoke(previous.sid);
  const now = Date.now();
  const session = new Session({ userId: user._id, idleUntil: new Date(now + IDLE), expiresAt: new Date(now + MAX) });
  const token = generate(session._id);
  session.tokenHash = hash(token);
  await session.save();
  return issue(res, session, user, token);
}

async function refresh(req, res) {
  const cookie = read(req);
  if (!cookie) throw invalid();
  const { sid, tokenHash } = cookie;
  if (req.get('X-Session-Id') && req.get('X-Session-Id') !== sid) throw invalid();
  const family = await Session.findOne({ _id: sid, ...active(new Date()) }).select('userId');
  if (!family) throw invalid();
  const user = await User.findById(family.userId);
  if (!user?.isActive) {
    await revoke(sid);
    throw invalid();
  }
  const next = generate(sid);
  const now = new Date();
  // Atomic compare-and-swap. Rotation never extends either session deadline.
  const session = await Session.findOneAndUpdate(
    { _id: sid, tokenHash, ...active(now) },
    { $set: { tokenHash: hash(next), previousHash: tokenHash, rotatedAt: now } }, { returnDocument: 'after' });
  if (!session) {
    const current = await Session.findOne({ _id: sid, ...active(now) });
    if (current) {
      // Two tabs may have sent the same cookie. Never return credentials to the loser.
      if (current.previousHash === tokenHash && +current.rotatedAt > +now - 5000) {
        throw ApiError.conflict('Refresh already completed in another tab.');
      }
      await revoke(sid);
    }
    throw invalid();
  }
  return issue(res, session, user, next);
}

async function verify(authHeader) {
  const token = /^Bearer (\S+)$/.exec(authHeader || '')?.[1];
  if (!token) throw ApiError.unauthorized('Authentication token is required', 'ACCESS_INVALID');
  let claims;
  try {
    claims = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'], maxAge: '15m' });
  } catch (err) {
    throw ApiError.unauthorized('Access token expired or invalid', err.name === 'TokenExpiredError' ? 'ACCESS_EXPIRED' : 'ACCESS_INVALID');
  }
  if (!claims.sid || !claims.id) throw invalid();
  const [user, session] = await Promise.all([
    User.findById(claims.id),
    Session.exists({ _id: claims.sid, userId: claims.id, ...active(new Date()) }),
  ]);
  if (!session || !user?.isActive) throw invalid();
  return { user, sid: claims.sid };
}

async function activity(sid) {
  const now = new Date();
  const session = await Session.findOneAndUpdate({ _id: sid, ...active(now) },
    { $max: { idleUntil: new Date(+now + IDLE) } }, { returnDocument: 'after' });
  if (!session) throw invalid();
  return deadlines(session);
}

const revoke = sid => Session.updateOne({ _id: sid, revokedAt: null }, { $set: { revokedAt: new Date() } });
const revokeUser = userId => Session.updateMany({ userId, revokedAt: null }, { $set: { revokedAt: new Date() } });

async function logout(req, res) {
  const cookie = read(req);
  const sid = req.sessionId || cookie?.sid;
  if (req.get('X-Session-Id') && sid && req.get('X-Session-Id') !== sid) return;
  if (sid) await revoke(sid);
  if (!cookie || sid === cookie.sid) res.clearCookie(name, options);
}

module.exports = { start, refresh, verify, activity, logout, revokeUser };
