# 权限

权限模块是一个刻意保持简单的 LuckPerms 风格模型：用户、组、继承、允许/拒绝节点和简单上下文。

启用方式：

```java
CrythstModules.enable(CrythstModule.PERMISSION);
```

## 判定规则

1. 直接节点先于继承节点。
2. 近的组先于远的组。
3. 同一层级内，更具体的节点优先。
4. 精确节点优先于通配符节点。
5. 平局时拒绝优先。
6. 仍然平局时按节点/来源名称确定性排序。
7. 默认组是用户的最终回退。
8. 没有匹配节点时拒绝。

通配符示例：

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

带上下文：

```java
PermissionContext context = Perms.context(level);
boolean allowed = Perms.has(player, "crythst.blueprint.read", context);
```

解释结果：

```java
PermissionExplanation explanation =
        Perms.check(player, "crythst.world.fill");
```

解释结果包含最终胜出项、来源条目和考虑过的路径。

## 上下文

`PermissionContext` 支持 dimension、world 和 region 键，值支持精确匹配和 `*`。命令层目前主要提供维度上下文；区域级条目可以通过 JSON 或 API 写入。

## 存储

```text
<world>/crythst/permissions.json
```

文件保存用户、组、父组、直接节点、上下文和默认组。写入使用临时文件和原子移动。损坏文件会被移动到 `permissions.json.corrupt`，管理器回退到全部拒绝模型。

## 命令

模块启用后可使用 `/perm`。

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

节点参数可以直接使用通配符，包括 `*`、`crythst.*` 和 `crythst.world.*`。

管理分支以及 debug/控制命令需要 gamemaster（OP）权限或对应的 Crythst 权限节点。玩家可以检查自己的节点。

## 建议节点名

```text
crythst.world.region.create
crythst.world.region.remove
crythst.world.region.list
crythst.world.region.info
crythst.world.region.setattr
crythst.world.region.enable
crythst.world.region.disable
crythst.world.region.tick
crythst.world.set
crythst.world.fill
crythst.world.clone
crythst.world.clear
crythst.world.saves.list
crythst.world.saves.delete
crythst.world.backend
crythst.world.status
crythst.blueprint.read
crythst.blueprint.paste
crythst.perm.admin
crythst.portal.*
crythst.debug.<command>
crythst.debug.interaction.<action>
```

模块不会全局强制这些名称，其他模块可以用 `Perms.has(...)` 和自己的节点。Crythst 自身的 debug/控制命令使用 `CrythstPermissions`：原版 gamemaster/OP 始终通过，否则通过 `Perms` 检查对应节点（例如 `crythst.debug.status`、`crythst.world.region.tick`、`crythst.portal.list`）。

## 限制

- 不跨服务器同步。
- 命令层暂不支持写入上下文参数。
- 离线用户只能通过已存名称或 UUID 解析。
- 组循环是安全的，但命令树没有开放循环创建。
