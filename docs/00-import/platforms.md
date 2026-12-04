# Platforms, Native Libraries, and Launchers

Crythst packages libbulletjme's native libraries directly into the mod jar, selecting and extracting them at runtime based on the operating system, CPU architecture, and Android ABI. This document explains the selection logic, the support matrix, launcher considerations, how to switch from `SpRelease` to `DpRelease`, and jar size trade-offs.

---

## 1. Support matrix

### Desktop

| OS | Architecture | Resource inside the jar | Extracted file name |
| --- | --- | --- | --- |
| Windows | x86_64 | `native/windows/x86_64/bulletjme.dll` | `bulletjme-x86_64.dll` |
| Windows | arm64 | `native/windows/arm64/bulletjme.dll` | `bulletjme-arm64.dll` |
| macOS | x86_64 | `native/osx/x86_64/libbulletjme.dylib` | `libbulletjme-x86_64.dylib` |
| macOS | arm64 | `native/osx/arm64/libbulletjme.dylib` | `libbulletjme-arm64.dylib` |
| Linux | x86_64 | `native/linux/x86_64/libbulletjme.so` | `libbulletjme-x86_64.so` |
| Linux | arm64 | `native/linux/arm64/libbulletjme.so` | `libbulletjme-arm64.so` |

### Android (FCL / PojavLauncher, etc.)

| ABI | Resource inside the jar | Extracted file name |
| --- | --- | --- |
| `arm64-v8a` | `native/android/arm64-v8a/libbulletjme.so` | `libbulletjme-arm64-v8a.so` |
| `armeabi-v7a` | `native/android/armeabi-v7a/libbulletjme.so` | `libbulletjme-armeabi-v7a.so` |
| `x86` | `native/android/x86/libbulletjme.so` | `libbulletjme-x86.so` |
| `x86_64` | `native/android/x86_64/libbulletjme.so` | `libbulletjme-x86_64.so` |
| `riscv64` | `native/android/riscv64/libbulletjme.so` | `libbulletjme-riscv64.so` |

---

## 2. Native library selection logic

The entry point is `io.mikaple.crythst.physics.bullet.BulletNatives#load()`. It is thread-safe and internally uses double-checked locking to ensure it is loaded only once.

### 2.1 Loading order

```text
1. -Dcrythst.bullet.nativePath 指定了文件？
      是 → System.load(绝对路径) → 校验版本 → 完成
      否 ↓
2. 原生库已经被其他模组加载？
      是 → 复用 → 完成
      否 ↓
3. 判断是否 Android
      是 → 资源 /native/android/<abi>/libbulletjme.so
      否 → 资源 /native/<os>/<arch>/<文件名>
       ↓
4. 解压到 nativeDir（默认 java.io.tmpdir/crythst-bullet-23.2.0）
       ↓
5. System.load(解压后的文件)
       ↓
6. 启动器回退：如果解压/加载失败，再尝试 System.loadLibrary("bulletjme")
       ↓
7. 调用 NativeLibrary.versionNumber() 校验并记录版本
```

If `BulletNatives#isLoaded()` detects that the native library has already been loaded by another mod, it returns `true`, `loadedFrom()` may record `"already loaded by another mod"`, and Crythst reuses it directly.

### 2.2 Desktop OS detection

`desktopOs()` is based on `os.name`:

| `os.name` contains | Internal name | Resource directory |
| --- | --- | --- |
| `win` | `windows` | `native/windows/...` |
| `mac` / `darwin` | `osx` | `native/osx/...` |
| `linux` | `linux` | `native/linux/...` |
| Anything else | Throws `PhysicsException` | — |

### 2.3 Architecture normalization

`normalizeArch(os.arch)`:

| Common `os.arch` value | Normalized result |
| --- | --- |
| `x86_64`, `amd64`, `x86-64` | `x86_64` |
| `aarch64`, `arm64` | `arm64` |
| `arm`, `armv7`, `armv7l`, `armhf` | `arm32` |
| `x86`, `i386`, `i486`, `i586`, `i686` | `x86` |
| `riscv64` | `riscv64` |
| Anything else | Returned as-is; the platform check eventually throws an exception |

The desktop side accepts only `x86_64` and `arm64`; other desktop architectures throw `PhysicsException("Unsupported CPU architecture: ...")`.

