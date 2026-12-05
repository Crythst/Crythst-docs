export const categories = [
  { dir: '00-import', en: 'Import & Setup', zh: '导入与运行', files: [
    { file: '01-importing-the-library.md', en: 'Getting Started', zh: '从导入开始' },
    { file: 'platforms.md', en: 'Platforms & Native Libraries', zh: '平台与原生库' },
  ] },
  { dir: '01-basics', en: 'Basics', zh: '基础', files: [
    { file: 'block-mass.md', en: 'Block Mass & Physics Profiles', zh: '方块质量与物理属性' },
    { file: 'physics-timing.md', en: 'Physics Timing & Interpolation', zh: '物理计时与插值' },
    { file: 'structure-persistence.md', en: 'Structure Persistence', zh: '结构持久化' },
  ] },
  { dir: '02-structures', en: 'Structures', zh: '结构', files: [
    { file: 'real-structure-rendering.md', en: 'Real Structure Rendering', zh: '逐方块真实渲染' },
    { file: 'batched-structure-rendering.md', en: 'Batched Structure Rendering', zh: '批量结构渲染' },
    { file: 'structure-block-entities.md', en: 'Structure Block Entities', zh: '方块实体逻辑' },
    { file: 'structure-block-entity-rendering.md', en: 'Structure Block-Entity Rendering', zh: '方块实体渲染' },
  ] },
  { dir: '03-physics', en: 'Physics', zh: '物理', files: [
    { file: 'terrain-collision.md', en: 'Terrain Collision', zh: '地形碰撞' },
    { file: 'buoyancy.md', en: 'Buoyancy', zh: '浮力' },
    { file: 'player-obb-collision.md', en: 'Player OBB Collision', zh: '玩家 OBB 碰撞' },
    { file: 'player-gravity-camera.md', en: 'Player Gravity & Camera', zh: '玩家重力与相机' },
    { file: 'entity-physics-collision.md', en: 'Entity Collision', zh: '实体碰撞' },
    { file: 'entity-structure-riding.md', en: 'Entity Riding', zh: '实体搭乘' },
  ] },
  { dir: '04-world-logic', en: 'World Logic', zh: '世界逻辑', files: [
    { file: 'structure-world-logic.md', en: 'World Logic Overview', zh: '世界逻辑总览' },
    { file: 'void-level-ticking.md', en: 'Void-Level Ticking', zh: '辅助 void level tick' },
    { file: 'structure-boundary-logic.md', en: 'Boundary Logic', zh: '边界逻辑' },
    { file: 'structure-splitting.md', en: 'Structure Splitting', zh: '结构分裂' },
    { file: 'structure-entity-projection.md', en: 'Entity Projection', zh: '实体投影' },
    { file: 'structure-pathfinding.md', en: 'Pathfinding', zh: '寻路' },
    { file: 'structure-explosions-events.md', en: 'Explosions & Events', zh: '爆炸与事件' },
    { file: 'world-logic-parity.md', en: 'World-Logic Parity', zh: '世界逻辑兼容矩阵' },
  ] },
  { dir: '05-interaction', en: 'Interaction', zh: '交互', files: [
    { file: 'selection-targeting.md', en: 'Selection & Targeting', zh: '选择与瞄准' },
    { file: 'structure-outline.md', en: 'Structure Outline', zh: '结构轮廓' },
    { file: 'player-structure-interaction.md', en: 'Player Interaction', zh: '玩家交互' },
  ] },
  { dir: '06-multiplayer-data', en: 'Multiplayer & Data', zh: '多人同步与数据', files: [
    { file: 'multiplayer-sync.md', en: 'Multiplayer Structure Sync', zh: '结构同步' },
    { file: 'multiplayer-block-entities.md', en: 'Block-Entity Sync', zh: '方块实体同步' },
    { file: 'structure-schematic-and-debug.md', en: 'Schematic & Debug', zh: '结构蓝图与调试' },
  ] },
  { dir: '07-rendering-textures', en: 'Rendering & Textures', zh: '渲染与纹理', files: [
    { file: 'block-special-rendering.md', en: 'Block Special Rendering', zh: '方块特殊渲染' },
    { file: 'item-special-rendering.md', en: 'Item Special Rendering', zh: '物品特殊渲染' },
    { file: 'grayscale-colorization.md', en: 'Grayscale Colorization', zh: '灰度着色' },
    { file: 'grayscale-formulas.md', en: 'Grayscale Formulas', zh: '灰度公式' },
    { file: 'grayscale-assets.md', en: 'Grayscale Assets', zh: '灰度素材' },
    { file: 'runtime-entity-textures.md', en: 'Runtime Entity Textures', zh: '运行时实体纹理' },
    { file: 'debug-rendering.md', en: 'Debug Rendering', zh: '调试渲染' },
  ] },
  { dir: '08-portals', en: 'Portals', zh: '传送门', files: [
    { file: 'immersive-portal.md', en: 'Immersive Portals', zh: '沉浸式传送门' },
    { file: 'portal-rendering.md', en: 'Portal Rendering', zh: '传送门渲染' },
    { file: 'seamless-portal-replication.md', en: 'Seamless Replication Roadmap', zh: '无缝复刻路线' },
  ] },
  { dir: '09-advanced', en: 'Advanced & Reference', zh: '进阶与参考', files: [
    { file: 'architecture.md', en: 'Architecture', zh: '架构说明' },
    { file: 'api.md', en: 'Public API', zh: '公开 API' },
    { file: 'api-cookbook.md', en: 'API Cookbook', zh: 'API 配方' },
    { file: 'json-config.md', en: 'JSON Config API', zh: 'JSON 配置 API' },
    { file: 'structure-level-view-design.md', en: 'StructureLevelView Design', zh: 'StructureLevelView 设计' },
    { file: 'create-compatibility.md', en: 'Create Compatibility', zh: 'Create 兼容' },
  ] },
  { dir: '11-modules', en: 'Modules & Runtime', zh: '模块与运行时', files: [
    { file: 'optional-modules.md', en: 'Optional Modules', zh: '可选模块' },
    { file: 'world-runtime.md', en: 'World Runtime', zh: '世界运行时' },
    { file: 'blueprints.md', en: 'Blueprints & Schematics', zh: '蓝图与投影' },
    { file: 'permissions.md', en: 'Permissions', zh: '权限' },
    { file: 'player-events.md', en: 'Player Events', zh: '玩家事件' },
    { file: 'worldgen.md', en: 'World Generation', zh: '世界生成' },
  ] },
  { dir: '10-license', en: 'License & Audit', zh: '许可证与审计', files: [
    { file: 'license-audit-2026-11-22.md', en: 'Source Audit', zh: '来源审计' },
  ] },
]

export function docKey(category, file) {
  return `${category.dir}-${file.file.replace(/\.md$/, '')}`
}
