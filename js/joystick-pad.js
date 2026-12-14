/**
 * Joystick táctil circular (Pointer Events + setPointerCapture).
 * Zona muerta del 25 % del radio y 6 sectores:
 *   N=1 Avanzar · NE=7 Diag. der. · NW=8 Diag. izq. · W=3 Izquierda · E=4 Derecha · S/SE/SW=2 Retroceder
 * Emite una sola orden al entrar o cambiar de sector y `onRelease` al soltar o volver a la zona muerta.
 */
export class JoystickPad {
  constructor({ track, knob, onDirection, onRelease, deadZone = 0.25 }) {
    this._track = track;
    this._knob = knob;
    this._onDirection = onDirection;
    this._onRelease = onRelease;
    this._deadZone = deadZone;
    this._pointerId = null;
    this._currentCode = null;
    this._disabled = false;

    track.addEventListener("pointerdown", (event) => this._start(event));
    track.addEventListener("pointermove", (event) => this._move(event));
    track.addEventListener("pointerup", (event) => this._end(event));
    track.addEventListener("pointercancel", (event) => this._end(event));
    track.addEventListener("lostpointercapture", (event) => this._end(event));
    track.addEventListener("contextmenu", (event) => event.preventDefault());
  }

  setDisabled(disabled) {
    this._disabled = Boolean(disabled);
    this._track.classList.toggle("is-disabled", this._disabled);
    if (this._disabled) {
      this.reset();
    }
  }

  _start(event) {
    if (this._disabled || this._pointerId !== null) {
      return;
    }
    event.preventDefault();
    this._pointerId = event.pointerId;
    try {
      this._track.setPointerCapture(event.pointerId);
    } catch {
      // Captura no disponible: se sigue con eventos normales.
    }
    this._track.classList.add("is-dragging");
    this._update(event);
  }

  _move(event) {
    if (event.pointerId !== this._pointerId) {
      return;
    }
    event.preventDefault();
    this._update(event);
  }

  _end(event) {
    if (event.pointerId !== this._pointerId) {
      return;
    }
    this._pointerId = null;
    this._track.classList.remove("is-dragging");
    this._moveKnob(0, 0);
    if (this._currentCode !== null) {
      this._currentCode = null;
      this._onRelease();
    }
  }

  static sectorFor(dx, dy) {
    const angle = ((Math.atan2(-dy, dx) * 180) / Math.PI + 360) % 360;
    if (angle >= 22.5 && angle < 67.5) {
      return 7;
    }
    if (angle >= 67.5 && angle < 112.5) {
      return 1;
    }
    if (angle >= 112.5 && angle < 157.5) {
      return 8;
    }
    if (angle >= 157.5 && angle < 202.5) {
      return 3;
    }
    if (angle >= 202.5 && angle < 337.5) {
      return 2;
    }
    return 4;
  }

  _update(event) {
    const rect = this._track.getBoundingClientRect();
    const radius = rect.width / 2;
    let dx = event.clientX - (rect.left + radius);
    let dy = event.clientY - (rect.top + radius);
    const distance = Math.hypot(dx, dy);
    const travel = radius - this._knob.offsetWidth / 2;
    if (distance > travel && distance > 0) {
      dx = (dx / distance) * travel;
      dy = (dy / distance) * travel;
    }
    this._moveKnob(dx, dy);

    const code = distance < radius * this._deadZone ? null : JoystickPad.sectorFor(dx, dy);
    if (code === this._currentCode) {
      return;
    }
    this._currentCode = code;
    if (code === null) {
      this._onRelease();
    } else {
      this._onDirection(code);
    }
  }

  _moveKnob(dx, dy) {
    this._knob.style.transform = `translate(${dx}px, ${dy}px)`;
  }

  reset() {
    this._pointerId = null;
    this._currentCode = null;
    this._track.classList.remove("is-dragging");
    this._moveKnob(0, 0);
  }
}
