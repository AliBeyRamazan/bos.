import { Router } from 'express';
import {
	listStudents,
	getStudentsMeta,
	searchStudents,
	getStudentProfile,
	listStudentNotes,
	createStudentNote,
	listArchivedStudents,
	getArchivedStudentProfile,
	addTeamToCourse,
	removeTeamFromCourse,
	importStudents,
	createStudent,
	updateStudent,
	updateStudentFamily,
	deleteStudent,
	bulkDeleteStudents,
	moveStudents,
	restoreArchivedStudent,
} from '../services/students.js';
import { requireAdmin, requireAdminOrInspector, requireDataCategory, requireRight } from '../middleware/accessControl.js';
import { authMiddleware } from '../middleware/auth.js';
import {
	validateRequestBody,
	validateRequestQuery,
	validateRequestParams,
	studentCreateSchema,
	studentUpdateSchema,
	studentFamilySchema,
	studentTeamConfigSchema,
	studentsListQuerySchema,
	studentSearchQuerySchema,
	studentNoteCreateSchema,
	studentBulkDeleteSchema,
	studentMoveSchema,
	studentImportSchema,
	courseTeamParamSchema,
	studentIdParamSchema,
	entityIdParamSchema,
} from '../middleware/validation.js';

import { cacheReport } from '../middleware/responseCache.js';
import { getPromotionPreview, promoteCourses } from '../services/promotion.js';
const router = Router();
// The cadet's card opens from these sections; its notes and family are written by those who keep the
// cadets (Kursant axtarışı or İdarəetmə → Kursantlar with "Dəyişmə"). Adding, changing, moving and
// deleting cadets and platoons is leadership's (İdarəetmə): inspectors have no İdarəetmə.
const PROFILE_PAGES = ['dashboard', 'journals', 'grades', 'attendance', 'free-work', 'exams', 'courses', 'student-search', 'alerts', 'archive'];
const CARD_EDITORS = ['student-search', 'management.students'];

router.get('/', authMiddleware, requireDataCategory('CADETS_CORE'), requireRight(['journal', 'journals', 'management.students']), validateRequestQuery(studentsListQuerySchema), listStudents);
router.get('/meta', authMiddleware, requireDataCategory('CADETS_CORE'), cacheReport, getStudentsMeta);
router.get('/search', authMiddleware, requireDataCategory('CADETS_CORE'), requireAdminOrInspector, requireRight(['student-search', 'clubs', 'management.students']), cacheReport, validateRequestQuery(studentSearchQuerySchema), searchStudents);
router.get('/archive', authMiddleware, requireDataCategory('ARCHIVE'), requireRight('archive'), validateRequestQuery(studentSearchQuerySchema), listArchivedStudents);
router.get('/archive/:id', authMiddleware, requireDataCategory('ARCHIVE'), requireRight('archive'), validateRequestParams(entityIdParamSchema), getArchivedStudentProfile);
router.post('/archive/:id/restore', authMiddleware, requireDataCategory('ARCHIVE'), requireRight('archive', 'edit'), validateRequestParams(entityIdParamSchema), restoreArchivedStudent);
router.get('/:id/notes', authMiddleware, requireDataCategory('CADETS_SENSITIVE_PII'), requireRight(PROFILE_PAGES), validateRequestParams(studentIdParamSchema), listStudentNotes);
router.post('/:id/notes', authMiddleware, requireDataCategory('CADETS_SENSITIVE_PII'), requireRight(CARD_EDITORS, 'edit'), validateRequestParams(studentIdParamSchema), validateRequestBody(studentNoteCreateSchema), createStudentNote);
router.get('/:id/profile', authMiddleware, requireDataCategory('CADETS_SENSITIVE_PII'), requireRight(PROFILE_PAGES), validateRequestParams(studentIdParamSchema), getStudentProfile);
router.post('/teams', authMiddleware, requireDataCategory('CADETS_CORE'), requireAdmin, requireRight('management.students', 'edit'), validateRequestBody(studentTeamConfigSchema), addTeamToCourse);
router.delete('/teams/:course/:team', authMiddleware, requireDataCategory('CADETS_CORE'), requireAdmin, requireRight('management.students', 'edit'), validateRequestParams(courseTeamParamSchema), removeTeamFromCourse);
// Promotion moves every course at once: admins only.
router.get('/promotion/preview', authMiddleware, requireDataCategory('CADETS_CORE'), requireAdmin, requireRight('management.students', 'edit'), getPromotionPreview);
router.post('/promote', authMiddleware, requireDataCategory('CADETS_CORE'), requireAdmin, requireRight('management.students', 'edit'), promoteCourses);
router.post('/import', authMiddleware, requireDataCategory('CADETS_CORE'), requireAdmin, requireRight('management.students', 'edit'), validateRequestBody(studentImportSchema), importStudents);
router.post('/bulk-delete', authMiddleware, requireDataCategory('CADETS_CORE'), requireAdmin, requireRight('management.students', 'edit'), validateRequestBody(studentBulkDeleteSchema), bulkDeleteStudents);
router.post('/move', authMiddleware, requireDataCategory('CADETS_CORE'), requireAdmin, requireRight('management.students', 'edit'), validateRequestBody(studentMoveSchema), moveStudents);
router.post('/', authMiddleware, requireDataCategory('CADETS_CORE'), requireAdmin, requireRight('management.students', 'edit'), validateRequestBody(studentCreateSchema), createStudent);
router.put('/:id/family', authMiddleware, requireDataCategory('CADETS_SENSITIVE_PII'), requireRight(CARD_EDITORS, 'edit'), validateRequestParams(studentIdParamSchema), validateRequestBody(studentFamilySchema), updateStudentFamily);
router.put('/:id', authMiddleware, requireDataCategory('CADETS_CORE'), requireAdmin, requireRight('management.students', 'edit'), validateRequestParams(studentIdParamSchema), validateRequestBody(studentUpdateSchema), updateStudent);
router.delete('/:id', authMiddleware, requireDataCategory('CADETS_CORE'), requireAdmin, requireRight('management.students', 'edit'), validateRequestParams(studentIdParamSchema), deleteStudent);

export default router;
