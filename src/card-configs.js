// Calibrated from the approved prototypes; bump the version when these defaults change.
export const CARD_MOTION_VERSION = 1;
export const CARD_MOTION_CONFIGS = Object.freeze({
  contour: Object.freeze({ duration: 1.24, haloGain: 1.41, aberration: 1.4 }),
  signal: Object.freeze({ draw: .49, lifetime: 2.57, travel: 1.28 }),
  orbital: Object.freeze({ charge: .28, acceleration: 11.2, release: .43, coast: 1.62, stagger: .20, trail: 1.60, colour: 1, aberration: 2.50, hover: .58, pull: .10, overshoot: .07 }),
  harmonic: Object.freeze({ draw: .39, release: .49, settle: 1.18, pull: .13, energy: 1.55, light: 1.45, speed: 1.3 }),
  resonance: Object.freeze({ draw: .38, release: .48, settle: 1.1, pull: .09, energy: 1.45, light: 1.2, speed: 1.1 }),
  interference: Object.freeze({ draw: .38, release: .52, settle: 1.25, pull: .14, energy: 2.1, light: 1.65, speed: 1.4 }),
});
