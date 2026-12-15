# Dreamer Launcher Specification v1

- **Status:** V1 manifest validation, legacy discovery, port checks and launcher execution implemented
- **Manifest:** `dreamer.json`
- **Version field:** `manifestVersion: 1`

This document defines the project-to-Dreamer contract for discovering and launching an application's Live, Development and Beta builds. Dreamer reads and validates manifests on import/check and executes an explicitly selected valid target after first-launch approval. An explicit launcher recheck removes saved launchers absent from a reliable current discovery result; project files and application identity remain unchanged.

## Existing implementation audit

- `desktop/launcher-manifest.cjs` validates V1 manifests. `desktop/launcher-discovery.cjs` performs additional read-only inspection and reports the selected source, executable, literal arguments, working directory, stage, project scripts, documentation, architecture and detected ports. Discovery never runs project commands.
- Discovery precedence is: valid V1 `dreamer.json`; compatible legacy manifest (preserved unchanged); dedicated, purpose-checked startup scripts; documented commands verified against project files or package scripts; unambiguous project configuration (`start`, then `serve`). Development and Beta are never promoted to Live. Multiple Live candidates without an explicit default remain selectable but have no automatic default. If no reliable candidate exists, state is Unable to launch and the personalized compatibility prompt is available.
- A valid manifest is the launcher source of truth. Rechecking removes saved launchers absent from the manifest or current script/documentation discovery. Changed commands become unaccepted proposals. If the project or manifest cannot be read reliably, saved launchers remain intact. Newly detected candidates require acceptance and first-run approval.
- Local launch uses `spawn` with `shell: false`, the inherited process environment, and the target's working directory. Node-backed Windows `.cmd`/`.bat` shims are read to resolve their JavaScript entrypoint and run through `node.exe`, preserving each argument without enabling a shell. Unrecognised shims fail with a visible error. A main-process dialog approves the first run of each exact resolved launcher; executable, arguments or working-directory changes require approval again.
- V1 process targets remain **Starting** until their declared HTTP, TCP, stdout or process-stability readiness check succeeds. Only then does Dreamer report **Running**, trigger the success animation and open an optional validated local `openUrl` in the default browser. Existing launchers with no readiness check can be **Started, unverified** after surviving a short spawn-stability window; they never trigger the success animation.
- Process-tree shutdown sends a graceful termination request, waits up to the configured grace period, then force-terminates the owned tree. On POSIX, launched process groups are isolated and signalled as a group. On Windows, `taskkill /T` is scoped to the Dreamer-spawned root PID; a bounded direct-child signal is the fallback if tree control is unavailable. Dreamer tracks only launched roots; unknown descendants outside that process tree are never killed by image name.
- stdout, stderr, readiness and lifecycle events, spawn errors, exit codes and signals are captured. The Console stores bounded sessions in Dreamer's local `runtime-logs.json`, associated with registry IDs. Hosted targets are opened with `shell.openExternal`; their session is recorded as **Opened** with output and stop unavailable, and Dreamer does not claim process ownership.
- Version detection currently prefers the latest reachable Git tag, then manifest `version`, then `package.json` `version`. Python and .NET metadata are not currently inspected.
- `desktop/port-registry.cjs` maintains `ports.json` under Dreamer's local user-data folder. It keeps detected service records and prior assignments, distinguishes shared-service keys, compares registered assignments and live port occupancy, and recommends an available stable port without changing a project. Launch-time checks reserve ports inside Dreamer to prevent simultaneous Dreamer launches from claiming the same readiness port. Conflicts block launch; Dreamer never terminates unrelated services.
- Functional launcher states are Unchecked, Launchable, Unable to launch, Blocked, Starting, Running, Started-unverified and Failed to launch. Existing Living Light animation states are reused; only confirmed readiness reaches the running animation.

### Optional configurable port binding

