# Player Events

The player-event module provides a typed server-side event bus and hooks for common player behavior.

Enable it with:

```java
CrythstModules.enable(CrythstModule.PLAYER_EVENTS);
```

The module is inactive by default in production. Its mixins remain installed, but dispatch is gated by `PlayerEvents.enabled()`.

## Registering a listener

```java
AutoCloseable handle = PlayerEvents.register(
        PlayerBlockBreakEvent.class,
        event -> {
            if (event.player().isCreative()) {
                event.cancel();
            }
        });
```

Close the handle to remove the listener:

```java
handle.close();
```

## Dispatch and cancellation

```java
PlayerEvents.dispatch(new PlayerJoinEvent(player));
boolean allowed = PlayerEvents.fire(new PlayerBlockPlaceEvent(...));
```

`fire(...)` returns `false` when a listener cancelled the event. `dispatch(...)` ignores the cancelled flag and only notifies listeners.

Cancellation is only available on events that declare it. Observational events throw `UnsupportedOperationException` if cancelled.

## Event API

Every event exposes:

```java
ServerPlayer player()
ServerLevel level()
long gameTime()
boolean cancelled()
```

The base interface is `PlayerBehaviorEvent`. Event classes live in:

```text
io.mikaple.crythst.api.playerevent
```

## Coverage

Implemented event groups:

| Group | Events |
| --- | --- |
| Lifecycle | join, quit, respawn, death, dimension change, game mode change, sleep, wake |
| Movement | pre/post move, teleport, sprint/sneak/fly toggle, fall damage |
| Blocks | break, place, interact, bucket use, sign edit, farmland trample, block-entity open/close |
| Items | use, use finish, drop, pickup, inventory click, crafting, enchanting, trade |
| Combat | attack entity, entity interact, damage taken/dealt, kill, projectile launch, shield block |
| Communication | chat, command |
| Progression | advancement, experience change, level change |
| Entities | mount, dismount, leash, shear, fish, breed, tame |

Known gaps:

- furnace, smithing, stonecutter and anvil crafting
- post-break and post-place events
- item pickup cancellation
- a dedicated bow-charge event
- equipment durability, food and statistics events

## Player snapshot

```java
PlayerBehaviorSnapshot snapshot = PlayerEvents.snapshot(player);

snapshot.uuid()
snapshot.name()
snapshot.position()
snapshot.dimension()
snapshot.gameMode()
snapshot.mainHand()
snapshot.movement()
snapshot.onGround()
snapshot.health()
snapshot.food()
snapshot.experience()
```

The main-hand stack is copied before it is exposed.

## Listener safety

- Listeners run in registration order.
- A listener failure is logged and does not stop later listeners.
- Dispatch happens on the server thread.
- A listener registered for a supertype observes matching subtypes.

## Module state

```java
PlayerEvents.enabled()
```

When the module is disabled, `dispatch` returns the event unchanged and `fire` returns `true`. The mixin hooks still exist but do not affect gameplay.

## Mixin surface

The module adds server/common mixins for packet movement, sign editing, game mode changes, teleport, item drops/pickups, menus, crafting, trading, projectile ownership, sleep, breed/tame and related hooks. Fabric callbacks cover the remaining lifecycle, chat, damage and interaction events.

Runtime mixin validation should be repeated after major Minecraft upgrades.
