import { createRoot } from "react-dom/client";
import App from "./app/App";
import { apiFetch, buildApiUrl } from "./app/lib/api";
import "./styles/index.css";

type ClientLogPayload = {
  level: "info" | "warn" | "error";
  message: string;
  context?: Record<string, unknown>;
};

const CLIENT_LOG_LIMIT_PER_MINUTE = 20;
const CLIENT_LOG_MESSAGE_MAX = 500;
const clientLogTimestamps: number[] = [];

function sendClientLog(payload: ClientLogPayload) {
  const now = Date.now();
  while (clientLogTimestamps.length && now - clientLogTimestamps[0] > 60 * 1000) {
    clientLogTimestamps.shift();
  }
  if (clientLogTimestamps.length >= CLIENT_LOG_LIMIT_PER_MINUTE) return;
  clientLogTimestamps.push(now);

  // The rejection is swallowed on purpose: an unhandled one would be reported again by the
  // unhandledrejection listener below, and with the backend down that loops without end.
  apiFetch(buildApiUrl("/monitoring/client"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, message: payload.message.slice(0, CLIENT_LOG_MESSAGE_MAX) }),
    keepalive: true,
  }).catch(() => undefined);
}

function initClientMonitoring() {
  const recentErrors: number[] = [];
  const errorWindowMs = 60 * 1000;
  const errorSpikeThreshold = 3;

  const trackErrorSpike = () => {
    const now = Date.now();
    recentErrors.push(now);
    while (recentErrors.length && now - recentErrors[0] > errorWindowMs) {
      recentErrors.shift();
    }

    if (recentErrors.length >= errorSpikeThreshold) {
      sendClientLog({
        level: "warn",
        message: "Client error spike",
        context: { count: recentErrors.length, windowMs: errorWindowMs },
      });
      recentErrors.length = 0;
    }
  };

  window.addEventListener("error", (event) => {
    sendClientLog({
      level: "error",
      message: event.message || "Unhandled error",
      context: {
        source: event.filename,
        line: event.lineno,
        column: event.colno,
      },
    });
    trackErrorSpike();
  });

  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason instanceof Error ? event.reason.message : String(event.reason);
    sendClientLog({
      level: "error",
      message: "Unhandled promise rejection",
      context: { reason },
    });
    trackErrorSpike();
  });
}

initClientMonitoring();

createRoot(document.getElementById("root")!).render(<App />);