A process target with one configurable local service may declare `"portBinding": { "port": 4173, "env": "PORT" }` or `"portBinding": { "port": 4173, "argumentIndex": 1 }`. The port must equal its HTTP/TCP readiness port and, if present, its `openUrl` port. An argument index points to a literal string argument containing that port. Exactly one of `env` and `argumentIndex` is required. Dreamer checks the existing assignment first, reserves a free replacement when necessary, updates readiness and `openUrl` with the selected port, and stores the assignment only after successful readiness. Project files are untouched. The per-application **Keep configured port fixed** option is off by default; turning it on requires the declared port and blocks launch on a conflict. Launchers with fixed or unknown port configuration remain blocked on conflict regardless of that option. Multiple distinct service ports require an explicit, consistent project integration before Dreamer can move them.

## Read-only launcher discovery hierarchy

For a new import or an explicit check, Dreamer reads the project in this order:

1. **V1 `dreamer.json`:** use its normalized declarations only when validation succeeds. A missing Live target stays missing; Development and Beta are never an implicit fallback.
2. **Existing startup scripts:** inspect root `.bat`, `.cmd`, `.ps1` and equivalent scripts with clear start/run/launch/serve names, then follow bounded, project-local script chains. Install, build, test, typecheck, validation, artwork generation, database generation, migration and deployment tasks are excluded. A launcher is treated as detached only when it leaves processes unowned; a foreground wrapper that captures helper process handles and explicitly stops them remains a managed candidate. A genuinely detached script is reported as Blocked because Dreamer cannot guarantee process ownership.
3. **Documentation:** inspect README files for explicit commands. Package scripts must exist in `package.json`; documented Python and .NET entrypoints must resolve to real project files.
4. **Project configuration:** use only an unambiguous package `start` or `serve` script. Development-only scripts can be listed as alternatives but are not the Live default.
5. **Unable to launch:** if no reliable command can be verified, do not guess. Explain what was inspected and offer the compatibility prompt.

Redetection is read-only. It may present a newly discovered candidate without replacing an already saved launcher. First execution of a new or changed command still opens the native authorization dialog. The command, argument array, working directory, resolved executable and stage are recorded with that candidate/session.

## Port registry and conflict behavior

Dreamer stores detected service requirements in a central `ports.json` next to its local registry. A record may include multiple services, an explicit assignment, a `sharedKey` for intentionally shared endpoints, and the source used to detect it. A target may include an optional `sharedKey` stable service identifier; matching keys indicate intentional port sharing across applications and suppress duplicate ownership conflicts. Ports are read from manifest readiness, explicit package-script flags, known project configuration, container mappings, example environment files and documented loopback URLs. An unknown port stays unknown; Dreamer does not guess framework defaults.

Before a process launch, Dreamer checks each known readiness/service port for an assignment conflict and current occupancy. Port use by another registered Dreamer application or another listener blocks startup rather than allowing an unrelated service to satisfy readiness. Same-process simultaneous starts are reserved in memory. A suggested replacement is informational only; Dreamer neither edits project configuration nor stops unrelated processes. `EADDRINUSE` and permission failures are surfaced as Blocked with a recommendation when one is available.

V1 retains the existing top-level identity fields and the `targets` array so the contract can be adopted without replacing the registry model.

## Manifest shape

```json
{
  "manifestVersion": 1,
  "name": "Example App",
  "tagline": "A short description",
  "version": "1.4.2",
  "logo": "assets/logo.svg",
  "brandColor": "#7658e8",
  "defaultLauncherId": "live",
  "targets": [
    {
      "id": "live",
      "name": "Live",
      "stage": "live",
      "kind": "process",
      "cwd": ".",
      "command": "npm",
      "args": ["run", "start"],
      "readiness": {
        "type": "http",
        "url": "http://127.0.0.1:4173/health",
        "timeoutMs": 30000
      },
      "shutdown": {
        "mode": "process-tree",
        "gracePeriodMs": 8000
      }
    },
    {
      "id": "development",
      "name": "Development",
      "stage": "development",
      "kind": "process",
      "cwd": ".",
      "command": "npm",
      "args": ["run", "dev"],
      "readiness": {
        "type": "http",
        "url": "http://127.0.0.1:5173/",
        "timeoutMs": 30000
      },
      "shutdown": {
        "mode": "process-tree",
        "gracePeriodMs": 8000
      }
    }
  ]
}
```

`command` is an executable name or path, not a shell command line. `args` is an array of literal arguments. The launcher runs with `cwd` as its working directory. Relative `cwd` values are resolved against the project root; `.` means the project root. V1 does not expand shell syntax, environment-variable references, pipes, redirects or command substitutions.

