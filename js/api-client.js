/**
 * Cliente REST (Fetch + async/await) alineado 1 a 1 con el backend POO.
 * - Timeout con AbortController, renovación transparente de JWT ante 401 y sesión en SessionBridge.
 * - El ejecutar comandos usa exclusivamente POST (nunca GET).
 */
export class ApiError extends Error {
  constructor(message, status = 0, code = "ERROR", meta = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.meta = meta;
  }
}

export class ApiClient {
  constructor(config, bridge) {
    this._cfg = config;
    this._bridge = bridge;
    this._session = bridge.load();
    this._refreshing = null;
    this._onSessionLost = null;
    this._diag = { lastLatencyMs: null, lastStatus: "--", requests: 0 };
  }

  // ------------------------------------------------------------------ sesión
  setSessionLostListener(listener) {
    this._onSessionLost = listener;
  }

  getToken() {
    return this._session?.accessToken || null;
  }

  getUsuario() {
    return this._session?.usuario || null;
  }

  getReserva() {
    return this._session?.reserva || null;
  }

  getRol() {
    return String(this._session?.usuario?.rol || "ANONIMO").toUpperCase();
  }

  isAuthenticated() {
    return Boolean(this.getToken());
  }

  isGuest() {
    return this.getRol() === "INVITADO";
  }

  isAdmin() {
    return this.getRol() === "ADMIN";
  }

  isOperador() {
    return this.getRol() === "OPERADOR";
  }

  getDiagnostics() {
    return {
      restUrl: this._cfg.API_BASE_URL,
      lastLatencyMs: this._diag.lastLatencyMs,
      lastStatus: this._diag.lastStatus,
      requests: this._diag.requests,
    };
  }

  _persist() {
    if (this._session) {
      this._bridge.save(this._session);
    }
  }

  setSession({ accessToken, refreshToken = null, usuario, reserva = null }) {
    this._session = { accessToken, refreshToken, usuario, reserva };
    this._persist();
  }

  updateUsuario(usuario) {
    if (this._session) {
      this._session = { ...this._session, usuario };
      this._persist();
    }
  }

  updateReserva(reserva) {
    if (this._session) {
      this._session = { ...this._session, reserva };
      this._persist();
    }
  }

  clearSession() {
    this._session = null;
    this._bridge.clear();
  }

  // ------------------------------------------------------------------ núcleo
  static extractMessage(data, status) {
    if (data && typeof data.detail === "string") {
      return data.detail;
    }
    if (data && Array.isArray(data.detail)) {
      return "Los datos enviados no son válidos. Revisa los campos del formulario.";
    }
    if (data && typeof data.message === "string") {
      return data.message;
    }
    return `Error HTTP ${status}`;
  }

  async _fetch(method, path, options = {}) {
    const { body, form, auth = true, timeoutMs, keepalive = false, retry = true } = options;
    const controller = new AbortController();
    const timer = window.setTimeout(
      () => controller.abort(),
      timeoutMs ?? this._cfg.REQUEST_TIMEOUT_MS
    );

    const headers = { Accept: "application/json" };
    if (auth && this.getToken()) {
      headers.Authorization = `Bearer ${this.getToken()}`;
    }
    let payload;
    if (form) {
      payload = form;
    } else if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }

    const started = performance.now();
    let response;
    try {
      response = await fetch(`${this._cfg.API_BASE_URL}${path}`, {
        method,
        headers,
        body: payload,
        signal: controller.signal,
        keepalive: Boolean(keepalive),
      });
    } catch (error) {
      this._diag.lastStatus = "ERR";
      this._diag.requests += 1;
      throw new ApiError(
        error?.name === "AbortError"
          ? "Tiempo de espera agotado al contactar la API."
          : "Sin conexión con la API.",
        0,
        "NETWORK_ERROR"
      );
    } finally {
      window.clearTimeout(timer);
    }

    this._diag.lastLatencyMs = Math.round(performance.now() - started);
    this._diag.lastStatus = String(response.status);
    this._diag.requests += 1;

