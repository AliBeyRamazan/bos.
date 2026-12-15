// Settings of backend/src/config/env.ts for the demo mode.
export const PORT = 0;
export const HOST = 'demo';
export const TRUST_PROXY = false;
export const API_RATE_LIMIT_MAX = 100000;
export const JWT_SECRET = 'demo-mode';
export const TOKEN_PEPPER = '';
export const TOKEN_KEY_VERSION = 'v1';
export const JWT_EXPIRES_IN = '8h';
export const IDLE_MINUTES = { admin: 30, inspector: 30, teacher: 60 };
export const CORS_ORIGINS: string[] = [];
export const BACKEND_INSTANCE_COUNT = 1;
export const APP_STATE_MULTI_INSTANCE_ACK = false;
export const GEMINI_API_KEY = '';
export const GEMINI_MODEL = 'gemini-2.0-flash';
export const DATABASE_URL = '';
export const DATABASE_SSL = 'auto';
