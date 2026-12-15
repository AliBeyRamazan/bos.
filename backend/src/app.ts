// The HTTP application: middleware, routes and error handling. server.ts starts it against PostgreSQL;
// the demo mode runs the same app in the browser on an in-memory database.
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { getConnection } from './database/postgres.js';
import { getBackupStatus } from './services/backupStatus.js';
import { httpMethodSecurity } from './middleware/httpMethodSecurity.js';
import { requestIdMiddleware, requestLogger, errorHandler } from './middleware/logging.js';
import { apiRequestLogMiddleware } from './middleware/apiRequestLog.js';
import { errorResponseFormatter } from './middleware/errorResponse.js';
import { metricsMiddleware } from './middleware/metrics.js';
import { burstDetector } from './middleware/suspicious.js';
import { apiLimiter } from './middleware/rateLimiter.js';
import { corsOptions } from './config/cors.js';
import { TRUST_PROXY } from './config/env.js';

import authRoutes from './routes/auth.js';
import adminRoutes from './routes/admin.js';
import studentRoutes from './routes/students.js';
import gradeRoutes from './routes/grades.js';
import attendanceRoutes from './routes/attendance.js';
import journalRoutes from './routes/journal.js';
import scheduleRoutes from './routes/schedule.js';
import statisticsRoutes from './routes/statistics.js';
import examRoutes from './routes/exams.js';
import monitoringRoutes from './routes/monitoring.js';
import requestRoutes from './routes/requests.js';
import aiRoutes from './routes/ai.js';
import archiveRoutes from './routes/archive.js';
import auditRoutes from './routes/audit.js';
import alertRoutes from './routes/alerts.js';
import clubRoutes from './routes/clubs.js';
import categoryRoutes from './routes/categories.js';
import { requireDataCategory, requireRight } from './middleware/accessControl.js';
import { auditTrail } from './services/auditLog.js';
import { getDatabase, getQueryRunner } from './database/init.js';
import { applyAcademySettings } from './services/academySettings.js';
import { getSettings } from './services/settingsService.js';
import { authMiddleware, optionalAuthMiddleware } from './middleware/auth.js';
import systemRoutes from './routes/system.js';
import { noteWriteBy } from './middleware/responseCache.js';

export function createV1HealthHandler(resolveRunner = getQueryRunner) {
  return async function v1HealthHandler(_req: express.Request, res: express.Response) {
    const timestamp = new Date().toISOString();
    const runner = resolveRunner();
    if (!runner) {
      return res.json({ status: 'ok', database: { status: 'memory' }, timestamp });
    }
    try {
      await runner.query('SELECT 1 AS ok');
      return res.json({ status: 'ok', database: { status: 'connected' }, timestamp });
    } catch {
      return res.status(503).json({ status: 'degraded', database: { status: 'unavailable' }, timestamp });
    }
  };
}

