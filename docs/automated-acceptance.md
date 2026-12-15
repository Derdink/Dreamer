# Dreamer automated acceptance

Run from the repository root after installing its locked development dependencies.

```powershell
npm run test:acceptance:quick
npm run test:acceptance
node scripts/run-acceptance.mjs --group=agents
node scripts/run-acceptance.mjs --group=onboarding --timeout-ms=180000
node scripts/run-acceptance.mjs --group=global-settings --timeout-ms=180000
node scripts/run-acceptance.mjs --group=atmosphere --timeout-ms=180000
node scripts/run-acceptance.mjs --group=functional --timeout-ms=180000
npm run test:acceptance:extended -- --timeout-ms=180000
```

`quick` runs the security, process-security, identity-distribution, sonic, and port-registry atomic-replacement checks. `comprehensive` adds launcher reconciliation, Vite readiness, per-card identity clearance, form geometry, Living Light interaction contracts, a hidden packaged/unpackaged startup matrix, and the isolated Electron Agents, onboarding and restart, global settings and restart, atmosphere, functional, and package-security checks. A named group runs only that suite; `onboarding` and `global-settings` include their corresponding restart test.

`extended` is a supplemental stability group to run after `comprehensive`: it repeats the functional Electron suite twice with fresh profiles and runs the hidden 20-card desktop-shell renderer benchmark. This adds repeated lifecycle/resource checks, but it is not a 30-minute soak. A sustained 30-minute stability run remains a separate unverified acceptance item. Foreground GPU performance must be reviewed manually and cannot be inferred from the hidden benchmark.

The runner writes per-suite stdout and stderr files under `fixtures/acceptance/logs/`, an immutable JSON result named for the run, and a convenience `latest-results.json`. Exit status is non-zero for a failed or timed-out mandatory suite. Electron acceptance profiles and synthetic projects are stored under their corresponding `fixtures/*-acceptance` directories; they do not use the installed Dreamer profile or registered project folders. The tests run hidden/offscreen. They do not control the user's mouse or keyboard, change display/audio settings, or capture the desktop.

`DREAMER_ACCEPTANCE_GIT_EXE` is an optional, test-runner-provided path to an already installed Git executable. In unpackaged acceptance mode only, the runner enables local `file://` fixtures so a disposable local bare repository can exercise clone behavior. Packaged/production URL validation remains unchanged.

An `UNTESTED` case is reported separately and does not count as a pass. For example, offscreen Electron cannot reproduce the native visible-window minimize event; use the final manual acceptance list for native interaction, physical Explorer folder drop, audible device output, installer behavior and representative foreground GPU measurements. Offscreen FPS and frame times are instrumentation results for that test environment, not claims about sustained foreground performance.

The result currently records per-suite wall durations and per-case outcomes; it does not yet time each individual assertion. Use the comprehensive group for the routine automated acceptance suites and `extended` for repeatability/resource checks.
