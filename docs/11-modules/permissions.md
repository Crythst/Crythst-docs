# Permissions

The permission module is a deliberately small LuckPerms-style model: users, groups, inheritance, allow/deny nodes and simple contexts.

Enable it with:

```java
CrythstModules.enable(CrythstModule.PERMISSION);
```

## Evaluation rules

1. Direct nodes are checked before inherited nodes.
2. Nearer groups are checked before farther groups.
3. Within one depth, the most specific node wins.
4. Exact nodes beat wildcard nodes.
5. A deny wins a tie.
6. Remaining ties are resolved deterministically by node/source name.
7. The default group is the final fallback for users.
8. No matching node denies.

Wildcard examples:

```text
*
crythst.*
crythst.world.*
```

## API

```java
boolean allowed = Perms.has(player, "crythst.world.region.create");
boolean consoleAllowed = Perms.has(commandSource, "crythst.world.fill");
```

Contextual checks:

```java
PermissionContext context = Perms.context(level);
boolean allowed = Perms.has(player, "crythst.blueprint.read", context);
```

Explain output:

```java
PermissionExplanation explanation =
        Perms.check(player, "crythst.world.fill");
```

The explanation includes the winner, the source entry and the considered paths.

## Contexts

`PermissionContext` supports dimension, world and region keys. Exact values and `*` values are supported. The command layer currently exposes dimension-aware checks; region-specific entries can be written in JSON or through the API.

## Storage

```text
<world>/crythst/permissions.json
```

The file stores users, groups, parent groups, direct nodes, contexts and the default group. Writes use a temporary file and an atomic move. A corrupt file is moved to `permissions.json.corrupt` and the manager falls back to a deny-all model.

## Commands

`/perm` is available when the module is enabled.

```text
/perm user <name|uuid> info
/perm user <name|uuid> set <node> true|false
/perm user <name|uuid> unset <node>
/perm user <name|uuid> parent add|remove <group>
/perm group <name> info
/perm group <name> create|delete
/perm group <name> set <node> true|false
/perm group <name> unset <node>
/perm group <name> parent add|remove <parent>
/perm check <node>
/perm check <player> <node>
/perm reload
```

Node arguments accept wildcards directly, including `*`, `crythst.*` and `crythst.world.*`.

Administrative branches require gamemaster permission. A player can check their own node.

## Suggested node names

```text
crythst.world.region.create
crythst.world.region.remove
crythst.world.fill
crythst.world.clone
crythst.world.clear
crythst.blueprint.read
crythst.blueprint.paste
crythst.perm.admin
```

The module does not enforce these names globally. Other modules can use `Perms.has(...)` with their own nodes.

## Limitations

- No cross-server synchronization.
- No command arguments for writing context values yet.
- Offline users resolve from stored names or UUIDs.
- Group cycles are safe but not exposed through the command tree.
