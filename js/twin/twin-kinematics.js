/**
 * Cinemática y restricciones físicas a escala real 1:64 (1 unidad = 1 metro).
 * - Envolvente total objetivo: 0.170 × 0.045 × 0.080 m (17.0 × 4.5 × 8.0 cm).
 * - Separación entre centros de orugas L = 0.034 m (ancho exterior 0.045 m).
 * - Torreta limitada estrictamente a ±150° (-150° a +150°).
 * - Brazo principal: 0.074 m · Balancín: 0.044 m · Cucharón con 5 dientes: 0.026 m.
 * - Garantía de despeje mínimo sobre el suelo: y >= 0.002 m en toda pose.
 */

export const DIMENSIONES_1_64 = Object.freeze({
  LARGO_TOTAL: 0.170,
  ANCHO_TOTAL: 0.045,
  ALTO_TOTAL: 0.080,
  ORUGA_LARGO: 0.068,
  ORUGA_ANCHO: 0.011,
  ORUGA_ALTO: 0.018,
  SEPARACION_ORUGAS: 0.034,
  TORRETA_LARGO: 0.072,
  TORRETA_ANCHO: 0.042,
  TORRETA_ALTO: 0.028,
  CABINA_LARGO: 0.032,
  CABINA_ANCHO: 0.020,
  CABINA_ALTO: 0.028,
  BRAZO_LARGO: 0.074,
  BALANCIN_LARGO: 0.044,
  CUCHARON_LARGO: 0.026,
  CUCHARON_ANCHO: 0.022,
  CUCHARON_ALTO: 0.020,
  DESPEJE_MIN_Y: 0.002,
  TORRETA_BASE_Y: 0.024,
  BRAZO_PIVOTE_Y_LOCAL: 0.0124,
  BRAZO_PIVOTE_Z_LOCAL: 0.0216,
  BRAZO_PIVOTE_X_LOCAL: 0.007,
});

