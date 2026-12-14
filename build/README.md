# build/ — 打包资源

## icon.ico / icon.png

应用安装包使用的经典图标栅格产物，源文件是 PNG 母版：`src/renderer/assets/app-icon/app-icon.png`。其他可选图标见下方「内置应用图标变体」。

| 文件 | 用途 |
|------|------|
| `icon.ico` | **Windows 原生图标（打包用）**，内置 16/24/32/48/64/128/256 七档尺寸。`electron-builder.yml` 的 `icon` 字段指向它。 |
| `icon.png` | 1024×1024 RGBA 母版，供重新生成 ICO 或非 Windows 平台使用。 |

**为什么必须有 ICO**：Windows 任务栏、Alt+Tab、资源管理器都是原生图层，取图时按场景向系统要
不同尺寸（16/32/48…）。只提供单尺寸 PNG 时，小尺寸档会被降采样得模糊，或直接判为不合格而
回退到宿主进程（开发态即 `electron.exe`）的默认图标 —— **表现为任务栏始终是 Electron 原子图标**。

## 内置应用图标变体

`src/renderer/assets/app-icon/` 存放五款 1024×1024 PNG 图标母版。设置 → 个性化提供经典粉、湛蓝气泡、薄荷花园、霓虹藤蔓和柠檬涂鸦五款图标。

- `build/app-icons/<id>.png`：各款 1024×1024 PNG，用于 Windows 系统通知图标。
- `build/app-icons/<id>.ico`：各款 16/24/32/48/64/128/256 多尺寸 Windows ICO，用于窗口、任务栏和托盘。
- `src/renderer/assets/app-icon/preview/<id>.png`：各款 128×128 缩略图，仅供设置页 52px 方块展示。**不要**在渲染层直接引用 1024 母版（五张共约 2MB）。
- 修改任一 PNG 母版后运行 `pnpm run gen:app-icon` 更新以上资源；发布打包会收录这些图标，并将 PNG / ICO 解包到真实文件路径供 Windows 系统调用。
- 用户偏好保存在本机 `settings.json`，不跟随账号同步。设置页切换后经 `APP_ICON_IPC.apply` 就地重设窗口 / 任务栏 / 托盘图标并刷新后续系统通知，**不需要重启**；安装版同时更新用户桌面、公共桌面、用户开始菜单与所有用户开始菜单中已有、可写且指向本次安装的 `PiDesk.lnk`，保留启动参数等属性。开发版不修改快捷方式。
- `PiDesk.exe` 自身的文件图标由 electron-builder 在构建期嵌入，等于经典款，不随设置变化。

## installerSidebar.bmp / installerHeader.bmp / uninstallerSidebar.bmp

MUI2 的兼容资源，由 `scripts/generate-installer-art.ps1` 生成。
当前安装器使用 560×400 逻辑像素的极简向导：欢迎页不挂侧栏，原生 helper 隐藏完成页的
MUI 侧栏图控件；保留 `nsis.installerSidebar` / `nsis.uninstallerSidebar` 作为 MUI 生命周期
要求的位图输入。`installerHeader.bmp` 保留为源资产，当前配置不再加载它。

| 文件 | 逻辑尺寸 | 输出尺寸 | 当前用途 |
|------|---------|---------|---------|
| `installerSidebar.bmp` | 164×314 | **492×942（3×）** | 安装完成页兼容输入，图控件隐藏 |
| `installerHeader.bmp` | 150×57 | **450×171（3×）** | 保留资源，当前不显示 |
| `uninstallerSidebar.bmp` | 164×314 | **492×942（3×）** | 卸载完成页兼容输入，图控件隐藏 |

位图为 24 位 RGB，不包含透明通道，不含产品文案或版本。
入口声明 `ManifestDPIAware true`，文字由原生控件按系统 DPI 绘制。

## installer.nsh

`nsis.include` 的入口，分别参与安装与卸载的两阶段编译。页面模块按职责拆分：

