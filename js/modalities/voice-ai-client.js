import { ApiError } from "../api-client.js";

/**
 * Cliente de Voz IA (`/api/voz/salud` y `/api/voz/interpretar`) con respaldo local para modo DEMO
 * o cuando el servidor no tiene claves Gemini/Groq configuradas.
 * Nunca ejecuta comandos automáticamente: entrega una propuesta para confirmación explícita.
 */
export class VoiceAiClient {
  static LOCAL_NAMES = Object.freeze({
    1: "Avanzar",
    2: "Retroceder",
    3: "Girar izquierda",
    4: "Girar derecha",
    5: "Alzar pala",
    6: "Bajar pala",
    7: "Diagonal derecha",
    8: "Diagonal izquierda",
    9: "Luces",
    10: "Sonido",
    11: "Rutina fábrica",
    12: "Detener",
    13: "Encender",
    14: "Apagar",
  });

  static OPPOSITE_CODES = Object.freeze({
    1: 2,
    2: 1,
    3: 4,
    4: 3,
    5: 6,
    6: 5,
    7: 8,
    8: 7,
    13: 14,
    14: 13,
  });

  static IMPLICIT_DARKNESS_RE =
    /\b(no veo|no se ve|no hay luz|no alcanza a ver|sin luz|sin iluminacion|sin visibilidad|muy oscuro|demasiado oscuro|esta oscuro|oscuridad|poca luz|falta luz|necesito luz|alumbra\w*|ilumina\w*)\b/i;

  static NEGATED_LIGHTS_RE =
    /\b(?:no|nunca|jamas|deja de|evita|prohibido)\b[^,.]{0,20}\b(?:enciend\w*|prend\w*|activ\w*|pon\w*|us\w*|quier\w*)\b[^,.]{0,12}\b(?:luces|luz|faros|leds?)\b|\bsin\s+(?:luces|faros|leds?)\b|\b(?:nunca|jamas|prohibido)\s+(?:luces|luz|faros|leds?)\b/i;

  static LOCAL_RULES = Object.freeze([
    { match: /\b(deten\w*|detente|alto|para\b(?!\s+(?:atras|adelante|arriba|abajo|(?:la\s+)?(?:izquierda|derecha))\b)|parar|stop|frena\w*|emergencia|quieto|chocar)\b/i, codigo: 12, nombre: "Detener" },
    { match: /\bdiagonal\b.*\bizquierd\w*|\bizquierd\w*.*\bdiagonal\b/i, codigo: 8, nombre: "Diagonal izquierda" },
    { match: /\bdiagonal\b.*\bderech\w*|\bderech\w*.*\bdiagonal\b/i, codigo: 7, nombre: "Diagonal derecha" },
    { match: /\b(luces|luz|faros|leds?)\b/i, codigo: 9, nombre: "Luces" },
    { match: /\b(sonido|claxon|pito|bocina|avisa\w*|alerta\w*|haz ruido)\b/i, codigo: 10, nombre: "Sonido" },
    { match: /\b(rutina|demo|excava\w*)\b/i, codigo: 11, nombre: "Rutina fábrica" },
    { match: /\b(alza\w*|sube\w*|subi\w*|eleva\w*|levanta\w*|recoge\w*)\b/i, codigo: 5, nombre: "Alzar pala" },
    { match: /\b(baja\w*|desciend\w*|descender|suelta\w*|soltar|descarga\w*)\b/i, codigo: 6, nombre: "Bajar pala" },
    { match: /\b(avanza\w*|adelante|frente)\b/i, codigo: 1, nombre: "Avanzar" },
    { match: /\b(retroced\w*|atras|reversa)\b/i, codigo: 2, nombre: "Retroceder" },
    { match: /\bizquierd\w*\b/i, codigo: 3, nombre: "Girar izquierda" },
    { match: /\bderech\w*\b/i, codigo: 4, nombre: "Girar derecha" },
    { match: /\b(enciend\w*|encender|prend\w*|arranca\w*)\b/i, codigo: 13, nombre: "Encender" },
    { match: /\b(apag\w*|apagar)\b/i, codigo: 14, nombre: "Apagar" },
  ]);

