# VRCX-Pro 安装程序 UI

独立 Vite 安装向导：**直接使用主仓库组件库与全局样式**，安装逻辑暂不接 NSIS。

## 原则

- 样式：`import '@/styles/globals.css'`（真实设计 token，不再复制一份）
- 结构：与主应用对话框一致 —— `Dialog` / `DialogContent` / `DialogHeader` / `DialogFooter` + `Field` / `InputGroup` / `Checkbox` / `Progress` / `Alert` …
- 文案：Vue I18n（`src/i18n.js`，`en` / `zh-CN` / `zh-TW`）
- 安装执行：可选 WebView2 宿主桥（`bridge.js`）；浏览器里用 mock 进度预览

## 构建 / 运行

```powershell
# 打包 UI 到 ui\dist
build-scripts\installer\build.cmd

# 本地预览（http://localhost:5180）
build-scripts\installer\build.cmd -Preview

# 或手动
cd build-scripts\installer\ui
npm run dev
npm run build
```

`build.cmd` 只构建向导静态资源；**尚未接入 NSIS 安装执行**。不依赖 `makensis`。
