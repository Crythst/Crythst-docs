# World Runtime

The world runtime module provides persistent regions, bounded block operations, region tick scheduling and a pluggable block-write backend.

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

Region ticking is opt-in. `RegionTickSettings` contains:

```java
intervalTicks
autoTick
randomTicks
blockTicks
fluidTicks
blockEntityTicks
maxChunksPerTick
```

The current implementation runs bounded random-tick passes on loaded chunks that intersect the region. Vanilla continues to own scheduled block ticks, fluid ticks and block-entity tickers globally. Explicit ticks are available through the runtime and command.

```java
RegionTickService.TickResult result = runtime.tickNow("spawn_edit");
```

## Commands

`/world` and `/crythstworld` are available when the module is enabled.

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

Region ticking is controlled by the standalone `/regiontick` command. Its controls mirror vanilla `/tick` and are scoped to one region:

```text
/regiontick <region> freeze
/regiontick <region> unfreeze
/regiontick <region> rate <rate>
/regiontick <region> sprint <ticks>
/regiontick <region> sprint stop
/regiontick <region> step <ticks>
/regiontick <region> step stop
/regiontick <region> micro on|off|reset|query
/regiontick <region> micro order <phase,...>
/regiontick <region> micro substeps <n>
/regiontick <region> micro offset <phase> <substep>
/regiontick <region> micro step [count]
/regiontick <region> visualize [on|off]
/regiontick <region> blockmicro start|stop|clear|query
/regiontick <region> blockmicro step [count]
/regiontick <region> query
```

`freeze` suppresses vanilla random chunk ticks, scheduled block/fluid ticks, block-entity tickers and non-player entity ticks inside the region. Players are not frozen. `rate` defaults to 20; rates below 20 suspend a deterministic fraction of full region level ticks, and rates above 20 are capped at one full level tick per server tick. `sprint` adds region random-tick passes for the requested count. `step` requires a frozen region and advances one full vanilla level tick per requested step, including scheduled block/fluid ticks, block entities and non-player entities from that region. The first mutating `/regiontick` call enables automatic random ticking for that region.

`micro` gives the region a sub-tick phase plan. The plan maps `entity`, `block_entity`, `random`, `block` and `fluid` to offsets inside a repeating `substeps` cycle; each server tick (or each `micro step`) executes only the phases whose offset matches the current step. `micro on` enables the default plan and freezes the region so vanilla no longer advances it, `micro step [count]` advances one or more slices immediately, and `micro order`, `micro substeps` and `micro offset` edit the plan. `block` and `fluid` are accepted but reserved: scheduled block/fluid ticks are still vanilla-global and are not replayed. The synced region state carries `microEnabled`, `microStep`, `microSubSteps`, `microOrder`, `microDue` and `microLast`. Crythst clients draw a world overlay for every micro-enabled region: the bounds are coloured by the current step, entities receive boxes when `microDue` contains `entity`, and a label shows the step, due phases and last micro result. `F8` opens the region micro panel and `F7` steps the first micro-enabled region forward.

`visualize` is on by default for enabled regions; use `/regiontick <region> visualize off` to disable it. When on, every non-player entity inside the region is visible as a translucent stained-glass block. For clients without Crythst the server spawns ordinary `block_display` marker entities carrying the stained glass block, so they arrive through normal entity packets; clients with Crythst hide those markers and draw the same color as a client-side gizmo overlay instead. The color is stable per entity and derived from its UUID.

`blockmicro` records the vanilla order of block updates inside the region without changing execution: `start`, `stop`, `clear`, `query`, `step [count]`, `back [count]` and `jump <row>`. It observes neighbour updates, shape updates, scheduled block/fluid ticks, `set_block`, `add_scheduled_tick`, block events, entity ticks, block-entity ticks and game events, each tagged with a phase/depth/detail. `start` freezes the region automatically and `stop`/`clear` restore the previous freeze state. Each step draws the next recorded update as a slightly enlarged translucent stained-glass shell around the updated block, with a text label showing `#sequence`, update type and tick; the colour is the update's sequence inside its tick, and the last 32 steps stay visible. When the current tick's recorded updates are exhausted, `step` advances exactly one game tick. `F10` opens the block-micro timeline (phase headers, depth indentation, cursor detail panel with type/order/position), `[` / `]` step backward/forward, clicking a row jumps to it, and `G` toggles the pending scheduled-tick overlay (type, trigger, priority, sub-order). Crythst clients hide the server shells and labels and use the client marker overlay; vanilla clients see the labelled shells.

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
- `ClientRegionAnimationClock` and `ClientRegionTickCache.animationTicksAt(...)` are available to custom renderers

Limitations:

- rate/sprint do not globally respeed arbitrary block-entity tickers; they freeze when frozen, while per-renderer animation fields need to use the clock
- block models, particles and sounds are not globally time-scaled
- custom entity renderers that do not use `EntityRenderState.ageInTicks` need explicit clock integration
