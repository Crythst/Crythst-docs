# Create 兼容（软耦合）

本文档描述 Crythst 可选的 Create 集成：检测 Create 的 contraption 实体，以及一个将它们固定在物理结构上的小型锚点桥接。实现位于
`io.mikaple.crythst.integration.create`，并且**不依赖 Create 进行编译**。即使未安装 Create，Crythst 仍可构建、测试和运行。

参考构建：**Create-Fly 26.3 / 6.0.9-1**（`com.zurrtum.create`）。上游 Create 的 `com.simibubi.create` 包名同样受支持。

## 文件

| 文件 | 用途 |
| --- | --- |
| `CreateCompat` | 类名检测、带缓存的公共 API 反射、`shouldStayOnStructure`、可选的 `register()` |
| `CreateReflection` | 包级私有的带缓存 `Method` 查找；仅限公共方法 |
| `CreateStructureBridge` | 按实体维护的挂接注册表、局部↔世界变换、服务端 tick、乘客携带 |
| `StructureAttachmentTarget` | 供实体骑乘管理器使用的接口（无需注册表即可工作） |
| `StructureAttachment` | 不可变的 `UUID + PhysicsStructure + local Transform3d` record |
| `09-advanced/create-compatibility.md` | 本文档 |

测试：

- `src/test/java/io/mikaple/crythst/integration/create/CreateCompatTest.java`
- `src/test/java/io/mikaple/crythst/integration/create/CreateStructureBridgeTest.java`

## 设计规则：仅做软检测

本包内没有任何代码导入 `com.zurrtum.create.*` 或
`com.simibubi.create.*`。检测使用：

```java
Class.forName(name, /*initialize=*/ false, loader);
```

API 调用则使用 `Class#getMethod` 加 `Method#invoke`。只有**公共**
方法可达；从不使用 `setAccessible(true)`。任何反射失败都返回 `empty`/`false`，而不是抛出异常。

检测到/已知的名称：

- `com.zurrtum.create.Create`（标记）
- `com.simibubi.create.Create`（标记）
- `com.{zurrtum,simibubi}.create.content.contraptions.AbstractContraptionEntity`
- `com.{zurrtum,simibubi}.create.content.contraptions.ContraptionEntity`
  （较旧/替代的基类名；Create-Fly 6.0.x 使用 `Abstract…` 名称）

一旦某个基类解析成功，已知子类便由 `Class#isInstance` 覆盖：
`ControlledContraptionEntity`、`OrientedContraptionEntity`、
`GantryContraptionEntity`、`CarriageContraptionEntity` 以及附加组件子类。
对于仅按类名判断的路径，任何位于 Create 包中且简单名以
`ContraptionEntity` 结尾的类都会被接受。

### 软检测的局限

- 未来的 Create 若重命名了包或基类，将被视为“未安装”。该层随后保持
  休眠；不会崩溃。请检查启动日志中的 `detected base classes`。
- 经过混淆、遮蔽（shaded）或重定位的 Create 构建无法被检测到。
- 检测回答的是“该类是否存在”，而非“该 API 版本是否
  兼容”。被重命名的方法会按调用逐次降级为空/false。
- `isLoaded()` 会在进程内缓存首次结果。这与 Fabric
  不可变的模组加载生命周期一致。
- `fabric.mod.json` 中未提及任何 Create 类型；该集成无法
  强制 Create 加载。

## Create 暴露的内容（Create-Fly 26.3 / 6.0.9-1）

读取自 `~/IdeaProjects/Create-Fly`；仅使用公共成员。

### `AbstractContraptionEntity`（基类）

- `Vec3 getAnchorVec()`, `Vec3 getPrevAnchorVec()`
- `Vec3 toGlobalVector(Vec3, float)`, `toGlobalVector(Vec3, float, boolean)`
- `Vec3 toLocalVector(Vec3, float)`, `toLocalVector(Vec3, float, boolean)`
- `abstract Vec3 applyRotation(Vec3, float)` / `reverseRotation`
- `void setPos(double,double,double)` 覆写：同时移动 contraption 的
  包围盒（`setBoundingBox(contraption.bounds.move(anchor))`）