Dreamer resolves executable names using the user's current PATH and does not install or change system-wide runtimes. On Windows, `.cmd` and `.bat` shims must preserve each JSON argument's quoting while keeping shell interpretation disabled for application data. Importing a repository never executes its launcher. The first execution of a new or changed launcher requires explicit user approval; after approval, the selected launcher starts with one click and no terminal commands. A change to its executable, arguments or working directory invalidates that approval.

`kind` is `process` or `hosted`. A hosted target uses `url` and omits `command`, `args`, `readiness` and `shutdown`. A process target uses `command`, `args`, `cwd`, `readiness` and `shutdown`. It may also include `openUrl` when it serves a local web application.

`openUrl` is an optional HTTP(S) loopback URL (`localhost`, `127.0.0.1` or `::1`) with no embedded credentials. It must have the same origin (scheme, host and port) as an HTTP `readiness.url` in that process target. After Dreamer confirms readiness, it opens `openUrl` in the user's default browser. It does not open the URL on spawn, timeout or failed readiness. `openUrl` is not allowed on hosted targets.

V1 supports the current `default` target property only for legacy manifests. New V1 manifests use the single top-level `defaultLauncherId` rule below.

## Stage and default selection

`stage` is one of the lowercase values `live`, `development` or `beta`; Dreamer displays them as Live, Development and Beta.

1. If a manifest has exactly one Live target, that target is the automatic default.
2. If it has multiple Live targets, `defaultLauncherId` is required and must identify one of those Live targets.
3. If it has no Live target, Dreamer has **no automatic default**. The user may explicitly select a Development launcher as the main default, either in `defaultLauncherId` or in Dreamer's Application settings. Its stage remains Development.
4. Development and Beta remain available in the card's back-of-card build selector. Beta cannot become the main default; a failed Live target never triggers an automatic fallback.
5. A configured default identifies a preferred launcher, not a promise that it is healthy. A failed readiness check is reported as a failed launch; Dreamer must not fall through to another target.

For a single Live target, `defaultLauncherId` may be omitted or must match that target's `id`. For multiple Live targets, it must be present. When no Live target exists, an explicit `defaultLauncherId` may identify a Development target. Beta is never a valid default.

## Startup readiness

Every `process` target declares a `readiness` check. Dreamer reports **Starting** until that check passes; a spawn event alone is not sufficient for HTTP, TCP or output-ready applications.

Supported checks:

- `http`: poll an HTTP(S) health URL on `localhost`, `127.0.0.1` or `::1`; success is a 2xx response. Use `timeoutMs` to bound startup.
- `tcp`: poll a loopback `host` and `port` until a connection succeeds; use `timeoutMs`.
- `stdout`: wait until stdout contains the literal `contains` string; use `timeoutMs`. Keep the marker stable and do not include credentials in it.
- `process`: consider ready after the spawned process remains alive for `stableForMs`. This is a process-liveness check, not proof that a UI or service is usable; prefer HTTP, TCP or stdout when possible.

If readiness fails or times out, Dreamer records the diagnostic and exit state, requests shutdown of the owned process tree, and leaves the target selected. It does not try another stage.

## Shutdown and process ownership

Process targets use `shutdown.mode: "process-tree"`. Dreamer owns the launched root process and descendants it starts, including runtime shims. On Stop, Dreamer requests graceful termination, waits up to `gracePeriodMs`, then terminates any remaining owned descendants and records the result. A launcher must stay in the foreground and must not daemonise or detach its application. If a framework needs an application-specific graceful signal, the project should expose that through its foreground launcher rather than hiding child processes.

Hosted targets are open-only. Dreamer reports that the URL was handed to the operating system, marks application output and stop controls unavailable, and does not claim that the remote application is running or attempt to stop it.

## Logging and privacy

For process targets, the owned process tree's stdout, stderr, launch/readiness/shutdown events, spawn errors, signal information and final exit code belong to that application's launch session. Dreamer keeps sessions isolated by registry ID and retains a bounded number of sessions and bytes. Hosted targets record only the URL-open event; their remote logs are unavailable.