### 2.4 Android detection

`isAndroid()` checks the following in order:

1. `-Dcrythst.android=true`;
2. Whether `java.runtime.name`, `java.vendor`, or `java.vm.name` contains `android`;
3. Whether `android.os.Build` can be loaded;
4. Whether any environment variable key starts with `POJAV` or `FCL`.

If any item matches, it is treated as Android.

### 2.5 Android ABI mapping

| Normalized architecture | ABI |
| --- | --- |
| `arm64` | `arm64-v8a` |
| `arm32` | `armeabi-v7a` |
| `x86_64` | `x86_64` |
| `x86` | `x86` |
| `riscv64` | `riscv64` |
| Anything else | Throws `PhysicsException("Unsupported Android ABI: ...")` |

Note: this uses the `os.arch` of the current **JVM process**, not the ABIs the device theoretically supports. A 32-bit launcher on a 64-bit device may report `armv7l`, in which case `armeabi-v7a` is selected, and that is correct.

### 2.6 Extraction location

Default:

```text
${java.io.tmpdir}/crythst-bullet-23.2.0/
```

This can be overridden with `-Dcrythst.bullet.nativeDir=/writable/dir`. The extraction directory must:

- be writable;
- allow `System.load` / `dlopen`;
- preferably be in the app's private directory (Android) or a stable temporary directory (desktop).

If an older version's file already exists in the same directory, `Files.copy(..., REPLACE_EXISTING)` will overwrite it.

---

## 3. Override properties

| Property | Behavior | Use case |
| --- | --- | --- |
| `-Dcrythst.bullet.nativePath=/abs/path/libbulletjme.so` | Loads that file directly via `System.load`, without reading the jar's resources | The launcher already has a correct native library, debugging a custom build, or jar resources are corrupted |
| `-Dcrythst.bullet.nativeDir=/abs/dir` | Extracts the jar's native library to the specified directory | Android private directory, systems where `/tmp` is not executable, isolating multiple instances |
| `-Dcrythst.android=true` | Forces the Android resource path | Launcher masquerading as a desktop JVM, auto-detection failure |

Example (Pojav/FCL JVM arguments):

```text
-Dcrythst.bullet.nativeDir=/data/user/0/<package>/files/crythst
```

Example (using an external library):

```text
-Dcrythst.bullet.nativePath=/opt/mods/native/libbulletjme.so
```

> The file pointed to by `nativePath` must match the current process's OS/ABI and the libbulletjme version. Crythst calls `NativeLibrary.versionNumber()` to verify that it loads correctly and to report the version, but it does not forcibly reject different versions; a version mismatch may cause incompatible JNI symbols or behavior.

---

## 4. FCL / PojavLauncher considerations

### 4.1 Prefer the library provided by the launcher

Many Android launchers expose `libbulletjme.so` through `java.library.path`. Crythst first tries to extract the `.so` for the corresponding ABI from the jar; if that fails, `trySystemLoad()` falls back to `System.loadLibrary("bulletjme")`. If successful, the log looks similar to:

```text
Loaded libbulletjme through the launcher's native path
```

This is usually more reliable than extracting from the jar, because launchers understand Android's library loading restrictions better.

### 4.2 Extraction failure and fallback

Android 10+ imposes additional restrictions on executable files, private directories, and `dlopen`. Some launchers do not allow `dlopen`ing an `.so` extracted from the app's private directory. Crythst behaves as follows:

1. First try extracting and `System.load`;
2. If `IOException` or `UnsatisfiedLinkError` is thrown, then try `System.loadLibrary("bulletjme")`;
3. If it still fails, throw `PhysicsException("Could not load libbulletjme (...)", cause)`.

If the log shows an extraction path but loading fails, prefer:

- setting `-Dcrythst.bullet.nativeDir` to a directory the launcher can load from;
- or setting `-Dcrythst.bullet.nativePath` to point at the launcher's existing `libbulletjme.so`;
- confirming that the process ABI matches the file ABI (an `arm64-v8a` process cannot load an `armeabi-v7a` library, and vice versa).

### 4.3 ABI and `os.arch`

Some launchers may report an uncommon `os.arch` (for example, `arm64-v8a`, `aarch64`, `armv8l`). Crythst already normalizes common aliases; if `Unsupported Android ABI` is still reported, use `-Dcrythst.bullet.nativePath` to specify the correct file directly.

