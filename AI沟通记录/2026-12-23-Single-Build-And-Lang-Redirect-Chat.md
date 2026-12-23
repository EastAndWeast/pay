# 沟通记录：单目录合并与静态 GEO 页中文路由修复（2026-12-23）

## 用户需求
1. 同事拉取 GitHub 代码后反馈页脚红框 4 个页面（合规与牌照核验、渠道与代理合作、走廊与指南、跨境术语库）未翻译，询问应看哪个文件夹以及能否合并为一个文件夹。
2. 确认执行：修复路由 Bug、删除 `build_v2/` 仅保留 `build/`、更新缓存版本号并提交推送 `origin/dev`。

## 排查结论
- 红框 4 个页面的完整中文静态版早已存在于 `build/zh/`（`compliance.html`、`partners.html`、`guides/index.html`、`glossary.html`）。
- 问题根因在于：根路径 `/` 以中文浏览时点击这些链接会跳往 `/xxx.html?lang=zh`，而壳页内联脚本硬编码 `changeLang('en')`，未向 `/zh/` 重定向且覆盖了 `pref-lang`。
- 仓库默认分支 `origin/main` 仍停在旧版 `9bf4b34`，同事必须拉取 **`dev`** 分支。

## 关键修改与技术取舍
- **`build/static/v2-common.js`**：
  - `http:`/`https:` 下语言与路径不匹配时，将站内相对 `.html` 链接直接改写为对应 `/zh/...` 或去 `/zh` 路径，实现零二次跳转。
  - 新增并导出 `initStaticPage(pageLang)`：保护显式 `/zh/` URL 不被旧 `pref-lang='en'` 劫持，同时保证 `?lang=zh` / 中文偏好 / 中文浏览器无偏好访问英文壳页时自动跳往 `/zh/...`，英文爬虫与无 JS 环境不受影响。
- **单目录合并**：删除 `build_v2/`，`serve_v2.cjs`、`scripts/build_geo.cjs`、`scripts/verify_geo.cjs` 统一指向唯一目录 `build/`。
- **缓存更新**：`ASSET_VERSION = '20261223'`，`UPDATED_DATE = '2026-12-23'`。

## 验证结果
- `verify_geo.cjs`：**`PASSED: 1863, FAILED: 0`**
- Node VM 路由单测：**`9/9 PASS`**
- `node --check` 语法检查通过。

## 当前状态
- 准备提交并推送至 `origin/dev`。
