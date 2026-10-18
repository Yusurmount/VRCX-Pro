# VRCX-Pro 安装程序（create-setuply）

基于 [create-setuply](https://www.npmjs.com/package/create-setuply) 的 **Tauri 2 安装器宿主** + 主仓库 **Vue 组件库 UI**。安装步骤对齐原 NSIS 脚本逻辑（不再用 NSIS 引擎执行安装）。

## 结构

| 路径 | 作用 |
| --- | --- |
| `ui/` | 安装向导（`src/components/ui` + `globals.css`，Dialog 向导） |
| `src-tauri/` | setuply 模板宿主 + 扩展的 `lib.rs` 安装逻辑 |
| `build.cmd` / `build-installer.ps1` | 版本同步 → 构建 UI → 打 `payload.zip` → `tauri build` |
| `stage/payload.zip` 源 | `stage/payload/**`（勿提交） |

## 与原 NSIS 对应关系

| NSIS | setuply / `lib.rs` |
| --- | --- |
| `taskkill vrcx-pro.exe` | `kill_main_process` |
| 升级时 `uninstall.exe /S` | `upgrade_uninstall` |
| WebView2 检测/下载 | `ensure_webview2` |
| `vc_redist.x64` | `ensure_vc_redist` |
| `File` 拷贝 payload | 本地 `payload.zip` 解压（`bundle.resources`） |
| 卸载注册表 + `SHCTX` | `write_registry`（HKLM，安装器 requireAdministrator） |
| `vrcx://` | `write_vrcx_protocol` |
| 桌面 / 开始菜单快捷方式 | `create_shortcut`（可选开关） |
| `WriteUninstaller` | 生成 `uninstall.ps1`（Apps & features 可调用） |
| `/RUN` explorer 降权启动 | `run_after_install` → `explorer.exe` |

仍在线安装时也支持 setuply 原有的 `packageDownloadUrl`（zip）。

## 构建

```powershell
# 准备应用 payload（可选，与便携包相同布局）
npm run tauri:build -- --no-bundle

# 打包安装器（UI + payload.zip + tauri build）
build-scripts\installer\build.cmd

# 仅 cargo check 安装器宿主
build-scripts\installer\build.cmd -Check

# 浏览器预览 UI（mock 进度）
build-scripts\installer\build.cmd -Preview
```

## 运行（开发）

```powershell
cd build-scripts\installer\ui
npm run dev:win
```
