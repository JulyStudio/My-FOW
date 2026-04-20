# MY FOW

MY FOW 是一个面向《世界迷雾》的本地地图工具。它把 Fog of World 存档叠加到高德地图上，用于补盲路线分析、迷雾可视化和像素级编辑。

仍然属于早期尝鲜版本。欢迎试用、提 issue、提 PR，也欢迎基于它继续做更正式的产品化迭代。

该项目包含存档编辑功能，可能存在不可预知的BUG，请务必做好备份，

## 文档导航

- `README.md`
  面向第一次使用者，重点看启动方式、高德 Key 配置、功能范围和开源边界。
- `CONTRIBUTING.md`
  面向贡献者，重点看本地目录建议、提交前检查和协作约定。
- `docs/README.md`
  面向第一次接触代码库的开发者，快速定位应该先看哪份说明。
- `docs/OPEN_SOURCE_CHECKLIST.md`
  面向开源前或交接前的人工验收。
- `docs/RENDER_STABILITY.md`
  面向渲染与缩放问题排查。
- `docs/STARTUP_AND_SESSION.md`
  面向启动链、端口复用和会话恢复问题排查。

## 项目定位

- 本项目默认在本地运行，不依赖自建后端。
- Fog of World 存档处理发生在浏览器本地，不会主动上传到项目服务器。
- 地图、搜索、路线规划和导航导出能力依赖高德开放平台。
- 公开仓库默认不内置高德 Key；使用者需要自行申请并填写自己的 Key。

## 当前能力

- 导入 Fog of World `zip` 存档或 Sync 碎片
- 在高德底图上显示未探索迷雾或已探索轨迹
- 支持 `GCJ-02` / `WGS84` 两种显示模式
- 驾车 / 步行 / 公交路线规划
- 候选路线重合度、待探索距离、未探索路段分析
- 迷雾编辑：
  - 笔刷
  - 橡皮擦
  - 连线
  - 撤销 / 重做
- 将候选路线写入当前迷雾会话
- 导出仅包含修改内容的迷雾碎片
- 导出 KML
- 导出手机扫码导航二维码

## 开始使用

### 1. 启动本地服务

建议环境：

- `Node.js 18` 或更高版本
- 现代桌面浏览器

Windows:

推荐直接双击：

```powershell
.\FOW Map.bat
```

也可以手动启动：

```powershell
node server.js
```

macOS:

当前没有单独提供双击启动脚本，请在终端里手动启动：

```bash
node server.js
```

两种系统启动后都在浏览器打开：

```text
http://127.0.0.1:8787
```

说明：

- Windows 的 `FOW Map.bat` 会继续串起仓库里的 PowerShell / VBS 启动链
- macOS 不能直接使用 `.bat`、`.ps1`、`.vbs` 这类 Windows 专用脚本，但应用本体可以正常运行

不要直接用 `file://` 打开 [index.html](/C:/Users/50342/Downloads/FOW%20Map/index.html)。高德地图资源、搜索和路线请求都需要 HTTP 环境。

### 2. 配置高德 API Key

第一次打开后，请在控制台 `迷雾 > 高德 API` 中填写：

- `JS API Key`
- `Web Service Key`

保存后刷新页面，地图加载、地点搜索和路线规划会使用新配置。

高德 API Key 请自行前往【高的开发者平台】申请，建议认证个人开发者，用量更高，且仍然保持免费。

边界说明：

- 公开仓库默认不内置任何可生产使用的高德 Key
- Key 仅保存在当前浏览器，不会自动写回仓库
- 如果你准备公开分享这个项目，不要把自己的 Key 提交进 Git

### 3. 导入 Fog of World 存档

- 支持单个 `zip`
- 也支持多个 Sync 碎片文件

导入后可切换迷雾显示方式、定位到迷雾范围，并开始路线规划或像素编辑。

## 使用建议

如果你是第一次从 GitHub 拉这个仓库，建议按下面顺序上手：

1. 先申请并配置你自己的高德 Key
2. 启动本地 HTTP 服务
3. 先导入一个测试存档验证迷雾渲染
4. 再测试地点搜索、路线规划、写入和导出链路

