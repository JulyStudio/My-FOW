# 文档导航

如果你是第一次接触这个仓库，建议按下面顺序阅读：

1. `README.md`
   先了解项目定位、启动方式、高德 Key 配置方式和开源边界。
2. `CONTRIBUTING.md`
   再看协作约定、提交前检查和本地目录建议。
3. `docs/OPEN_SOURCE_CHECKLIST.md`
   如果你准备公开发布、交接给别人或做开源前验收，先跑这份人工清单。

下面几份说明更偏开发与维护：

- `docs/RENDER_STABILITY.md`
  关注缩放分段、block 渲染、prewarm 和渲染回归方法。
- `docs/STARTUP_AND_SESSION.md`
  关注 `FOW Map.bat`、启动脚本、本地服务健康检查和会话恢复链路。

推荐使用场景：

- 只想跑起来试用
  先看 `README.md` 的“开始使用”。
- 准备提 PR
  先看 `CONTRIBUTING.md`，再按改动范围补看对应专题文档。
- 准备排查渲染卡顿或缩放闪烁
  直接看 `docs/RENDER_STABILITY.md`。
- 准备排查启动慢、端口占用或恢复异常
  直接看 `docs/STARTUP_AND_SESSION.md`。
