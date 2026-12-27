'use strict';
/* First-person animation data for the rail lance (format: see js/vm/pistol.js).
   Reload: the gun rolls to show the cell well, the left hand pulls the spent cell and tosses it, brings a fresh one up from below,
   lines it up, slaps it home on the magIn moment; from empty it then draws the left charging handle and lets it fly on the rack moment.
   Look-over: the left flank, a charge check on the handle, a slap on the cell and a flick back to ready.
   Each shot: the bolt cycles and the cooling flaps snap open (the model's "hammer" hinge). */
(function () {
  const SS = window.SS, R = [0, 0, 0];
  /* the hand holds the cell from underneath; palm a little turned while it travels */
  const UP = [0.1, -0.5, 1.2], TILT = [0.35, -0.65, 1.05], SIDE = [0.1, -0.2, 0.4];
  const knob = (travel, out, down) => [-0.055 - (out || 0), -0.034 - (down || 0), 0.04 + 0.07 * travel];

  function reload(empty) {
    return (r) => {
      const d = r.dur, mo = r.magOut, mi = r.magIn, rk = r.rack;
      const P = [-0.095, 0.112, -0.045], Q = [0.2, 0.28, -0.6];             /* cell well turned up and toward the left hand */
      const Q2 = [0.14, 0.36, -0.3], P2 = [-0.075, 0.085, -0.05];            /* charging handle presented */
      const at = (t, f) => t + (mi - t) * f;                                  /* a moment on the way from t to the seating */
      const out = mo + 0.1;
      const gun = [[0, R, R], [0.12, [-0.02, 0.012, 0], [0.04, 0.05, -0.16]], [mo - 0.1, P, Q],
        [mo - 0.02, [P[0], P[1] + 0.006, P[2]], [Q[0] + 0.05, Q[1], Q[2] - 0.04]],
        [mo + 0.07, [P[0], P[1] - 0.02, P[2]], [Q[0] - 0.09, Q[1], Q[2] + 0.07]],     /* the tug of the cell coming out */
        [out + 0.2, P, [Q[0] + 0.02, Q[1] + 0.05, Q[2]]],
        [mi - 0.3, [P[0] - 0.008, P[1] + 0.006, P[2]], [Q[0] - 0.02, Q[1], Q[2] - 0.08]],   /* leans toward the incoming cell */
        [mi - 0.07, [P[0], P[1] - 0.004, P[2]], Q],
        [mi + 0.05, [P[0] + 0.004, P[1] + 0.034, P[2] + 0.006], [Q[0] + 0.13, Q[1], Q[2] + 0.1]],   /* the slap */
        [mi + 0.17, [P[0], P[1] - 0.01, P[2]], [Q[0] - 0.04, Q[1], Q[2] - 0.02]]];
      const L = [[0, 'rest'], [0.08, 'rest'],
        [mo - 0.12, 'mag', [-0.035, -0.045, 0.01], TILT, 'hold'],
        [mo - 0.03, 'mag', R, UP, 'hold'], [mo + 0.02, 'mag', R, UP, 'hold'],
        [out, 'mag', [-0.01, 0.01, 0], UP, 'hold'],
        [out + 0.14, 'mag', [-0.07, 0.045, 0.02], TILT, 'hold'],              /* flicks the spent cell away */
        [at(out, 0.46), 'mag', [-0.05, 0.035, 0.015], TILT, 'hold'],
        [at(out, 0.62), 'mag', [-0.014, 0.008, 0.004], UP, 'hold'],            /* a fresh one, on its way up */
        [mi - 0.13, 'mag', R, UP, 'hold'], [mi - 0.06, 'mag', [0, -0.012, 0], UP, 'hold'],
        [mi + 0.01, 'mag', [0, 0.002, 0], UP, 'relax'], [mi + 0.09, 'mag', [0, 0.004, 0], UP, 'relax']];
      const a = {
        dur: d, gun, L,
        parts: {
          mag: [[0, 0], [mo - 0.04, 0], [mo + 0.04, 0.55, 'in'], [out, 0.85], [out + 0.15, 0.9], [at(out, 0.48), 0.95], [mi - 0.13, 0.62],
            [mi - 0.07, 0.45], [mi, 0, 'in']],
          vent: [[0, 0], [mo * 0.55, 0], [mo, 1], [mi + 0.05, 1], [mi + 0.22, 0, 'in']]
        },
        hide: { mag: [out + 0.03, at(out, 0.4)] },
        ev: [[out + 0.03, 'drop', 'mag']]
      };
      if (!empty) {
        gun.push([mi + 0.3, [-0.05, 0.045, -0.02], [0.1, 0.22, -0.3]], [d - 0.3, [-0.012, 0.006, 0.004], [-0.03, 0.02, 0.05]],
          [d - 0.15, [0.003, -0.006, 0], [0.012, 0, -0.018]], [d, R, R]);
        L.push([mi + 0.24, 'mag', [-0.045, -0.035, 0], TILT, 'hold'], [d - 0.2, 'rest'], [d, 'rest']);
      } else {
        const pull = rk - 0.09;
        gun.push([rk - 0.3, P2, Q2], [pull, [P2[0], P2[1] - 0.004, P2[2] + 0.012], [Q2[0] - 0.05, Q2[1], Q2[2] - 0.05]],
          [rk, [P2[0], P2[1] - 0.006, P2[2] + 0.022], [Q2[0] - 0.03, Q2[1], Q2[2] - 0.08]],
          [rk + 0.08, [P2[0], P2[1] + 0.006, P2[2] - 0.022], [Q2[0] + 0.16, Q2[1], Q2[2] + 0.08]],
          [rk + 0.22, [-0.045, 0.035, -0.01], [0.06, 0.2, -0.22]], [d - 0.16, [0.003, -0.008, 0], [-0.02, -0.01, 0.03]], [d, R, R]);
        L.push([mi + 0.22, 'mag', [-0.075, 0.0, 0.03], [0.2, -0.8, 0.8], 'relax'],
          [rk - 0.27, 'handle', knob(0, 0.025, 0.012), SIDE, 'hold'], [rk - 0.19, 'handle', knob(0), SIDE, 'pinch'], [rk - 0.04, 'handle', knob(1), SIDE, 'pinch'],
          [rk, 'handle', knob(1), SIDE, 'pinch'], [rk + 0.08, 'handle', knob(1, 0.035, 0.005), SIDE, 'hold'], [rk + 0.27, 'gripL', [-0.07, -0.03, 0.03], [0.2, -0.7, 0.8], 'relax'],
          [d - 0.1, 'rest'], [d, 'rest']);
        a.parts.bolt = [[0, 1], [0.05, 0], [rk - 0.19, 0], [rk - 0.04, 1], [rk, 1], [rk + 0.05, 0, 'in']];
      }
      return a;
    };
  }

  function inspect() {
    const A = [-0.085, 0.058, -0.015], B = [-0.095, 0.085, -0.075], C = [-0.08, 0.07, -0.035];
    return {
      dur: 3.0,
      gun: [[0, R, R], [0.14, [0.008, -0.01, 0], [-0.04, -0.06, 0.06]],
        /* one: the left flank, gauges and handle */
        [0.55, A, [0.1, 0.66, 0.3]], [0.82, [A[0] - 0.006, A[1] + 0.008, A[2]], [0.16, 0.76, 0.2]], [1.05, [A[0], A[1] - 0.002, A[2]], [0.08, 0.72, 0.36]],
        /* two: rolled over for a charge check, the breech port showing */
        [1.4, B, [0.16, -0.34, 0.66]], [1.66, [B[0], B[1], B[2] + 0.02], [0.1, -0.4, 0.8]], [1.88, [B[0], B[1] + 0.004, B[2] - 0.006], [0.2, -0.36, 0.7]],
        /* three: cell check from underneath, then a flick back to ready */
        [2.18, C, [0.26, 0.3, -0.62]], [2.36, [C[0], C[1] + 0.022, C[2]], [0.34, 0.3, -0.54]], [2.52, [C[0], C[1] - 0.008, C[2]], [0.18, 0.26, -0.66]],
        [2.74, [0.004, 0.024, -0.02], [0.14, -0.12, 0.22]], [2.88, [-0.002, -0.008, 0.004], [-0.03, 0.02, -0.04]], [3.0, R, R]],
      parts: {
        vent: [[0, 0], [0.4, 0], [0.75, 1], [0.95, 0.35], [1.15, 0.8], [1.7, 1], [2.0, 0], [2.36, 0], [2.42, 0.7], [2.7, 0]],
        bolt: [[0, 0], [1.42, 0], [1.66, 0.62], [1.8, 0.62], [1.9, 0, 'in']]
      },
      L: [[0, 'rest'], [0.2, 'rest'], [0.55, 'gripL', [-0.05, -0.055, 0.02], [0.15, -0.3, 0.45], 'hold'],
        [0.95, 'gripL', [-0.045, -0.04, 0.05], [0.2, -0.4, 0.35], 'hold'],
        [1.3, 'handle', knob(0, 0.025, 0.012), SIDE, 'hold'], [1.42, 'handle', knob(0), SIDE, 'pinch'], [1.66, 'handle', knob(0.62), SIDE, 'pinch'],
        [1.8, 'handle', knob(0.62), SIDE, 'pinch'], [1.95, 'handle', knob(0.3, 0.04, 0.02), SIDE, 'hold'],
        [2.2, 'mag', [-0.01, -0.06, 0], UP, 'relax'], [2.36, 'mag', [0, -0.004, 0], UP, 'hold'], [2.48, 'mag', [-0.006, -0.03, 0], UP, 'relax'],
        [2.8, 'rest'], [3.0, 'rest']]
    };
  }

  SS.vm.define('rail', {
    hip: [0.17, -0.184, -0.40], aim: 0.26, scope: true, action: 'bolt', flash: 0.2, smoke: 2.2, kick: { z: 1.15, pitch: 2.2, roll: 0.9 },
    anims: { reload: reload(false), reloadEmpty: reload(true), inspect }
  });
})();