### 4.4 32-bit and 64-bit

- A 32-bit Android process uses `armeabi-v7a` or `x86`;
- A 64-bit Android process uses `arm64-v8a`, `x86_64`, or `riscv64`;
- The device supporting 64-bit does not mean the launcher process is 64-bit; `os.arch` is authoritative.

### 4.5 Another mod has already loaded bulletjme

If another mod has already loaded libbulletjme, Crythst reuses it. In this case:

- the log will show `already loaded by another mod`;
- the actual version is determined by `NativeLibrary.versionNumber()`;
- if the versions differ greatly, `NoSuchMethodError` / `UnsatisfiedLinkError` may occur; unify on libbulletjme 23.2.0 or contact that mod's author.

### 4.6 Desktop ARM

- Linux arm64, Windows arm64, and macOS arm64 all include native libraries;
- On macOS, when running an x86_64 JVM under Rosetta 2, `os.arch` is usually `x86_64`, so the x86_64 dylib is loaded; a native arm64 JVM loads the arm64 dylib;
- On Windows on ARM, if an x86_64 JVM is used (emulation), the x86_64 DLL is loaded; a native arm64 JVM loads the arm64 DLL.

---

## 5. `SpRelease` → `DpRelease`

libbulletjme provides single-precision (`SpRelease`) and double-precision (`DpRelease`) native builds. The default is `SpRelease`:

```properties
# gradle.properties
libbulletjme_version=23.2.0
libbulletjme_native_flavour=SpRelease
```

### 5.1 How to switch

Change `libbulletjme_native_flavour` to `DpRelease`:

```properties
libbulletjme_native_flavour=DpRelease
```

Then rebuild:

```bash
./gradlew clean build
```

All platform dependencies in `build.gradle` use the same classifier:

```groovy
bulletNatives "com.github.stephengold:Libbulletjme-Linux64:${libbulletjme_version}:${libbulletjme_native_flavour}"
// ... Linux_ARM64 / Windows64 / Windows_ARM64 / MacOSX64 / MacOSX_ARM64
bulletAndroidNatives "com.github.stephengold:Libbulletjme-Android:${libbulletjme_version}:${libbulletjme_native_flavour}@aar"
```

Therefore, changing one place switches both desktop and Android to the double-precision native libraries. **No Java classes need to change**; libbulletjme's JVM classes communicate with the native libraries through the same JNI interface.

### 5.2 Verification

At startup or during tests, `BulletNatives#validateVersion()` logs:

```text
libbulletjme native version 23.2.0 (double precision: false)
```

After switching to `DpRelease`, it should show `true`.

### 5.3 Trade-offs

| Aspect | `SpRelease` (default) | `DpRelease` |
| --- | --- | --- |
| Coordinate precision | Single precision; Crythst compensates with a relocatable origin | Double precision; more stable at far coordinates |
| Memory/bandwidth | Lower | Higher |
| Performance | Usually slightly faster | Usually slightly slower |
| Native library size | Smaller | Larger |
| Use cases | Ordinary worlds, performance first | Very large worlds, far coordinates, precision-sensitive |

Even with `DpRelease`, Crythst's origin relocation is still meaningful: it keeps the simulated region near the center of Bullet's native space, reducing numerical pressure on the broadphase and solver.

### 5.4 Cleaning up old resources

The native libraries are copied to `build/generated/native-resources` by `collectNativeLibraries` and then packaged into the jar. After switching flavours, it is recommended to run `./gradlew clean build` to avoid old `SpRelease` files lingering in the incremental build directory.

---

## 6. Jar size

The current build packages all platforms' native libraries into the main jar:

- 11 native files (6 desktop + 5 Android);
- about **35.7 MB** total after extraction;
- the compressed full jar is about **15 MB** (varies slightly with version and compression ratio).

`sourcesJar` excludes the native libraries with the following configuration:

```groovy
tasks.named('sourcesJar').configure {
    dependsOn tasks.named('collectNativeLibraries')
    exclude 'native/**'
}
```

### 6.1 Trimming approach

