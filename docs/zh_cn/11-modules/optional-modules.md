# 可选模块

Crythst 现在把非核心功能拆成可选模块。物理核心仍然正常加载，模块开关控制新的运行时、数据和事件功能。

## 默认状态

| 环境 | 默认状态 |
| --- | --- |
| 生产环境 | 所有可选模块禁用 |
| Fabric 开发环境 | 所有可选模块启用 |

模块禁用时不会注册命令、生命周期钩子、区域 tick 或玩家事件分发。`BlueprintReader` 这类纯解析 API 仍可被代码直接调用。

## 模块标识

```java
CrythstModule.WORLD_RUNTIME
CrythstModule.BLUEPRINT
CrythstModule.PERMISSION
CrythstModule.PLAYER_EVENTS
CrythstModule.WORLDGEN
```

## 在模组中启用

依赖方可以在自己的初始化器中指定模块：

```java
import io.mikaple.crythst.api.module.CrythstModule;
import io.mikaple.crythst.api.module.CrythstModules;

CrythstModules.enable(CrythstModule.WORLD_RUNTIME);
CrythstModules.enable(CrythstModule.PERMISSION);
```

在 Crythst 初始化之后调用也支持，模块会立即执行启用钩子。

## 精确选择模块

开发环境默认全部启用。只保留需要的模块：

```java
CrythstModules.only(
        CrythstModule.WORLD_RUNTIME,
        CrythstModule.BLUEPRINT);
```

未列出的模块会被禁用。

## 禁用模块

```java
CrythstModules.disable(CrythstModule.PLAYER_EVENTS);
```

如果服务器已经注册过命令，命令会保留到下次重启；运行时钩子会立即检查模块状态并停止生效。

## 查询状态

```java
boolean enabled = CrythstModules.isEnabled(CrythstModule.WORLD_RUNTIME);
Set<CrythstModule> active = CrythstModules.enabled();
String summary = CrythstModules.describe();
```

## 命令与模块状态

以下命令只在对应模块于服务器注册命令时启用的情况下才会出现：

| 命令 | 模块 |
| --- | --- |
| `/world`、`/crythstworld` | `WORLD_RUNTIME` |
| `/blueprint`、`/schem` | `BLUEPRINT` |
| `/perm` | `PERMISSION` |
| `crythst:simple` chunk generator | `WORLDGEN` |

玩家事件没有命令，分发在运行时按模块状态开关。

## 常见写法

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

`only(...)` 不依赖调用顺序，在 Crythst 初始化之前或之后调用都安全。
