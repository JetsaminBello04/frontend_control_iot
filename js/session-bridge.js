import { APP_CONFIG } from "./config.js";

/**
 * Puente de sesión y navegación segura entre `index.html` y `estudio-gemelo.html`.
 * - ADMIN / OPERADOR: sesión persistente en `localStorage`.
 * - INVITADO: sesión efímera en `sessionStorage` (aislada a la pestaña).
 * - La unidad seleccionada y los parámetros de URL se validan contra listas blancas.
 */
export class SessionBridge {
  static ALLOWED_VIEWS = Object.freeze([
    "acceso",
    "exhibicion",
    "unidades",
    "admin",
    "mando",
    "secuencias",
    "monitoreo",
  ]);

  static ALLOWED_RETURN_TARGETS = Object.freeze(["gemelo"]);

  constructor(storageKey = APP_CONFIG.SESSION_STORAGE_KEY) {
    this._key = storageKey;
    this._vehicleKey = APP_CONFIG.VEHICLE_STORAGE_KEY;
  }

  _read(storage) {
    try {
      const raw = storage.getItem(this._key);
      if (!raw) {
        return null;
      }
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && parsed.accessToken ? parsed : null;
    } catch {
      return null;
    }
  }

  load() {
    return this._read(window.sessionStorage) || this._read(window.localStorage);
  }

  save(session) {
    const isGuest = String(session?.usuario?.rol || "").toUpperCase() === "INVITADO";
    const payload = JSON.stringify(session);
    try {
      if (isGuest) {
        window.localStorage.removeItem(this._key);
        window.sessionStorage.setItem(this._key, payload);
      } else {
        window.sessionStorage.removeItem(this._key);
        window.localStorage.setItem(this._key, payload);
      }
    } catch {
      // Almacenamiento no disponible (modo privado estricto): la sesión vive solo en memoria.
    }
  }

  clear() {
    try {
      window.sessionStorage.removeItem(this._key);
      window.localStorage.removeItem(this._key);
    } catch {
      // Sin almacenamiento disponible.
    }
  }

  getSelectedVehicleId() {
    try {
      const value = Number(window.sessionStorage.getItem(this._vehicleKey));
      return Number.isInteger(value) && value > 0 ? value : null;
    } catch {
      return null;
    }
  }

  setSelectedVehicleId(vehicleId) {
    try {
      if (Number.isInteger(Number(vehicleId)) && Number(vehicleId) > 0) {
        window.sessionStorage.setItem(this._vehicleKey, String(Number(vehicleId)));
      } else {
        window.sessionStorage.removeItem(this._vehicleKey);
      }
    } catch {
      // Sin almacenamiento disponible.
    }
  }

  /** Interpreta `?view=`, `?vehiculo=` y `?returnTo=` aceptando solo valores de lista blanca. */
  static parseQuery(search = window.location.search) {
    const params = new URLSearchParams(search);
    const view = params.get("view");
    const vehiculo = Number(params.get("vehiculo"));
    const returnTo = params.get("returnTo");
    return {
      view: SessionBridge.ALLOWED_VIEWS.includes(view) ? view : null,
      vehiculo: Number.isInteger(vehiculo) && vehiculo > 0 ? vehiculo : null,
      returnTo: SessionBridge.ALLOWED_RETURN_TARGETS.includes(returnTo) ? returnTo : null,
    };
  }

  static buildGemeloUrl(vehicleId) {
    const base = "./estudio-gemelo.html";
    return Number.isInteger(Number(vehicleId)) && Number(vehicleId) > 0
      ? `${base}?vehiculo=${Number(vehicleId)}`
      : base;
  }
}
