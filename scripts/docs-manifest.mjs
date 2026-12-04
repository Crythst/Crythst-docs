export const categories = [
  { dir: '00-import', title: '导入与运行', files: [
    { file: '01-importing-the-library.md', label: '从导入开始' },
    { file: 'platforms.md', label: '平台与原生库' },
  ] },
  { dir: '01-basics', title: '基础', files: [
    { file: 'block-mass.md', label: '方块质量与物理属性' },
    { file: 'physics-timing.md', label: '物理计时与插值' },
    { file: 'structure-persistence.md', label: '结构持久化' },
  ] },
  { dir: '02-structures', title: '结构', files: [
    { file: 'real-structure-rendering.md', label: '逐方块真实渲染' },
    { file: 'batched-structure-rendering.md', label: '批量结构渲染' },
    { file: 'structure-block-entities.md', label: '方块实体逻辑' },
    { file: 'structure-block-entity-rendering.md', label: '方块实体渲染' },
  ] },
  { dir: '03-physics', title: '物理', files: [
    { file: 'terrain-collision.md', label: '地形碰撞' },
    { file: 'buoyancy.md', label: '浮力' },
    { file: 'player-obb-collision.md', label: '玩家 OBB 碰撞' },
    { file: 'player-gravity-camera.md', label: '玩家重力与相机' },
    { file: 'entity-physics-collision.md', label: '实体碰撞' },
    { file: 'entity-structure-riding.md', label: '实体搭乘' },
  ] },
  { dir: '04-world-logic', title: '世界逻辑', files: [
    { file: 'structure-world-logic.md', label: '世界逻辑总览' },
    { file: 'void-level-ticking.md', label: 'Void Level tick' },
    { file: 'structure-boundary-logic.md', label: '边界逻辑' },
    { file: 'structure-splitting.md', label: '结构分裂' },
    { file: 'structure-entity-projection.md', label: '实体投影' },
    { file: 'structure-pathfinding.md', label: '寻路' },
    { file: 'structure-explosions-events.md', label: '爆炸与事件' },
    { file: 'world-logic-parity.md', label: '世界逻辑兼容矩阵' },
  ] },
  { dir: '05-interaction', title: '交互', files: [
    { file: 'selection-targeting.md', label: '选择与瞄准' },
    { file: 'structure-outline.md', label: '结构轮廓' },
    { file: 'player-structure-interaction.md', label: '玩家交互' },
  ] },
  { dir: '06-multiplayer-data', title: '多人同步与数据', files: [
    { file: 'multiplayer-sync.md', label: '结构同步' },
    { file: 'multiplayer-block-entities.md', label: '方块实体同步' },
    { file: 'structure-schematic-and-debug.md', label: 'Schematic 与调试' },
  ] },
  { dir: '07-rendering-textures', title: '渲染与纹理', files: [
    { file: 'block-special-rendering.md', label: '方块特殊渲染' },
    { file: 'item-special-rendering.md', label: '物品特殊渲染' },
    { file: 'grayscale-colorization.md', label: '灰度着色' },
    { file: 'grayscale-formulas.md', label: '灰度公式' },
    { file: 'grayscale-assets.md', label: '灰度素材' },
    { file: 'runtime-entity-textures.md', label: '运行时实体纹理' },
    { file: 'debug-rendering.md', label: '调试渲染' },
  ] },
  { dir: '08-portals', title: '传送门', files: [
    { file: 'immersive-portal.md', label: '沉浸式传送门' },
    { file: 'portal-rendering.md', label: '传送门渲染' },
    { file: 'seamless-portal-replication.md', label: '无缝复刻路线' },
  ] },
  { dir: '09-advanced', title: '进阶与参考', files: [
    { file: 'architecture.md', label: '架构说明' },
    { file: 'api.md', label: '公开 API' },
    { file: 'api-cookbook.md', label: 'API 配方' },
    { file: 'structure-level-view-design.md', label: 'StructureLevelView' },
    { file: 'create-compatibility.md', label: 'Create 兼容' },
  ] },
  { dir: '10-license', title: '许可证与审计', files: [
    { file: 'license-audit-2026-11-22.md', label: '来源审计' },
  ] },
]

export function docKey(category, file) {
  return `${category.dir}-${file.file.replace(/\.md$/, '')}`
}