- `void move(double,double,double)`
- `Optional<UUID> getControllingPlayer()`,
  `void setControllingPlayer(@Nullable LivingEntity)`
- `void setDeltaMovement(Vec3)` 是**空操作**；移动必须通过
  `setPos` / `move` / `setContraptionMotion` 进行
- `Contraption getContraption()`, `isStalled()`, `handleStallInformation(...)`,
  `disassemble()`
- 乘客：`getPassengers()`, `addSittingPassenger`, `removePassenger`,
  `positionRider`, `getDismountLocationForPassenger`, `canAddPassenger`
- tick：`tick()` → `contraption.tickStorage(this)`、`tickContraption()`、
  `tickActors()`；方块 actor 与已挂载存储正是在这里推进

对基类而言 `getAnchorVec()` 就是 `position()`，但
`OrientedContraptionEntity` 会减去 `(0.5, 0, 0.5)`。因此桥接
存储并写入**`Entity.position()` 空间**，而非锚点向量空间，从而不会
累积偏移漂移。

### 子类

- `ControlledContraptionEntity`（轴承/活塞）：位置和角度每个 tick 由其
  `IControlContraption` 方块实体驱动。控制器消失时它会自行丢弃；
  其 `setPos` 仅在客户端生效。
- `OrientedContraptionEntity`（矿车/连接器）：yaw/pitch 与位置来自
  载具/连接器；`getAnchorVec()` 偏移半个方块。
- `GantryContraptionEntity`：当龙门轴/控制器不存在时，`tickContraption()` 会调用 `move()` 和
  `disassemble()`。
- `CarriageContraptionEntity extends OrientedContraptionEntity`（列车）。

### 6.0.x 中没有 `ContraptionEntity` 类

抽象基类是 `AbstractContraptionEntity`；并不存在具体的
`ContraptionEntity`。两个名称仍会被探测，以便该层跨
Create 分支工作。

## Crythst 侧

`PhysicsStructure.pose()` 将结构局部米映射到世界空间
（包括质心偏移）。`PhysicsStructure.velocityAt(point)`
给出世界点处的物理体速度。桥接按如下组合：

```
worldAnchor = structure.pose() * localAnchor
localAnchor = structure.pose()⁻¹ * worldAnchor
```

`Transform3d.compose(other)` 表示 `this * other`，因此
`structure.pose().compose(local)` 是正确的顺序。

## API

### 检测

```java
CreateCompat.isLoaded();                    // Create present in this process?
CreateCompat.isContraptionEntity(entity);   // base-class / class-name check
CreateCompat.isRidingContraption(player);   // vehicle chain contains contraption
CreateCompat.shouldStayOnStructure(entity); // either of the above
CreateCompat.isCreateClass(name);
CreateCompat.isContraptionClassName(name);
CreateCompat.detectedContraptionBaseClasses();
```

### 反射式 Create 访问（从不抛出）

```java
CreateCompat.anchorPosition(entity);                 // getAnchorVec()
CreateCompat.previousAnchorPosition(entity);         // getPrevAnchorVec()
CreateCompat.toGlobalVector(entity, local, partial); // 2-arg, then 3-arg fallback
CreateCompat.toLocalVector(entity, global, partial);
CreateCompat.controllingPlayer(entity);              // Optional<UUID>
CreateCompat.setControllingPlayer(entity, player);   // true if invoked
```

`Entity#setPos` 被直接调用；因为 Create
覆写了原版公共方法，所以无需反射。

### 挂接 / 锚定

```java
// Capture current entity position into structure-local space.
Optional<StructureAttachment> a = CreateStructureBridge.attach(contraption, structure);

// Or supply an explicit local pose / local position.
CreateStructureBridge.attach(contraption, structure, localTransform);
CreateStructureBridge.attachAtLocalPosition(contraption, structure, localPos);

// Tick (idempotent; the lazy END_SERVER_TICK hook does this automatically).
CreateStructureBridge.tick(contraption);
CreateStructureBridge.tickAll(serverLevel);

// Lifecycle.
CreateStructureBridge.detach(contraption);
CreateStructureBridge.detachStructure(structure);
CreateStructureBridge.detachLevel(serverLevel); // level unload / dimension change
CreateStructureBridge.prune(serverLevel);       // drops removed entities / closed structures
CreateStructureBridge.clear();
```

