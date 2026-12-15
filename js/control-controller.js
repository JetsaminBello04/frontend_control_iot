import { ApiError } from "./api-client.js";

/**
 * Lógica de control desacoplada del DOM.
 * - Solo POST /api/vehiculos/{id}/comandos (nunca GET).
 * - `DETENER` (código 12) tiene prioridad absoluta: sin throttle y con `es_emergencia`.
 * - Evita ráfagas/duplicados y envía DETENER al soltar o cambiar de dirección.
 * - Apagar (14) exige doble confirmación dentro de una ventana de seguridad.
 */
export class ControlController {
  constructor({ api, config, hooks }) {
    this._api = api;
    this._cfg = config;
    this._hooks = hooks || {};
    this._vehiculoId = null;
    this._catalog = [];
    this._origin = "WEB";
    this._apiReachable = true;
    this._activeDirection = null;
    this._lastSentAt = 0;
    this._auxState = new Map();
    this._powerOffArmedAt = 0;
    this._timedDurationMs = null;
    this._timedClearHandle = null;
  }

  setVehiculo(vehiculoId) {
    this._clearTimedFeedback();
    this._vehiculoId = vehiculoId ? Number(vehiculoId) : null;
    this._activeDirection = null;
    this._auxState.clear();
    this._hooks.onDirection?.(null);
  }

  setCatalog(items) {
    this._catalog = Array.isArray(items) ? items : [];
  }

  getCatalog() {
    return [...this._catalog];
  }

  getAuxState() {
    return this._auxState;
  }

  setOrigin(origin) {
    this._origin = this._cfg.ORIGINS.includes(origin) ? origin : "WEB";
  }

  getOrigin() {
    return this._origin;
  }

  setApiReachable(reachable) {
    this._apiReachable = Boolean(reachable);
  }

  getActiveDirection() {
    return this._activeDirection;
  }

  setTimedDuration(durationMs) {
    const num = Number(durationMs);
    this._timedDurationMs = num > 0 ? Math.max(100, Math.min(10000, num)) : null;
    this._clearTimedFeedback();
    this._hooks.onTimedChange?.({ durationMs: this._timedDurationMs, running: false });
  }

  getTimedDuration() {
    return this._timedDurationMs;
  }

  _clearTimedFeedback() {
    if (this._timedClearHandle !== null) {
      window.clearTimeout(this._timedClearHandle);
      this._timedClearHandle = null;
    }
    this._hooks.onTimedChange?.({ durationMs: this._timedDurationMs, running: false });
  }

  _startTimedFeedback(code, durationMs) {
    if (this._timedClearHandle !== null) {
      window.clearTimeout(this._timedClearHandle);
    }
    this._hooks.onTimedChange?.({ durationMs, running: true, code });
    this._timedClearHandle = window.setTimeout(() => {
      this._timedClearHandle = null;
      if (this._activeDirection === code) {
        this._activeDirection = null;
        this._hooks.onDirection?.(null);
      }
      this._hooks.onTimedChange?.({ durationMs: this._timedDurationMs, running: false });
    }, durationMs);
  }

  _findBase(code) {
    return this._catalog.find((item) => item.codigo_fisico === code && !item.duracion_ms) || null;
  }

  _nameFor(code) {
    return this._findBase(code)?.nombre || `Código ${code}`;
  }

