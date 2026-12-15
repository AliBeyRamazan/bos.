import { Router } from 'express';
import { login, logout, getProfile, getSessionStatus, keepSessionAlive, rotateSession, changeOwnPassword } from '../services/auth.js';
import { authMiddleware, authMiddlewareAllowMaintenance } from '../middleware/auth.js';
import { loginLimiter, sessionRotateLimiter } from '../middleware/rateLimiter.js';
import { validateRequestBody, loginSchema } from '../middleware/validation.js';
import { requireDataCategory } from '../middleware/accessControl.js';

const router = Router();

router.post('/login', requireDataCategory('AUTH_SESSIONS'), loginLimiter, validateRequestBody(loginSchema), login);
router.post('/logout', requireDataCategory('AUTH_SESSIONS'), authMiddlewareAllowMaintenance, logout);
router.get('/profile', requireDataCategory('AUTH_SESSIONS'), authMiddleware, getProfile);
router.get('/me', requireDataCategory('AUTH_SESSIONS'), authMiddleware, getProfile);
router.get('/session', requireDataCategory('AUTH_SESSIONS'), authMiddleware, getSessionStatus);
router.post('/session/keepalive', requireDataCategory('AUTH_SESSIONS'), authMiddleware, keepSessionAlive);
router.post('/session/rotate', requireDataCategory('AUTH_SESSIONS'), sessionRotateLimiter, authMiddleware, rotateSession);
// The owner's own password; a wrong current one counts like a failed sign-in.
router.post('/password', requireDataCategory('AUTH_SESSIONS'), loginLimiter, authMiddleware, validateRequestBody({ currentPassword: { type: 'string', required: true, max: 200 }, newPassword: { type: 'string', required: true, max: 200 } }), changeOwnPassword);

export default router;