安装 ticker 后，桥接还会订阅
`ServerLevelEvents.UNLOAD`（解除该 level 的挂接）和
`ServerLifecycleEvents.SERVER_STOPPED`（清空一切）。手动驱动
`tickAll` 的调用方需自行负责清理。

对于已移除的实体或已关闭的结构，`attach` 会失败（返回 empty）。
注册表按身份（identity）为实体作键（`ConcurrentHashMap<Entity, …>`）；值中
不包含实体引用，因此 record 本身无法让已卸载的实体保持
存活。

### 调用方持有的 target（推荐用于骑乘管理器）

骑乘管理器可以完全避开注册表：

```java
StructureAttachmentTarget target = new StructureAttachmentTarget() {
    @Override public PhysicsStructure structure() { return structure; }
    @Override public Transform3d localTransform() { return local; }
};
CreateStructureBridge.apply(rider, target);          // writes position + passengers
CreateStructureBridge.apply(rider, target, false);   // applyYaw = false
```

`StructureAttachmentTarget` 还提供 `structureId()`、`worldTransform()`、
`worldVelocity()` 和 `onPoseApplied(worldTransform)`。

## 实体骑乘管理器的确切集成点

当前的骑乘管理器
（`io.mikaple.crythst.integration.minecraft.entity.riding.EntityStructureRidingManager`）
已经拥有硬锁定绑定（`bind` / `unbind`、`localPoint` + `localYaw`），
并默认将
`com.{zurrtum,simibubi}.create.content.contraptions.AbstractContraptionEntity`
加入允许列表。每个实体只选择**一个**归属方，以免两个系统在同一 tick 中写入
不同的姿态/yaw：

- 若由骑乘管理器绑定 contraption，则使用
  `EntityStructureRidingManager.bind(contraption, structure, localPoint)`，并对该实体
  跳过 `CreateStructureBridge.attach`。使用
  `CreateCompat.shouldStayOnStructure` 将适用性扩展到乘客，
  并防止碰撞处理将 contraption 推开。
- 若需要 Create 特有的行为（反射锚点辅助方法、
  `StructureAttachmentTarget`、乘客增量携带、`onPoseApplied`），则使用
  `CreateStructureBridge`。不要同时在骑乘管理器中注册同一实体。

管理器的自动探测会跳过 `entity.isPassenger()`，因此骑在矿车上的 Oriented
contraption 不会被自动纳入；Create 层的
`shouldStayOnStructure` 和显式绑定可覆盖该情形。

1. **适用性。** 将 `CreateCompat.shouldStayOnStructure(entity)` 视为
   “必须留在结构上”。这对 contraption 实体本身，
   以及其载具链可追溯到 contraption 的任何对象（座位、玩家、
   嵌套 contraption、矿车）都成立。

2. **碰撞过滤。** `PhysicsTicker.register()` 已经安装：

   ```java
   EntityPhysicsCollisionManager.setEntityFilter(
           entity -> !CreateCompat.shouldStayOnStructure(entity));
   ```

   该过滤器会供给 `StructureCollisionSettings`，而集成到
   `Entity.move` 的碰撞路径也会查询它。若已存在其他过滤器，
   则在安装它的组件中用 `&&` 组合；对于先前的谓词
   没有 getter。

3. **tick 位置。** 在物理世界推进之后调用桥接：

   ```java
   // PhysicsTicker / END_SERVER_TICK, after MinecraftPhysics::tick
   for (ServerLevel level : server.getAllLevels()) {
       CreateStructureBridge.tickAll(level);
   }
   ```

   `CreateStructureBridge.registerTicker()` 是幂等的，且在 Create 存在时也会由 `attach`/`CreateCompat.register()` 惰性调用。若
   骑乘管理器已拥有物理 tick 之后的 tick，优先使用 `tickAll(level)`
   并跳过惰性钩子（结果相同；重复应用是幂等的）。
   `EntityStructureRidingManager` 已经注册了自己的 END_SERVER_TICK
   回调；仅当使用注册表路径时才在其中加入桥接调用。

