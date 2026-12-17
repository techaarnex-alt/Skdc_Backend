const sessions = require('../services/session.service');
const ApiError = require('../utils/ApiError');
const ERROR_CODES = require('../constants/errorCodes');
async function authenticate(req, res, next) {
  const { user, sid } = await sessions.verify(req.headers.authorization);
  req.user = user;
  req.sessionId = sid;
  req.laboratoryId = user.laboratoryId;
  next();
}

const authorize = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return next(ApiError.unauthorized('User not authenticated'));
    }

    if (allowedRoles.length && !allowedRoles.includes(req.user.role)) {
      return next(
        ApiError.forbidden(
          `User with role '${req.user.role}' is not authorized to access this resource`,
          ERROR_CODES.FORBIDDEN
        )
      );
    }

    next();
  };
};

const optionalAuth = async (req, res, next) => {
  try {
    await authenticate(req, res, next);
  } catch (error) {
    if (error.statusCode !== 401) return next(error);
    next();
  }
};

module.exports = {
  authenticate,
  authorize,
  optionalAuth,
};
