# Dreamer 1.0.0

**Give imagination form.**  
A home for everything you build.

Dreamer brings local development projects together in a desktop library. Give each project an identity, inspect its environment, and launch an explicitly approved build from one place.

## In this release

- **Living Library:** Organise Dreams in a saved grid or diamond layout, reorder cards, and give each one a name, tagline, logo, brand colour and one of six Living Light forms.
- **Project discovery and launch:** Import a local project, clone a repository or create a scaffold. Dreamer prefers the versioned `dreamer.json` contract and can inspect existing scripts and project documentation without executing them. Approved launchers have readiness checks, bounded console capture and owned-process shutdown. A project without a reliable launcher stays in incubation or unable-to-launch state.
- **Maintenance and ports:** Review detected runtime and dependency health, inspect port use and conflicts, and create repair context. Dreamer does not automatically install or update tools or project dependencies, change project ports, or stop unrelated processes.
- **Agents:** Manage reusable Markdown coding instructions, include Dreamer's protected foundation when creating a project, and attach reviewed instruction copies to existing projects. Project copies are never silently replaced.
- **Living Atmosphere:** Optionally enable Fold, Dust, Spectrum or Infinite behind the library. Atmosphere settings include intensity, movement and reduced-motion support.
- **Dreamer identity:** Dark and light themes, the Resonance V6 intro, and locally bundled startup and successful-launch sounds with user-controlled mute and volume settings.

## Platform and installation

The current build configuration targets Windows x64 and a per-user NSIS installer. The package is unsigned; Windows may show its normal publisher warning. No public download or update feed is configured. Build the installer from this repository using the instructions in [`README.md`](../README.md#build-from-source), or use a distribution supplied through a separately verified channel. Do not install an executable from an untrusted source. The current candidate's verification state is recorded in [`the final release-readiness report`](release-verification.md).

Dreamer stores its library and settings in the current user's local application data. Uninstall is configured to preserve that data. Back up the full profile before replacing or migrating an installation.

## Security and user control

Project discovery is read-only. New or changed launcher commands require approval. Runtime and dependency checks are informational; Dreamer does not install or update them automatically. Dreamer is not a sandbox for a project after the user approves and launches its code. See [`SECURITY.md`](../SECURITY.md) and the release-preparation evidence for scope and remaining verification limits. These notes do not claim a security certification.

## Known limitations

- A project needs a trustworthy launcher and readiness declaration for Dreamer to confirm it is running; an occupied port or a process start alone is insufficient.
- Runtime/version metadata can be unavailable offline or when a project does not declare its requirements.
- The update UI reports metadata only; there is no signed automatic updater or release feed.
- This build is unsigned. The project source is licensed under MPL 2.0.
- Visible sustained GPU performance, full network packet observation, Windows file-symlink behavior, and clean install/upgrade/uninstall acceptance still have environment-dependent checks. See [`the final release-readiness report`](release-verification.md).

## Acknowledgements

Dreamer bundles Syne and Space Mono with their upstream licence files. Electron and packaging dependency notices are retained with the Windows application. Dreamer source code is licensed under MPL 2.0. Third-party components retain their own terms.
