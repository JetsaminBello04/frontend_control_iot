import { APP_CONFIG } from "../config.js";

/**
 * Gestor de exclusión mutua para las 4 modalidades del Estudio Gemelo 3D:
 * `manual`, `cv`, `sensores`, `voz`.
 * Garantiza que solo una modalidad esté activa a la vez: al cambiar o desarmar,
 * detiene el periférico saliente y solicita inmediatamente `12 DETENER`.
 */
export class ModalityManager {
  constructor({ onStopCommand, onChange }) {
    this._onStopCommand = onStopCommand || (() => {});
    this._onChange = onChange || (() => {});
    this._handlers = new Map();
    this._active = "manual";
  }

  register(name, handler) {
    this._handlers.set(name, handler);
  }

  getActive() {
    return this._active;
  }

  async select(nextName) {
    if (!this._handlers.has(nextName)) {
      return;
    }
    if (this._active === nextName) {
      return;
    }
    const prev = this._handlers.get(this._active);
    if (prev && typeof prev.deactivate === "function") {
      await prev.deactivate();
    }
    await this._onStopCommand(APP_CONFIG.STOP_CODE, "SISTEMA");
    this._active = nextName;
    const next = this._handlers.get(nextName);
    if (next && typeof next.activate === "function") {
      await next.activate();
    }
    this._onChange(this._active);
  }

  async stopAllAndResetToManual() {
    const current = this._handlers.get(this._active);
    if (current && typeof current.deactivate === "function") {
      await current.deactivate();
    }
    await this._onStopCommand(APP_CONFIG.STOP_CODE, "SISTEMA");
    this._active = "manual";
    this._onChange(this._active);
  }
}
