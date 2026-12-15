# Dreamer

Give imagination form.

A home for everything you build.

Dreamer brings your development projects together in a single desktop application. Discover projects, manage their environments, understand their dependencies and bring them to life with a single click.

Every project has its own identity. Every Dream has its own Living Light.

<p align="center">
  <img src="assets/identity/lockups/dreamer-horizontal-light.svg" width="264" alt="Dreamer five-dot mark and wordmark">
</p>

<p align="center">
  <img src="docs/readme/assets/library-dark.jpg" alt="Dreamer library in dark theme with six Living Light forms across a fictional 20-project fixture" width="100%">
</p>

*A real Dreamer Electron library capture using disposable fixture projects. The identities are generic test fixtures; no registered projects or private paths are shown.*

## The library

Dreamer collects project folders into a library. Each Dream keeps its own name, tagline, logo, brand colour and one of six Living Light forms. The library supports dark and light themes, a grid layout and saved card ordering. The lights respond to confirmed launch, stop, fault and recovery states; they are visual state cues, not proof that a process is healthy by themselves.

<p align="center">
  <img src="docs/readme/assets/library-light.jpg" alt="Dreamer library in light theme with disposable onboarding projects" width="100%">
</p>

### Living Light

The six forms are Contour Field (01), Signal Lattice (02), Orbital Paths (15), Harmonic Traces (16), Topography (17) and Interference (18). Their geometry and movement are distinct. The screenshot below shows all six form families across the library; the repeated project labels are synthetic layout fixtures.

### Launching a Dream

Dreamer discovers explicit `dreamer.json` manifests first, then inspects existing startup scripts, documentation and unambiguous project configuration. Discovery reads project files; it does not run the discovered commands. New or changed launch commands require approval. Dreamer starts approved process launchers, waits for their declared readiness check, records output and exit information in that Dream's Console, and requests shutdown only for processes it owns. Hosted URLs can be opened but are not claimed as owned processes.

<p align="center">
  <img src="docs/readme/assets/running-state-dark.jpg" alt="A fictional Dream in its active, brand-coloured Living Light state with a restrained atmospheric field" width="100%">
</p>

This is an Electron application capture of an isolated runtime fixture. It demonstrates the running appearance; it does not represent a real project launch in this documentation build.

### Identity, diagnostics and Agents

Identity settings customise a Dream's name, tagline, logo, brand colour and Living Light form. Maintenance presents detected runtime and dependency information, issues and repair context. Results can be unchecked or unavailable when Dreamer cannot verify them; no successful check is implied by an empty state.

Dreamer's intro and successful-launch cues are bundled locally. Sound preferences let users mute playback, set its level and preview either cue; failed or unverified launches do not count as a successful launch.

The Agents page manages reusable Markdown coding instructions. Dreamer includes protected foundation instructions and a launcher specification. Documents can be attached to projects; applying changes to an existing project's instruction files requires review and confirmation. Local modifications are protected from silent replacement.

<p align="center">
  <img src="docs/readme/assets/agents-dark.jpg" alt="Dreamer Agents library in dark theme" width="100%">
</p>

<p align="center">
  <img src="docs/readme/assets/agents-light.jpg" alt="Dreamer Agents library in light theme" width="100%">
</p>

The Agents screenshots use the built-in Dreamer documents and disposable profile data. The [diagnostics view](docs/readme/assets/diagnostics-dark.jpg) and [light-theme settings view](docs/readme/assets/settings-light.jpg) are also available.

### Living Atmosphere

Optional Fold, Dust, Spectrum and Infinite environments add a restrained background behind the library. They can be disabled. Running Dream colours and launch energy affect the atmosphere; functional reading and editing surfaces use calmer backgrounds. Reduced motion is respected.

## Supported projects

Dreamer is a Windows desktop host for local development projects and hosted web applications. A project can use any architecture with a reliable, explicit startup method that Dreamer can execute on the current machine: Node.js and package-manager projects, Python, .NET, Electron, local web services, existing batch/PowerShell launchers and hosted URLs. A compatible `dreamer.json` is the preferred contract; the V1 contract and examples are in [`docs/dreamer-launcher-spec-v1.md`](docs/dreamer-launcher-spec-v1.md).

Dreamer does not choose guessed commands, install project dependencies, change project files or turn a Development/Beta launcher into Live automatically. A project may remain in Incubation or be marked unable to launch when discovery cannot confirm a safe method.

## Install and start