The AI debugging prompt may include application name/version, launcher name/stage, project type, Dreamer/Electron/Node versions, platform and relevant warning/error excerpts. It must not include the inherited environment, environment-variable values, credentials, tokens, or secret-like values found in output. Secret values must not be written into `dreamer.json`; use the user's existing secure configuration mechanism.

## Version detection

`version` is the project-level version string when the project can state it directly. A target may optionally include `version` when a build has a distinct release version. For new V1 projects, a supplied manifest version is authoritative; if absent, Dreamer may detect a version from the repository's Git tag and then architecture-specific metadata. Current legacy imports retain their stored registry version and existing precedence (Git tag, manifest version, then `package.json`). An unknown version is displayed as unavailable, never fabricated.

Supported metadata sources for auto-detection include Node `package.json`, Python `pyproject.toml` or installed package metadata, and .NET project/package version fields. The manifest's explicit value takes precedence over these inferred values.

## Validation rules

- Parse as UTF-8 JSON object. `manifestVersion` must be integer `1`. A missing field means legacy manifest; an unsupported value is reported as unsupported and must not be interpreted as V1.
- `name` must be a non-empty string. `tagline`, project `version`, `logo` and `brandColor` are optional strings. A target's optional `version` is a non-empty string and overrides the project version only while that target is selected. `brandColor`, when present, must be `#RRGGBB`. Logo paths are relative to the project root unless an existing absolute-path registry value is being preserved.
- `targets` must be a non-empty array. Every `id` is unique and stable across edits; every `name` is non-empty; every `stage` is exactly `live`, `development` or `beta`.
- `kind` must be `process` or `hosted`. Hosted targets require a valid `http:` or `https:` `url`. Process targets require non-empty `command`, a string-array `args`, a valid `cwd`, a supported `readiness` object and `shutdown.mode: "process-tree"`.
- `cwd` must resolve inside the registered project folder. Absolute working directories outside the project root are invalid in V1. Executable paths may be absolute when a user intentionally configures a local runtime; otherwise resolve the executable through the user's PATH. Never modify system-wide tooling.
- Readiness `timeoutMs` values are integers from 1000 to 120000 ms. `tcp.port` is 1–65535 and the host is loopback only. `stdout.contains` is a non-empty literal string no longer than 256 characters. `process.stableForMs` is 250–10000 ms.
- `shutdown.gracePeriodMs` is an integer from 0 to 30000 ms. `process-tree` is invalid for hosted targets.
- `openUrl`, when present on a process target, must be an HTTP(S) loopback URL without credentials and must share the exact origin with that target's HTTP readiness URL. It is invalid on hosted targets.
- `defaultLauncherId`, when present, must refer to a Live target, or a Development target if no Live target exists. Exactly one Live target is automatically chosen if the field is omitted; multiple Live targets require the field; zero Live targets produce no automatic default.
- Unknown fields are ignored by V1 readers and preserved when saving, so newer manifests can round-trip through older Dreamer versions without losing data. Validation errors must name the target ID and field; do not partially replace a valid saved registry record with an invalid import.
- A valid manifest describes a launcher; it does not grant execution authorization. Dreamer still requires user confirmation before the first execution of imported commands and before dependency changes.

## Examples

### Node local web application

```json
{
  "manifestVersion": 1,
  "name": "Northstar",
  "version": "2.3.0",
  "targets": [
    {
      "id": "live",
      "name": "Live",
      "stage": "live",
      "kind": "process",
      "cwd": ".",
      "command": "npm",
      "args": ["run", "start"],
      "readiness": { "type": "http", "url": "http://127.0.0.1:4173/health", "timeoutMs": 30000 },
      "shutdown": { "mode": "process-tree", "gracePeriodMs": 8000 },
      "openUrl": "http://127.0.0.1:4173/"
    },
    {
      "id": "development",
      "name": "Development",
      "stage": "development",
      "kind": "process",
      "cwd": ".",
      "command": "npm",
      "args": ["run", "dev", "--", "--host", "127.0.0.1"],
      "readiness": { "type": "http", "url": "http://127.0.0.1:5173/", "timeoutMs": 30000 },
      "shutdown": { "mode": "process-tree", "gracePeriodMs": 8000 }
    }
  ]
}
```