export const LIMITES_ARTICULARES = Object.freeze({
  TORRETA_MIN_DEG: -150,
  TORRETA_MAX_DEG: 150,
  BRAZO_MIN_DEG: -12,
  BRAZO_MAX_DEG: 62,
  BALANCIN_MIN_DEG: -112,
  BALANCIN_MAX_DEG: -20,
  CUCHARON_MIN_DEG: -95,
  CUCHARON_MAX_DEG: 40,
  RADIO_PISO_LIMITE: 0.42,
});

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export class TwinKinematics {
  constructor() {
    this.reset();
  }

  reset() {
    this._estado = {
      x: 0,
      z: 0,
      rumboRad: 0,
      torretaDeg: 0,
      brazoDeg: 32,
      balancinDeg: -68,
      cucharonDeg: -24,
      desplazamientoOrugaIzq: 0,
      desplazamientoOrugaDer: 0,
      comandoActivo: 12,
      encendido: true,
      luces: false,
      sonido: false,
      rutinaFase: 0,
      rutinaActiva: false,
      palaFase: 0,
      alturaMinCucharon: 0.02,
    };
    this._garantizarDespeje();
  }

  getState() {
    return { ...this._estado };
  }

  /** Aplica un código físico (1..14) procedente de DEMO o de un evento WSS confirmado en REAL. */
  applyCommand(code) {
    const c = Number(code);
    if (c === 12) {
      this._estado.comandoActivo = 12;
      this._estado.rutinaActiva = false;
      return;
    }
    if (c === 13) {
      this._estado.encendido = true;
      this._estado.comandoActivo = 12;
      return;
    }
    if (c === 14) {
      this._estado.encendido = false;
      this._estado.luces = false;
      this._estado.sonido = false;
      this._estado.rutinaActiva = false;
      this._estado.comandoActivo = 12;
      return;
    }
    if (!this._estado.encendido) {
      return;
    }
    if (c === 9) {
      this._estado.luces = !this._estado.luces;
      return;
    }
    if (c === 10) {
      this._estado.sonido = !this._estado.sonido;
      return;
    }
    if (c === 11) {
      this._estado.rutinaActiva = true;
      this._estado.rutinaFase = 0;
      this._estado.comandoActivo = 11;
      return;
    }
    this._estado.rutinaActiva = false;
    this._estado.comandoActivo = c;
  }

  /** Ajuste manual directo de articulaciones (exclusivo modo DEMO). */
  setJoints({ torretaDeg, brazoDeg, balancinDeg, cucharonDeg }) {
    if (torretaDeg !== undefined) {
      this._estado.torretaDeg = clamp(
        Number(torretaDeg),
        LIMITES_ARTICULARES.TORRETA_MIN_DEG,
        LIMITES_ARTICULARES.TORRETA_MAX_DEG
      );
    }
    if (brazoDeg !== undefined) {
      this._estado.brazoDeg = clamp(
        Number(brazoDeg),
        LIMITES_ARTICULARES.BRAZO_MIN_DEG,
        LIMITES_ARTICULARES.BRAZO_MAX_DEG
      );
      this._estado.palaFase = Math.asin(clamp((this._estado.brazoDeg - 32) / 20, -1, 1));
    }
    if (balancinDeg !== undefined) {
      this._estado.balancinDeg = clamp(
        Number(balancinDeg),
        LIMITES_ARTICULARES.BALANCIN_MIN_DEG,
        LIMITES_ARTICULARES.BALANCIN_MAX_DEG
      );
    }
    if (cucharonDeg !== undefined) {
      this._estado.cucharonDeg = clamp(
        Number(cucharonDeg),
        LIMITES_ARTICULARES.CUCHARON_MIN_DEG,
        LIMITES_ARTICULARES.CUCHARON_MAX_DEG
      );
    }
    this._garantizarDespeje();
  }

  /** Integra cinemática de desplazamiento en plataforma, giro exclusivo de torreta y articulaciones. */
  step(dtSeconds) {
    const dt = clamp(Number(dtSeconds) || 0, 0, 0.08);
    if (!this._estado.encendido) {
      return this.getState();
    }

    const velLineal = 0.085; // 8.5 cm/s a escala 1:64
    const velTorretaDeg = 75; // °/s exclusivo sobre pivote_torreta
    const velGiroChasisRad = 1.35; // rad/s giro completo sobre su propio eje (cabina + orugas)
    let vIzq = 0;
    let vDer = 0;

    switch (this._estado.comandoActivo) {
      case 1: // Avanzar en el rumbo actual del tren de rodaje
        vIzq = velLineal;
        vDer = velLineal;
        break;
      case 2: // Retroceder en el rumbo actual del tren de rodaje
        vIzq = -velLineal * 0.85;
        vDer = -velLineal * 0.85;
        break;
      case 3: // Girar izquierda (exclusivo pivote_torreta, tren de rodaje fijo)
        this._estado.torretaDeg += velTorretaDeg * dt;
        break;
      case 4: // Girar derecha (exclusivo pivote_torreta, tren de rodaje fijo)
        this._estado.torretaDeg -= velTorretaDeg * dt;
        break;
      case 7: // Diagonal derecha: giro completo sobre su propio eje (cabina + orugas, sentido horario)
        this._estado.rumboRad -= velGiroChasisRad * dt;
        this._estado.desplazamientoOrugaIzq += 0.048 * dt;
        this._estado.desplazamientoOrugaDer -= 0.048 * dt;
        break;
      case 8: // Diagonal izquierda: giro completo sobre su propio eje (cabina + orugas, sentido antihorario)
        this._estado.rumboRad += velGiroChasisRad * dt;
        this._estado.desplazamientoOrugaIzq -= 0.048 * dt;
        this._estado.desplazamientoOrugaDer += 0.048 * dt;
        break;
      case 5: { // Alzar pala: movimiento cíclico continuo arriba ↔ abajo
        this._estado.palaFase += 2.6 * dt;
        const s = Math.sin(this._estado.palaFase);
        this._estado.brazoDeg = 32 + 20 * s;
        this._estado.balancinDeg = -68 + 22 * s;
        this._estado.cucharonDeg = -24 + 28 * s;
        break;
      }
      case 6: { // Bajar pala: movimiento cíclico continuo abajo ↔ arriba
        this._estado.palaFase -= 2.6 * dt;
        const s = Math.sin(this._estado.palaFase);
        this._estado.brazoDeg = 32 + 20 * s;
        this._estado.balancinDeg = -68 + 22 * s;
        this._estado.cucharonDeg = -24 + 28 * s;
        break;
      }
      case 11: // Rutina de fábrica (excavación demostrativa)
        this._stepRutinaFabrica(dt);
        break;
      default:
        break;
    }

    if (vIzq !== 0 || vDer !== 0) {
      const v = (vIzq + vDer) * 0.5;
      this._estado.x = clamp(
        this._estado.x + Math.sin(this._estado.rumboRad) * v * dt,
        -LIMITES_ARTICULARES.RADIO_PISO_LIMITE,
        LIMITES_ARTICULARES.RADIO_PISO_LIMITE
      );
      this._estado.z = clamp(
        this._estado.z + Math.cos(this._estado.rumboRad) * v * dt,
        -LIMITES_ARTICULARES.RADIO_PISO_LIMITE,
        LIMITES_ARTICULARES.RADIO_PISO_LIMITE
      );
      this._estado.desplazamientoOrugaIzq += vIzq * dt;
      this._estado.desplazamientoOrugaDer += vDer * dt;
    }

    this._estado.torretaDeg = clamp(
      this._estado.torretaDeg,
      LIMITES_ARTICULARES.TORRETA_MIN_DEG,
      LIMITES_ARTICULARES.TORRETA_MAX_DEG
    );
    this._estado.brazoDeg = clamp(
      this._estado.brazoDeg,
      LIMITES_ARTICULARES.BRAZO_MIN_DEG,
      LIMITES_ARTICULARES.BRAZO_MAX_DEG
    );
    this._estado.balancinDeg = clamp(
      this._estado.balancinDeg,
      LIMITES_ARTICULARES.BALANCIN_MIN_DEG,
      LIMITES_ARTICULARES.BALANCIN_MAX_DEG
    );
    this._estado.cucharonDeg = clamp(
      this._estado.cucharonDeg,
      LIMITES_ARTICULARES.CUCHARON_MIN_DEG,
      LIMITES_ARTICULARES.CUCHARON_MAX_DEG
    );

    this._garantizarDespeje();
    return this.getState();
  }

  _stepRutinaFabrica(dt) {
    this._estado.rutinaFase += dt;
    const t = this._estado.rutinaFase;
    this._estado.torretaDeg = clamp(Math.sin(t * 0.9) * 65, -150, 150);
    this._estado.brazoDeg = 28 + Math.sin(t * 1.4) * 20;
    this._estado.balancinDeg = -65 + Math.cos(t * 1.4) * 24;
    this._estado.cucharonDeg = -25 + Math.sin(t * 1.8) * 28;
    if (t >= 7.5) {
      this._estado.rutinaActiva = false;
      this._estado.comandoActivo = 12;
    }
  }

  /**
   * Calcula la altura mínima en Y de los 5 puntos críticos del cucharón rotado y las articulaciones
   * para garantizar `y >= 0.002 m` en toda pose.
   */
  _calcularMinY() {
    const baseY = DIMENSIONES_1_64.TORRETA_BASE_Y + DIMENSIONES_1_64.BRAZO_PIVOTE_Y_LOCAL;
    const a1 = this._estado.brazoDeg * DEG2RAD;
    const a2 = a1 + this._estado.balancinDeg * DEG2RAD;
    const a3 = a2 + this._estado.cucharonDeg * DEG2RAD;

    const yCodo = baseY + DIMENSIONES_1_64.BRAZO_LARGO * Math.sin(a1);
    const yMuneca = yCodo + DIMENSIONES_1_64.BALANCIN_LARGO * Math.sin(a2);

    const cos3 = Math.cos(a3);
    const sin3 = Math.sin(a3);
    const puntosCucharon = [
      { z: 0.023, y: -0.0115 }, // Punta de dientes
      { z: 0.0175, y: -0.013 }, // Borde de corte
      { z: 0.004, y: -0.013 }, // Panza inferior
      { z: -0.003, y: -0.009 }, // Espalda inferior
      { z: 0.005, y: 0.007 }, // Oreja superior
    ];

    let minCucharon = Infinity;
    for (const pt of puntosCucharon) {
      const yWorld = yMuneca + pt.y * cos3 + pt.z * sin3;
      if (yWorld < minCucharon) {
        minCucharon = yWorld;
      }
    }

    return Math.min(yCodo - 0.006, yMuneca - 0.006, minCucharon - 0.0012);
  }

  _garantizarDespeje() {
    let minY = this._calcularMinY();
    let guard = 0;
    while (minY < DIMENSIONES_1_64.DESPEJE_MIN_Y && guard < 40) {
      const deficit = DIMENSIONES_1_64.DESPEJE_MIN_Y - minY;
      this._estado.brazoDeg = clamp(
        this._estado.brazoDeg + Math.max(1.2, (deficit / DIMENSIONES_1_64.BRAZO_LARGO) * RAD2DEG),
        LIMITES_ARTICULARES.BRAZO_MIN_DEG,
        LIMITES_ARTICULARES.BRAZO_MAX_DEG
      );
      if (this._estado.brazoDeg >= LIMITES_ARTICULARES.BRAZO_MAX_DEG) {
        this._estado.balancinDeg = clamp(
          this._estado.balancinDeg + 2.5,
          LIMITES_ARTICULARES.BALANCIN_MIN_DEG,
          LIMITES_ARTICULARES.BALANCIN_MAX_DEG
        );
      }
      minY = this._calcularMinY();
      guard += 1;
    }
    this._estado.alturaMinCucharon = Math.max(DIMENSIONES_1_64.DESPEJE_MIN_Y, minY);
  }
}
