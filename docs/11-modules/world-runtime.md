# World Runtime

The world runtime module in Crythst provides persistent regions, bounded block operations and a pluggable block-write backend. Region tick scheduling, controlled ticks, subtick stepping, tick timing utilities and their client/network sync live in the separate **TickUtils** library (`tickutils`), which depends on Crythst.

Enable it with:

```java
CrythstModules.enable(CrythstModule.WORLD_RUNTIME);
```

## Region bounds use WN-ES on the XZ plane

`RegionBounds` stores horizontal ranges as West/North to East/South:

```text
north = -Z
west  = -X          east = +X
south = +Z
```

```java
RegionBounds bounds = new RegionBounds(
        west, north, east, south, minY, maxY);

// XZ-only region used by the default command form:
RegionBounds columns = RegionBounds.xzOnly(
        west, north, east, south);
```

The constructor canonicalizes the corners, so `west <= east` and `north <= south` always hold. Vertical limits stay separate as `minY` and `maxY`. A region created with `xzOnly(...)` has `hasYRange() == false`; `contains(...)` ignores Y and `sizeY()` is zero.

Useful methods:

```java
RegionBounds.fromCorners(x1, z1, x2, z2, minY, maxY)
RegionBounds.fromCorners(firstBlockPos, secondBlockPos)
bounds.contains(x, y, z)
bounds.intersects(other)
bounds.intersection(other)
bounds.expand(amount)
bounds.chunkMinX(); bounds.chunkMaxX();
bounds.chunkMinZ(); bounds.chunkMaxZ();
bounds.toAabb()
```

## Runtime facade

```java
WorldRuntime runtime = WorldRuntime.get(serverLevel);

WorldRegion region = runtime.create(
        "spawn_edit",
        new RegionBounds(-32, -32, 31, 31, -64, 128));

List<WorldRegion> regions = runtime.regions();
Optional<WorldRegion> one = runtime.region("spawn_edit");
```

`WorldRegion` contains a name, dimension, bounds, enabled flag, string attributes and tick settings. Region data is stored in the level's `SavedData` and survives restarts.

## Block edits

`WorldEditOptions` controls neighbor updates, client updates, particles, sounds, drops, block-entity data, keep-existing behavior and air replacement.

```java
WorldEditor editor = runtime.editor(WorldEditOptions.silent());

editor.set(new BlockPos(0, 64, 0), Blocks.STONE.defaultBlockState());
editor.fill(bounds, Blocks.GLASS.defaultBlockState(), FillMode.HOLLOW);
editor.clear(bounds);
RegionSnapshot snapshot = editor.copy(bounds);
editor.paste(snapshot, targetMin);
editor.clone(bounds, targetMin);
```

Presets:

| Preset | Behavior |
| --- | --- |
| `WorldEditOptions.defaults()` | no neighbor updates, clients stay in sync |
| `WorldEditOptions.noUpdates()` | same as defaults |
| `WorldEditOptions.silent()` | no neighbor updates and no client updates |
| `WorldEditOptions.allUpdates()` | full vanilla-style updates and feedback |

Limits:

```java
options.withMaxBlocks(1_000_000)
options.withChunkBatch(256)
```

`WorldEditResult` reports changed, visited, skipped and failed blocks, elapsed time and whether a limit was reached.

## Native block-write backend

World operations never call `ServerLevel#setBlock` outside the fallback backend. Every batch goes through `WorldEditBackend`.

```java
public interface WorldEditBackend {
    String id();
    boolean available();
    WorldEditResult apply(ServerLevel level,
                          List<BlockChange> changes,
                          WorldEditOptions options);
    default String description();
}
```

A native module can implement this interface and make the world runtime use it:

```java
WorldEditBackends.installBackend(new BoostWorldEditBackend());
```

Or it can provide a service:

```text
META-INF/services/io.mikaple.crythst.api.world.WorldEditBackendProvider
```

