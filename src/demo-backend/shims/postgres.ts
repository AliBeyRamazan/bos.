// The demo mode has no PostgreSQL: the in-memory database (backend/src/database/memory.ts) is used instead.
export function initPool() {}

export async function getConnection(): Promise<never> {
  throw new Error('Nümayiş rejimində PostgreSQL bağlantısı istifadə edilmir');
}

export async function openDedicatedSession(): Promise<never> {
  throw new Error('Nümayiş rejimində PostgreSQL bağlantısı istifadə edilmir');
}

export async function closePool() {}
