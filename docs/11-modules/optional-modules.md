# Optional Modules

Crythst now ships its non-core feature set as optional modules. The core physics library is still loaded normally; the module switch controls the new runtime, data and event features.

## Defaults

| Environment | Default state |
| --- | --- |
| Production | Every optional module is disabled |
| Fabric development | Every optional module is enabled |

Disabled modules do not register commands, lifecycle hooks, region ticking or player-event dispatch. Pure parsing APIs such as `BlueprintReader` remain callable directly by code.

## Module identifiers

```java
CrythstModule.WORLD_RUNTIME
CrythstModule.BLUEPRINT
CrythstModule.PERMISSION
CrythstModule.PLAYER_EVENTS
CrythstModule.WORLDGEN
```

## Enabling modules from a mod

A dependent mod can select modules in its own initializer:

```java
import io.mikaple.crythst.api.module.CrythstModule;
import io.mikaple.crythst.api.module.CrythstModules;

CrythstModules.enable(CrythstModule.WORLD_RUNTIME);
CrythstModules.enable(CrythstModule.PERMISSION);
```

Enabling after Crythst has initialized is also supported. The module activation hook runs immediately.

## Selecting an exact set

In development all modules start enabled. Use `only(...)` to keep only the required ones:

```java
CrythstModules.only(
        CrythstModule.WORLD_RUNTIME,
        CrythstModule.BLUEPRINT);
```

This disables every module that is not in the argument list.

## Disabling a module

```java
CrythstModules.disable(CrythstModule.PLAYER_EVENTS);
```

If this is called after the server has already registered commands, those commands stay visible until the next server restart. Runtime hooks check the module state and become inactive immediately.

## Querying state

```java
boolean enabled = CrythstModules.isEnabled(CrythstModule.WORLD_RUNTIME);
Set<CrythstModule> active = CrythstModules.enabled();
String summary = CrythstModules.describe();
```

## Commands and module state

The following commands are registered only when their module is enabled during server command registration:

| Command | Module |
| --- | --- |
| `/world`, `/crythstworld` | `WORLD_RUNTIME` |
| `/blueprint`, `/schem` | `BLUEPRINT` |
| `/perm` | `PERMISSION` |
| `crythst:simple` chunk generator | `WORLDGEN` |

Player events have no command. Their dispatch is gated at runtime.

## Common pattern

```java
public final class ExampleMod implements ModInitializer {
    @Override
    public void onInitialize() {
        CrythstModules.only(
                CrythstModule.WORLD_RUNTIME,
                CrythstModule.BLUEPRINT,
                CrythstModule.PERMISSION);
    }
}
```

`only(...)` is order-independent: it is safe before or after Crythst's own initializer.