The repository currently has no public release download or published installer link. Do not download installers from unofficial sources. To build a local Windows installer from source, see [Build from source](#build-from-source). The current packaging configuration targets a per-user Windows x64 NSIS installer and preserves Dreamer data on uninstall; installation, signing and public release status have not been manually accepted here.

After installing a locally produced installer, open Dreamer from its Windows shortcut. The primary shortcut targets the packaged `Dreamer.exe` directly, so it does not start a development server or a visible terminal.

### Repair or create a shortcut

From a PowerShell window at the repository root, run:

```powershell
.\scripts\Create-DreamerShortcut.ps1 -Scope Desktop
```

The script finds an installed packaged executable or this checkout's `dist\win-unpacked\Dreamer.exe` (or accepts `-ExecutablePath`), then creates or repairs a per-user `Dreamer.lnk` on the Desktop. If the unpacked build is missing, first create it with `npm run pack -- --win --x64`. The shortcut targets the executable directly, sets its working directory to the executable folder and uses the bundled I01 Void icon. To add the Start Menu shortcut instead, use `-Scope StartMenu`. To preview without changing the shortcut, add `-WhatIf`.

To remove only the shortcut in the chosen user scope:

```powershell
.\scripts\Create-DreamerShortcut.ps1 -Scope Desktop -Remove
```

The script does not install Dreamer, change PATH, request administrator rights, or remove application data. Dreamer's single-instance lock sends a second launch to the existing window (restoring it if minimised). To manually specify a packaged build, pass `-ExecutablePath` with its full `Dreamer.exe` path. The NSIS installer configured in this repository also creates Desktop and Start Menu shortcuts; its per-user upgrade/uninstall behavior has not yet been manually verified on a clean Windows profile.

## Add and manage Dreams

Choose **Add another dream** and then import a local project, clone a Git repository to a destination, or create a new project scaffold. A project folder can also be dragged into Dreamer. Discovery is read-only: it inspects manifests, scripts, documentation and project configuration without executing app commands.

Projects that need a manifest or a clearer launch method stay in Incubation. Review the generated compatibility instructions, update the project yourself, then choose **It's ready. Check again.** Once configuration passes, confirm the application identity and Living Light to register it. Configuration readiness is distinct from a confirmed running application.

The back of a card exposes approved alternative launchers. Live is the automatic default only when the project declares a valid Live target; Dreamer does not silently substitute another stage. Check **Application** settings for discovery results, launcher stages and project path. **Identity**, **Maintenance** and **Console** are application-specific views; Console sessions remain associated with that Dream.

## Environments and dependency diagnostics

Global **Settings** includes environment checks and port information. Dreamer detects relevant installed tools and versions, checks configured or detected project dependencies, and reports issues it can verify. Network-dependent update metadata can be unavailable or stale when offline. These checks are informational and read-only; Dreamer does not install, update or remove runtimes or dependencies automatically.

The launcher contract is documented in [the launcher specification](docs/dreamer-launcher-spec-v1.md). Project readiness and port needs depend on project declarations.

## Data and configuration

On Windows, Dreamer stores its profile under:

```text
%LOCALAPPDATA%\Dreamer\Dreamer V1\Cache\dreamer-v1
```

This profile contains the registered library, settings, launcher approvals, port registry, Agents library, onboarding records and bounded Console sessions. Browser session and cache files are kept alongside it. Moving the installer does not move this profile. The older Roaming profile is not automatically merged. Back up the complete profile before changing machines or testing a future migration. Uninstall is configured to preserve application data.

Dream configuration remains with each project, principally in its `dreamer.json` and attached `.dreamer/agents/` documents. Dreamer discovery does not rewrite those files.

## Build from source

Building the desktop application requires Windows 10 or later (Electron 23 and later require Windows 10+, per the [Electron platform notes](https://www.electronjs.org/docs/latest/breaking-changes)), Node.js 22.12 or later, npm, and the repository's locked development dependencies. The installer configuration targets Windows x64. Git is useful for cloning projects and reading repository status; per-project runtimes are required only by those projects.

```powershell
npm ci
npm run desktop
```

`npm run desktop` starts the Electron application from the checkout. To produce a local Windows installer:

```powershell
npm run dist -- --win --x64
```

The installer is written under `dist/`. For an unpacked build to inspect without installing:

```powershell
npm run pack -- --win --x64
```

## Checks and tests

The repository provides these focused checks:

```powershell
npm run test:identity
npm run test:launcher-readiness
npm run test:sonic
npm run test:security
npm run test:process-security
npm run test:acceptance:quick
npm run test:prepare-packages
npm run test:acceptance
```

The comprehensive acceptance command includes Windows Electron integration groups. Hidden Electron may exit before renderer startup in restricted environments. See [automated acceptance](docs/automated-acceptance.md) for test scope and limitations.

Performance checks are environment dependent. Hidden measurements do not establish foreground refresh performance.

```powershell
npm run benchmark:living-light
npm run benchmark:desktop-shell -- --hidden
```

## Troubleshooting

- **Dreamer does not start:** use the packaged executable or rebuild from source with the documented commands. The application writes startup details to `startup.log` in its user-data folder when initialization or window loading fails. Check Windows security software and the local profile's write permissions if no window appears.
- **A project will not launch:** open that Dream's Application settings and Console. Check the discovered command, working directory, approval, prerequisites, ports and readiness result. A port merely being occupied does not prove that the project is ready.
- **The browser opened too early or not at all:** local `openUrl` is opened only after its declared readiness check succeeds. A hosted target is an open-only action and has no process readiness or managed shutdown.
- **A command is missing:** run redetection from Application settings after confirming the project files. Discovery itself does not execute the command; a newly discovered or changed command still needs approval.
- **A tool update is unavailable:** update metadata requires network access and can be stale. Dreamer does not install the proposed update for you.
- **The library is missing after reinstall:** check `%LOCALAPPDATA%\Dreamer\Dreamer V1\Cache\dreamer-v1`. The old Roaming directory is not merged automatically.

## Licensing and acknowledgements

Dreamer’s source code is licensed under the [Mozilla Public License 2.0](LICENSE). See [copyright and scope](COPYRIGHT.md) and [third-party notices](THIRD_PARTY_NOTICES.md). Syne and Space Mono retain their SIL OFL notices. The [brand usage policy](BRAND-USAGE.md) covers the Dreamer identity.
