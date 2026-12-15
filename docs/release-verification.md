# V1.0.0 publication verification

The manually accepted installer is preserved outside source history. Its SHA-256 is `772ea3dd40c8b316bf280932a9b536fabe4b825d6b32b72c13768aecc37b7f8b`. The accepted ASAR SHA-256 is `f3bbfa399d0f5e5c67e16628ae9f6afcf346ba959c20a2e7fdc2c475cafaec81`. The corresponding CycloneDX SBOM is in [release](release/Dreamer-1.0.0.cdx.json).

A clean lockfile install and Windows x64 unpacked build succeeded. Rebuilding the original preview source reproduced the accepted ASAR and executable hashes exactly. The candidate ASAR is `c6d6dc1a77c87aa3ff4d212d40b1d865ab86eb29ff3c9960d56f710d8c6488cf`. Comparison of 98 ASAR files found only `desktop/app.js` changed, in development-only onboarding preview paths. The fictional project name used the machine's actual drive and project-root convention. The path-neutral correction is retained for publication hygiene. The accepted installer remains unchanged.

The full npm audit returned zero advisories at the earlier verification time. Focused source, security, asset and documentation checks passed. The corrected startup matrix passed six permitted cases, including packaged and unpackaged Dreamer. The old unpackaged probe omitted its synthetic card fixture. Three sandbox-disabled cases remain untested by design.

The corrected packaged hover check passed in hidden Electron with 20 synthetic cards, scrolling and both themes. The former check sampled pointer state before the shared animation frame converted the coordinates. The new probe waits for the target and smoothed position and selects the light theme through Settings. Hidden results do not establish foreground fullscreen performance.

One separate existing production issue remains. In the packaged run, `app:info` logged ENOENT when its build-info handler read the ASAR root as a file. Startup completed. The test now reports the warning explicitly. Correcting the handler would change the accepted payload and requires a separately approved production change and verification. No production fix was made for this issue.

Previous restricted-environment STATUS_BREAKPOINT failures remain historical evidence. No sandbox protections were disabled. Foreground GPU performance, native interaction, installation and audio output remain manual checks. MPL 2.0 covers the project source. Confirm redistribution permission for the bespoke identity and supplied audio before sharing.
