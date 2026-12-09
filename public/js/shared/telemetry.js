import { state } from "../core/state.js";

const SESSION_KEY = "gdx_analytics_session_id";
let initialized = false;
let gaLoaded = false;
let errorBurstCount = 0;

export function getAnalyticsSessionId() {
  try {
    let sid = sessionStorage.getItem(SESSION_KEY);
    if (!sid) {
      sid = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      sessionStorage.setItem(SESSION_KEY, sid);
    }
    return sid;
  } catch {
    return `sess-${Date.now()}`;
  }
}

export function initExternalAnalytics(measurementId) {
  if (!measurementId || gaLoaded || typeof document === "undefined") return;
  gaLoaded = true;
  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`;
  document.head.appendChild(script);
  window.dataLayer = window.dataLayer || [];
  window.gtag = function gtag() {
    window.dataLayer.push(arguments);
  };
  window.gtag("js", new Date());
  window.gtag("config", measurementId);
}

export function trackEvent(eventName, metadata = {}) {
  if (!eventName || typeof fetch !== "function") return;
  try {
    const payload = {
      session_id: getAnalyticsSessionId(),
      user_id: state.activeUserId || null,
      user_role: state.userRole || "guest",
      event_name: eventName,
      screen: metadata.screen || state.currentScreen || null,
      path: typeof window !== "undefined" ? window.location.pathname : null,
      metadata
    };
    const sep = state.isProduction ? "?mode=production" : "";
    fetch(`/api/analytics/events${sep}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    })
      .then((r) => r.text())
      .catch(() => {});

    if (typeof window !== "undefined" && typeof window.gtag === "function") {
      window.gtag("event", eventName, {
        screen_name: payload.screen,
        user_role: payload.user_role,
        ...metadata
      });
    }
  } catch (_) {}
}

export function reportClientError({ severity = "error", message, stack = "", screen = null, metadata = {} } = {}) {
  if (!message || typeof fetch !== "function" || errorBurstCount > 20) return;
  errorBurstCount++;
  try {
    const payload = {
      source: "frontend",
      severity,
      message: String(message).slice(0, 500),
      stack: stack ? String(stack).slice(0, 4000) : "",
      screen: screen || state.currentScreen || null,
      url: typeof window !== "undefined" ? window.location.pathname + window.location.search : "",
      user_id: state.activeUserId || null,
      user_role: state.userRole || "guest",
      metadata
    };
    const sep = state.isProduction ? "?mode=production" : "";
    return fetch(`/api/monitoring/errors${sep}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
  } catch (_) {
    return Promise.resolve(null);
  }
}

export function initTelemetry() {
  if (initialized || typeof window === "undefined") return;
  initialized = true;

  window.addEventListener("error", (event) => {
    reportClientError({
      severity: "error",
      message: event.message || "Uncaught script error",
      stack: event.error?.stack || `${event.filename || ""}:${event.lineno || 0}:${event.colno || 0}`
    });
  });

  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    reportClientError({
      severity: "error",
      message: reason?.message || String(reason || "Unhandled Promise Rejection"),
      stack: reason?.stack || ""
    });
  });
}