    let data = null;
    const text = await response.text();
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }

    if (
      response.status === 401 &&
      auth &&
      retry &&
      this._session?.refreshToken &&
      !path.startsWith("/auth/")
    ) {
      const refreshed = await this._tryRefresh();
      if (refreshed) {
        return this._fetch(method, path, { ...options, retry: false });
      }
    }

    if (!response.ok) {
      throw new ApiError(
        ApiClient.extractMessage(data, response.status),
        response.status,
        data?.code || data?.error || "HTTP_ERROR",
        data?.meta || null
      );
    }
    return data;
  }

  async _tryRefresh() {
    if (!this._refreshing) {
      this._refreshing = (async () => {
        try {
          const data = await this._fetch("POST", "/auth/refresh", {
            body: { refresh_token: this._session.refreshToken },
            auth: false,
            retry: false,
          });
          this._session = { ...this._session, accessToken: data.access_token };
          this._persist();
          return true;
        } catch {
          this.clearSession();
          if (this._onSessionLost) {
            this._onSessionLost();
          }
          return false;
        } finally {
          this._refreshing = null;
        }
      })();
    }
    return this._refreshing;
  }

  _get(path, options) {
    return this._fetch("GET", path, options);
  }

  _post(path, body, options = {}) {
    return this._fetch("POST", path, { ...options, body: body ?? {} });
  }

  _patch(path, body) {
    return this._fetch("PATCH", path, { body: body ?? {} });
  }

  _delete(path) {
    return this._fetch("DELETE", path);
  }

  static query(params = {}) {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== "") {
        search.set(key, String(value));
      }
    }
    const text = search.toString();
    return text ? `?${text}` : "";
  }

  // ------------------------------------------------------------------ salud / auth
  health() {
    return this._get("/health", { auth: false, timeoutMs: 12000 });
  }

  // ------------------------------------------------------------------ voz IA
  vozSalud() {
    return this._get("/voz/salud", { auth: false, timeoutMs: 12000 });
  }

  vozInterpretar(form) {
    return this._fetch("POST", "/voz/interpretar", { form, auth: true, timeoutMs: 25000 });
  }

  providers() {
    return this._get("/auth/providers", { auth: false });
  }

  async login(email, password) {
    const data = await this._post("/auth/login", { email, password }, { auth: false });
    this.setSession({
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      usuario: data.usuario,
    });
    return data;
  }

  async register(nombre, email, password) {
    const data = await this._post("/auth/register", { nombre, email, password }, { auth: false });
    this.setSession({
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      usuario: data.usuario,
    });
    return data;
  }

  async loginGoogle(credential) {
    const data = await this._post("/auth/google", { credential }, { auth: false });
    this.setSession({
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      usuario: data.usuario,
    });
    return data;
  }

  async logout() {
    const refreshToken = this._session?.refreshToken || null;
    try {
      if (this.getToken()) {
        await this._post("/auth/logout", { refresh_token: refreshToken }, { keepalive: true });
      }
    } catch {
      // El cierre local siempre procede aunque la API no responda.
    } finally {
      this.clearSession();
    }
  }

  me() {
    return this._get("/auth/me");
  }

  // ------------------------------------------------------------------ exhibición / invitados
  publicModelos() {
    return this._get("/publico/modelos", { auth: false });
  }

  publicExhibicion() {
    return this._get("/publico/exhibicion", { auth: false });
  }

  async reservar({ vehiculoId, duracionSeg, visitante }) {
    const data = await this._post(
      "/invitados/reservas",
      {
        vehiculo_id: vehiculoId,
        duracion_seg: duracionSeg,
        identificador_visitante: visitante || null,
      },
      { auth: false }
    );
    this.setSession({
      accessToken: data.access_token,
      refreshToken: null,
      usuario: data.usuario,
      reserva: data.reserva,
    });
    return data;
  }

  reservaActual() {
    return this._get("/invitados/reservas/actual");
  }

  async cerrarReserva() {
    try {
      return await this._post("/invitados/reservas/cerrar", {}, { keepalive: true });
    } finally {
      this.clearSession();
    }
  }

  cancelarReserva(reservaId) {
    return this._post(`/invitados/reservas/${reservaId}/cancelar`, {});
  }

  // ------------------------------------------------------------------ unidades
  vehiculos(params = {}) {
    return this._get(`/vehiculos${ApiClient.query(params)}`);
  }

  vehiculo(id) {
    return this._get(`/vehiculos/${id}`);
  }

  estado(id) {
    return this._get(`/vehiculos/${id}/estado`);
  }

  crearVehiculo(body) {
    return this._post("/vehiculos", body);
  }

  actualizarVehiculo(id, body) {
    return this._patch(`/vehiculos/${id}`, body);
  }

  eliminarVehiculo(id) {
    return this._delete(`/vehiculos/${id}`);
  }

  asignarPropietario(id, body) {
    return this._post(`/vehiculos/${id}/propietario`, body);
  }

  historialPropietarios(id) {
    return this._get(`/vehiculos/${id}/propietarios-historial`);
  }

  modoExhibicion(id, habilitar, motivo = "") {
    return this._post(`/vehiculos/${id}/modo-exhibicion`, { habilitar, motivo });
  }

  // ------------------------------------------------------------------ comandos
  catalogo(id) {
    return this._get(`/vehiculos/${id}/comandos`);
  }

  ejecutar(id, body, options = {}) {
    return this._post(`/vehiculos/${id}/comandos`, body, options);
  }

  crearComando(id, body) {
    return this._post(`/vehiculos/${id}/comandos/catalogo`, body);
  }

  actualizarComando(comandoId, body) {
    return this._patch(`/vehiculos/comandos/${comandoId}`, body);
  }

  eliminarComando(comandoId) {
    return this._delete(`/vehiculos/comandos/${comandoId}`);
  }

  historial(id, limit = 25, origen = "") {
    return this._get(`/vehiculos/${id}/historial${ApiClient.query({ limit, origen })}`);
  }

  // ------------------------------------------------------------------ rutinas
  rutinas(id) {
    return this._get(`/vehiculos/${id}/rutinas`);
  }

  crearRutina(id, body) {
    return this._post(`/vehiculos/${id}/rutinas`, body);
  }

  actualizarRutina(rutinaId, body) {
    return this._patch(`/vehiculos/rutinas/${rutinaId}`, body);
  }

  eliminarRutina(rutinaId) {
    return this._delete(`/vehiculos/rutinas/${rutinaId}`);
  }

  pasos(rutinaId) {
    return this._get(`/vehiculos/rutinas/${rutinaId}/pasos`);
  }

  agregarPaso(rutinaId, body) {
    return this._post(`/vehiculos/rutinas/${rutinaId}/pasos`, body);
  }

  actualizarPaso(pasoId, body) {
    return this._patch(`/vehiculos/rutinas/pasos/${pasoId}`, body);
  }

  eliminarPaso(pasoId) {
    return this._delete(`/vehiculos/rutinas/pasos/${pasoId}`);
  }

  reordenarPasos(rutinaId, ordenIds) {
    return this._post(`/vehiculos/rutinas/${rutinaId}/pasos/reordenar`, { orden_ids: ordenIds });
  }

  ejecutarRutina(vehiculoId, rutinaId) {
    return this._post(`/vehiculos/${vehiculoId}/rutinas/${rutinaId}/ejecutar`, {});
  }

  cancelarRutina(vehiculoId) {
    return this._post(`/vehiculos/${vehiculoId}/rutinas/cancelar`, {});
  }

  // ------------------------------------------------------------------ soporte
  soporte(id) {
    return this._get(`/vehiculos/${id}/soporte`);
  }

  otorgarSoporte(id, body) {
    return this._post(`/vehiculos/${id}/soporte/otorgar`, body);
  }

  revocarSoporte(paseId) {
    return this._post(`/soporte/${paseId}/revocar`, {});
  }

  // ------------------------------------------------------------------ modelos
  modelos() {
    return this._get("/modelos");
  }

  crearModelo(body) {
    return this._post("/modelos", body);
  }

  actualizarModelo(id, body) {
    return this._patch(`/modelos/${id}`, body);
  }

  eliminarModelo(id) {
    return this._delete(`/modelos/${id}`);
  }

  capacidades(modeloId) {
    return this._get(`/modelos/${modeloId}/capacidades`);
  }

  crearCapacidad(modeloId, body) {
    return this._post(`/modelos/${modeloId}/capacidades`, body);
  }

  actualizarCapacidad(id, body) {
    return this._patch(`/modelos/capacidades/${id}`, body);
  }

  eliminarCapacidad(id) {
    return this._delete(`/modelos/capacidades/${id}`);
  }

  // ------------------------------------------------------------------ usuarios / admin
  usuarios() {
    return this._get("/usuarios");
  }

  crearUsuario(body) {
    return this._post("/usuarios", body);
  }

  actualizarUsuario(id, body) {
    return this._patch(`/usuarios/${id}`, body);
  }

  desactivarUsuario(id) {
    return this._post(`/usuarios/${id}/desactivar`, {});
  }

  dashboard() {
    return this._get("/admin/dashboard");
  }

  auditoria(params = {}) {
    return this._get(`/admin/auditoria${ApiClient.query(params)}`);
  }
}
