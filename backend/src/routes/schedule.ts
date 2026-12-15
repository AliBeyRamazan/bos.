import { safeLogPath } from '../middleware/logging.js';
import { Router } from 'express';
import {
  listSchedule,
  getScheduleMeta,
  listScheduleTeachers,
  listCalendarEvents,
  importMidtermSchedule,
  listRooms,
  createScheduleEntry,
  updateScheduleEntry,
  deleteScheduleEntry,
  batchDeleteScheduleEntries,
  deleteScheduleByCourse,
  uploadSchedule,
} from '../services/schedule.js';
import { authMiddleware } from '../middleware/auth.js';
import { requireAdminOrInspector, requireDataCategory, requireRight } from '../middleware/accessControl.js';
import {
  validateRequestBody,
  validateRequestQuery,
  validateRequestParams,
  scheduleCreateSchema,
  scheduleUpdateSchema,
  scheduleListQuerySchema,
  scheduleBatchDeleteSchema,
  courseParamSchema,
  uuidParamSchema,
} from '../middleware/validation.js';
import multer from 'multer';
import path from 'path';
import { recordSuspicious } from '../utils/suspicious.js';

const allowedMimeTypes = new Set([
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/json',
  'text/json'
]);

const allowedExtensions = new Set(['.json', '.docx']);

// Kept in memory (5 MB at most): the file is parsed straight from the buffer, nothing is written to disk.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 5, parts: 6, fieldSize: 1024 },
  fileFilter: (req, file, cb) => {
    const unsafeNamePattern = /[<>"'`\\/\r\n]/;
    if (unsafeNamePattern.test(file.originalname || '')) {
      (req as any).fileValidationError = 'Fayl adı yolverilməz simvollar ehtiva edir';
      recordSuspicious('upload_unsafe_filename', {
        ip: req.ip || req.socket.remoteAddress,
        path: safeLogPath(req.originalUrl || req.url),
        filename: file.originalname,
      });
      return cb(null, false);
    }

    const extension = path.extname(file.originalname || '').toLowerCase();
    const mime = String(file.mimetype || '').toLowerCase();
    const mimeAllowed =
      allowedMimeTypes.has(mime) || mime === 'application/octet-stream' || mime === '';
    const isAllowed = allowedExtensions.has(extension) && mimeAllowed;

    if (!isAllowed) {
      (req as any).fileValidationError = 'Yalnız JSON və DOCX faylları qəbul edilir';
      recordSuspicious('upload_invalid_type', {
        ip: req.ip || req.socket.remoteAddress,
        path: safeLogPath(req.originalUrl || req.url),
        filename: file.originalname,
        mimetype: file.mimetype,
        extension,
      });
      return cb(null, false);
    }

    cb(null, true);
  }
});
import { cacheReport } from '../middleware/responseCache.js';
const router = Router();

router.get('/', authMiddleware, requireDataCategory('SCHEDULE'), cacheReport, validateRequestQuery(scheduleListQuerySchema), listSchedule);
router.get('/meta', authMiddleware, requireDataCategory('SCHEDULE'), cacheReport, getScheduleMeta);
router.get('/teachers', authMiddleware, requireDataCategory('SCHEDULE'), requireAdminOrInspector, requireRight('schedule'), listScheduleTeachers);
router.get('/calendar', authMiddleware, requireDataCategory('CATALOG'), listCalendarEvents);
router.get('/rooms', authMiddleware, requireDataCategory('CATALOG'), requireAdminOrInspector, requireRight(['schedule', 'management.settings']), listRooms);
router.post('/calendar/midterms', authMiddleware, requireDataCategory('CATALOG'), requireAdminOrInspector, requireRight('exams', 'edit'), importMidtermSchedule);
router.post('/', authMiddleware, requireDataCategory('SCHEDULE'), requireRight('schedule', 'edit'), validateRequestBody(scheduleCreateSchema), createScheduleEntry);
router.post('/batch-delete', authMiddleware, requireDataCategory('SCHEDULE'), requireRight('schedule', 'edit'), validateRequestBody(scheduleBatchDeleteSchema), batchDeleteScheduleEntries);
router.delete('/course/:course', authMiddleware, requireDataCategory('SCHEDULE'), requireRight('schedule', 'edit'), validateRequestParams(courseParamSchema), deleteScheduleByCourse);
router.put('/:id', authMiddleware, requireDataCategory('SCHEDULE'), requireRight('schedule', 'edit'), validateRequestParams(uuidParamSchema), validateRequestBody(scheduleUpdateSchema), updateScheduleEntry);
router.delete('/:id', authMiddleware, requireDataCategory('SCHEDULE'), requireRight('schedule', 'edit'), validateRequestParams(uuidParamSchema), deleteScheduleEntry);
// The role check runs before multer, so teachers never get a file read or parsed.
router.post('/upload', authMiddleware, requireDataCategory('SCHEDULE'), requireAdminOrInspector, requireRight('schedule', 'edit'), upload.single('file'), uploadSchedule);

export default router;