### Python web application

```json
{
  "manifestVersion": 1,
  "name": "Atlas API",
  "version": "1.8.1",
  "targets": [{
    "id": "live",
    "name": "Live",
    "stage": "live",
    "kind": "process",
    "cwd": ".",
    "command": "python",
    "args": ["-m", "atlas", "--host", "127.0.0.1", "--port", "8000"],
    "readiness": { "type": "http", "url": "http://127.0.0.1:8000/health", "timeoutMs": 45000 },
    "shutdown": { "mode": "process-tree", "gracePeriodMs": 10000 }
  }]
}
```

### .NET application

```json
{
  "manifestVersion": 1,
  "name": "Contoso Portal",
  "version": "5.0.0",
  "targets": [{
    "id": "live",
    "name": "Live",
    "stage": "live",
    "kind": "process",
    "cwd": ".",
    "command": "dotnet",
    "args": ["run", "--project", "src/Portal/Portal.csproj", "--no-launch-profile"],
    "readiness": { "type": "http", "url": "http://127.0.0.1:5080/health", "timeoutMs": 60000 },
    "shutdown": { "mode": "process-tree", "gracePeriodMs": 10000 }
  }]
}
```

### Electron desktop application

Prefer the existing package-manager script so the project's local Electron version is used. The app should print a non-secret `DREAMER_READY` marker to stdout only after its main window is ready.

```json
{
  "manifestVersion": 1,
  "name": "Sketchbook",
  "version": "3.2.0",
  "targets": [{
    "id": "live",
    "name": "Live",
    "stage": "live",
    "kind": "process",
    "cwd": ".",
    "command": "npm",
    "args": ["run", "start"],
    "readiness": { "type": "stdout", "contains": "DREAMER_READY", "timeoutMs": 45000 },
    "shutdown": { "mode": "process-tree", "gracePeriodMs": 10000 }
  }]
}
```

### Static local web application

```json
{
  "manifestVersion": 1,
  "name": "Field Notes",
  "version": "1.0.0",
  "targets": [{
    "id": "live",
    "name": "Live",
    "stage": "live",
    "kind": "process",
    "cwd": "dist",
    "command": "python",
    "args": ["-m", "http.server", "4173", "--bind", "127.0.0.1"],
    "readiness": { "type": "http", "url": "http://127.0.0.1:4173/", "timeoutMs": 15000 },
    "shutdown": { "mode": "process-tree", "gracePeriodMs": 5000 },
    "openUrl": "http://127.0.0.1:4173/"
  }]
}
```

### Hosted application

```json
{
  "manifestVersion": 1,
  "name": "Customer Console",
  "version": "2026.12",
  "targets": [{
    "id": "live",
    "name": "Live",
    "stage": "live",
    "kind": "hosted",
    "url": "https://console.example.com/"
  }]
}
```

Dreamer opens the URL with the operating system's default browser. It does not capture remote output, infer remote readiness, or provide Stop.

## Legacy compatibility and migration

- A manifest without `manifestVersion` continues to use the current `targets` format. Existing registry records and their selected `default` target are preserved as-is.
- Dreamer validates saved targets before presenting or executing them. Empty commands, malformed arguments, missing working directories, missing script files, and a package-manager executable (`npm`, `pnpm`, `yarn`, `bun`, or equivalent) with no arguments are invalid. Invalid targets remain in the saved record for review, but are excluded from launch selection and cannot override a usable target.
- Valid manually configured legacy targets remain accepted. Targets written by older Dreamer discovery that have generated `package-*`, `script-*` or `docs-*` IDs remain proposals until explicitly accepted, unless the exact launcher already has a saved first-run approval. Accepting a proposal saves only launcher configuration and does not grant execution approval.
- Old generated entries that no longer appear in the current discovery pass are retained as data but are not re-presented as launch proposals. Discovery filters are applied before candidates reach the acceptance UI, so stale maintenance commands cannot be accepted as launchers.
- A V1 reader can accept legacy target fields: `command` means executable, `args` means literal argument array, `cwd` means working directory, `url` means hosted launch, and `default` means an existing explicit legacy choice. Do not silently rewrite legacy records as V1.
- A manifest containing both `manifestVersion: 1` and legacy target fields is still valid when each target meets the V1 rules. Unknown fields are retained.
- Read-only discovery reports package-manager selection, launcher script chains, working directories, runtime requirements, ports, interactivity, detachment and conditional dependency installation. Prefer `packageManager`, then the corresponding lockfile. Exclude tests, validation, checks, typechecking, generation, artwork, migrations and build-only commands. A generic `start` batch file is not evidence of a Live build; unknown and development commands remain Development unless project configuration or documentation identifies a production target.
- Discovery results are proposals. Dreamer does not append them to saved launchers or change defaults until the user explicitly accepts them. A compatible Live proposal can be accepted as the Live default. When no valid Live launcher exists, an accepted Development launcher may be explicitly made the main default. Stages are never silently changed.
- Re-detection is non-destructive: it shows a proposed normalized V1 view and validation messages, and does not replace the registry's saved configuration or edit project files.
- The desktop registry uses the existing LocalAppData Dreamer V1 profile. A prior Roaming profile is left untouched and is never merged automatically.
- A newly discovered V1 manifest with no Live target has no automatic default. There is no synthesized Development target for new folder imports.

