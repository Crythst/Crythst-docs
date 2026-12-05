# JSON 配置 API

Crythst 在 `io.mikaple.crythst.api.config` 下提供一个不依赖 Minecraft 的小型 JSON 配置层。适合需要多个配置文件的模组，避免重复实现加载器和格式。

## ConfigFile

需要长期持有并可写回配置时使用 `ConfigFile<T>`：

```java
ConfigFile<MyConfig> config = ConfigFile.of(
        configDir.resolve("mymod.json"),
        MyConfig.class,
        MyConfig::new)
        .withSanitizer(MyConfig::sanitise)
        .withPreserveUnknownFields(true)
        .withBackupCorruptFiles(true);

MyConfig values = config.load();
values.enabled = false;
config.update(values);
```

行为：

- 文件不存在时会写入默认值
- 文件损坏时会生成 `.corrupt-<timestamp>` 备份，再写入默认值
- 写入使用临时文件，并在支持时原子移动
- 可以选择保留未知的顶层 JSON 键
- 加载以及 `set` / `update` 时会通知监听器
- `set` 只改内存，`update` 立即写回

常用方法：

```java
config.get()
config.load()
config.reload()
config.set(value)
config.update(value)
config.save()
config.path()
config.addListener(value -> { ... })
```

## ConfigManager

`ConfigManager` 把多个命名配置放到同一目录：

```java
ConfigManager configs = new ConfigManager(configDir.resolve("mymod"));

ConfigFile<MainConfig> main = configs.register("main", MainConfig.class, MainConfig::new);
ConfigFile<WorldConfig> world = configs.register("world", WorldConfig.class, WorldConfig::new);

configs.loadAll();
configs.saveAll();
configs.reloadAll();
```

嵌套名称如 `"world/generation"` 会变成 `world/generation.json`。包含 `..`、绝对路径或 `.json` 后缀的名称会被拒绝。

## 一次性辅助方法

不需要长期持有时：

```java
MyConfig values = JsonConfigs.load(path, MyConfig.class, MyConfig::new);
JsonConfigs.save(path, values);

JsonObject raw = JsonConfigs.readObject(path);
JsonConfigs.writeAtomic(path, raw);
```

## 设计约定

- 配置类是普通 Gson 兼容对象
- 未知字段不会导致硬失败
- 校验逻辑放在 sanitizer 或配置类型自身
- 配置加载不绑定可选功能模块注册表
- 敏感数据不要放在随模组发布或提交到版本库的配置文件中

## 示例

```java
public final class MyConfig {
    public boolean enabled = true;
    public int radius = 8;
    public double scale = 1.0;

    public MyConfig sanitise() {
        radius = Math.max(1, radius);
        scale = Double.isFinite(scale) && scale > 0.0 ? scale : 1.0;
        return this;
    }
}
```