  static _normalizeText(text) {
    return String(text || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  static _detectLocalRule(clause) {
    if (!clause) {
      return null;
    }
    if (VoiceAiClient.IMPLICIT_DARKNESS_RE.test(clause) && !VoiceAiClient.NEGATED_LIGHTS_RE.test(clause)) {
      return { codigo: 9, nombre: VoiceAiClient.LOCAL_NAMES[9], implicit: true };
    }
    for (const rule of VoiceAiClient.LOCAL_RULES) {
      if (rule.match.test(clause)) {
        return { codigo: rule.codigo, nombre: rule.nombre, implicit: false };
      }
    }
    return null;
  }

  static _extractSelfCorrection(normalized) {
    const prefix = normalized.match(/^en\s+(?:vez|lugar)\s+de\s+.+?(?:,|;)\s*(.+)$/i);
    if (prefix?.[1]?.trim()) {
      return prefix[1].trim().replace(/^[,;\s]+|[,;\s]+$/g, "");
    }
    const mid = normalized.match(
      /^.+?(?:,|;|\s)\s*(?:(?:perdon|espera|olvidalo|corrijo|digo)\b\s*,?|\bno\s*,|\bno\s+(?:mejor|espera|perdon)\b\s*,?)\s*(?:mejor\b\s*,?|mas bien\b\s*,?|espera\b\s*,?)?\s*(.+)$/i
    );
    if (mid?.[1]?.trim()) {
      return mid[1].trim().replace(/^[,;\s]+|[,;\s]+$/g, "");
    }
    const neg = normalized.match(
      /^(?:no|nunca|deja de|evita)\s+(.+?)(?:\s*(?:,|;)\s*(?:mejor|mas bien|solo|solamente|sino)?\s*|\s+\bsino\b\s*(?:mejor|mas bien)?\s*)(.+)$/i
    );
    if (neg?.[2]?.trim()) {
      const negPart = neg[1].trim();
      const repl = neg[2].trim().replace(/^[,;\s]+|[,;\s]+$/g, "");
      const replRule = VoiceAiClient._detectLocalRule(repl);
      if (!replRule) {
        return null;
      }
      const hasExplicit = /\b(mejor|mas bien|solo|solamente|sino)\b/i.test(normalized);
      const negRule = VoiceAiClient._detectLocalRule(negPart);
      if (hasExplicit || negRule?.codigo !== replRule.codigo) {
        return repl;
      }
    }
    return null;
  }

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
    const reject = (explicacion) => ({
      valido: false,
      transcripcion: text,
      codigo_fisico: null,
      nombre_comando: null,
      duracion_ms: null,
      confianza: 0,
      proveedor: "LOCAL_DEMO",
      latencia_ms: null,
      explicacion,
    });

    if (!text) {
      return reject("No se proporcionó instrucción.");
    }

    const normalized = VoiceAiClient._normalizeText(text);
    const corrected = VoiceAiClient._extractSelfCorrection(normalized);
    const negationRe = /\b(no|nunca|jamas|tampoco|evita|prohibido|sin|nada de|deja de)\b/i;
    const evalText = corrected && !negationRe.test(corrected) ? corrected : normalized;

    if (negationRe.test(evalText)) {
      const implicitDark =
        VoiceAiClient.IMPLICIT_DARKNESS_RE.test(evalText) &&
        !VoiceAiClient.NEGATED_LIGHTS_RE.test(evalText);
      if (!implicitDark) {
        return reject("Instrucción rechazada por contener negación o prohibición.");
      }
    }

    if (
      text.includes("?") ||
      text.includes("¿") ||
      /^(puedes|podrias|sabes|que hace|que haces|como |cual |hola\b)/i.test(evalText)
    ) {
      return reject("Se detectó pregunta o frase conversacional; indica una orden directa.");
    }

    if (/\b(un poco|poquito|muevete|haz algo|hazte a un lado|como quieras|cualquier cosa|mas o menos)\b/i.test(evalText)) {
      return reject("Instrucción imprecisa; especifica una acción exacta del catálogo.");
    }

    const disjParts = evalText.split(/\s+\b(?:o|u)\b\s+/i).map((p) => p.trim()).filter(Boolean);
    if (disjParts.length >= 2) {
      const hits = disjParts.filter((p) => VoiceAiClient._detectLocalRule(p) !== null).length;
      if (hits >= 2) {
        return reject("Instrucción rechazada por disyunción ('o'); elige solo una acción.");
      }
    }

    const clauses = evalText
      .split(/\s+\by\b\s+|\s+\be\b\s+|,|;|\bal mismo tiempo\b|\ba la vez\b/i)
      .map((p) => p.trim())
      .filter(Boolean);
    if (clauses.length >= 2) {
      const codes = clauses
        .map((c) => VoiceAiClient._detectLocalRule(c)?.codigo)
        .filter((c) => typeof c === "number");
      for (let i = 0; i < codes.length; i += 1) {
        const opp = VoiceAiClient.OPPOSITE_CODES[codes[i]];
        if (opp && codes.slice(i + 1).includes(opp)) {
          return reject("Instrucción contradictoria: no se pueden ejecutar acciones opuestas al mismo tiempo.");
        }
      }
      if (codes.length >= 2) {
        return reject("Se detectaron múltiples órdenes en una sola frase; solicita una a la vez.");
      }
    }

    if (/\b(gira|girar|dobla|doblar|vuelta|rota|rotar)\b/i.test(evalText) && !/\b(derech\w*|izquierd\w*)\b/i.test(evalText)) {
      return reject("Falta especificar sentido de giro (izquierda o derecha).");
    }
    if (/\bdiagonal\b/i.test(evalText) && !/\b(derech\w*|izquierd\w*)\b/i.test(evalText)) {
      return reject("Falta especificar dirección de diagonal (izquierda o derecha).");
    }
    if (/\b(pala|brazo|carga)\b/i.test(evalText) && !/\b(alza\w*|sube\w*|subi\w*|eleva\w*|levanta\w*|baja\w*|desciend\w*|suelta\w*)\b/i.test(evalText)) {
      return reject("Falta especificar si deseas alzar o bajar el brazo/pala.");
    }

    const secMatch = text.match(/(\d+(?:[.,]\d+)?)\s*(s|seg|segundos?)/i);
    const msMatch = text.match(/(\d+)\s*ms/i);
    let duracionMs = null;
    if (msMatch) {
      duracionMs = Math.max(100, Math.min(10000, Number(msMatch[1])));
    } else if (secMatch) {
      duracionMs = Math.max(100, Math.min(10000, Math.round(Number(secMatch[1].replace(",", ".")) * 1000)));
    }

    const oppositeMarker =
      /\b(lo contrario|contrario a|contrario de|lo opuesto|opuesto a|opuesto de|al reves|inverso|sentido contrario|direccion contraria|sentido opuesto)\b/i.test(
        evalText
      );
    if (oppositeMarker) {
      if (/\b(deten\w*|detente|alto|parar|stop|frena\w*|luces|luz|faros|sonido|claxon|bocina|pita\w*|rutina|demo)\b/i.test(evalText)) {
        return reject("La acción mencionada no posee un opuesto único en el catálogo.");
      }
      const baseRule = VoiceAiClient._detectLocalRule(evalText);
      if (!baseRule) {
        return reject("Falta especificar la acción base a la cual aplicar lo contrario.");
      }
      const oppCode = VoiceAiClient.OPPOSITE_CODES[baseRule.codigo];
      if (!oppCode) {
        return reject("La acción mencionada no posee un opuesto único en el catálogo.");
      }
      const oppName = VoiceAiClient.LOCAL_NAMES[oppCode];
      return {
        valido: true,
        transcripcion: text,
        codigo_fisico: oppCode,
        nombre_comando: oppName,
        duracion_ms: oppCode === 12 ? null : duracionMs,
        confianza: 0.9,
        proveedor: "LOCAL_DEMO",
        latencia_ms: null,
        explicacion: `Opuesto resuelto localmente para «${baseRule.nombre}» → ${oppName}.`,
      };
    }

    const matched = VoiceAiClient._detectLocalRule(evalText);
    if (matched) {
      return {
        valido: true,
        transcripcion: text,
        codigo_fisico: matched.codigo,
        nombre_comando: matched.nombre,
        duracion_ms: matched.codigo === 12 ? null : duracionMs,
        confianza: corrected ? 0.9 : matched.implicit ? 0.88 : 0.92,
        proveedor: "LOCAL_DEMO",
        latencia_ms: null,
        explicacion: corrected
          ? `Autocorrección local aplicada → «${matched.nombre}».`
          : matched.implicit
          ? `Intención contextual local → «${matched.nombre}».`
          : `Coincidencia local para «${matched.nombre}».`,
      };
    }

    return reject("No se reconoció un comando inequívoco del catálogo.");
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
