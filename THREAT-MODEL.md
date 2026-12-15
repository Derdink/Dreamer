# Dreamer threat model

## Purpose and assets

Dreamer is a local-first Windows desktop library for development projects. It stores application identities and launcher definitions, starts user-approved project commands, reads project metadata, records console output, and manages optional agent instructions. Important assets are user project files and databases, launcher approval records, local application registry/settings, logs, imported images/documents, and system processes.

## Trust boundaries

- **Renderer → main process:** Renderer code is treated as potentially compromised. The renderer is sandboxed with context isolation and no Node integration; its preload exposes named operations only. Main handlers reject IPC from any frame other than the expected local top-level document.
- **Project directory → Dreamer:** Manifests, scripts, README content, images, console output, and agent Markdown are untrusted data. Discovery parses but does not execute them. A launcher executes only after explicit action and approval of its exact command definition.
- **Git host → local project:** Cloning is user-initiated. Dreamer requests no checkout and materializes the committed archive with path/type/size validation. Git transport/authentication may use the user's installed Git and SSH/credential configuration. This is a network operation and should be performed only for a repository the user intends to import.
- **Dreamer → system process:** Tool checks use fixed argument lists, shell disabled, hidden windows and bounded output/time. Project launcher commands intentionally execute with the user's account after approval; Dreamer does not request elevation.
- **Dreamer → network:** Outbound release metadata is HTTPS-only and bounded. User project processes may use arbitrary network access after launch; Dreamer does not proxy or confine those applications.
- **Dreamer → filesystem:** The registry and settings live in the Electron user-data profile. Project inspection is read-only; onboarding, agent attachment, and clone actions are explicit write flows. No test in this pass changed the real registered projects or user profile.

## Adversaries and abuse cases

Assume malformed project metadata, a malicious repository, hostile Markdown/SVG, renderer script injection, a changed launcher executable, a counterfeit project-local `node.exe`/shim, an unrelated service occupying a port, oversized subprocess output, stale or malicious release metadata, and path traversal/junction tricks. Also consider accidental user actions. This review does not assume a hostile local administrator or kernel.

## Main mitigations

- Strict renderer CSP; no remote renderer resources, frames, popups, or permissions.
- Exact main-frame IPC sender checks and narrow preload methods.
- Structured process arguments, no shell by default, timeouts/output caps, explicit approval and approval invalidation when command/script/executable identity changes.
- Passive discovery; bounded regular-file reads; path containment and link checks.
- HTTPS/SSH URL/ref validation, no checkout for Git imports, safe archive extraction with regular files/directories only.
- Header/dimension limits and inert SVG checks for images; external link policy of HTTPS and loopback HTTP.
- No automatic package/runtime installs or dependency changes.

## Residual risks

- A user-approved launcher is arbitrary code running as that user. Dreamer is not a sandbox for project applications.
- A malicious local Git credential helper or SSH configuration may run when the user explicitly clones a private repository.
- A race can replace a checked filesystem item between inspection and use; checks reduce but do not eliminate local TOCTOU exposure.
- Windows reparse-point behavior could not be fully tested because symlink creation was denied.
- A launcher can spawn processes or use network resources beyond Dreamer's direct control; managed shutdown is limited to owned processes and application protocol behavior.
- This pass did not perform adversarial penetration testing, fuzzing, or packet capture.
- The project now pins Electron 45.7.0. Its current support window and any future major upgrade must be rechecked against Electron's official release schedule when preparing updates; do not infer support indefinitely from this snapshot.

## Out of scope

Accounts, cloud sync, central service infrastructure, privilege elevation, project sandboxing, and automatic dependency installation are not part of Dreamer's local-first design.

## Release preparation status (2026-12-14)

The Electron 45.7.0 package and configured production fuses have been verified in the same-day security follow-up. The current release-preparation rerun again encountered hidden Electron `STATUS_BREAKPOINT` before renderer startup; it does not overturn earlier actual desktop startup evidence, and this rerun is not counted as a UI pass. A current full npm advisory refresh is blocked by registry DNS, although an earlier same-day full audit reported zero advisories and the latest production-only audit has no production dependencies/findings. See `fixtures/release-prep/release-readiness-report.md` for this rerun and `fixtures/security/security-followup-2026-12-14.md` for the distinct successful desktop evidence. Packet capture and file-symlink creation remain unverified. No penetration-test or security certification claim is made.