## Reusable AI compatibility prompt

Copy the prompt below and provide the project folder to the AI agent. It asks the agent to inspect and propose a manifest without running project commands or changing dependencies.

> Inspect this project and prepare it for Dreamer Launcher Specification v1. Read the code, package metadata, existing scripts, framework files and any current `dreamer.json`. Do not run the application, install or update packages, execute repository scripts, change dependencies, alter lockfiles, or modify system-wide tools. Do not edit registered application data.
>
> Identify the project's actual Live startup command, working directory, executable and literal arguments. Identify Development and Beta launchers only when the project provides them. Use a `dreamer.json` with `manifestVersion: 1` and the existing top-level identity fields. Keep `targets` as an array. Use `kind: "process"` for local processes and `kind: "hosted"` for hosted URLs. For process launchers, specify a reliable readiness check that matches the application (prefer a loopback HTTP health URL, then TCP, then a documented stdout marker; use process liveness only when no stronger signal exists), plus process-tree shutdown. Use `command` for the executable only and `args` as a JSON string array; never embed shell operators or combine arguments into a command string.
>
> Match the V1 validator exactly: a process target has `id`, `name`, `stage`, `kind`, `cwd` (relative to the project root), `command`, `args`, `readiness`, and `shutdown: { "mode": "process-tree", "gracePeriodMs": 8000 }`. Readiness uses only `{ "type": "http", "url": "http://127.0.0.1:PORT/health", "timeoutMs": 30000 }`, `{ "type": "tcp", "host": "127.0.0.1", "port": PORT, "timeoutMs": 30000 }`, `{ "type": "stdout", "contains": "literal marker", "timeoutMs": 30000 }`, or `{ "type": "process", "stableForMs": 1000, "timeoutMs": 30000 }`. HTTP readiness is any 2xx response; fields such as `method`, `statusCode` and `jsonEquals` are unsupported. Optional `openUrl` must be loopback HTTP(S) and share the exact origin with an HTTP readiness URL. Hosted targets use `id`, `name`, `stage`, `kind: "hosted"` and `url` only. Do not emit `launchers`, `executable`, `arguments`, `workingDirectory`, `stdout`, `stderr`, or a string-valued shutdown field; Dreamer rejects these as substitutes for its V1 field names.
>
> Set stage to `live`, `development` or `beta`. If there is exactly one Live target, Dreamer will default to it. If there are multiple Live targets, set `defaultLauncherId` to one of them. If no Live target exists, identify the best verified Development launcher and explicitly set its id as `defaultLauncherId`, while retaining its Development stage. Do not invent a Live launcher. Review existing launchers for stale, duplicate, unused or maintenance-only commands, with evidence. Examine whether a small, safe amendment to an existing launcher could support a genuine Live stage; propose that separately for review. Preserve the manifest's unknown fields and project conventions.
>
> Report the detected application version and its source. Do not invent version, health-check path, port or startup commands. Identify uncertainties and ask before choosing among materially different commands. First return the proposed `dreamer.json` and a concise explanation for review. Do not write files or perform any execution until the user explicitly approves.
