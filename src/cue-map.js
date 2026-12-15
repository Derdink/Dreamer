// Browser module copy of assets/sounds/cue-map.json. Kept separate so the
// file:// renderer does not need a CSP connect-src exception to import JSON.
export default Object.freeze({
  introDurationSeconds: 3.6,
  readyDurationSeconds: 1.1,
  audioToV6Seconds: Object.freeze([
    Object.freeze([0, 0]),
    Object.freeze([0.4, 0.15]),
    Object.freeze([1.28, 0.75]),
    Object.freeze([1.55, 0.88]),
    Object.freeze([1.63, 0.96]),
    Object.freeze([1.82, 1.12]),
    Object.freeze([2.15, 1.4]),
    Object.freeze([2.79, 1.94]),
    Object.freeze([3.12, 2.4]),
    Object.freeze([3.6, 2.45]),
  ]),
  ignitionSeconds: 1.63,
  exitStartSeconds: 3.2,
  exitEndSeconds: 3.6,
  audioFiles: Object.freeze({
    'dream-ready.wav': 'bf9d2669ee68676ca020862020aabf06011fba74df51c48432943f868a2e2b85',
    'dreamer-intro.wav': '00c9e0ac49c65fd06d7d0f366cc1936b6e365454af37bbd111b27d425a7e62eb',
  }),
});
