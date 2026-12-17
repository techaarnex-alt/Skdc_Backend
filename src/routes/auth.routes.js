const express = require('express');
const router = express.Router();
const authController = require('../controllers/auth.controller');
const { authenticate, optionalAuth } = require('../middlewares/auth');
const validateRequest = require('../middlewares/validate');
const {
  loginSchema,
  forgetPasswordSchema,
  resetPasswordSchema,
  updateProfileSchema,
} = require('../validators/auth.validator');
const env = require('../config/env');
const ApiError = require('../utils/ApiError');
const rateLimit = require('express-rate-limit');

const credentialLimit = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 20, skipSuccessfulRequests: true,
  message: { success: false, message: 'Too many attempts. Try again later.' },
});

function cookieRequest(req, res, next) {
  res.set('Cache-Control', 'no-store');
  const origin = req.get('Origin');
  // A custom header forces a preflight for cross-origin cookie requests.
  // Keep JSON login and bearer-only logout compatible with existing clients.
  const legacy = (req.path.endsWith('/login') && req.is('application/json')) ||
    (req.path.endsWith('/logout') && !req.headers.cookie && req.get('Authorization'));
  if ((origin && !env.CLIENT_URL.includes(origin)) ||
      (!legacy && req.get('X-SKDC-CSRF') !== '1')) {
    return next(ApiError.forbidden('Untrusted authentication request'));
  }
  next();
}

/**
 * @openapi
 * /api/v1/auth/refresh:
 *   post:
 *     summary: Rotate the HttpOnly cookie and issue a 15-minute access token
 *     tags: [Authentication]
 *     parameters:
 *       - { name: X-SKDC-CSRF, in: header, required: true, schema: { type: string, enum: ['1'] } }
 *     responses:
 *       200: { description: Rotated refresh cookie and new access token }
 *       401: { description: Session invalid or expired }
 *       403: { description: Untrusted request }
 *       409: { description: Concurrent rotation }
 * /api/v1/auth/activity:
 *   post:
 *     summary: Record foreground user interaction within an active session
 *     tags: [Authentication]
 *     security: [{ BearerAuth: [] }]
 *     responses:
 *       200: { description: Session deadlines }
 *       401: { description: Session invalid or expired }
 */
router.post('/refresh', cookieRequest, authController.refresh);
router.post('/activity', authenticate, authController.activity);
router.post(['/forget-password', '/forgot-password', '/password-reset', '/reset-password', '/change-password'], credentialLimit);

/**
 * @openapi
 * /api/v1/auth/login:
 *   post:
 *     summary: User login
 *     description: Authenticate laboratory staff and receive JWT access token.
 *     tags:
 *       - Authentication
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/LoginRequest'
 *     responses:
 *       200:
 *         description: Login successful
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardSuccessResponse'
 *       401:
 *         description: Invalid credentials
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardErrorResponse'
 */
router.post('/login', cookieRequest, credentialLimit, validateRequest(loginSchema), authController.login);

/**
 * @openapi
 * /api/v1/auth/logout:
 *   post:
 *     summary: User logout
 *     parameters:
 *       - { name: X-SKDC-CSRF, in: header, required: true, schema: { type: string, enum: ['1'] } }
 *     description: Invalidate active user session and log audit event.
 *     tags:
 *       - Authentication
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: Logout successful
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardSuccessResponse'
 */
router.post('/logout', cookieRequest, optionalAuth, authController.logout);

/**
 * @openapi
 * /api/v1/auth/forget-password:
 *   post:
 *     summary: Request password reset OTP
 *     description: Generates a 6-digit OTP, stores its expiration (10 mins), and sends an email via EmailJS.
 *     tags:
 *       - Authentication
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/ForgetPasswordRequest'
 *     responses:
 *       200:
 *         description: OTP generated and sent
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardSuccessResponse'
 *       404:
 *         description: Account not found
 */
router.post('/forget-password', validateRequest(forgetPasswordSchema), authController.forgetPassword);
router.post('/forgot-password', validateRequest(forgetPasswordSchema), authController.forgetPassword);

/**
 * @openapi
 * /api/v1/auth/password-reset:
 *   post:
 *     summary: Reset password with OTP
 *     description: Validates the 6-digit OTP and resets the user password.
 *     tags:
 *       - Authentication
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/ResetPasswordRequest'
 *     responses:
 *       200:
 *         description: Password reset successful
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardSuccessResponse'
 *       400:
 *         description: Invalid or expired OTP
 */
router.post('/password-reset', validateRequest(resetPasswordSchema), authController.resetPassword);
router.post('/reset-password', validateRequest(resetPasswordSchema), authController.resetPassword);
router.post('/change-password', validateRequest(resetPasswordSchema), authController.resetPassword);

/**
 * @openapi
 * /api/v1/me:
 *   get:
 *     summary: Get current authenticated user profile
 *     description: Retrieve current user identity, role, and laboratory context.
 *     tags:
 *       - Authentication
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: User profile retrieved
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardSuccessResponse'
 *       401:
 *         description: Unauthorized
 */
router.get('/me', authenticate, authController.getMe);

/**
 * @openapi
 * /api/v1/auth/profile:
 *   put:
 *     summary: Update authenticated user profile
 *     description: Update name, username, email, phone number, address, and authorised signatory. Requires valid token.
 *     tags:
 *       - Authentication
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name: { type: string, example: 'Super Administrator' }
 *               fullName: { type: string, example: 'Super Administrator' }
 *               username: { type: string, example: 'admin' }
 *               email: { type: string, example: 'admin@skdc.in' }
 *               phone: { type: string, example: '7380529916, 8188826799' }
 *               phones: { type: array, items: { type: string } }
 *               phoneNumber: { type: string }
 *               address: { type: string, example: 'BP Square, Kalyanipuram, Lucknow' }
 *               authorisedSignatory: { type: string, example: 'Dr. Iqra Sheikh, M.B.B.S., M.D. (Path)' }
 *     responses:
 *       200:
 *         description: User profile updated successfully
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardSuccessResponse'
 *       400:
 *         description: Validation error or username already taken
 *       401:
 *         description: Unauthorized - token missing or invalid
 */
router.put('/profile', authenticate, validateRequest(updateProfileSchema), authController.updateProfile);
router.patch('/profile', authenticate, validateRequest(updateProfileSchema), authController.updateProfile);
router.put('/me', authenticate, validateRequest(updateProfileSchema), authController.updateProfile);
router.patch('/me', authenticate, validateRequest(updateProfileSchema), authController.updateProfile);

module.exports = router;