- `installer/strings.nsh`：en-US / zh-CN 文案；新增文字必须同时补齐两种语言。
- `installer/theme.nsh`：MUI 浅色配方与 nsDialogs 变量。
- `installer/pages.nsh`：全幅欢迎页、完成页启动回调与卸载范围定位。
- `installer/wizard.cpp`：八个页面的精确布局、统一底栏、双语标题、日志切换和真实百分比。
- `installer/controls.cpp` / `ui.h`：保留原生 Windows 控件行为的配色绘制与 DPI 换算。

欢迎页使用 `nsDialogs::Create 1044`，通过 MUI 的全幅页面生命周期隐藏、恢复外框。
完成页沿用 MUI2 的 nsDialogs 页面，保留启动复选框与离开回调。
安装与卸载完成页均显式关闭 MUI 的重启支持，不展示重启选项，也不在结束时调用系统重启。
字体在向导退出或 DPI 变化时释放，页面与控件 subclass 随窗口销毁释放，位图仍由 MUI 回收。

目录选择与安装范围继续使用 builder 原生页面，不重写权限处理、路径校验、提权或安装段。
范围选项在原生 radio 的整个区域内绘制选中底色、边框与双行说明，保留键盘分组、焦点与提权盾牌；
卸载出现双范围选择时使用独立的移除说明。目录说明、输入框及空间信息沿用同一正文边距。
完成页保留说明文字，标题、说明与启动复选框按实际文字高度布局。
进度条及百分比读取原生 progress 控件的 range / position；进度页以本地化说明、强调色大号百分比与
进度条建立层级，当前文件操作放在进度条下方，长文本仅视觉省略，保留完整原生文字。
底部详情按钮可反复展开、收起浅灰圆角区域内的原生日志；列宽按实际条目内容调整，新增日志只测量
该条目，DPI 重排时重建宽度缓存，短日志不预留横向滚动，长路径仍可横向查看。
app-builder-lib 默认在非静默安装段执行 `SetDetailsPrint none`，会让详情控件始终没有条目；
`patches/app-builder-lib@26.15.3.patch` 将其改为 `both`，同时保留当前文件状态与详情列表。升级
app-builder-lib 时必须复核此行为并更新补丁，使用无副作用预览 EXE 验证详情中确实有安装日志。
MUI 通过 `IfAbort` 设置本地化失败标题后，helper 才显示中断状态、自动展开日志，并将原生退出按钮
呈现为右侧「关闭」主操作，百分比与进度条同步使用错误色；不根据按钮启用状态或百分比推测安装结果。
安装失败时仍展示 NSIS 启用的退出操作。卸载在 `customUnInit` 中按 builder 保留于 `$OUTDIR` 的
原始卸载目录定位范围，避免双范围并存时被已改写的 `$INSTDIR` 误导；显式 `/allusers` / `/currentuser`
参数优先，`/S` 使用同一定位逻辑。提权仍由 builder 处理，不再询问用户选择另一份安装。
完成页通过 `ExecShellAsUser` 启动应用，避免从提权窗口
直接拉起管理员权限的应用；升级时保留 `--updated` 参数。
新增欢迎页在 `--updated` 与提权内层实例中跳过，静默安装不创建页面。

MUI 的编译期配置必须在页面宏展开前定义，不能放进此时已晚于页面声明的 `customHeader`。
`customHeader` 仅设置日志可见性并生成已声明 MUI 变量的 GUI 回调。
嵌套 include 显式使用 UTF-8；`installerLanguages` 仍须保持 en-US / zh-CN。

窗口标题栏由 `installer/titlebar.cpp` / `titlebar.def` 实现。`pnpm run build:installer-helper`
使用 Visual Studio C++ x86 工具链编译静态 CRT 的 DLL，并校验 PE 架构和公开导出；
本机需安装 Visual Studio 或 Build Tools 的 C++ 桌面开发组件（含 Windows SDK）。
编译参数直接传递给原生工具，支持含中文和空格的仓库路径。
`pnpm dist` 在应用构建前自动执行。生成物只放在被忽略的 `installer/.generated/`，
通过 NSIS 的 `$PLUGINSDIR` 加载，不进入应用依赖或 `app.asar`。

