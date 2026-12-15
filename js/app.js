import { AdminView } from "./admin-view.js";
import { ApiClient } from "./api-client.js";
import { APP_CONFIG } from "./config.js";
import { ControlController } from "./control-controller.js";
import { GuestView } from "./guest-view.js";
import { JoystickPad } from "./joystick-pad.js";
import { OwnerView } from "./owner-view.js";
import { SessionBridge } from "./session-bridge.js";
import { FormDialog, UIRenderer, formatTime } from "./ui.js";
import { WsClient } from "./ws-client.js";

/**
 * Orquestador principal de la plataforma Orchid IoT (`index.html`).
 * Conecta autenticación, puente de sesión, monitoreo `/api/health`, WSS en vivo,
 * joystick/D-Pad/teclado, rutinas, exhibición de invitados, panel de propietario y admin.
 */
export class OrchidIoTApp {
  static KEY_MAP = Object.freeze({
    KeyW: 1,
    ArrowUp: 1,
    KeyS: 2,
    ArrowDown: 2,
    KeyA: 3,
    ArrowLeft: 3,
    KeyD: 4,
    ArrowRight: 4,
    KeyQ: 5,
    KeyE: 6,
  });

  constructor() {
    this._bridge = new SessionBridge();
    this._api = new ApiClient(APP_CONFIG, this._bridge);
    this._ui = new UIRenderer();
    this._dialog = new FormDialog(document.getElementById("form-dialog"));

    this._query = SessionBridge.parseQuery();
    this._currentView = "acceso";
    this._vehicles = [];
    this._selectedVehicleId = this._query.vehiculo || this._bridge.getSelectedVehicleId();
    this._rutinas = [];
    this._activeKey = null;
    this._activeDemoKey = null;
    this._demoClearTimer = null;
    this._healthTimer = null;

    this._controller = new ControlController({
      api: this._api,
      config: APP_CONFIG,
      hooks: {
        onDirection: (code) => this._ui.setActiveDirection(code),
        onAuxChange: (auxState) =>
          this._ui.renderGamepadCatalog(this._controller.getCatalog(), auxState),
        onTimedChange: (info) => this._ui.setTimedModeUi(info),
        onNotice: (msg) => this._ui.toast(msg, "warn"),
        onLog: (level, msg) => this._ui.log(level, msg),
        onRequested: ({ nombre, codigo, origen, duracionMs }) => {
          const meta = `${origen}${duracionMs ? ` · ${duracionMs} ms` : ""} · ${formatTime()}`;
          this._ui.setPipeline("req", `${nombre} (${codigo})`, meta);
          this._ui.setHero(nombre, `Enviando orden (${origen})...`, codigo !== APP_CONFIG.STOP_CODE);
        },
        onAccepted: (ack) => {
          const meta = `Evento #${ack.evento_id} · WS:${ack.ws_notificados} · HW:${ack.hardware_notificados} · ${formatTime(ack.aceptado_en)}`;
          this._ui.setPipeline("http", `${ack.nombre} (${ack.codigo_fisico})`, meta);
          this._ui.log("ok", `HTTP OK: ${ack.nombre} (#${ack.evento_id})`);
          this._refreshDiagnostics();
    this._ui.setTimedModeUi({ durationMs: null, running: false });
    this._renderMandoDemos();
          if (this._currentView === "monitoreo") {
            this._loadHistory();
          }
        },
        onRejected: ({ nombre, error }) => {
          this._ui.setPipeline("http", `Rechazado · ${nombre}`, error.message);
          this._ui.toast(error.message, error.status === 403 ? "warn" : "error");
          this._ui.log("error", `HTTP rechazado (${nombre}): ${error.message}`);
          if (error.status === 403 || error.status === 401) {
            this._ui.setMandoAlert(error.message);
          }
          this._refreshDiagnostics();
    this._ui.setTimedModeUi({ durationMs: null, running: false });
    this._renderMandoDemos();
        },
      },
    });

    this._ws = new WsClient({
      config: APP_CONFIG,
      onStatus: (state, text) => {
        this._ui.setLink("wss", state, text);
        this._refreshDiagnostics();
    this._ui.setTimedModeUi({ durationMs: null, running: false });
    this._renderMandoDemos();
        if (state === "error") {
          this._controller.handleLinkLoss();
        }
      },
      onEvent: (payload) => this._handleWsEvent(payload),
      onRevoked: (code, reason) => this._handleWsRevoked(code, reason),
      onLog: (level, message) => this._ui.log(level, message),
    });

    this._joystick = new JoystickPad({
      track: document.getElementById("joystick-track"),
      knob: document.getElementById("joystick-knob"),
      onDirection: (code) => this._controller.pressDirection(code),
      onRelease: () => this._controller.releaseDirection(),
    });

    this._guestView = new GuestView({
      api: this._api,
      ui: this._ui,
      onReserved: async (reserva, unitName, alreadyActive) => {
        this._selectedVehicleId = Number(reserva.vehiculo_id);
        this._bridge.setSelectedVehicleId(this._selectedVehicleId);
        this._ui.renderSession(this._api.getUsuario());
        await this._loadVehiclesAndBind(this._selectedVehicleId);
        if (!alreadyActive) {
          this._ui.log("ok", `Reserva iniciada en ${unitName}.`);
        }
        this.navigate("mando");
      },
      onExpired: (message) => {
        this._ws.disconnect();
        this._api.clearSession();
        this._ui.renderSession(null);
        this._ui.toast(message, "warn");
        this._ui.log("warn", message);
        this.navigate("exhibicion");
      },
    });

    this._ownerView = new OwnerView({
      api: this._api,
      ui: this._ui,
      dialog: this._dialog,
      onOperate: async (unitId, view) => {
        await this._selectVehicle(unitId);
        this.navigate(view);
      },
      onCatalogChanged: async (unitId) => {
        if (Number(unitId) === Number(this._selectedVehicleId)) {
          await this._loadUnitRuntime(unitId);
        }
      },
      onRoutinesChanged: async (unitId) => {
        if (Number(unitId) === Number(this._selectedVehicleId)) {
          await this._loadRoutines(unitId);
        }
      },
    });

    this._adminView = new AdminView({
      api: this._api,
      ui: this._ui,
      dialog: this._dialog,
      onOperate: async (unitId, view) => {
        await this._selectVehicle(unitId);
        this.navigate(view);
      },
      onCatalogChanged: async (unitId) => {
        if (Number(unitId) === Number(this._selectedVehicleId)) {
          await this._loadUnitRuntime(this._selectedVehicleId);
        }
      },
      onRoutinesChanged: async (unitId) => {
        if (Number(unitId) === Number(this._selectedVehicleId)) {
          await this._loadRoutines(unitId);
        }
      },
    });

    this._api.setSessionLostListener(() => {
      this._ws.disconnect();
      this._guestView.stopCountdown();
      this._ui.renderSession(null);
      this._ui.toast("Tu sesión venció. Inicia sesión nuevamente.", "warn");
      this.navigate("acceso");
    });
  }

