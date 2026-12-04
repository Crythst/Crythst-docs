# Crythst × Sable Provenance Audit (Simplified Version)

**Date:** 2026-11-22
**Nature:** Engineering provenance audit, not legal advice.
**Snapshot:** Crythst `44ddb9a` + working tree WIP, 370 main Java files / 56,305 lines; 104 test files / 14,963 lines; 596 tests / 102 test classes.
**Comparison:** Sable `9b1a3d1` (2.0.7, 769 Java, 5,854 Rust) and sable-port `113035f` (3.0.0, 574 Java, 5,854 Rust).

Full data is in `10-license/license-audit-data-2026-11-22.tsv`. For the upstream/midstream/downstream boundaries, see "Upstream/Midstream/Downstream Relationships" in the README and `NOTICE`.

## Conclusion

- **Code expression level: low risk.** No whole-file copying, no large contiguous copying, no comment or asset copying.
- **API/structure level: medium risk.** There are 11 public classes with the same names, similar package structure/terminology, and a small number of API aliases; `NOTICE` has explicitly disclosed these alignments.
- **License level: zero risk cannot be declared based on the audit alone.** Before release, a lawyer still needs to review PolyForm Shield's Notice/Noncompete and the copyrightability of the API structure.

## Inspection method

All 370 main Java files were included, with **no filtering by file size** (including records, payloads, Mixin accessors, config classes, and 13-line small classes).

1. Whole-file SHA-256 after stripping comments/imports/whitespace;
2. 5-gram token Jaccard;
3. Line-level diff, excluding noise lines containing only braces/semicolons;
4. Comment, string, and asset SHA-256 overlap;
5. Public class/method/field name intersection.

## Key evidence

| Check | Result |
|---|---:|
| Identical files after normalization (Sable / sable-port) | **0 / 0** |
| Highest 5-gram Jaccard (≥200 tokens) | **0.060 / 0.071** |
| Highest total nontrivial code line matches | **9 lines** |
| Longest contiguous nontrivial code match | **6 lines** |
| Highest nontrivial match in small files (≤120 code lines) | **3 lines** |
| Contiguous copied blocks ≥20 lines | **0** |
| Exact comment overlaps ≥35 chars | **0** |
| Asset SHA-256 exact overlap | **0 / 94** |
| Unique Sable string overlap | None found (overlaps are all generic words/Minecraft API descriptions) |
| Rust/native sharing | None; Crythst uses Bullet, Sable uses Rapier |

### Line-level match notes

Raw diff counts `}` and `);` as matches; for example, the "32-line match" between `StructureSavedData` and `SubLevelPhysicsSystem` is entirely closing braces, with 0 nontrivial matches.

After excluding noise, the highest pair is:

```text
Crythst api/assembly/StructureGather.java
vs Sable api/SubLevelAssemblyHelper.java
非平凡匹配：9 行（6 + 3）
最长连续：6 行
```

The 6 lines are a generic bounding-box min/max; the 3 lines are a generic neighborhood `for` loop; there is no substantive method-body copying.

Small files peak at 3 lines, all generic, for example:

- `this.minX/minY/minZ = ...`;
- `Minecraft.getInstance()` + null check;
- `RenderTypes.linesTranslucent...()` branch;
- `@Inject(method = "move(...)")` annotation line.

**No whole-file, short-method, or small-class copying was found at the small-file level.**

## API/class structure similarity

| Class | Identifier Jaccard | Notes |
|---|---:|---|
| `ForceGroup` | **0.561** | Field semantics aligned; has `name()` / `defaultDisplayed()` aliases |
| `RigidBodyHandle` | 0.331 | Same name, similar method names; different implementation |
| `QueuedForceGroup` | 0.247 | Same name; different implementation |
| `MassData` | 0.244 | Same name; class vs interface |
| `PhysicsPipeline` | 0.232 | Same name; wrapper class vs interface |
| `FreeConstraintConfiguration` | 0.194 | Same name |
| `DebugRendererMixin` | 0.194 | Same-named Mixin; different implementation |
| `RotaryConstraintConfiguration` | 0.185 | Same name |
| `FixedConstraintConfiguration` | 0.162 | Same name |
| `GenericConstraintConfiguration` | 0.123 | Same name; different semantics |
| `VoxelColliderData` | 0.098 | Same name; class vs interface |

The most obvious evidence is `ForceGroup`:

- Sable: `name / description / color / defaultDisplayed`
- Crythst: `label / description / color / debug`
- Crythst explicitly provides `name()` / `defaultDisplayed()` compatibility aliases, and states "matching Sable terminology" in comments.

This is not large-scale code copying, but it conflicts with the claim that "the public API surface is unrelated to Sable". The current `NOTICE` has been changed to disclose "a small amount of intentional API/class layout/terminology alignment, with independent implementation".

## Risk classification

| Scope | Risk | Assessment |
|---|---|---|
| Physics core, Bullet backend, Rust/native, portals, networking/storage, assets | Low | Different engines/data structures; no evidence of copying |
| Batched rendering, occlusion BFS, structure selection, empty ServerLevel | Low–medium | Ideas inspired by Sable, different expression |
| Public API class names/package structure/terminology | Medium | 11 same-named classes; API shapes such as `ForceGroup` are close |
| `NOTICE` wording | Corrected | API/class layout alignment disclosed; no longer claims the API surface is unrelated |

## Recommendations

### P0

1. Keep the current `NOTICE` wording: independent implementation, no source file copying, API/class layout/terminology alignment disclosed.
2. If the goal is strict MIT independence, rewrite/rename high-risk API classes:
   - `ForceGroup`, `QueuedForceGroup`, `MassData`, `RigidBodyHandle`, `PhysicsPipeline`, constraint configurations, `VoxelColliderData`;
   - Remove Sable terminology aliases such as `name()` / `defaultDisplayed()` / `getOrCreateForceGroup`.
3. Clean up exact matches that can easily be eliminated:
   - the 6-line min/max in `StructureGather.Bounds.of`;
   - the generic pattern in `StructureArgumentType.getExamples`.

### P1

- Add CI auditing: normalized file hashes, 5-gram thresholds, nontrivial contiguous matches, small-file matches, comment/asset hashes, same-name API reports.
- Preserve git history and design documents; new code follows a "spec → independent implementation → test" process.

### P2

- Before release, have a lawyer review PolyForm Shield's Required Notice / Noncompete, and the copyrightability of API structures.
- If Sable/sable-port code is introduced in the future, handle it under PolyForm Shield or rewrite it; it cannot be released under MIT alone.

## Related files

- `NOTICE`: upstream/midstream/downstream and alignment statement.
- `THIRD_PARTY_NOTICES.md`: third parties and reference projects.
- `10-license/license-audit-data-2026-11-22.tsv`: item-by-item data.
- README "Upstream/Midstream/Downstream Relationships".