安装与卸载各在 MUI GUIINIT 中调用 `PiDeskTitleBarAttach` 与 `PiDeskWizardAttach`；`/S` 不创建 GUI。
换页时通过当前 GUI 线程的 `WH_CALLWNDPROCRET` 钩子，在直接子对话框显示后识别 MUI 控件。
升级跳过前置页面时，进度页可能在外窗显示前已带有 `WS_VISIBLE`，不会单独发出显示通知。
外窗首次显示时补查尚未挂载的页面，复用同一套布局和绘制。正文与底栏的交界按客户区实际像素计算，避免缩放取整造成重叠。
`wizard.cpp` 的 `Text` 顺序与 GUIInit
中换行分隔的本地化文案一一对应，新增文案时须同时修改，数量不符会拒绝挂载。
`System::Call` 的整段表达式用单引号界定，DLL 模块名不能再包双引号，否则插件会返回 `error`。
helper 同时接管 `WM_NCCALCSIZE`、`WM_NCPAINT` 并关闭该窗口的 DWM / 主题非客户区绘制，
原生向导按当前 DPI 收紧至 560×400 逻辑像素，并使用 36 像素标题栏、64 像素底栏及 32 像素正文边距。
按钮保留原始 Windows 控件类、焦点、快捷键、选中状态和提权消息，仅替换绘制；标题文字来自语言表。
拖动和系统菜单沿用 Windows 行为，按钮通过 `WM_SYSCOMMAND` 交给 NSIS 处理，保留取消确认
及安装过程中禁止关闭的状态。固定尺寸向导的最大化按钮保持禁用；helper 支持宿主允许时的最大化/还原。
DLL 在进程内固定驻留至退出，窗口销毁时移除 subclass 并释放状态。

验收时运行 `pnpm dist`，检查安装 EXE、blockmap、`latest.yml` 与 SHA-256 校验和均存在。
交互检查欢迎页前进 / 后退 / 取消、安装范围、目录选择、进度日志、完成页取消启动与卸载。
使用无安装副作用的预览程序设置重启标志，确认仍显示普通完成页并可直接结束。
中英文、100% / 150% / 200% 缩放、普通用户 / 所有用户，以及 `--updated` / `/S` / `--force-run`
属于安装器兼容性验收范围；不要在开发中的正式安装目录上执行安装或卸载测试。

`pnpm check:installer-scope` 编译并执行 `installer/scope.test.nsi`，回归双范围安装的卸载目标选择、
显式范围参数优先级及未知目录回退。夹具只替换范围设置中的注册表和提权操作，直接调用正式的
`customUnInit` 宏，不安装或删除应用；EXE 与报告都在被忽略的 `.generated/` 下。
命令自动查找 electron-builder 的 NSIS 缓存；也可为脚本传入 `-MakeNsis` 指定编译器路径。
Release CI 在打包后执行同一回归检查。

本地运行 `pnpm check:installer-scope -IncludeProgress` 还会重新编译助手并运行 `installer/progress.test.nsi`。
预览跳过欢迎页，直接显示进度页，检查页面边界、默认控件隐藏、百分比、长状态行省略与详情开合。
预览只输出模拟日志，检查完成后自动关闭。

## 重新生成

```bash
pnpm run gen:app-icon
pnpm run gen:installer-art
```

- `scripts/generate-app-icon.mjs` 使用 Electron `nativeImage` 缩放各款 PNG 母版，并生成 `build/app-icons/` 下的 1024×1024 PNG 与多尺寸 ICO。
- `scripts/generate-installer-art.ps1` 用 GDI+（零新增依赖）按脚本内登记的色板
  重画三张无文字 BMP；改美术先改脚本常量再运行。

两个脚本都**仅在更换图标 / 调整安装器美术时手动运行**，日常构建不依赖它们。

## 注意

- Windows 有图标缓存（`%LOCALAPPDATA%\Microsoft\Windows\Explorer\iconcache_*.db`）。
  换图标后若任务栏仍是旧图，先彻底退出应用；仍不对则重启资源管理器（任务管理器里重启
  「Windows 资源管理器」）以刷新缓存。
- 这两个文件是**打包必需的源资产**，不在 `.gitignore` 里，需随仓库提交。
