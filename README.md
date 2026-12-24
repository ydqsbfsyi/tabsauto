# Tabsauto Session

一个无需打包的 Chrome Manifest V3 扩展。它在每次浏览器启动时新建 session，并在浏览器关闭前持续更新当前 session。

## 安装

1. 在 Chrome 打开 `chrome://extensions`。
2. 打开右上角的“开发者模式”。
3. 选择“加载已解压的扩展程序”，然后选择本文件夹。

## 行为

- 扩展界面依据 Chrome 当前语言自动显示简体中文或英文；其他语言默认显示英文。
- 每次浏览器启动都会新建 session；浏览器正常关闭或崩溃后，之前的 session 保留，重启后开始记录新 session。
- 当前 session 会随标签页创建、导航和关闭而增减；关闭整个窗口时不执行清理。
- 完整 URL 在所有 session 中最多保留两次。再次访问会记录到新 session，并在第三次出现时从最旧的 session 移除。
- 扩展管理页面不会加入 session。管理页可全局搜索、跨 session 选择并删除记录，也可分别打开或删除整个 session。
- 导出仍是单个 HTML 文件，包含所有 session 分组及其记录；导入会恢复这些分组，并兼容旧版单 session HTML。
- 删除 session 或记录只修改保存的数据，不会关闭浏览器里已经打开的标签页。