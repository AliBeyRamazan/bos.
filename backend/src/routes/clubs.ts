import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.js';
import { clubMemberParamSchema, clubMemberSchema, clubSchema, clubSessionSchema, entityIdParamSchema, validateRequestBody, validateRequestParams } from '../middleware/validation.js';
import { addClubMember, createClub, deleteClub, getClubInsights, listClubs, removeClubMember, saveClubSession, updateClub } from '../services/clubs.js';
import { requireDataCategory, requireRight } from '../middleware/accessControl.js';

const router = Router();

// Clubs are run by leadership: they see and change them; the routes are closed to everyone else.
router.use(authMiddleware, requireDataCategory('CLUBS'));
// Reading needs Dərnəklər, any change "Dəyişmə" there.
router.use((req, res, next) => requireRight('clubs', req.method === 'GET' ? 'view' : 'edit')(req, res, next));

router.get('/', listClubs);
router.post('/', validateRequestBody(clubSchema), createClub);
router.put('/:id', validateRequestParams(entityIdParamSchema), validateRequestBody(clubSchema), updateClub);
router.delete('/:id', validateRequestParams(entityIdParamSchema), deleteClub);
router.post('/:id/members', validateRequestParams(entityIdParamSchema), validateRequestBody(clubMemberSchema), addClubMember);
router.post('/:id/sessions', validateRequestParams(entityIdParamSchema), validateRequestBody(clubSessionSchema), saveClubSession);
router.get('/:id/insights', validateRequestParams(entityIdParamSchema), getClubInsights);
router.delete('/:id/members/:studentId', validateRequestParams(clubMemberParamSchema), removeClubMember);

export default router;
