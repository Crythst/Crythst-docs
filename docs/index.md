---
layout: home

hero:
  name: Crythst
  text: Physics Structure Library
  tagline: From importing the jar to physics structures, world logic, multiplayer sync and immersive portals.
  actions:
    - theme: brand
      text: Getting Started
      link: /00-import/01-importing-the-library
    - theme: alt
      text: Architecture
      link: /09-advanced/architecture

features:
  - icon: 📦
    title: Import & Setup
    details: Dependencies, your first rigid body and voxel structure, platforms and native libraries.
    link: /00-import/
  - icon: 🧱
    title: Structures & Rendering
    details: Real block models, batched section rendering, block entities and special item models.
    link: /02-structures/
  - icon: 🧪
    title: Physics & World Logic
    details: Terrain collision, player OBB, entity collision, void-level ticking, redstone and pathfinding.
    link: /03-physics/
  - icon: 🌐
    title: Multiplayer & Portals
    details: Structure and block-entity sync, plus same-FBO immersive portal rendering.
    link: /06-multiplayer-data/
---

## Reading order

| # | Section | Contents |
| --- | --- | --- |
| 1 | [Import & Setup](/00-import/) | Import the jar, create your first body/structure, platform notes. |
| 2 | [Basics](/01-basics/) | Block mass, structure persistence and physics timing. |
| 3 | [Structures](/02-structures/) | Real rendering, batched rendering, structure block entities. |
| 4 | [Physics](/03-physics/) | Terrain, buoyancy, player OBB/gravity, entity collision. |
| 5 | [World Logic](/04-world-logic/) | Void level, boundary logic, splitting, entity projection, pathfinding. |
| 6 | [Interaction](/05-interaction/) | Targeting, outline, player mining/placing/using. |
| 7 | [Multiplayer & Data](/06-multiplayer-data/) | Structure sync, block-entity sync, schematics. |
| 8 | [Rendering & Textures](/07-rendering-textures/) | Special block/item rendering, grayscale, runtime textures. |
| 9 | [Portals](/08-portals/) | Immersive portals and the same-FBO render path. |
| 10 | [Advanced & Reference](/09-advanced/) | Architecture, public API, cookbook, Create compatibility. |
| 11 | [Modules & Runtime](/11-modules/) | Optional modules, world runtime, blueprints, permissions, player events. |
| 12 | [License & Audit](/10-license/) | Crythst vs. Sable / sable-port source boundaries. |

## How to read these docs

- New to Crythst: start with [Getting Started](/00-import/01-importing-the-library).
- Want the big picture: read [Architecture](/09-advanced/architecture).
- Need exact signatures and threading rules: see [Public API](/09-advanced/api).
- Want copy-paste recipes: see [API Cookbook](/09-advanced/api-cookbook).

> Code and builds live in [Crythst-lib](https://github.com/Crythst/Crythst-lib). This repository contains docs and images only.