export function createApp() {
  const app = express();

  // Hide Express signature in responses (including OPTIONS)
  app.disable('x-powered-by');

  // Without this every client behind the reverse proxy shares one req.ip, so the login limiter
  // would lock out the whole academy after 50 bad attempts.
  app.set('trust proxy', TRUST_PROXY);
  // 'true' trusts X-Forwarded-For from anyone: a client could then pick the address the login limits
  // count. Name the proxy (loopback, a hop count or its address) instead.
  if (TRUST_PROXY === true) console.warn('[security] TRUST_PROXY=true trusts every X-Forwarded-For header; set loopback, a hop count or the proxy address');

  // Middleware
  // The API answers with JSON and files only, so its responses may load and embed nothing. The web
  // page itself gets its policy from the web server (see DEPLOYMENT.md).
  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'none'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  }));

  // CORS
  app.use(cors(corsOptions));

  // Request correlation
  app.use(requestIdMiddleware);

  // Request burst detection
  app.use(burstDetector);

  // Per-client request limit for the whole API (login has its own stricter limiter)
  app.use('/api', apiLimiter);

  // HTTP Method Security
  app.use(httpMethodSecurity);

  // Request metrics
  app.use(metricsMiddleware);

  // Request logging
  app.use(requestLogger);

  // Normalize error responses
  app.use(errorResponseFormatter);

  // Body parsing. Ordinary requests are small; 1 MB leaves room for a large cadet import while a
  // single request can no longer push megabytes of text into the journal. File uploads (schedule)
  // go through multer with their own limits.
  // A table PDF carries the rows shown on screen (up to 5000, capped again in the handler).
  app.use('/api/statistics/export/table-pdf', express.json({ limit: '6mb' }));
  // Browser error reports are a message and a few short values.
  app.use('/api/monitoring/client', express.json({ limit: '8kb' }));
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ limit: '100kb', extended: false }));

  // Answers of the API carry personal data: no browser or proxy keeps them (the classroom computers
  // are shared). A route that sets its own Cache-Control later still wins.
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Every successful change (and every login attempt) goes to the leadership's audit log.
  app.use('/api', auditTrail);
  // Unified database request log: records every /api/* request with DataCategoryId + RoleTokenId.
  app.use('/api', apiRequestLogMiddleware);
  // A change that went through: its author's remembered reports are worked out again (responseCache.ts).
  app.use('/api', (req, res, next) => {
    if (req.method !== 'GET') res.on('finish', () => { if (res.statusCode < 400 && req.teacher?.id) noteWriteBy(req.teacher.id); });
    next();
  });

  // The academy's settings in force for this request (lesson times, rules...): applied again only
  // when the stored settings changed (a save, a restore).
  app.use('/api', (_req, _res, next) => {
    applyAcademySettings(getDatabase().settings);
    next();
  });
  // Read by every screen, also before signing in (the academy's name); nothing in them is secret but
  // the announcement, which only signed-in users get.
  app.get('/api/settings', optionalAuthMiddleware, requireDataCategory('PUBLIC_META'), getSettings);

  // Dedicated strictly category-separated v1 endpoints (17 Data Categories)
  app.use('/api/v1/categories', categoryRoutes);

  // Routes
  app.use('/api/auth', authRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/system', systemRoutes);
  app.use('/api/students', studentRoutes);
  app.use('/api/grades', gradeRoutes);
  app.use('/api/attendance', attendanceRoutes);
  app.use('/api/journal', journalRoutes);
  app.use('/api/schedule', scheduleRoutes);
  app.use('/api/statistics', statisticsRoutes);
  app.use('/api/exams', examRoutes);
  app.use('/api/monitoring', monitoringRoutes);
  app.use('/api/requests', requestRoutes);
  app.use('/api/ai', aiRoutes);
  app.use('/api/archive', archiveRoutes);
  app.use('/api/audit', auditRoutes);
  app.use('/api/alerts', alertRoutes);
  app.use('/api/clubs', clubRoutes);

  // Root endpoint
  app.get('/', (req, res) => {
    res.json({
      name: 'Electronic Journal Backend API',
      version: '1.0.0',
      status: 'running',
      endpoints: {
        health: '/api/health',
        auth: {
          login: 'POST /api/auth/login',
          profile: 'GET /api/auth/profile',
        },
        admin: '/api/admin/*',
        students: 'GET /api/students',
        grades: 'GET /api/grades',
        attendance: 'GET /api/attendance',
        schedule: 'GET /api/schedule',
        statistics: 'GET /api/statistics',
        ai: {
          pipeline: 'GET /api/ai/pipeline',
          ingest: 'POST /api/ai/ingest',
          geminiPackage: 'GET /api/ai/gemini-package',
        },
      },
      documentation: 'See README.md for full API documentation',
    });
  });

  // Health check endpoint
  app.get('/api/health', requireDataCategory('PUBLIC_META'), (req, res) => {
    res.json({ status: 'ok', message: 'Backend is running' });
  });

  // Versioned health check with safe live database connectivity status (no DB credentials or schema leaked).
  app.get('/api/v1/health', requireDataCategory('PUBLIC_META'), createV1HealthHandler());

  // The nightly backup's and the restore check's last outcome, for the administrators' home page.
  app.get('/api/health/backup', authMiddleware, requireDataCategory('SYSTEM_CONFIG'), requireRight(['management.overview', 'management.students']), getBackupStatus);

  // Database diagnostics (server version, user and the journal's tables) are for admins only;
  // /api/health stays public.
  app.get('/api/health/db', authMiddleware, requireDataCategory('SYSTEM_CONFIG'), requireRight('management.overview'), async (req, res) => {
    let connection: Awaited<ReturnType<typeof getConnection>> | null = null;
    try {
      connection = await getConnection();
      const about = await connection.query(
        `SELECT current_user AS "user", current_database() AS "database", current_setting('server_version') AS "version", pg_size_pretty(pg_database_size(current_database())) AS "size"`
      );
      const tables = await connection.query(
        `SELECT table_name AS "name" FROM information_schema.tables WHERE table_schema = current_schema() ORDER BY table_name`
      );
      const requiredTables = ['app_state', 'journal_records', 'auth_sessions', 'api_request_logs', 'security_audit_logs'];

      res.json({
        ok: true,
        database: 'postgresql',
        version: String(about.rows[0]?.version || ''),
        name: String(about.rows[0]?.database || ''),
        user: String(about.rows[0]?.user || ''),
        size: String(about.rows[0]?.size || ''),
        requiredTables,
        foundTables: tables.rows.map((row) => String(row.name || '')),
      });
    } catch (error) {
      console.error('DB health check failed:', error);
      res.status(500).json({
        ok: false,
        database: 'postgresql',
        error: 'Verilənlər bazası ilə əlaqə qurulmadı',
      });
    } finally {
      connection?.release();
    }
  });

  // Unknown API addresses must not fall through to Express's English HTML error page.
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Sorğu ünvanı tapılmadı' }));

  // Error handling middleware
  app.use(errorHandler);

  return app;
}