4. **挂接生命周期。**
   - 当 contraption/玩家进入结构时（或骑乘管理器
     判定该实体受支持时）：`attach(entity, structure)`。
   - 在拆解、丢弃、区块卸载或结构移除时：
     `detach(entity)` 或 `detachStructure(structure)`。
   - 若锚点需要经受重启，则持久化 `StructureAttachment.entityId()`、`structureId()` 和
     `localTransform()`；加载后调用
     `attach(entity, structure, savedLocal)`。
   - `prune(level)` 是应对遗漏 detach 调用的安全网。

5. **乘客。** `applyWorldTransform` 会按相同世界增量平移载具的乘客
   （递归进行，深度 ≤
   `CreateStructureBridge.MAX_PASSENGER_DEPTH`）。随后原版 `positionRider`
   会在下一个实体 tick 修正其精确座位偏移。不要对 contraption 实体
   调用 `setDeltaMovement`：Create 已将其覆写为空操作。

6. **平台速度。** 使用 `target.worldVelocity()`（或
   `structure.velocityAt(anchor)`）来继承移动。这适用于
   普通乘客；contraption 只应通过 `setPos` 移动。

7. **客户端同步。** 服务端走原版 `Entity#setPos` 路径，因此
   普通的实体跟踪即可复制 contraption 位置。v1 不需要自定义
   数据包。若日后加入自定义路径，应对带时间戳的渲染姿态
   采样（`PhysicsStructure#renderStateAt(nowNanos)` 或
   `#interpolatedPoseAt(nowNanos)`），而非旧式的 tick-alpha
   `interpolatedPose(alpha)`。

8. **控制权交接。** `CreateCompat.setControllingPlayer(entity, player)` 和
   `controllingPlayer(entity)` 封装了公共 Create API。不要调用
   `ControlledContraptionEntity.angle` 之类的私有字段。

## 需要了解的行为与冲突

- **Create 仍然拥有自己的 tick。** 桥接在服务端 tick 末尾运行，
  即 Create 的实体 tick 之后。`GantryContraptionEntity` 或
  `ControlledContraptionEntity` 仍会先移动自身/检查其控制器；
  随后的锚定会覆盖最终位置。对于由方块实体或矿车主动驱动的
  载具，预期会出现争夺。
- **推荐的 v1 范围：** 当前不由 Create 方块实体控制的自由
  contraption 实体。对于轴承/活塞/龙门
  contraption，要么让 Create 驱动它们，要么定义一个显式的“已锚定”
  模式，先解除控制器。
- **不强制旋转。** `applyYaw` 是可选项，因为 Create 的渲染
  使用其内部的 yaw/pitch/angle 状态。写入 `Entity#setYRot` 可能使
  contraption 相对于其存储的旋转发生侧向渲染。
- **不对结构施加力。** 与实体碰撞处理一样，
  桥接是单向的：它只读取 `pose()`/`velocityAt()` 并移动实体。
- **所有坐标都是世界坐标。** Crythst 结构是 `ServerLevel` 中真实的
  物理体，而非独立的地块/子级坐标
  空间。不存在需要协调的 `2e7` 地块偏移。

## Sable 不得不适配的内容，以及此处适用的部分

Sable 的 Create mixin 位于
`dev.ryanhcode.sable.mixin.compatibility.create`，是针对地块坐标的**渲染/UI/触及距离**
修复（记录于
`~/IdeaProjects/sable-port/docs/port-notes.md` 的“Create 兼容”一节）：

- `AABBOutlineMixin`、`BlockClusterOutlineMixin`、`ItemOutlineMixin`、
  `LineOutlineMixin`、`ValueBoxMixin` —— 轮廓使用
  `pos - camera` 绘制，其中 `pos` 是地块坐标（约 2e7）。