  async init() {
    this._bindEvents();
    this._updateGemeloLink();
    this._ui.setHardware(null);
    this._ui.setLink("api", "warn", "Verificando");
    this._ui.setLink("rds", "warn", "Sin verificar");
    this._ui.setLink("wss", "warn", "Desconectado");
    this._refreshDiagnostics();
    this._ui.setTimedModeUi({ durationMs: null, running: false });
    this._renderMandoDemos();

    if (this._query.returnTo === "gemelo") {
      document.getElementById("return-gemelo-notice")?.classList.remove("d-none");
    }

    await Promise.all([this._pollHealth(), this._initAuthProviders()]);
    this._healthTimer = window.setInterval(() => this._pollHealth(), APP_CONFIG.HEALTH_POLL_INTERVAL_MS);

    await this._restoreSessionOrDefault();
  }

  // ------------------------------------------------------------------ arranque y salud
  async _pollHealth() {
    try {
      const data = await this._api.health();
      this._controller.setApiReachable(true);
      this._ui.setLink("api", "ok", "Conectada");
      const db = data?.database || {};
      if (db.status === "ok") {
        const ms = db.latency_ms !== null && db.latency_ms !== undefined ? ` (${db.latency_ms} ms)` : "";
        this._ui.setLink("rds", "ok", `Conectada${ms}`);
      } else {
        this._ui.setLink("rds", "error", "Con fallo");
      }
    } catch {
      this._controller.setApiReachable(false);
      this._ui.setLink("api", "error", "Desconectada");
      this._ui.setLink("rds", "warn", "Sin verificar");
    }
    this._refreshDiagnostics();
    this._ui.setTimedModeUi({ durationMs: null, running: false });
    this._renderMandoDemos();
  }

