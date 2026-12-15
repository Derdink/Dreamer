# Security remediation and follow-up

This document records the disposition of the findings from the initial security pass and the authorized Electron upgrade.

| Finding | Severity | Remediation | Verification / status |
|---|---|---|---|
| Renderer had no restrictive resource policy and privileged IPC lacked a common sender gate. | High | Strict CSP, local theme bootstrap, trusted main-frame/local-document gate, navigation/popup/permission restrictions, production devtools disabled, sandboxed/context-isolated renderer. | **PASS for covered code/config checks** in `npm run test:security`; packaged UI could not start in the current environment. |
| Production Electron executable lacked explicit fuse hardening. | High | Disable RunAsNode, NODE_OPTIONS and inspector arguments; require the packaged ASAR and integrity validation; preserve the local file privilege required by Dreamer assets. | **PASS** in isolated Electron 45 package: all configured fuse values and ASAR integrity checked. |
| Git import could check out untrusted files or resolve a shadow Git client. | High | Resolve Git outside project roots, no checkout/submodules, bounded archive extraction of regular files only, safe paths and no links/special files; strip unsafe Git environment and disable hooks. | **PASS for covered fixtures**; full project UI Git import **UNTESTED** because Windows denied helper process creation. |
| Unsafe Git source URLs and refs. | Medium | Explicit transport allowlists and strict ref validation. | **PASS** in security regression cases. |
| Project-derived manifests, logos and filesystem paths could cross trust boundaries or consume excessive resources. | High | Regular-file/realpath checks, byte and dimension limits, safe relative logo paths, inert SVG validation, bounded exclusive writes. | **PARTIAL**: normal files and traversal cases pass; OS symlink/junction creation denied (`EPERM`); local TOCTOU races remain. |
| Tool discovery could resolve project-local counterfeit executables. | High | Exclude registered project roots; resolve Windows helpers under System32 and Git outside project roots. | **PASS** for focused counterfeit-path fixture; broader PATH/version-manager matrix **UNTESTED**. |
| Release metadata requests could follow redirects or accept oversized responses. | Medium | HTTPS-only origin, redirects rejected, timeout and response-size cap. | **PASS** with injected-response tests; live network check **UNTESTED**. |
| Electron 40 was end-of-life. | High | Upgraded project-local dependency and package to Electron 45.7.0; retained rollback copies and added binary verification helper. | Package build and integrity checks **PASS**; actual UI startup **UNTESTED/blocked** by `STATUS_BREAKPOINT`, also observed on the Electron 40 baseline. |
| Known vulnerable transitive build package versions. | High (tar) / Moderate (other dependency tree findings) | Targeted dependency overrides for `tar`, `glob`, `minimatch`, `@electron/asar`, and nested `rimraf`. | Lockfile checks **PASS**; production-only audit response reported 0, but fresh full advisory scan **BLOCKED** by npm registry DNS. Do not claim a fresh clean audit. |

## Remaining acceptance work

1. **Packaged startup and feature integration — BLOCKED in this environment.** Retry only from a working Windows desktop/test host after confirming the clean hidden harness can launch Electron. Verify cold/warm start, intro audio/animation, themes, preload and IPC, one-click launch, synthetic app lifecycle and settings persistence. The current harness exited before renderer output with `2147483651` (`STATUS_BREAKPOINT`); Electron 40 baseline and separate Electron harnesses exhibited the same failure.
2. **Dependency advisory freshness — BLOCKED.** Retry `npm audit` when `registry.npmjs.org` is reachable. The full audit failed DNS resolution; the saved production-only zero-result may be cached and is not a current complete scan.
3. **Windows links and reparse points — UNTESTED.** Retry file symlink and directory junction fixtures only where Windows policy allows creation, using disposable directories. No elevation should be requested solely to run these tests.
4. **Git import integration — UNTESTED.** Exercise an isolated local bare repository and UI import from a Windows host that permits Git helper creation. Do not use registered projects.
5. **Network observation — PARTIAL.** Run a controlled packet capture for app startup, idle, explicit release check, discovery and shutdown, separating expected user-launched application traffic. DNS rebinding/pinning tests remain outstanding.
6. **Rendering/performance — UNTESTED after upgrade.** Baseline from prior same-run 20-card measurements is 56.1–60.0 FPS and 16.7–16.8 ms p95; post-upgrade harness could not start. Do not claim a 60 FPS floor.
7. **Distribution — NOT RELEASE-READY.** No code-signing identity is configured and Windows signing is skipped. Review SmartScreen implications; generate final release hashes only from a release build. The current checksum file is explicitly for the disposable verification package only. Packaged installer, desktop shortcut, and update integrity behavior have not been validated.

## Dependency and rollback notes

- `package.json` has no production `dependencies`; Electron is the production runtime. Build-time tooling is Electron, electron-builder, and resedit plus their transitive tree.
- `electron-winstaller@5.4.0` install script remains blocked by npm's `allowScripts` policy. Dreamer's configured installer target is NSIS, not Squirrel; Squirrel packaging remains unavailable/unverified.
- Rollback checkpoint: `fixtures/security/electron-upgrade-checkpoint-2026-12-14/`. Restore its `package.json.before` and `package-lock.json.before`, then run `npm ci` when registry access is available. Do not use `git reset` or `git clean`; pre-existing working tree edits are not part of this security change.
- Electron 45 breaking changes and the supported release line were reviewed against [Electron's official breaking-change notes](https://www.electronjs.org/docs/latest/breaking-changes) and [release schedule](https://releases.electronjs.org/schedule).

## Follow-up evidence (2026-12-14)

The earlier blockers were updated by `fixtures/security/security-followup-2026-12-14.md`. That follow-up records fresh full and production `npm audit` results with zero advisories, an isolated temporary-shortcut launch, 20 synthetic cards in both themes, and a 29/29 actual Electron Agents suite. The later V1.0.0 preparation recheck could not refresh the full audit because registry DNS failed; the production-only scan returned no advisories. Its hidden Electron rerun exited with `STATUS_BREAKPOINT` before renderer startup, so it contributes no UI pass. Earlier real desktop evidence remains distinct and valid. Current rerun details: `fixtures/release-prep/release-readiness-report.md`. File symlink creation, manual audio playback, full network observation and sustained visible-window performance remain unverified. Do not infer release approval from disposable package evidence.
