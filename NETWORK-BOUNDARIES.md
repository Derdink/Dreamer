# Dreamer network boundaries

Dreamer does not load remote content into its privileged renderer. Production and performance renderer documents use a restrictive CSP (`connect-src 'none'`) and local scripts, styles, fonts, and application media. Source inspection found no analytics, telemetry, crash reporting, remote fonts, or image service. Dreamer does not create a general-purpose listening server.

| Traffic | Trigger | Boundary / controls |
|---|---|---|
| Tool release metadata | User selects Check updates | HTTPS endpoints in `desktop/global-settings.cjs`; redirects rejected, origin checked, 5.5-second timeout and 2 MB cap. Results are data only and never executed. Offline failure is shown as unavailable/stale. |
| Project Git clone | User starts and confirms clone | HTTPS or SSH only; argument arrays with `shell:false`; noninteractive Git; checkout and submodules disabled; bounded archive extraction. Git networking may invoke configured credential/SSH helpers only for the explicit user action. |
| Agent Git source | User imports/checks an agent source | HTTPS, SSH or explicit local `file://` source; plain HTTP and custom protocols rejected; no checkout, content read as inert text. |
| Launcher readiness | User starts a launcher | HTTP/TCP checks are restricted to loopback; probes are not exposed as a Dreamer service. A launched project may itself bind/listen on any address. |
| Open URL | User action or confirmed launcher readiness | HTTPS and loopback HTTP only; embedded credentials and other schemes rejected. |
| User-launched applications | Explicit launcher approval | Dreamer does not constrain application egress or listeners. Review each project's own network behavior. |

## Verification and limits

Static CSP and runtime URL checks pass in `npm run test:security`. The release-metadata behavior is tested with injected HTTPS, redirect, size and timeout cases. Full live observation could not be performed: npm registry resolution failed with `ENOTFOUND registry.npmjs.org`, and the packaged Electron executable exited before renderer startup in this environment. No packet capture, DNS rebinding exercise, or packaged idle/startup network trace was performed. Local readiness uses loopback addresses, but this pass did not add DNS pinning or a request-origin policy for the application being probed.

## 2026-12-14 follow-up

Fresh npm audits and a real packaged Electron launch now pass; see `fixtures/security/security-followup-2026-12-14.md`. The packaged main window loaded without remote renderer content, while the cue map was moved to an immutable local JS module to comply with the strict CSP. This does not constitute packet-capture verification: startup/idle/offline traffic observation and DNS rebinding remain untested.

The later V1.0.0 preparation run did not obtain new packet-capture evidence. Its npm full-audit refresh was blocked by registry DNS; that is separate from Dreamer's runtime network behavior. The earlier actual packaged desktop launch remains evidence of startup, not proof of no network traffic. See `fixtures/release-prep/release-readiness-report.md` for current release-stage limits.