```java
public final class BoostProvider implements WorldEditBackendProvider {
    @Override
    public WorldEditBackend createBackend() {
        return new BoostWorldEditBackend();
    }

    @Override
    public int priority() {
        return 100;
    }
}
```

Crythst never references a concrete native module class. If no backend is available, `VanillaWorldEditBackend` is used.

Backend rules:

- server thread only
- respect every `WorldEditOptions` flag
- preserve block-entity NBT only when requested
- never drop items or play feedback unless enabled
- return accurate changed/visited/skipped/failed counts

## Region ticking

Region ticking is owned by the separate TickUtils library (`tickutils`); `RegionTickSettings` remains part of Crythst's region data model. TickUtils provides `TickRuntime` (the per-level companion to `WorldRuntime`), `RegionTickManager`, `RegionTickService` and `RegionTickControl`. It runs scheduled block/fluid ticks, block events, entities and block-entity tickers for frozen regions with vanilla-compatible ordering, plus explicit ticks and commands:

```java
RegionTickService.TickResult result = TickRuntime.get(level).tickNow("spawn_edit");
```

## Commands

`/world` and `/crythstworld` are available when the module is enabled; `/regiontick` is registered by TickUtils.

```text
/world region create <name> <from> <to>
/world region create-exact <name> <west> <north> <east> <south> <minY> <maxY>
/world region list
/world region info <name>
/world region remove <name>
/world region setattr <name> <key> <value>
/world region enable <name>
/world region disable <name>
/world set <pos> <block> [silent|no-updates|all-updates]
/world fill <from> <to> <block> [mode] [options]
/world clone <from> <to> <target> [options]
/world clear <from> <to> [options]
/world backend
/world status
/world saves list
/world saves delete <name> confirm
```

`region create` accepts two XZ column positions with fill-style coordinate completion. The resulting region has **no Y range**: Y is ignored for containment and the region covers the whole vertical column. Use `create-exact` when an explicit Y range is required.

Region ticking is controlled by TickUtils' standalone `/regiontick` command. Its controls mirror vanilla `/tick` and are scoped to one region:

```text
/regiontick <region> freeze
/regiontick <region> unfreeze
/regiontick <region> rate <rate>
/regiontick <region> sprint <ticks>
/regiontick <region> sprint stop
/regiontick <region> step <ticks>
/regiontick <region> subtick start|stop|clear|query
/regiontick <region> subtick step [count]
/regiontick <region> subtick autostep
/regiontick <region> subtick autodelay <seconds>
/regiontick <region> subtick autostop
/regiontick <region> visualize [on|off]
/regiontick <region> query
```

`freeze` suppresses vanilla random chunk ticks, scheduled block/fluid ticks, block-entity tickers and non-player entity ticks inside the region. Players are not frozen. `rate` defaults to 20; rates below 20 suspend a deterministic fraction of full region level ticks, and rates above 20 are capped at one full level tick per server tick. `sprint` adds region random-tick passes for the requested count. `step` requires a frozen region and is executed immediately and synchronously by the level's `RegionTickManager`: it advances the region tick (scheduled block/fluid ticks, random chunk ticks, block events, non-player entities and block entities) without waiting for the next vanilla server tick. The first mutating `/regiontick` call enables automatic random ticking for that region.



`visualize` is on by default for enabled regions; use `/regiontick <region> visualize off` to disable it. When on, every non-player entity inside the region is visible as a translucent stained-glass block. For clients without Crythst the server spawns ordinary `block_display` marker entities carrying the stained glass block, so they arrive through normal entity packets; clients with Crythst hide those markers and draw the same color as a client-side gizmo overlay instead. The color is stable per entity and derived from its UUID.

