import { ApiError } from "../api-client.js";

/**
 * Cliente de Voz IA (`/api/voz/salud` y `/api/voz/interpretar`) con respaldo local para modo DEMO
 * o cuando el servidor no tiene claves Gemini/Groq configuradas.
 * Nunca ejecuta comandos automáticamente: entrega una propuesta para confirmación explícita.
 */
export class VoiceAiClient {
  static LOCAL_RULES = Object.freeze([
    { match: /(detener|alto|para|stop|frena|emergencia)/i, codigo: 12, nombre: "Detener" },
    { match: /(avanza|adelante|frente)/i, codigo: 1, nombre: "Avanzar" },
    { match: /(retrocede|atras|atrás|reversa)/i, codigo: 2, nombre: "Retroceder" },
    { match: /(diagonal.*izquierda|izquierda.*diagonal)/i, codigo: 8, nombre: "Diagonal izquierda" },
    { match: /(diagonal.*derecha|derecha.*diagonal)/i, codigo: 7, nombre: "Diagonal derecha" },
    { match: /(izquierda)/i, codigo: 3, nombre: "Girar izquierda" },
    { match: /(derecha)/i, codigo: 4, nombre: "Girar derecha" },
    { match: /(sube|alza|levanta).*(pala|brazo)|alzar|subir/i, codigo: 5, nombre: "Alzar pala" },
    { match: /(baja|desciende).*(pala|brazo)|bajar/i, codigo: 6, nombre: "Bajar pala" },
    { match: /(luz|luces|faro)/i, codigo: 9, nombre: "Luces" },
    { match: /(sonido|claxon|pito|bocina)/i, codigo: 10, nombre: "Sonido" },
    { match: /(rutina|demo|excava)/i, codigo: 11, nombre: "Rutina fábrica" },
    { match: /(enciende|encender|prender)/i, codigo: 13, nombre: "Encender" },
    { match: /(apaga|apagar)/i, codigo: 14, nombre: "Apagar" },
  ]);

  constructor(api) {
    this._api = api;
    this._health = {
      estado: "unknown", // "ok" | "unconfigured" | "error" | "unknown"
      disponible: false,
      proveedores: [],
      proveedorActivo: null,
      modeloActivo: null,
      limits: null,
      detalle: "Verificando servicio de Voz IA...",
      errorStatus: null,
    };
  }

  getHealth() {
    return this._health;
  }

  static _parseProviders(data) {
    if (data?.providers && typeof data.providers === "object") {
      const activos = [];
      for (const [rawId, info] of Object.entries(data.providers)) {
        if (!info || info.configured !== true) {
          continue;
        }
        const id = String(rawId).trim().toLowerCase();
        if (id === "gemini") {
          activos.push({
            id,
            nombre: "Gemini",
            modelo: info.model || null,
          });
        } else if (id === "groq") {
          activos.push({
            id,
            nombre: "Groq",
            modelo: info.chat_model || info.model || null,
            sttModelo: info.stt_model || null,
          });
        } else {
          activos.push({
            id,
            nombre: id.charAt(0).toUpperCase() + id.slice(1),
            modelo: info.model || info.chat_model || null,
          });
        }
      }
      return activos;
    }

    const legacyList = Array.isArray(data?.proveedores_activos)
      ? data.proveedores_activos
      : Array.isArray(data?.proveedores)
      ? data.proveedores
      : [];
    if (!data?.disponible && legacyList.length === 0) {
      return [];
    }
    return legacyList.map((item) => {
      const id = String(item).trim().toLowerCase();
      return {
        id,
        nombre: id.charAt(0).toUpperCase() + id.slice(1),
        modelo: null,
      };
    });
  }

  async checkHealth() {
    try {
      const data = await this._api.vozSalud();
      const activos = VoiceAiClient._parseProviders(data);
      if (activos.length > 0) {
        const resumen = activos
          .map((p) => (p.modelo ? `${p.nombre} (${p.modelo})` : p.nombre))
          .join(" · ");
        this._health = {
          estado: "ok",
          disponible: true,
          proveedores: activos,
          proveedorActivo: activos[0].id,
          modeloActivo: activos[0].modelo || null,
          limits: data?.limits || null,
          detalle: `Voz IA activa · ${resumen}`,
          errorStatus: null,
        };
      } else {
        this._health = {
          estado: "unconfigured",
          disponible: false,
          proveedores: [],
          proveedorActivo: null,
          modeloActivo: null,
          limits: data?.limits || null,
          detalle: "Voz IA sin claves en servidor (usa texto o DEMO)",
          errorStatus: null,
        };
      }
      return this._health;
    } catch (error) {
      const status = Number(error?.status || 0);
      this._health = {
        estado: "error",
        disponible: false,
        proveedores: [],
        proveedorActivo: null,
        modeloActivo: null,
        limits: null,
        detalle: status
          ? `Error al verificar Voz IA (HTTP ${status})`
          : "Sin conexión con servicio de Voz IA",
        errorStatus: status,
      };
      return this._health;
    }
  }

