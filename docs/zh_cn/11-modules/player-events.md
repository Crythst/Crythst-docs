# 玩家事件

玩家事件模块提供服务端类型化事件总线和常见玩家行为钩子。

启用方式：

```java
CrythstModules.enable(CrythstModule.PLAYER_EVENTS);
```

生产环境默认不启用。mixin 仍然存在，但分发由 `PlayerEvents.enabled()` 控制。

## 注册监听器

```java
AutoCloseable handle = PlayerEvents.register(
        PlayerBlockBreakEvent.class,
        event -> {
            if (event.player().isCreative()) {
                event.cancel();
            }
        });
```

关闭句柄即可移除监听器：

```java
handle.close();
```

## 分发与取消

```java
PlayerEvents.dispatch(new PlayerJoinEvent(player));
boolean allowed = PlayerEvents.fire(new PlayerBlockPlaceEvent(...));
```

`fire(...)` 在监听器取消时返回 `false`。`dispatch(...)` 不解释取消状态，只通知监听器。

只有声明可取消的事件才能取消。观察型事件调用取消会抛出 `UnsupportedOperationException`。

## 事件 API

每个事件都提供：

```java
ServerPlayer player()
ServerLevel level()
long gameTime()
boolean cancelled()
```

基础接口是 `PlayerBehaviorEvent`，事件类位于：

```text
io.mikaple.crythst.api.playerevent
```

## 覆盖范围

已实现的事件组：

| 分组 | 事件 |
| --- | --- |
| 生命周期 | 加入、退出、重生、死亡、维度切换、游戏模式切换、睡觉、醒来 |
| 移动 | 移动前后、传送、疾跑/潜行/飞行切换、摔落伤害 |
| 方块 | 破坏、放置、交互、桶使用、告示牌编辑、耕地踩踏、方块实体打开/关闭 |
| 物品 | 使用、使用完成、丢弃、拾取、物品栏点击、合成、附魔、交易 |
| 战斗 | 攻击实体、实体交互、受到/造成伤害、击杀、弹射物发射、盾牌格挡 |
| 通信 | 聊天、命令 |
| 进度 | 进度达成、经验变化、等级变化 |
| 实体 | 骑乘、下坐骑、拴绳、剪羊毛、钓鱼、繁殖、驯服 |

已知缺口：

- 熔炉、锻造台、切石机、铁砧合成
- 破坏后、放置后事件
- 取消物品拾取
- 独立弓蓄力事件
- 装备耐久、饥饿、统计事件

## 玩家快照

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

主手物品在暴露前会复制。

## 监听器安全

- 按注册顺序执行。
- 单个监听器异常会记录日志，不影响后续监听器。
- 分发在服务端线程执行。
- 注册到父类型可以接收匹配的子类型事件。

## 模块状态

```java
PlayerEvents.enabled()
```

模块禁用时，`dispatch` 原样返回事件，`fire` 返回 `true`。mixin 钩子仍然存在，但不会影响游戏行为。

## Mixin 范围

模块为移动包、告示牌编辑、游戏模式切换、传送、物品丢弃/拾取、菜单、合成、交易、弹射物归属、睡觉、繁殖/驯服等添加服务端/通用 mixin。其余生命周期、聊天、伤害和交互事件由 Fabric 回调覆盖。

大版本 Minecraft 升级后应重新验证运行时 mixin。
