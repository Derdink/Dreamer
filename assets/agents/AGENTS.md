# Dreamer compatibility

Keep this project launchable through a versioned `dreamer.json` as it evolves. Preserve its framework, features, databases, and application data. Declare explicit Live, Development, or Beta targets, working directory, literal arguments, runtime requirements, readiness, graceful process-tree shutdown, and version information.

Keep ports stable as standalone fallbacks, but support explicit environment or argument overrides where the launcher permits them. Keep frontend, backend, proxy, readiness, and browser URLs aligned. Capture useful stdout and stderr without secrets. Do not invent commands or install tooling without approval. Recheck launch, readiness, logging, and shutdown in Dreamer after changes.

Read `.dreamer/launcher-spec.md` for the current launcher contract.
