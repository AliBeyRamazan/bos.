export type MetricsSnapshot = {
  uptimeMs: number;
  totalRequests: number;
  totalErrors: number;
  statusCounts: Record<string, number>;
  methodCounts: Record<string, number>;
  avgResponseMs: number;
  maxResponseMs: number;
  lastRequestAt?: string;
};

type MetricsState = MetricsSnapshot & {
  startTime: number;
  totalResponseMs: number;
};

const state: MetricsState = {
  startTime: Date.now(),
  uptimeMs: 0,
  totalRequests: 0,
  totalErrors: 0,
  statusCounts: {},
  methodCounts: {},
  avgResponseMs: 0,
  maxResponseMs: 0,
  totalResponseMs: 0,
  lastRequestAt: undefined,
};

export function recordRequestMetric(method: string, statusCode: number, durationMs: number) {
  state.totalRequests += 1;
  state.totalResponseMs += durationMs;
  state.avgResponseMs = Math.round(state.totalResponseMs / state.totalRequests);
  state.maxResponseMs = Math.max(state.maxResponseMs, durationMs);
  state.lastRequestAt = new Date().toISOString();

  const statusKey = String(statusCode);
  state.statusCounts[statusKey] = (state.statusCounts[statusKey] || 0) + 1;

  const methodKey = method.toUpperCase();
  state.methodCounts[methodKey] = (state.methodCounts[methodKey] || 0) + 1;

  if (statusCode >= 500) {
    state.totalErrors += 1;
  }
}

export function getMetricsSnapshot(): MetricsSnapshot {
  state.uptimeMs = Date.now() - state.startTime;

  return {
    uptimeMs: state.uptimeMs,
    totalRequests: state.totalRequests,
    totalErrors: state.totalErrors,
    statusCounts: { ...state.statusCounts },
    methodCounts: { ...state.methodCounts },
    avgResponseMs: state.avgResponseMs,
    maxResponseMs: state.maxResponseMs,
    lastRequestAt: state.lastRequestAt,
  };
}