  async _initAuthProviders() {
    this._ui.setGoogleVisible(false);
    try {
      const providers = await this._api.providers();
      if (!providers?.google_enabled || !providers?.google_client_id) {
        return;
      }
      this._ui.setGoogleVisible(true);
      this._mountGoogleSignIn(providers.google_client_id);
    } catch {
      this._ui.setGoogleVisible(false);
    }
  }

  _mountGoogleSignIn(clientId) {
    const slot = document.getElementById("google-button-slot");
    if (!slot) {
      return;
    }
    const initGis = () => {
      if (!window.google?.accounts?.id) {
        return;
      }
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: async (response) => {
          if (!response?.credential) {
            return;
          }
          try {
            await this._api.loginGoogle(response.credential);
            await this._afterAuthSuccess("Sesión iniciada con Google.");
          } catch (error) {
            this._ui.setAuthError("login", error.message);
          }
        },
      });
      window.google.accounts.id.renderButton(slot, {
        theme: "outline",
        size: "large",
        shape: "pill",
        width: 280,
      });
    };
    if (window.google?.accounts?.id) {
      initGis();
      return;
    }
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.addEventListener("load", initGis);
    document.head.append(script);
  }

  async _restoreSessionOrDefault() {
    if (this._api.isAuthenticated()) {
      try {
        const me = await this._api.me();
        this._api.updateUsuario(me);
        this._ui.renderSession(me);
        if (this._api.isGuest()) {
          await this._guestView.syncActiveReservation();
          const res = this._api.getReserva();
          if (res) {
            this._guestView.startCountdown(res, res.vehiculo_nombre);
            this._selectedVehicleId = Number(res.vehiculo_id);
          }
        }
        await this._loadVehiclesAndBind(this._selectedVehicleId);
        const target = this._pickInitialView();
        this.navigate(target);
        return;
      } catch {
        this._api.clearSession();
      }
    }
    this._ui.renderSession(null);
    const initial = this._query.view === "exhibicion" ? "exhibicion" : "acceso";
    this.navigate(initial);
  }

  _pickInitialView() {
    const rol = this._api.getRol();
    if (this._query.view && this._ui.isViewAllowed(this._query.view, rol)) {
      return this._query.view;
    }
    if (rol === "ADMIN") {
      return "admin";
    }
    if (rol === "OPERADOR") {
      return "unidades";
    }
    if (rol === "INVITADO") {
      return "mando";
    }
    return "acceso";
  }

  async _afterAuthSuccess(message) {
    this._ui.setAuthError("login", "");
    this._ui.setAuthError("register", "");
    this._ui.toast(message, "ok");
    this._ui.renderSession(this._api.getUsuario());
    await this._loadVehiclesAndBind(this._selectedVehicleId);

    if (this._query.returnTo === "gemelo") {
      window.location.href = SessionBridge.buildGemeloUrl(this._selectedVehicleId);
      return;
    }
    this.navigate(this._pickInitialView());
  }

  // ------------------------------------------------------------------ navegación y carga de unidad
  navigate(view) {
    const rol = this._api.getRol();
    const target = this._ui.isViewAllowed(view, rol)
      ? view
      : rol === "ANONIMO"
      ? "acceso"
      : this._pickInitialView();

    this._currentView = target;
    this._ui.switchView(target);

    if (target === "exhibicion") {
      this._guestView.load();
    } else if (target === "unidades") {
      this._ownerView.load(this._selectedVehicleId);
    } else if (target === "admin") {
      this._adminView.load(null, this._selectedVehicleId);
    } else if (target === "monitoreo") {
      this._loadHistory();
      this._refreshDiagnostics();
    } else if (target === "secuencias") {
      this._loadRoutines(this._selectedVehicleId);
    }
  }

  async _loadVehiclesAndBind(preferredId = null) {
    if (!this._api.isAuthenticated()) {
      this._vehicles = [];
      this._selectedVehicleId = null;
      this._ui.renderVehicleSelect([], null);
      this._ui.renderVehicleMeta(null);
      this._ws.disconnect();
      this._updateGemeloLink();
      return;
    }
    if (this._api.isGuest()) {
      const reserva = this._api.getReserva();
      const guestId = Number(reserva?.vehiculo_id || preferredId || 0);
      if (guestId > 0) {
        try {
          const unit = await this._api.vehiculo(guestId);
          this._vehicles = unit ? [unit] : [];
        } catch {
          this._vehicles = [
            {
              id: guestId,
              nombre: reserva?.vehiculo_nombre || `Unidad #${guestId}`,
              estado_comercial: "EXHIBICION",
              modelo: "Unidad IoT",
              hw_en_linea: false,
            },
          ];
        }
      } else {
        this._vehicles = [];
      }
    } else {
      try {
        const res = await this._api.vehiculos();
        this._vehicles = res?.items || [];
      } catch {
        this._vehicles = [];
      }
    }
    let nextId = null;
    if (preferredId && this._vehicles.some((v) => Number(v.id) === Number(preferredId))) {
      nextId = Number(preferredId);
    } else if (this._vehicles.length) {
      nextId = Number(this._vehicles[0].id);
    }
    this._ui.renderVehicleSelect(this._vehicles, nextId);
    if (nextId) {
      await this._selectVehicle(nextId);
    } else {
      this._selectedVehicleId = null;
      this._controller.setVehiculo(null);
      this._ui.renderVehicleMeta(null);
      this._ws.disconnect();
      this._updateGemeloLink();
    }
  }

  async _selectVehicle(vehicleId) {
    const id = Number(vehicleId);
    if (!id) {
      return;
    }
    this._selectedVehicleId = id;
    this._bridge.setSelectedVehicleId(id);
    this._controller.setVehiculo(id);
    this._ui.setMandoAlert("");
    this._ui.setRoutineBanner("");

    const unit = this._vehicles.find((v) => Number(v.id) === id) || null;
    this._ui.renderVehicleSelect(this._vehicles, id);
    this._ui.renderVehicleMeta(unit);
    this._ui.setHardware(unit ? Boolean(unit.hw_en_linea) : null);
    this._updateGemeloLink();

    await Promise.all([this._loadUnitRuntime(id), this._loadRoutines(id)]);
    this._ws.connect(id, this._api.getToken());
  }

  async _loadUnitRuntime(vehicleId) {
    if (!vehicleId) {
      return;
    }
    try {
      const [catRes, estadoRes] = await Promise.all([
        this._api.catalogo(vehicleId),
        this._api.estado(vehicleId).catch(() => null),
      ]);
      const items = catRes?.items || [];
      this._controller.setCatalog(items);
      this._ui.renderGamepadCatalog(items, this._controller.getAuxState());
      this._renderMandoDemos();
      this._joystick.setDisabled(false);

      if (estadoRes) {
        this._ui.setHardware(Boolean(estadoRes.hardware_conectado));
        if (estadoRes.ultimo_comando_nombre) {
          this._ui.setHero(
            estadoRes.ultimo_comando_nombre,
            `Último estado · ${estadoRes.ultimo_origen || "SISTEMA"}`,
            false
          );
        }
      }
    } catch (error) {
      this._ui.setMandoAlert(error.message);
      this._joystick.setDisabled(true);
    }
  }

  async _loadRoutines(vehicleId) {
    if (!vehicleId) {
      this._rutinas = [];
      this._ui.renderRutinas([], { canRun: false, onRun: () => {} });
      this._renderMandoDemos();
      return;
    }
    try {
      const res = await this._api.rutinas(vehicleId);
      this._rutinas = res?.items || [];
      this._ui.renderRutinas(this._rutinas, {
        canRun: !this._api.isGuest(),
        onRun: (rutina) => this._executeRoutine(vehicleId, rutina),
      });
      this._renderMandoDemos();
    } catch {
      this._rutinas = [];
      this._ui.renderRutinas([], { canRun: false, onRun: () => {} });
      this._renderMandoDemos();
    }
  }

  async _executeRoutine(vehicleId, rutina) {
    try {
      this._setActiveDemo("routine-" + rutina.id);
      await this._api.ejecutarRutina(vehicleId, rutina.id);
      this._ui.toast(`Rutina «${rutina.nombre}» iniciada.`, "ok");
    } catch (error) {
      this._setActiveDemo(null);
      this._ui.toast(error.message, "error");
    }
  }

  _setActiveDemo(key, autoClearMs = 0) {
    if (this._demoClearTimer !== null) {
      window.clearTimeout(this._demoClearTimer);
      this._demoClearTimer = null;
    }
    this._activeDemoKey = key;
    this._ui.setActiveDemoKey(key);
    if (key && autoClearMs > 0) {
      this._demoClearTimer = window.setTimeout(() => {
        this._demoClearTimer = null;
        if (this._activeDemoKey === key) {
          this._activeDemoKey = null;
          this._ui.setActiveDemoKey(null);
        }
      }, autoClearMs);
    }
  }

  _renderMandoDemos() {
    this._ui.renderGamepadDemos({
      catalog: this._controller.getCatalog(),
      rutinas: this._rutinas,
      canRunRoutines: !this._api.isGuest(),
      activeKey: this._activeDemoKey,
      onRunFactory: async () => {
        this._setActiveDemo("factory-11", 7500);
        const ack = await this._controller.triggerAux(11);
        if (!ack) {
          this._setActiveDemo(null);
        }
      },
      onRunRoutine: (rutina) => {
        if (this._selectedVehicleId) {
          this._executeRoutine(this._selectedVehicleId, rutina);
        }
      },
      onRunPreset: async (item) => {
        const key = `preset-${item.id}`;
        this._setActiveDemo(key, Number(item.duracion_ms) || 1500);
        const ack = await this._controller.runPreset(item.id);
        if (!ack) {
          this._setActiveDemo(null);
        }
      },
    });
  }

  async _loadHistory() {
    if (!this._selectedVehicleId) {
      this._ui.renderHistory([]);
      return;
    }
    const origin = document.getElementById("history-origin")?.value || "";
    try {
      const res = await this._api.historial(this._selectedVehicleId, 30, origin);
      this._ui.renderHistory(res?.items || []);
    } catch (error) {
      this._ui.log("warn", `No se pudo cargar historial: ${error.message}`);
    }
  }

  _updateGemeloLink() {
    this._ui.setGemeloLink(SessionBridge.buildGemeloUrl(this._selectedVehicleId));
  }

  _refreshDiagnostics() {
    this._ui.renderDiagnostics(this._api.getDiagnostics(), this._ws.getDiagnostics());
  }

  // ------------------------------------------------------------------ eventos WebSocket
  _handleWsEvent(payload) {
    const kind = String(payload.evento || "").toUpperCase();
    this._refreshDiagnostics();
    this._ui.setTimedModeUi({ durationMs: null, running: false });
    this._renderMandoDemos();

    if (kind === "ESTADO_INICIAL") {
      this._ui.setHardware(Boolean(payload.hardware_conectado));
      this._ui.log("ok", `Estado inicial sincronizado (HW: ${payload.hardware_conectado ? "ON" : "OFF"}).`);
      return;
    }
    if (kind === "HARDWARE_CONEXION") {
      const online = Boolean(payload.conectado);
      this._ui.setHardware(online);
      this._ui.log(online ? "ok" : "warn", online ? "Hardware físico conectado." : "Hardware físico desconectado.");
      return;
    }
    if (kind === "COMANDO_EJECUTADO") {
      const name = payload.nombre || `Código ${payload.codigo_fisico ?? payload.codigo}`;
      const code = payload.codigo_fisico ?? payload.codigo;
      const meta = `Evento #${payload.evento_id || 0} · ${payload.origen || "WSS"} · ${formatTime(payload.timestamp)}`;
      this._ui.setPipeline("ws", `${name} (${code})`, meta);
      this._ui.setHero(name, `${payload.origen || "WSS"} · en vivo`, Number(code) !== APP_CONFIG.STOP_CODE);
      this._ui.log("info", `WSS comando: ${name} (${code}) [${payload.origen || "WSS"}]`);
      if (Number(code) === APP_CONFIG.STOP_CODE) {
        this._setActiveDemo(null);
      }
      if (this._currentView === "monitoreo") {
        this._loadHistory();
      }
      return;
    }
    if (kind === "CATALOGO_ACTUALIZADO") {
      this._ui.log("info", "Catálogo actualizado en vivo desde el servidor.");
      this._loadUnitRuntime(this._selectedVehicleId);
      return;
    }
    if (kind === "RUTINAS_ACTUALIZADAS") {
      this._ui.log("info", "Rutinas actualizadas en vivo.");
      this._loadRoutines(this._selectedVehicleId);
      return;
    }
    if (kind === "RUTINA_INICIADA") {
      const rutina = this._rutinas.find((r) => Number(r.id) === Number(payload.rutina_id));
      if (payload.rutina_id) {
        this._setActiveDemo(`routine-${payload.rutina_id}`);
      }
      this._ui.setRoutineBanner(`Ejecutando rutina: ${payload.nombre || "Rutina"}`);
      this._ui.renderTimeline({
        title: payload.nombre || "Rutina en ejecución",
        status: "En curso",
        steps: rutina?.pasos || [],
        current: 1,
      });
      return;
    }
    if (kind === "RUTINA_PASO") {
      const rutina = this._rutinas.find((r) => Number(r.id) === Number(payload.rutina_id));
      if (payload.rutina_id) {
        this._setActiveDemo(`routine-${payload.rutina_id}`);
      }
      this._ui.setRoutineBanner(
        `${payload.nombre || "Rutina"} · Paso ${payload.paso_orden}/${payload.total_pasos}: ${payload.comando_nombre}`
      );
      this._ui.renderTimeline({
        title: payload.nombre || "Rutina en ejecución",
        status: `Paso ${payload.paso_orden} de ${payload.total_pasos}`,
        steps: rutina?.pasos || [],
        current: payload.paso_orden,
      });
      return;
    }
    if (["RUTINA_FINALIZADA", "RUTINA_CANCELADA", "RUTINA_INTERRUMPIDA"].includes(kind)) {
      this._setActiveDemo(null);
      this._ui.setRoutineBanner("");
      const labels = {
        RUTINA_FINALIZADA: "Completada",
        RUTINA_CANCELADA: "Cancelada",
        RUTINA_INTERRUMPIDA: "Interrumpida por emergencia",
      };
      this._ui.renderTimeline({
        title: payload.nombre || "Rutina",
        status: labels[kind] || kind,
        steps: [],
      });
      this._ui.log("info", `Rutina: ${labels[kind] || kind}.`);
      return;
    }
    if (kind === "RESERVA_INVITADO_ESTADO") {
      this._ui.log("info", `Reserva invitado: ${payload.estado || "actualizada"}.`);
      if (this._currentView === "exhibicion") {
        this._guestView.load();
      }
    }
  }

  _handleWsRevoked(code, reason) {
    this._controller.handleLinkLoss();
    this._ui.log("error", `Canal WSS cerrado (${code}): ${reason}`);
    this._ui.toast(reason || "Acceso revocado por el servidor.", "warn");
    if (this._api.isGuest() || code === 4401 || code === 4410) {
      this._guestView.stopCountdown();
      this._api.clearSession();
      this._ui.renderSession(null);
      this.navigate(code === 4410 ? "exhibicion" : "acceso");
    } else if (code === 4403) {
      this._ui.setMandoAlert(reason || "Ya no tienes permiso operativo sobre esta unidad.");
    }
  }

  // ------------------------------------------------------------------ enlace de eventos DOM
  _bindEvents() {
    // Navegación principal
    for (const btn of document.querySelectorAll("[data-view][data-roles]")) {
      btn.addEventListener("click", () => this.navigate(btn.dataset.view));
    }

    document.getElementById("btn-login-nav")?.addEventListener("click", () => this.navigate("acceso"));
    document.getElementById("btn-go-exhibicion")?.addEventListener("click", () => this.navigate("exhibicion"));

    document.getElementById("btn-logout")?.addEventListener("click", async () => {
      await this._controller.emergencyStop();
      this._ws.disconnect();
      if (this._api.isGuest()) {
        await this._guestView.finishReservation();
      } else {
        await this._api.logout();
      }
      this._ui.renderSession(null);
      this._ui.toast("Sesión cerrada de forma segura.", "info");
      this.navigate("acceso");
    });

    document.getElementById("btn-guest-finish")?.addEventListener("click", async () => {
      this._ws.disconnect();
      await this._guestView.finishReservation();
      this._ui.renderSession(null);
      this.navigate("exhibicion");
    });

    // Pestañas y formularios de Acceso
    document.getElementById("tab-login")?.addEventListener("click", () => this._ui.setAuthMode("login"));
    document.getElementById("tab-register")?.addEventListener("click", () => this._ui.setAuthMode("register"));

    document.getElementById("form-login")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      this._ui.setAuthError("login", "");
      const form = event.currentTarget;
      try {
        await this._api.login(form.email.value.trim(), form.password.value);
        form.reset();
        await this._afterAuthSuccess("Bienvenida a Orchid IoT.");
      } catch (error) {
        this._ui.setAuthError("login", error.message);
      }
    });

    document.getElementById("form-register")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      this._ui.setAuthError("register", "");
      const form = event.currentTarget;
      try {
        await this._api.register(form.nombre.value.trim(), form.email.value.trim(), form.password.value);
        form.reset();
        await this._afterAuthSuccess("Cuenta creada y sesión iniciada.");
      } catch (error) {
        this._ui.setAuthError("register", error.message);
      }
    });

    // Barra de unidad activa
    document.getElementById("vehicle-select")?.addEventListener("change", (event) => {
      this._selectVehicle(event.target.value);
    });
    document.getElementById("origin-select")?.addEventListener("change", (event) => {
      this._controller.setOrigin(event.target.value);
    });
    document.getElementById("btn-reconnect-ws")?.addEventListener("click", () => {
      if (this._selectedVehicleId && this._api.getToken()) {
        this._ws.connect(this._selectedVehicleId, this._api.getToken());
      }
    });
    document.getElementById("btn-fullscreen")?.addEventListener("click", () => {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      } else {
        document.documentElement.requestFullscreen?.().catch(() => {});
      }
    });

    // Gatillos superiores L1 / R1 (duraciones temporizadas)
    for (const button of document.querySelectorAll("#mando-gamepad [data-duration-ms]")) {
      button.addEventListener("click", () => {
        this._controller.setTimedDuration(Number(button.dataset.durationMs));
      });
    }

    // Cruceta derecha de auxiliares continuos/temporizados (5 Alzar pala, 6 Bajar pala)
    for (const button of document.querySelectorAll("#mando-gamepad [data-aux-hold]")) {
      const code = Number(button.dataset.auxHold);
      button.addEventListener("pointerdown", (event) => {
        if (button.disabled) {
          return;
        }
        event.preventDefault();
        try {
          button.setPointerCapture(event.pointerId);
        } catch {
          // Opcional
        }
        this._controller.pressDirection(code);
      });
      const release = () => this._controller.releaseDirection();
      button.addEventListener("pointerup", release);
      button.addEventListener("pointercancel", release);
      button.addEventListener("lostpointercapture", release);
      button.addEventListener("contextmenu", (event) => event.preventDefault());
    }

    // Toggles de auxiliares (9 Luces, 10 Sonido) y botones de energía (13 Encender, 14 Apagar)
    for (const button of document.querySelectorAll("#mando-gamepad [data-aux-toggle]")) {
      const code = Number(button.dataset.auxToggle);
      button.addEventListener("click", () => {
        if (!button.disabled) {
          this._controller.triggerAux(code);
        }
      });
    }
    for (const button of document.querySelectorAll("#mando-gamepad [data-aux-action]")) {
      const code = Number(button.dataset.auxAction);
      button.addEventListener("click", () => {
        if (!button.disabled) {
          this._controller.triggerAux(code);
        }
      });
    }

    const triggerStopAll = () => {
      const wasRoutine = Boolean(this._activeDemoKey?.startsWith("routine-"));
      this._joystick.reset();
      this._setActiveDemo(null);
      this._controller.emergencyStop();
      if (wasRoutine && this._selectedVehicleId) {
        this._api.cancelarRutina(this._selectedVehicleId).catch(() => {});
      }
    };

    // Botón de paro de emergencia
    document.getElementById("btn-emergency-stop")?.addEventListener("click", triggerStopAll);

    // Cancelar rutina
    const cancelRoutine = async () => {
      if (!this._selectedVehicleId) {
        return;
      }
      try {
        await this._api.cancelarRutina(this._selectedVehicleId);
        this._ui.toast("Rutina cancelada con DETENER.", "info");
      } catch (error) {
        this._ui.toast(error.message, "error");
      }
    };
    document.getElementById("btn-cancel-routine")?.addEventListener("click", cancelRoutine);
    document.getElementById("btn-cancel-routine-mando")?.addEventListener("click", cancelRoutine);

    // Monitoreo y diagnóstico
    document.getElementById("btn-diag")?.addEventListener("click", () => this._pollHealth());
    document.getElementById("btn-clear-log")?.addEventListener("click", () => this._ui.clearLog());
    document.getElementById("btn-refresh-history")?.addEventListener("click", () => this._loadHistory());
    document.getElementById("history-origin")?.addEventListener("change", () => this._loadHistory());

    // Atajos de teclado (solo en Mando y fuera de inputs)
    window.addEventListener("keydown", (event) => {
      if (this._currentView !== "mando") {
        return;
      }
      const tag = event.target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || event.target?.isContentEditable) {
        return;
      }
      if (event.code === "Space" || event.code === "Escape") {
        event.preventDefault();
        this._activeKey = null;
        triggerStopAll();
        return;
      }
      const code = OrchidIoTApp.KEY_MAP[event.code];
      if (!code || event.repeat) {
        return;
      }
      event.preventDefault();
      this._activeKey = event.code;
      this._controller.pressDirection(code);
    });

    window.addEventListener("keyup", (event) => {
      if (event.code === this._activeKey) {
        this._activeKey = null;
        this._controller.releaseDirection();
      }
    });

    // Seguridad ante pérdida de foco o cambio de pestaña
    const safeStop = () => {
      this._activeKey = null;
      this._joystick.reset();
      this._controller.handleLinkLoss();
    };
    window.addEventListener("blur", safeStop);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        safeStop();
      }
    });
  }
}

const app = new OrchidIoTApp();
app.init();