`subtick` is a live real-time observation mode owned by `RegionTickManager`; it does not record history or replay a cursor. `start` freezes the region and begins a live session, `stop` flushes any deferred neighbour/shape updates and restores the previous freeze state, `clear` clears the current live snapshot and `query` lists the latest events. `subtick step [count]` asks the manager to execute individual updates immediately, not whole ticks: each count unit is one neighbour update, shape update, scheduled block/fluid tick, block event, entity tick or block-entity ticker tick; random ticks are excluded from subtick stepping. Updates are executed in explicit phases (`scheduled_block`, `scheduled_fluid`, `block_event`, `entity_tick`, `block_entity_tick`, with `neighbor_update`, `shape_update`, `schedule_enqueue`, `set_block` and `game_event` emitted by the work they belong to). Neighbour/shape updates caused by an executed update are deferred into the manager's pending stack and become the next individual steps, preserving vanilla ordering. While a frozen subtick session is active, neighbour/shape updates triggered by external block placement inside the region are also captured into the pending queue instead of running immediately, so the next `subtick step` advances them one by one; `subtick query` reports the pending count. Every actual block/state change is recorded live as a `set_block` event containing the old and new block state, and the live snapshot immediately shows the update kind, explicit phase, sequence, depth and detail. If the region is unfrozen while a session is active, each server tick replaces the snapshot with that tick's live events. `autostep` takes no arguments and toggles automatic update stepping; the default interval is `0.1s`. `autodelay <seconds>` changes that interval (0.01–60s). Once the current controlled tick's updates are exhausted, the next `step` or autostep automatically starts the next controlled tick. Controlled ticks advance a per-region virtual tick clock: during execution `getGameTime()` reports the controlled tick time, so scheduled tick delays, priorities and vanilla bookkeeping (such as piston progress checks) stay coherent even when autostep spreads one controlled tick across many real server ticks. Unfreezing or stopping a session re-anchors the clock to world time. By default autostep stops automatically as soon as an executed update contains a block/state change (`set_block`); `autostop` toggles that behavior off so it keeps stepping through block changes. `F10` opens the Subtick screen, `]` executes one update for the active region and `G` toggles the pending scheduled-tick overlay (type, trigger, priority, sub-order). The screen also shows autostep, delay and stop-on-change status. Crythst clients draw a gizmo box and label for every live event (including update kind, phase and detail); vanilla clients see server-spawned stained-glass shells with the same labelled information.

When Crythst is used together with Crythst-boost, keep `nativeWireGraph` disabled in `config/crythst-boost.json`. That experimental graph can leave a simple lever → wire → lamp circuit at power 0; newer boost builds force it off unless `allowExperimentalWireGraph=true`. The native neighbour engine itself (`nativeEngine=true`, `nativeWireGraph=false`) is unaffected and redstone behaves like vanilla.

Save deletion rejects the running save, path traversal, symlinks and folders without a `level.dat`. The exact save name and the literal `confirm` token are required.


## Client prediction and region animation

The server broadcasts each region's tick state to clients in the same dimension. The client keeps a predicted animation clock and reconciles to every server payload.

Prediction is state-only: it does not predict block edits, scheduled ticks or entity collisions.

Covered client behavior:

- frozen regions skip non-player entity ticks and client block-entity tickers
- frozen entities keep their own age without the per-frame partial tick, avoiding a snap/jitter
- rate-gated regions skip client entity/block-entity ticks on the same predicted cadence
- entity animation age is replaced by the region animation clock when rate/sprint is active
- living-entity walk animation speed is scaled
- players are never frozen or slowed
- the identity path leaves vanilla animation untouched when no region applies or the region is normal-speed and unfrozen
- `ClientRegionAnimationClock` and `ClientRegionTickCache.animationTicksAt(...)` (provided by TickUtils) are available to custom renderers

Limitations:

- rate/sprint do not globally respeed arbitrary block-entity tickers; they freeze when frozen, while per-renderer animation fields need to use the clock
- block models, particles and sounds are not globally time-scaled
- custom entity renderers that do not use `EntityRenderState.ageInTicks` need explicit clock integration