如果你准备二次分发这个项目，请注意：

- 不要把你自己的高德 Key 提交进仓库
- 不要把真实的 Fog of World 私人存档上传到公共仓库
- 不要默认假设手机高德可以严格复现 PC 端选中的精确路线

## 本地工作区约定

为了让公开仓库保持干净，同时又方便你在本地调试，建议把个人数据按下面方式放置：

- `imports/`：本地导入用的 Fog of World 测试存档或 Sync 碎片
- `exports/`：本地导出的修改碎片、KML 或其他中间结果
- `private/`：任何不希望进入 Git 仓库的私人数据
- `scratch/`：临时实验脚本、调试文件、一次性草稿
- `local/`：仅供你自己机器使用的本地配置

这些目录已经被写入 [.gitignore](/C:/Users/50342/Downloads/FOW%20Map/.gitignore)，适合放本地私有内容。

## 不要提交的内容

下面这些内容建议始终只留在本地，不要提交到公开仓库：

- 你自己的高德 Key、`.env`、`*.local` 或任何密钥配置
- 真实的 Fog of World 存档、Sync 碎片、导出包
- 本地测试生成的 `zip`、日志、缓存和临时脚本
- 带有个人路径、隐私轨迹、私人地点信息的截图或样例数据

如果你需要分享复现材料，优先使用脱敏后的最小测试样本。

## 已知限制

- 手机高德公开 URI 只能表达“起终点 + 策略 + 极少量控制点”，不能严格复现 PC 端选中的精确路线
- 当前路线重合分析是采样估算，不是逐像素严格求交
- 项目仍以纯前端单页结构为主，但已开始把超大单文件拆出为独立模块，便于外部开发者协作
- 开源版默认不附带任何可直接生产使用的高德 Key

## 仓库结构

- [index.html](/C:/Users/50342/Downloads/FOW%20Map/index.html)：页面结构
- [styles.css](/C:/Users/50342/Downloads/FOW%20Map/styles.css)：界面样式
- `src/app.js`：应用装配层与其余核心流程
- `src/fog-overlay.js`：Fog overlay 渲染、缓存、预热与路线高亮叠加
- `src/amap-config.js`：高德 Key 配置、校验与脚本加载
- `src/route-planner.js`：路线规划、重合分析、POI 搜索与候选路线整理
- `src/route-export.js`：路线导出、手机扫码导航与 KML 导出
- `src/fog-editor.js`：迷雾编辑器交互、撤销重做与工具绑定
- `src/fog-storage.js`：迷雾存档导入、IndexedDB 缓存与会话恢复
- `src/fow.js`：Fog of World 存档解析与写回
- `src/render-planning.js`：渲染分段与预热规划
- `src/edit-export-safety.js`：编辑与导出安全辅助逻辑
- `src/ui-shell.js`：控制台与结果面板的统一壳层状态管理
- `server.js`：本地静态文件服务
- `tests/`：当前 Node 侧回归测试

## 测试

本项目当前使用最小 Node 侧检查与回归测试：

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

## 协作

欢迎提交 issue 和 PR。提交前建议先阅读：

- [CONTRIBUTING.md](/C:/Users/50342/Downloads/FOW%20Map/CONTRIBUTING.md)
- [docs/README.md](/C:/Users/50342/Downloads/FOW%20Map/docs/README.md)
- [docs/RENDER_STABILITY.md](/C:/Users/50342/Downloads/FOW%20Map/docs/RENDER_STABILITY.md)
- [docs/STARTUP_AND_SESSION.md](/C:/Users/50342/Downloads/FOW%20Map/docs/STARTUP_AND_SESSION.md)

## 合规与边界

- 本项目不是 Fog of World 官方工具。
- 本项目不是高德官方工具。
- 使用高德相关能力时，请以高德官方文档、配额、服务条款和合规要求为准。

## License

本仓库当前按 MIT License 开源，详见 [LICENSE](/C:/Users/50342/Downloads/FOW%20Map/LICENSE)。
