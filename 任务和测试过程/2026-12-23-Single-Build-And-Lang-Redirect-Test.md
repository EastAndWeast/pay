# Aurellix Pay 单目录合并（移除 `build_v2/`）与静态 GEO 页中文路由修复验收（2026-12-23）

## Plan
1. 修复根路径 `/` 中文状态下点击页脚 4 类静态 GEO 页面（`compliance.html`、`partners.html`、`guides/index.html`、`glossary.html`）误显英文的 Bug：
   - 在 `build/static/v2-common.js` 中，将 `http:`/`https:` 协议下 `!pathMatchesLang` 时的站内 `.html` 链接直接改写为对应语言目录路径（如 `/zh/compliance.html`），避免二次跳转。
   - 新增并导出 `AurellixV2.initStaticPage(pageLang)`：英文壳页遇到 `?lang=zh`、`pref-lang=zh` 或无偏好中文浏览器时立即 `location.replace` 跳转至 `/zh/...`；中文壳页仅在显式 `?lang=en` 时跳回英文（不劫持直接访问的 `/zh/` 链接，不影响无 JS 或英文爬虫）。
2. 合并删除冗余目录 `build_v2/`，仅保留唯一发布目录 `build/`；同步更新 `serve_v2.cjs`、`scripts/build_geo.cjs`、`scripts/verify_geo.cjs`。
3. 递增静态资源版本号至 `?v=20261223` 与 `UPDATED_DATE = '2026-12-23'`，重建并完成全量校验与语言路由单测后推送至 `origin/dev`。

## Task List
- [x] 更新 `build/static/v2-common.js`（链接直跳对应语言路径 + 新增导出 `initStaticPage`）
- [x] 删除冗余 `build_v2/`，更新 `serve_v2.cjs`、`scripts/build_geo.cjs`、`build/cw/index.html`、`scripts/verify_geo.cjs`
- [x] 执行 `build_geo.cjs`、`verify_geo.cjs`、`node --check` 与 9 项语言路由内存沙箱单测
- [x] 更新维护指南、沟通记录与原始提示词
- [ ] 提交并推送至 GitHub `origin/dev`

## Execute & Test
1. **删除 `build_v2/` 与重建 `build/`**：
   - `node "AurellixPay_new_website\scripts\build_geo.cjs"`
   - 结果：`[build_geo] Built "build": 17 EN + 17 ZH = 34 HTML pages, llms.txt, robots.txt, sitemap.xml (34 URLs), data/coverage.{json,csv} (includeCw=true)`
2. **全量自动化校验**：
   - `node "AurellixPay_new_website\scripts\verify_geo.cjs"`
   - 结果：退出码 `0`，**`[verify_geo] PASSED: 1863, FAILED: 0`**（含 `build_v2` 不存在、`serve_v2.cjs` 指向 `build/`、壳页均调用 `initStaticPage`、`?v=20261223` 与二次构建幂等性校验）。
3. **语法检查**：
   - `node --check "AurellixPay_new_website\build\static\v2-common.js"` → 退出码 `0`
   - `node --check "AurellixPay_new_website\serve_v2.cjs"` → 退出码 `0`
4. **Node VM 语言路由单元测试（9 场景）**：
   - `1. Root / in ZH rewrites .html links directly to /zh/...` — PASS
   - `2. /compliance.html?lang=zh redirects to /zh/compliance.html` — PASS
   - `3. /compliance.html with stored pref-lang=zh redirects to /zh/compliance.html` — PASS
   - `4. /partners.html with zh browser and no pref-lang redirects to /zh/partners.html` — PASS
   - `5. /partners.html visited by EN crawler stays EN` — PASS
   - `6. /zh/partners.html with stored pref-lang=en stays ZH` — PASS
   - `7. Switching to EN on /zh/partners.html redirects cleanly without loop` — PASS
   - `8. /zh/guides/brazil-pix-b2b.html?lang=en redirects to EN guide` — PASS
   - `9. file:// fallback keeps relative path + ?lang=zh` — PASS
   - 结果：**`ALL 9 LANGUAGE ROUTING UNIT TESTS PASSED`**。

## 同事拉取说明
- **分支**：`dev`（默认 `main` 分支为旧历史提交 `9bf4b34`）
- **唯一静态发布目录**：`build/`（英文：`build/*.html`；中文：`build/zh/*.html`）
- **Cloudflare Pages 反代函数**：`functions/cw/api/chatwoot.js`
