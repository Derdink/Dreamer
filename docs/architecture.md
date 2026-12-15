# Architecture

The Electron main process owns local data, launcher approval, process management and filesystem access. The sandboxed renderer communicates through the restricted preload bridge. The shared Living Light engine schedules card and atmosphere rendering, with visibility and reduced-motion controls.

The launcher discovery layer reads project manifests and existing configuration. Runtime readiness and process ownership are tracked separately. The [launcher specification](dreamer-launcher-spec-v1.md) describes the project contract.
