# Render Stability Notes

这份说明用于收口 FOW Map 从原型走向正式版过程中的“渲染稳定性”问题。

当前目标不是继续增加渲染花样，而是把现有链路收成下面这几件事：

- 缩放过程稳定，不在边界区间突然卡一下
- 高缩放可编辑，不闪、不糊、不跳层
- prewarm 不打断当前交互
- 后续改动有一套固定的观察口径和回归流程

## 当前渲染链路

渲染策略定义分为两层：

- `src/render-planning.js`
  - 负责纯策略逻辑：缩放分段、render pass、block span 抗抖、prewarm 预算
- `src/app.js`
  - 负责把策略真正落到地图 overlay 上：tile mask、block mask、mip block、prewarm 调度、调试快照

关键策略点：

- 缩放分段由 `ZOOM_BLEND_STOPS` 控制
- 静止态允许进入 block 渲染
- 交互态缩放强制退回 tile-only 路径，避免在缩放过程中直接走最重的 block 渲染
- block 聚合使用 span 抗抖，避免在阈值附近 `1 / 2 / 4 / 8` 来回横跳
- prewarm 只在交互结束后启动，并且会在新一轮交互开始时中断

## 关键缩放区间

| 区间 | phaseLabel | 预期行为 | 主要风险 |
| --- | --- | --- | --- |
| `< 8.3` | `overview-only` | 只走 overview mask | 低倍缩放下大视区重绘 |
| `8.3 - 9.1` | `overview-medium-blend` | overview 和 medium 平滑混合 | 混合闪烁、alpha 抖动 |
| `9.1 - 10.6` | `medium-only` | 只走 medium tile mask | visible tile 数上升 |
| `10.6 - 10.75` | `medium-dense-blend` | medium 与 dense tile 混合 | 过渡期跳段和忽清忽糊 |
| `10.75 - 15.5` | `dense-tile` | 只走 dense tile mask | dense tile mask 压力 |
| `15.5 - 16.6` | `tile-block-blend` | dense tile 与 dense block 混合 | 最容易卡顿、错层、重复绘制 |
| `>= 16.6` | `dense-block` | 进入 block 渲染，必要时使用精确像素格 | block draw 数与 mip 生成成本 |

交互态缩放的退化路径：

- `<= 8.5` -> `interactive-overview-tile`
- `<= 10.75` -> `interactive-medium-tile`
- `> 10.75` -> `interactive-dense-tile`

这条交互态路径的核心目的，是让用户缩放时优先看到稳定画面，而不是马上切入最重的 block pass。

## 当前已做的收口

- block 聚合 span 已增加 hysteresis，避免阈值附近频繁切档
- block 聚合从“每个 tile 各自判断”改成“按当前视区统一判断”
- prewarm 会在交互开始时中断，不再和当前缩放/拖拽抢资源
- prewarm 预算按缩放区间和 block span 自适应
  - block 越细，预算越保守
  - tile / block / slice / startDelay 都已分开控制
- 浏览器侧已有 render debug 快照和 render history

## 调试入口

打开页面后，在控制台执行：

```js
__fowMapSetRenderDebug(true)
```

也可以直接带参数打开：

```text
http://127.0.0.1:8787/?fogDebug=1
```

可用的调试入口：

```js
window.__fowMapRenderStats
window.__fowMapRenderHistory
window.__fowMapRenderFocusRanges
window.__fowMapExplainRenderState()
```

说明：

- 这些调试入口主要用于本地排查渲染问题，不属于稳定对外 API。
- 如果只是普通使用者，不需要开启这些调试能力。

其中：

- `__fowMapRenderStats`
  - 当前 render / prewarm 快照
- `__fowMapRenderHistory`
  - 最近一段时间的 render 历史
- `__fowMapRenderFocusRanges`
  - 当前定义的风险缩放区间表
- `__fowMapExplainRenderState()`
  - 直接返回当前缩放下的 phase、focus range、pass、aggregation 和 prewarm 预算解释

## 重点观察字段

`window.__fowMapRenderStats.render`

- `phaseLabel`
  - 当前命中的渲染区间