- `GhostBlockRendererMixin`、`TransparentGhostBlockRendererMixin` —— 在地块空间中绘制的放置
  预览。
- `ChainConveyorRendererMixin` —— 使用世界相机和地块空间中的链中点来判定远/近 LOD。
- `AllHandleMixin` —— 服务端触及距离检查，将地块方块位置与
  玩家的世界位置比较，从而拒绝每一次 Create 方块实体配置。
- `SuperGlueSelectionHandlerMixin` —— 选择/轮廓处理。
- `LinkBlockEntityRendererMixin`、`RedstoneLinkNetworkHandlerMixin` —— 地块空间的
  链接与渲染。

这些**不在 Crythst v1 的范围内**。Crythst 结构并非独立的
地块维度；其方块和实体位于正常世界坐标，因此
相机减法、触及距离检查和幽灵预览已经使用同一坐标
空间。概念上相关的是：

- contraption/tick 状态必须保持服务端权威，而渲染在
  客户端进行；
- Create 将旋转保存在自己的字段中，因此只有公共位置路径
  可以安全驱动；
- 方块 actor、已挂载存储和交互由 Create 自身的
  实体 tick 与方块实体驱动，而非物理结构。

## 仍未完成的部分（有意推迟）

- **Contraption 方块 actor 与移动行为**：发射器、钻头、
  收割机、压路机、犁、座位、控制等仍在 Create 的
  `tickActors()` 中针对 contraption 自身的变换运行。它们不会被重映射
  到物理结构上。
- **已挂载存储**：`MountedItemStorageWrapper`、燃料物品、已挂载
  物品栏、`tickStorage` 仍属于 Create 的实体 tick。
- **客户端渲染集成**：contraption 渲染、轮廓、
  超级胶选择、过滤器轮廓和幽灵预览均未改动。
  Sable 的地块空间 mixin 对世界空间结构并不需要，但日后可能希望有
  自定义的 contraption-结构渲染器。
- **Contraption 碰撞**：桥接不处理 contraption 与
  结构之间的碰撞，也不施加反作用冲量。那属于实体
  骑乘/碰撞管理器。
- **活动控制器交接**：轴承/活塞/龙门控制器不会被
  解除或重新挂接父级。对此类 contraption 进行锚定可能会与其方块
  实体冲突。
- **锚点的持久化/同步**：注册表是内存中的。若锚点
  必须经受重启或区块卸载，请在骑乘管理器中持久化
  `entityId + structureId + localTransform`。

## 注册

在通用初始化器中加入一行（该文件由另一项任务负责，因此
这里有意不编辑）：

```java
// io.mikaple.crythst.integration.fabric.CrythstFabric#onInitialize()
CreateCompat.register(); // no-op and returns false when Create is absent
```

`CreateCompat.register()`：

- 记录一次日志（存在时记录带检测到的基类的 `enabled`，不存在时记录 `debug`）；
- 仅在 Create 存在时调用 `CreateStructureBridge.registerTicker()`；
- 从不抛出异常，也从不加载 Create 类。

桥接还会在首次 `attach` 时惰性注册同一个 ticker，因此即使遗漏了
注册行，锚点也不会失效。

## 验证

```bash
# Builds with no Create on the compile classpath.
./gradlew compileJava compileTestJava --offline

# 13 pure tests (6 detection + 7 transform/fallback), no runClient.
./gradlew test --tests 'io.mikaple.crythst.integration.create.*' --offline
```

测试断言：

- `isLoaded()` 在无 Create 的测试类路径中为 `false`；
- 已知的 `com.zurrtum.create` / `com.simibubi.create` 名称可被识别，
  而无关联的名称则不能；
- 所有辅助方法对 `null` 都返回 empty/false，且 `register()` 是安全的空操作；
- 局部↔世界变换在带平移和旋转的情况下可往返；
- 实体 yaw 可转换为 JOML 旋转并可转回；
- 空注册表、`null` level 和 `null` 实体从不抛出异常。
