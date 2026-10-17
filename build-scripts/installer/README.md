# VRCX-Pro 安装程序 UI

独立 Vite 安装向导：**直接使用主仓库组件库与全局样式**，安装逻辑暂不接 NSIS。

## 原则

- 样式：`import '@/styles/globals.css'`（真实设计 token，不再复制一份）
- 结构：与主应用对话框一致 —— `Dialog` / `DialogContent` / `DialogHeader` / `DialogFooter` + `Field` / `InputGroup` / `Checkbox` / `Progress` / `Alert` …
- 文案：Vue I18n（`src/i18n.js`，`en` / `zh-CN` / `zh-TW`）
- 安装执行：可选 WebView2 宿主桥（`bridge.js`）；浏览器里用 mock 进度预览

## 运行

```powershell
# 仓库根 node_modules 已链接到 ui/node_modules 时
cd build-scripts\installer\ui
npm run dev      # http://localhost:5180
npm run build
```

不依赖 `makensis`。
