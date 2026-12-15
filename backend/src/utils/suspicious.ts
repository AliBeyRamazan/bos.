export type SuspiciousSnapshot = {
  total: number;
  byType: Record<string, number>;
  lastAt?: string;
};

type SuspiciousState = SuspiciousSnapshot;

const state: SuspiciousState = {
  total: 0,
  byType: {},
  lastAt: undefined,
};

export function recordSuspicious(type: string, details?: Record<string, unknown>) {
  state.total += 1;
  state.byType[type] = (state.byType[type] || 0) + 1;
  state.lastAt = new Date().toISOString();

  const payload = { type, ...details };
  console.warn('[suspicious]', payload);
}

export function getSuspiciousSnapshot(): SuspiciousSnapshot {
  return {
    total: state.total,
    byType: { ...state.byType },
    lastAt: state.lastAt,
  };
}
