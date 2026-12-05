# JSON Config API

Crythst provides a small, Minecraft-independent JSON config layer under `io.mikaple.crythst.api.config`. It is useful when a mod needs one or more config files without building another loader/format.

## ConfigFile

`ConfigFile<T>` is the normal choice when a config should remain loaded and writable:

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

Behavior:

- missing file → defaults are written
- malformed file → `.corrupt-<timestamp>` backup, then defaults
- writes use a temporary file and atomic move when supported
- unknown top-level JSON keys can be preserved
- listeners are notified on load and `set`/`update`
- `set` only changes memory; `update` writes immediately

Useful methods:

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

`ConfigManager` groups named files under one directory:

```java
ConfigManager configs = new ConfigManager(configDir.resolve("mymod"));

ConfigFile<MainConfig> main = configs.register("main", MainConfig.class, MainConfig::new);
ConfigFile<WorldConfig> world = configs.register("world", WorldConfig.class, WorldConfig::new);

configs.loadAll();
configs.saveAll();
configs.reloadAll();
```

Nested names such as `"world/generation"` become `world/generation.json`. Names containing `..`, absolute paths or `.json` suffixes are rejected.

## One-shot helpers

When a full handle is unnecessary:

```java
MyConfig values = JsonConfigs.load(path, MyConfig.class, MyConfig::new);
JsonConfigs.save(path, values);

JsonObject raw = JsonConfigs.readObject(path);
JsonConfigs.writeAtomic(path, raw);
```

## Design rules

- Config classes are plain Gson-compatible objects.
- Unknown fields are not a hard failure.
- Validation belongs in a sanitizer or in the config type itself.
- Config loading is intentionally not tied to the optional feature-module registry.
- For sensitive data, do not put secrets in a config file that ships with the mod or is committed to source control.

## Example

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
