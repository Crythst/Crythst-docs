# Modules and Runtime

This section documents the optional modules added after the physics core:

- [Optional modules](optional-modules.md) — defaults, `CrythstModules.enable/disable/only`, command gating.
- [World runtime](world-runtime.md) — WN-ES regions, persistent data, region ticks, block edits, native backend SPI.
- [Blueprints and schematics](blueprints.md) — Sponge, MCEdit, Litematica, Axiom and vanilla structure readers.
- [Permissions](permissions.md) — users, groups, inheritance, wildcard nodes and JSON persistence.
- [Player events](player-events.md) — typed behavior events, cancellation and player snapshots.
- [World generation](worldgen.md) — simplified custom ChunkGenerator, settings and datapack dimensions.

The core physics library remains available. Optional modules are disabled in production and enabled in a Fabric development environment unless a mod selects a different set.