If you target only some platforms, you can remove the unneeded `bulletNatives` / `bulletAndroidNatives` lines in `build.gradle`, or keep only the target ABIs. Example approach (do not copy this directly into this repository; modify as needed):

```groovy
// 只保留 Linux x86_64 桌面原生库
bulletNatives "com.github.stephengold:Libbulletjme-Linux64:${libbulletjme_version}:${libbulletjme_native_flavour}"
```

If keeping only `arm64-v8a` on Android, the `jni/` contents of the `Libbulletjme-Android` AAR are still needed; `collectNativeLibraries` remaps `jni/**` to `native/android/**`. After trimming, clean the build directory.

### 6.2 Do not just delete the resources

If you exclude `native/**` from the jar, you must ensure the runtime environment provides the native library in one of the following ways:

- `-Dcrythst.bullet.nativePath`;
- the launcher's `java.library.path`;
- another mod has already loaded a compatible libbulletjme.

Otherwise a `PhysicsException` will be thrown when the first physics world is created.

### 6.3 Recommendations

- **Publishing a universal jar**: keep all 11 native libraries, works out of the box;
- **Desktop-only package**: remove the Android AAR, and the jar shrinks noticeably;
- **Android-only package**: remove the 6 desktop native libraries and keep only the target ABIs;
- **Performance/precision first**: use `DpRelease` and accept larger native libraries and a slightly slower solve.

---

## 7. Building and running

```bash
# 完整构建（会先收集原生库）
./gradlew build

# 运行测试（测试任务依赖 collectNativeLibraries）
./gradlew test

# 开发客户端 / 服务端
./gradlew runClient
./gradlew runServer
```

Requires JDK 25. Gradle checks `java_version=25` via the toolchain.

Native library collection tasks:

- `unpackAndroidAar`: extracts `jni/**` from the `Libbulletjme-Android` AAR;
- `collectNativeLibraries`: extracts `native/**` from the 6 desktop artifacts, remaps Android's `jni/**` to `native/android/**`, and copies everything into `build/generated/native-resources`;
- `processResources` depends on it, so `build` / `runClient` run it automatically.

---

## 8. Troubleshooting

| Symptom | Possible cause | Resolution |
| --- | --- | --- |
| `PhysicsException: Bundled native library is missing: /native/...` | The OS/architecture is not in the support matrix, or resources were not packaged into the jar | Check `os.name` / `os.arch`; use `nativePath`; confirm `build.gradle` includes the corresponding artifact |
| `PhysicsException: Unsupported operating system` | A desktop OS other than Windows/macOS/Linux | Use Android detection or switch platforms; Crythst's desktop side does not support other OSes |
| `PhysicsException: Unsupported CPU architecture` | Desktop `os.arch` is not x86_64/arm64 | Use a JVM for the corresponding architecture; or provide the library via `nativePath` |
| `PhysicsException: Unsupported Android ABI` | `os.arch` is not mapped | Use `-Dcrythst.bullet.nativePath` to specify an `.so` for the correct ABI |
| `UnsatisfiedLinkError` (after extraction) | Directory not executable, ABI mismatch, Android `dlopen` restrictions | Set `nativeDir` to an app-private/executable directory; or use `nativePath`; confirm the ABI |
| Extraction fails on Android but `System.loadLibrary` succeeds | The launcher library path is available | Normal behavior; the log shows "launcher's native path" |
| Log shows `already loaded by another mod` | Another mod loaded bulletjme first | Confirm version compatibility; remove the duplicate mod or unify versions if necessary |
| Log `double precision: false` | Currently `SpRelease` | If double precision is needed, change `libbulletjme_native_flavour=DpRelease` and `clean build` |
| No debug wireframe after startup | Only enabled on the singleplayer integrated server; `debug` is not enabled | Run `/crythst debug` in a singleplayer world; multiplayer is not yet supported |
| `jar` too large | Includes native libraries for all platforms | See Section 6 for trimming |

---

## 9. License

libbulletjme's native libraries and JVM classes follow their own licenses:

- libbulletjme: BSD 3-Clause;
- Bullet Physics: zlib;
- V-HACD: BSD-style license.

Crythst itself is MIT. For the complete third-party notices, see [THIRD_PARTY_NOTICES.md](https://github.com/Crythst/Crythst-lib/blob/main/THIRD_PARTY_NOTICES.md) in the repository root.