  /** Intérprete determinista local para pruebas en DEMO o sin claves Gemini/Groq. */
  interpretLocalText(rawText) {
    const text = String(rawText || "").trim();
    if (!text) {
      return {
        valido: false,
        transcripcion: "",
        codigo_fisico: 12,
        nombre_comando: "Detener",
        duracion_ms: null,
        confianza: 0,
        proveedor: "LOCAL_DEMO",
        latencia_ms: null,
        explicacion: "No se proporcionó instrucción.",
      };
    }

    const secMatch = text.match(/(\d+(?:[.,]\d+)?)\s*(s|seg|segundos?)/i);
    const msMatch = text.match(/(\d+)\s*ms/i);
    let duracionMs = null;
    if (msMatch) {
      duracionMs = Math.max(100, Math.min(10000, Number(msMatch[1])));
    } else if (secMatch) {
      duracionMs = Math.max(100, Math.min(10000, Math.round(Number(secMatch[1].replace(",", ".")) * 1000)));
    }

    for (const rule of VoiceAiClient.LOCAL_RULES) {
      if (rule.match.test(text)) {
        return {
          valido: true,
          transcripcion: text,
          codigo_fisico: rule.codigo,
          nombre_comando: rule.nombre,
          duracion_ms: rule.codigo === 12 ? null : duracionMs,
          confianza: 0.92,
          proveedor: "LOCAL_DEMO",
          latencia_ms: null,
          explicacion: `Coincidencia local para «${rule.nombre}».`,
        };
      }
    }

    return {
      valido: true,
      transcripcion: text,
      codigo_fisico: 12,
      nombre_comando: "Detener",
      duracion_ms: null,
      confianza: 0.4,
      proveedor: "LOCAL_DEMO",
      latencia_ms: null,
      explicacion: "No se reconoció un movimiento específico; se sugiere DETENER por seguridad.",
    };
  }

  async interpret({ audioBlob = null, texto = "", vehiculoId = null, isDemo = true, proveedor = null }) {
    if (this._health.estado === "unknown") {
      await this.checkHealth();
    }

    const cleanText = String(texto || "").trim();
    const canCallBackend =
      this._api.isAuthenticated() &&
      this._health.disponible &&
      Boolean(vehiculoId || !isDemo);

    if (!canCallBackend) {
      if (!isDemo && this._health.estado === "error") {
        throw new ApiError(
          this._health.detalle || "Error de conexión con Voz IA.",
          this._health.errorStatus || 0,
          "VOICE_HEALTH_ERROR"
        );
      }
      if (!isDemo && !this._api.isAuthenticated()) {
        throw new ApiError("Inicia sesión para usar Voz IA en modo REAL.", 401, "AUTH_REQUIRED");
      }
      if (cleanText) {
        return this.interpretLocalText(cleanText);
      }
      if (audioBlob) {
        const motivo = !this._api.isAuthenticated()
          ? "Inicia sesión para transcribir audio con Voz IA o usa texto en DEMO."
          : "Sin proveedor Gemini/Groq activo en backend: escribe tu orden abajo o configura GEMINI_API_KEY / GROQ_API_KEY.";
        return {
          valido: false,
          transcripcion: "(Audio grabado localmente; requiere sesión y proveedor IA activo)",
          codigo_fisico: null,
          nombre_comando: null,
          duracion_ms: null,
          confianza: 0,
          proveedor: "LOCAL_DEMO",
          latencia_ms: null,
          explicacion: motivo,
        };
      }
      return this.interpretLocalText("");
    }

    const selectedProvider = proveedor || this._health.proveedorActivo || "gemini";
    const form = new FormData();
    form.append("proveedor", selectedProvider);
    if (vehiculoId) {
      form.append("vehiculo_id", String(vehiculoId));
    }
    if (audioBlob) {
      form.append("audio", audioBlob, "comando.webm");
    }
    if (cleanText) {
      form.append("texto_respaldo", cleanText);
    }

    const data = await this._api.vozInterpretar(form);
    const valido = data?.valido !== false && data?.codigo !== null && data?.codigo !== undefined;
    const codigoFisico = valido ? Number(data.codigo_fisico ?? data.codigo) : null;
    const providerLabel = String(data?.proveedor || selectedProvider || "VOZ_IA").toUpperCase();
    const latenciaMs = typeof data?.latencia_ms === "number" ? data.latencia_ms : null;

    return {
      valido,
      transcripcion: data?.transcripcion || cleanText || "(Audio interpretado)",
      codigo_fisico: codigoFisico,
      nombre_comando: valido
        ? data?.nombre_comando || data?.comando_nombre || `Código ${codigoFisico}`
        : null,
      duracion_ms: data?.duracion_ms || null,
      confianza: valido ? Number(data?.confianza ?? 1) : 0,
      proveedor: providerLabel,
      latencia_ms: latenciaMs,
      explicacion: valido
        ? data?.explicacion || "Propuesta validada por Voz IA. Confirma para ejecutar."
        : data?.motivo_rechazo || data?.explicacion || "Orden rechazada por el validador de seguridad.",
    };
  }
}