  async _dispatch({ codigo, comandoId = null, duracionMs = null, name = null }) {
    if (!this._vehiculoId) {
      this._hooks.onLog?.("warn", "Selecciona una unidad antes de enviar órdenes.");
      return null;
    }
    const isStop = codigo === this._cfg.STOP_CODE;
    const now = performance.now();
    if (!isStop && now - this._lastSentAt < this._cfg.COMMAND_THROTTLE_MS) {
      return null;
    }
    this._lastSentAt = now;

    const label = name || this._nameFor(codigo);
    this._hooks.onRequested?.({ nombre: label, codigo, origen: this._origin, duracionMs, at: Date.now() });

    const body = comandoId ? { comando_id: comandoId } : { codigo };
    body.origen = this._origin;
    if (duracionMs) {
      body.duracion_ms = duracionMs;
    }
    if (isStop) {
      body.es_emergencia = true;
    }

    try {
      const ack = await this._api.ejecutar(this._vehiculoId, body, { keepalive: isStop });
      this._hooks.onAccepted?.(ack);
      return ack;
    } catch (error) {
      this._hooks.onRejected?.({
        nombre: label,
        error: error instanceof ApiError ? error : new ApiError(String(error?.message || error)),
      });
      return null;
    }
  }

  async pressDirection(code) {
    if (this._timedDurationMs !== null) {
      if (!this._vehiculoId) {
        this._hooks.onLog?.("warn", "Selecciona una unidad antes de enviar órdenes.");
        return;
      }
      this._activeDirection = code;
      this._hooks.onDirection?.(code);
      this._startTimedFeedback(code, this._timedDurationMs);
      await this._dispatch({ codigo: code, duracionMs: this._timedDurationMs });
      return;
    }
    if (this._activeDirection === code) {
      return;
    }
    if (this._activeDirection !== null) {
      await this._dispatch({ codigo: this._cfg.STOP_CODE });
    }
    this._activeDirection = code;
    this._hooks.onDirection?.(code);
    await this._dispatch({ codigo: code });
  }

  async releaseDirection() {
    if (this._timedDurationMs !== null) {
      return;
    }
    if (this._activeDirection === null) {
      return;
    }
    this._activeDirection = null;
    this._hooks.onDirection?.(null);
    await this._dispatch({ codigo: this._cfg.STOP_CODE });
  }

  async emergencyStop() {
    this._clearTimedFeedback();
    this._activeDirection = null;
    this._hooks.onDirection?.(null);
    return this._dispatch({ codigo: this._cfg.STOP_CODE });
  }

  async triggerAux(code) {
    if (code === this._cfg.STOP_CODE) {
      return this.emergencyStop();
    }
    if (code === this._cfg.POWER_OFF_CODE) {
      const now = Date.now();
      if (now - this._powerOffArmedAt > this._cfg.POWER_OFF_CONFIRM_MS) {
        this._powerOffArmedAt = now;
        this._hooks.onNotice?.("Pulsa «Apagar» otra vez en 3 s para confirmar.");
        return null;
      }
      this._powerOffArmedAt = 0;
      this._auxState.set(9, false);
      this._auxState.set(10, false);
    }
    if (this._cfg.TOGGLE_CODES.includes(code)) {
      this._auxState.set(code, !this._auxState.get(code));
    }
    const ack = await this._dispatch({
      codigo: code,
      duracionMs: this._timedDurationMs && !this._cfg.TOGGLE_CODES.includes(code) && code !== 13 && code !== 14 ? this._timedDurationMs : null,
    });
    this._hooks.onAuxChange?.(this._auxState);
    return ack;
  }

  async runPreset(comandoId) {
    const item = this._catalog.find((entry) => entry.id === comandoId);
    if (!item) {
      return null;
    }
    return this._dispatch({
      codigo: item.codigo_fisico,
      comandoId: item.id,
      duracionMs: item.duracion_ms,
      name: item.nombre,
    });
  }

  async runPulse(code, durationMs) {
    const ms = Math.max(100, Math.min(10000, Number(durationMs) || 800));
    return this._dispatch({ codigo: code, duracionMs: ms });
  }

  /** Pérdida de WSS o pestaña oculta: libera dirección activa y solicita STOP si hay canal HTTP. */
  async handleLinkLoss() {
    if (this._activeDirection === null) {
      return;
    }
    this._activeDirection = null;
    this._hooks.onDirection?.(null);
    if (this._apiReachable) {
      await this._dispatch({ codigo: this._cfg.STOP_CODE });
    }
  }
}