- `focusRangeKey`
  - 当前所在风险区间标签
- `durationMs`
  - 当前帧渲染耗时
- `visibleTileCount`
  - 当前视区参与渲染的 tile 数量
- `tileDrawCount`
  - 当前帧 tile mask 绘制次数
- `blockDrawCount`
  - 当前帧 block 绘制次数
- `tileMaskHits / tileMaskMisses`
  - tile mask 缓存命中情况
- `mipBlockHits / mipBlockMisses`
  - mip block 缓存命中情况
- `blockAggregationSpan`
  - 当前 block 聚合粒度
- `blockLogicalPixelSize`
  - 当前 block 在屏幕上的逻辑像素尺度
- `passLabels`
  - 当前帧实际执行的 render pass 列表

`window.__fowMapRenderStats.prewarm`

- `focusRangeKey`
  - prewarm 启动时所在的缩放区间
- `passLabels`
  - prewarm 参考的 pass 列表
- `tileTasks`
  - tile mask 预热任务数
- `mipBlockTasks`
  - block / mip block 预热任务数
- `tileLimit`
  - 当前区间允许的 tile prewarm 上限
- `blockLimit`
  - 当前区间允许的 block prewarm 上限
- `sliceLimit`
  - 单次 idle slice 的任务配额
- `startDelayMs`
  - prewarm 延迟启动时间
- `blockAggregationSpan`
  - prewarm 依据的 block span
- `usePrecisePixelGrid`
  - 是否处于精确像素格路径
- `aborted`
  - 是否被新的交互中断

## 最小手工回归清单

每次改渲染逻辑后，至少做下面这些：

1. 全程缩放回归  
   从最大缩放拉到最小，再从最小拉回最大。  
   目标：没有明显的“某一段突然卡住”。

2. 过渡区来回拉扯  
   重点反复经过 `10.6 - 10.75` 和 `15.5 - 16.6`。  
   目标：
   - 不闪
   - 不忽清忽糊
   - 不出现 tile / block 错层

3. 静止后首帧检查  
   在高缩放区快速缩放后停下，观察静止后的首帧。  
   目标：静止后第一帧不因为 prewarm 或 block 进入而明显卡顿。

4. 拖拽与缩放混合检查  
   在 `dense-tile` 和 `tile-block-blend` 区间交替拖图、缩放。  
   目标：没有连续掉帧感，没有明显撕裂或残影。

5. 高缩放像素对齐检查  
   在最大细节层级下用 `1x1` 画笔画几个单像素点，再缩回去看显示，再导出重新导入。  
   目标：
   - 位置不偏
   - 导入导出后仍落在同一逻辑像素

6. 修改后的缓存失效检查  
   先在高缩放下编辑一块，再拖动和缩放。  
   目标：没有旧块残留、局部不刷新、整屏异常重算。

## 看问题时的判断顺序

如果仍然出现卡顿，优先按下面的信号判断：

1. `phaseLabel = tile-block-blend` 且 `blockDrawCount` 很高  
   说明问题更可能在 tile / block 混合区过重。

2. `mipBlockMisses` 在缩放过程中持续偏高  
   说明问题更可能在 block canvas 生成成本，而不是 drawImage 本身。

3. `prewarm.taskCount`、`blockLimit` 或 `sliceLimit` 在高缩放区过大  
   说明问题更可能是 prewarm 压到了 settle frame。

4. `blockAggregationSpan` 在阈值附近频繁跳  
   说明问题更可能是 span 抗抖还不够稳。

5. 交互态已经是 `interactive-*` tile-only，但静止后还是明显卡  
   说明问题在 zoomend / moveend 后第一帧进入更重渲染路径时爆掉。

## 如果下一轮还要继续收口

优先级建议如下：

1. 继续压低 `tile-block-blend` 区间的 block pass 压力
2. 继续收缩 `span = 1` 时的 prewarm 配额
3. 给 render 链路补更细的耗时拆分
   - 例如区分：选 pass、扫 tile、建 mask、drawImage、prewarm
4. 如果仍有高缩放静止后首帧卡顿，再考虑 block 渲染按帧预算化，而不是一次性吃完整个视区
