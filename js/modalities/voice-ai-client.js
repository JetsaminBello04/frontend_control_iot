import { APP_CONFIG } from "../config.js";

/**
 * Cliente de Voz IA (`/api/voz/salud` y `/api/voz/interpretar`) con respaldo local para modo DEMO
 * o cuando el servidor no tiene claves Gemini/Groq configuradas.
 * Nunca ejecuta comandos automáticamente en modo REAL: entrega una propuesta para confirmación explícita.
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
    this._health = { disponible: false, proveedores: [] };
  }

  getHealth() {
    return this._health;
  }

  async checkHealth() {
    try {
      const response = await fetch(`${APP_CONFIG.API_BASE_URL}/voz/salud`, {
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const data = await response.json();
      this._health = {
        disponible: Boolean(data.disponible),
        proveedores: Array.isArray(data.proveedores_activos)
          ? data.proveedores_activos
          : Array.isArray(data.proveedores)
          ? data.proveedores
          : [],
        detalle: data.detalle || (data.disponible ? "Voz IA lista" : "Sin proveedor IA configurado"),
      };
      return this._health;
    } catch {
      this._health = {
        disponible: false,
        proveedores: [],
        detalle: "Servicio de Voz IA no disponible (respaldo local activo en DEMO)",
      };
      return this._health;
    }
  }

  /** Intérprete determinista local para pruebas en DEMO o sin claves Gemini/Groq. */
  interpretLocalText(rawText) {
    const text = String(rawText || "").trim();
    if (!text) {
      return {
        transcripcion: "",
        codigo_fisico: 12,
        nombre_comando: "Detener",
        duracion_ms: null,
        confianza: 0,
        proveedor: "LOCAL_DEMO",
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
          transcripcion: text,
          codigo_fisico: rule.codigo,
          nombre_comando: rule.nombre,
          duracion_ms: rule.codigo === 12 ? null : duracionMs,
          confianza: 0.92,
          proveedor: "LOCAL_DEMO",
          explicacion: `Coincidencia local para «${rule.nombre}».`,
        };
      }
    }

    return {
      transcripcion: text,
      codigo_fisico: 12,
      nombre_comando: "Detener",
      duracion_ms: null,
      confianza: 0.4,
      proveedor: "LOCAL_DEMO",
      explicacion: "No se reconoció un movimiento específico; se sugiere DETENER por seguridad.",
    };
  }

  async interpret({ audioBlob = null, texto = "", vehiculoId = null, isDemo = true }) {
    if (isDemo || !this._health.disponible || !this._api.isAuthenticated()) {
      if (texto.trim()) {
        return this.interpretLocalText(texto);
      }
      if (audioBlob) {
        return {
          transcripcion: "(Audio grabado localmente; activa API Voz IA o usa texto en DEMO)",
          codigo_fisico: 12,
          nombre_comando: "Detener",
          duracion_ms: null,
          confianza: 0.5,
          proveedor: "LOCAL_DEMO",
          explicacion: "Sin proveedor Gemini/Groq activo en backend: escribe tu orden abajo o configura GEMINI_API_KEY / GROQ_API_KEY.",
        };
      }
      return this.interpretLocalText("");
    }

    const form = new FormData();
    if (vehiculoId) {
      form.append("vehiculo_id", String(vehiculoId));
    }
    if (audioBlob) {
      form.append("audio", audioBlob, "comando.webm");
    }
    if (texto.trim()) {
      form.append("texto", texto.trim());
    }

    const headers = { Accept: "application/json" };
    if (this._api.getToken()) {
      headers.Authorization = `Bearer ${this._api.getToken()}`;
    }

    const response = await fetch(`${APP_CONFIG.API_BASE_URL}/voz/interpretar`, {
      method: "POST",
      headers,
      body: form,
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(data?.detail || `Error Voz IA HTTP ${response.status}`);
    }
    return {
      transcripcion: data.transcripcion || texto || "(Audio interpretado)",
      codigo_fisico: Number(data.codigo_fisico ?? data.codigo ?? 12),
      nombre_comando: data.nombre_comando || data.comando_nombre || `Código ${data.codigo_fisico ?? 12}`,
      duracion_ms: data.duracion_ms || null,
      confianza: Number(data.confianza ?? 0.85),
      proveedor: data.proveedor || "VOZ_IA",
      explicacion: data.explicacion || data.motivo || "Interpretación lista para confirmar.",
    };
  }
}
