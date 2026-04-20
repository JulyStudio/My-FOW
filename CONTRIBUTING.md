# Contributing

感谢你愿意参与 FOW Map。

## 开始前请先注意

- 不要提交你自己的高德 Key
- 不要提交真实的 Fog of World 私人存档或碎片
- 不要把测试过程中生成的临时压缩包、日志或本地缓存提交进仓库

## 建议先读

- `README.md`：先了解启动、Key 配置和开源边界
- `docs/README.md`：快速找到对应的专题说明
- `docs/RENDER_STABILITY.md`：涉及渲染、缩放、闪烁、卡顿时优先看
- `docs/STARTUP_AND_SESSION.md`：涉及启动器、端口、服务复用、会话恢复时优先看

## 本地目录建议

建议把本地私有文件按下面方式放置：

- `imports/`：本地测试存档
- `exports/`：导出结果
- `private/`：私人数据
- `scratch/`：一次性调试文件
- `local/`：仅本机使用的配置

这些目录已在 `.gitignore` 中忽略，适合放不会开源的内容。

## 本地启动

Windows:

```powershell
.\FOW Map.bat
```

或者：

```powershell
node server.js
```

macOS:

```bash
node server.js
```

浏览器访问：

```text
http://127.0.0.1:8787
```

## 提交前建议执行

```powershell
node --check src/app.js
node --check src/fog-overlay.js
node --check src/amap-config.js
node --check src/route-planner.js
node --check src/route-export.js
node --check src/fog-editor.js
node --check src/fow.js
node tests\render-planning.test.js
node tests\server-health.test.js
node tests\fog-edit.test.js
node tests\fog-storage-granularity.test.js
node tests\fog-export.test.js
node tests\route-export.test.js
node tests\edit-export-safety.test.js
```

## 提交内容建议

- Bug 修复请尽量附带复现步骤
- 渲染相关修改请说明缩放区间、交互方式和回归结果
- 导入 / 编辑 / 导出链路修改请说明是否影响旧存档兼容
- UI 改动请附截图或录屏

## 代码协作建议

- 当前主入口与装配逻辑在 `src/app.js`，请尽量小步提交
- 不要顺手重构与当前问题无关的大块逻辑
- 如果改动了导出、写回、缩放渲染或路线分析，请补回归说明

## Issue 与 PR

- 修 bug：请说明现象、复现步骤、期望结果、实际结果
- 提功能：请说明场景，而不只是“想加一个按钮”
- 提 PR：请写清楚改了什么、为什么改、怎么验证
- 如果 PR 里包含样例数据，请确认它已经脱敏，且不会暴露真实轨迹或私人地点
