const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const ApiError = require('../utils/ApiError');
const catchAsync = require('../utils/catchAsync');

const limitAttempts = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 10,
  keyGenerator: req => String(req.user._id),
  skipSuccessfulRequests: true,
  skipFailedRequests: false,
  requestWasSuccessful: (req, res) => res.statusCode !== 403,
  message: { success: false, message: 'Too many password attempts. Try again in five minutes.' },
});

const verifyPassword = catchAsync(async (req, res, next) => {
  const password = req.body?.finalisationPassword;
  if (req.body) delete req.body.finalisationPassword;
  const hash = process.env.REPORT_FINALISE_HASH;
  if (!hash) throw ApiError.internal('Report finalisation password is not configured.');
  if (typeof password !== 'string' || !password || Buffer.byteLength(password) > 72 ||
      !(await bcrypt.compare(password, hash))) {
    throw ApiError.forbidden('Incorrect finalisation password.', 'FINALISE_PASSWORD_INVALID');
  }
  next();
});

module.exports = [limitAttempts, verifyPassword];
