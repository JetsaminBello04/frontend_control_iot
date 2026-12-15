/**
 * Configuración centralizada de la plataforma de control IoT.
 *
 * Producción (AWS EC2 Windows Server + DuckDNS + Caddy HTTPS/WSS):
 * edita ÚNICAMENTE `PRODUCTION_API_URL` con tu dominio HTTPS real, sin barra final.
 *
 * Detección automática de entorno:
 *  - Por defecto (GitHub Pages y pruebas locales en 127.0.0.1:5500 / localhost:5500):
 *    apunta a PRODUCTION_API_URL (https / wss).
 *  - Si agregas `?backend=local` en 127.0.0.1/localhost: usa LOCAL_API_URL (http://127.0.0.1:8000).
 *
 * No almacenar contraseñas, secretos ni tokens en este archivo.
 */

const PRODUCTION_API_URL = "https://orchid-iot.duckdns.org";
const LOCAL_API_URL = "http://127.0.0.1:8000";

function normalizeBaseUrl(rawUrl) {
  return String(rawUrl || "").trim().replace(/\/+$/, "");
}

export function isLocalHost(hostname) {
  const host = String(hostname || "").trim().toLowerCase();
  return host === "127.0.0.1" || host === "localhost";
}

export function resolveBackendBaseUrl(hostname, search = "") {
  if (isLocalHost(hostname)) {
    const params = new URLSearchParams(search || "");
    if (params.get("backend") === "local") {
      return normalizeBaseUrl(LOCAL_API_URL);
    }
  }
  return normalizeBaseUrl(PRODUCTION_API_URL);
}

export function buildWsBaseUrl(httpBaseUrl) {
  const normalized = normalizeBaseUrl(httpBaseUrl);
  if (normalized.startsWith("https://")) {
    return normalized.replace("https://", "wss://");
  }
  if (normalized.startsWith("http://")) {
    return normalized.replace("http://", "ws://");
  }
  return normalized;
}

const CURRENT_HOSTNAME =
  typeof window !== "undefined" && window.location ? window.location.hostname : "127.0.0.1";
const CURRENT_SEARCH =
  typeof window !== "undefined" && window.location ? window.location.search : "";
const BACKEND_URL = resolveBackendBaseUrl(CURRENT_HOSTNAME, CURRENT_SEARCH);

export const APP_CONFIG = Object.freeze({
  ENVIRONMENT: BACKEND_URL === LOCAL_API_URL ? "local" : "production",
  PRODUCTION_API_URL: normalizeBaseUrl(PRODUCTION_API_URL),
  BACKEND_BASE_URL: BACKEND_URL,
  API_BASE_URL: `${BACKEND_URL}/api`,
  WS_BASE_URL: buildWsBaseUrl(BACKEND_URL),

  STOP_CODE: 12,
  POWER_OFF_CODE: 14,
  TOGGLE_CODES: Object.freeze([9, 10]),
  ORIGINS: Object.freeze(["WEB", "CV"]),
  GUEST_DURATIONS: Object.freeze([60, 180, 300]),

  REQUEST_TIMEOUT_MS: 12000,
  HEALTH_POLL_INTERVAL_MS: 15000,
  COMMAND_THROTTLE_MS: 140,
  POWER_OFF_CONFIRM_MS: 3000,
  WS_HEARTBEAT_INTERVAL_MS: 20000,
  WS_RECONNECT_BASE_MS: 1200,
  WS_RECONNECT_MAX_MS: 15000,
  WS_MAX_RECONNECT_ATTEMPTS: 8,
  WS_FATAL_CLOSE_CODES: Object.freeze([4401, 4403, 4404, 4410]),
  MAX_CONSOLE_EVENTS: 60,

  SESSION_STORAGE_KEY: "orchid_iot_session_v1",
  VEHICLE_STORAGE_KEY: "orchid_iot_vehicle_v1",
});
