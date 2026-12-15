import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.js';
import {
  protectTargetAccount,
  requireAdmin,
  requireAnyRight,
  requireDataCategory,
  requireRight,
} from '../middleware/accessControl.js';
import { auditLogger } from '../middleware/logging.js';
import { adminAbuseDetector } from '../middleware/suspicious.js';
import {
  listKafedras,
  createKafedra,
  updateKafedra,
  deleteKafedra,
  listSubjects,
  createSubject,
  updateSubject,
  deleteSubject,
  listTeachers,
  createTeacher,
  updateTeacher,
  deleteTeacher,
  deactivateTeacher,
  reactivateTeacher,
  importTeachers,
  checkTeacherImport,
  endTeacherSessions,
} from '../services/admin.js';
import { getAdminOverview } from '../services/adminOverview.js';
import { updateSettings } from '../services/settingsService.js';
import { personnelOf } from '../security/accessControl.js';
import { replaceCalendar, replaceRooms, updateSubjectPlan } from '../services/referenceData.js';
import { importCatalog } from '../services/catalogImport.js';
import {
  validateRequestBody,
  validateRequestParams,
  kafedraCreateSchema,
  subjectCreateSchema,
  teacherCreateSchema,
  teacherUpdateSchema,
  protectAdminFields,
  entityIdParamSchema,
} from '../middleware/validation.js';

import { getDatabase } from '../database/init.js';

const router = Router();

router.use(authMiddleware, requireAdmin);
router.use(auditLogger);
router.use(adminAbuseDetector);

router.get('/overview', requireDataCategory('ANALYTICS_REPORTS'), requireRight('management.overview'), getAdminOverview);
router.put('/settings', requireDataCategory('SYSTEM_CONFIG'), requireRight('management.settings', 'edit'), validateRequestBody({ settings: { type: 'object' }, lifecycle: { type: 'object' } }), updateSettings);
router.put('/calendar', requireDataCategory('CATALOG'), requireRight(['management.calendar', 'schedule'], 'edit'), validateRequestBody({ events: { type: 'array', required: true } }), replaceCalendar);
router.put('/rooms', requireDataCategory('CATALOG'), requireRight(['management.settings', 'schedule'], 'edit'), validateRequestBody({ rooms: { type: 'array', required: true } }), replaceRooms);
router.put('/subjects/:id/plan', requireDataCategory('CATALOG'), requireRight(['management.catalog', 'schedule'], 'edit'), validateRequestParams(entityIdParamSchema), validateRequestBody({ plan: { type: 'array', required: true } }), updateSubjectPlan);
// The lists the account forms choose from (ranks, positions with their rights).
router.get('/personnel', requireDataCategory('CATALOG'), requireRight(['management.accounts', 'management.catalog']), (_req, res) => res.json(personnelOf(getDatabase())));
router.get('/kafedras', requireDataCategory('CATALOG'), requireRight(['management.overview', 'management.accounts', 'management.catalog', 'management.students']), listKafedras);
router.post('/kafedras', requireDataCategory('CATALOG'), requireRight('management.catalog', 'edit'), validateRequestBody(kafedraCreateSchema), createKafedra);
router.put('/kafedras/:id', requireDataCategory('CATALOG'), requireRight('management.catalog', 'edit'), validateRequestParams(entityIdParamSchema), validateRequestBody(kafedraCreateSchema), updateKafedra);
router.delete('/kafedras/:id', requireDataCategory('CATALOG'), requireRight('management.catalog', 'edit'), validateRequestParams(entityIdParamSchema), deleteKafedra);

router.get('/subjects', requireDataCategory('CATALOG'), requireAnyRight([['management.overview', 'view'], ['management.accounts', 'view'], ['management.catalog', 'view'], ['schedule', 'edit']]), listSubjects);
router.post('/subjects', requireDataCategory('CATALOG'), requireRight('management.catalog', 'edit'), validateRequestBody(subjectCreateSchema), createSubject);
router.put('/subjects/:id', requireDataCategory('CATALOG'), requireRight('management.catalog', 'edit'), validateRequestParams(entityIdParamSchema), validateRequestBody(subjectCreateSchema), updateSubject);
router.delete('/subjects/:id', requireDataCategory('CATALOG'), requireRight('management.catalog', 'edit'), validateRequestParams(entityIdParamSchema), deleteSubject);
// Kafedras, subjects and platoons from the electronic timetable's backup (only what is missing).
router.post('/catalog/import/check', requireDataCategory('CATALOG'), requireRight('management.catalog', 'edit'), (req, res) => importCatalog(req, res, true));
router.post('/catalog/import', requireDataCategory('CATALOG'), requireRight('management.catalog', 'edit'), (req, res) => importCatalog(req, res));

// Every account with its contacts: İdarəetmə's; Dərnəklər and Dərs cədvəli need it only to change
// things (a club's leader, the timetable's teachers).
router.get('/teachers', requireDataCategory('ACCOUNTS'), requireAnyRight([['management.overview', 'view'], ['management.accounts', 'view'], ['management.catalog', 'view'], ['clubs', 'edit'], ['schedule', 'edit']]), listTeachers);
router.post('/teachers', requireDataCategory('ACCOUNTS'), requireRight('management.accounts', 'edit'), protectAdminFields, validateRequestBody(teacherCreateSchema), createTeacher);
router.post('/teachers/import/check', requireDataCategory('ACCOUNTS'), requireRight('management.accounts', 'edit'), checkTeacherImport);
router.post('/teachers/import', requireDataCategory('ACCOUNTS'), requireRight('management.accounts', 'edit'), (req, res) => importTeachers(req, res));
router.post('/teachers/:id/sessions/end', requireDataCategory('ACCOUNTS'), requireRight('management.accounts', 'edit'), validateRequestParams(entityIdParamSchema), protectTargetAccount, endTeacherSessions);
router.put('/teachers/:id', requireDataCategory('ACCOUNTS'), requireRight('management.accounts', 'edit'), validateRequestParams(entityIdParamSchema), protectTargetAccount, protectAdminFields, validateRequestBody(teacherUpdateSchema), updateTeacher);
router.post('/teachers/:id/deactivate', requireDataCategory('ACCOUNTS'), requireRight('management.accounts', 'edit'), validateRequestParams(entityIdParamSchema), protectTargetAccount, deactivateTeacher);
router.post('/teachers/:id/reactivate', requireDataCategory('ACCOUNTS'), requireRight('management.accounts', 'edit'), validateRequestParams(entityIdParamSchema), protectTargetAccount, reactivateTeacher);
router.delete('/teachers/:id', requireDataCategory('ACCOUNTS'), requireRight('management.accounts', 'edit'), validateRequestParams(entityIdParamSchema), protectTargetAccount, deleteTeacher);

export default router;
