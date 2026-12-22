# Aurellix Pay 渠道合作计划（Partner Program）测试与验收报告（2026-12-22）

## Plan
根据用户确认的两项决策，采用「一明一暗」架构落地 Aurellix Pay Partner 计划：
1. **明（公开 GEO 页面）**：新增中英双语 `partners.html` / `zh/partners.html`（同步 `build_v2/` 含 `cw/` 与 `build/` 不含 `cw/`，每目录由 32 页升至 34 页），接入 7 个主站源页导航/移动端抽屉/页脚、`llms.txt`、`sitemap.xml`（34 URL）与 `verify_geo.cjs`。合作模式明确主推「渠道引荐 + 联合品牌/API 生态集成」，「独立白标」标为高门槛战略定制。
2. **暗（私下 1v1 商务谈判文档）**：在 `文档/` 下新建 `2026-12-22-Aurellix-Pay-渠道合作伙伴商务方案模板（内部谈判版）.md`（留白费率/分成/考核、写死净收益公式、补齐客户保护报备与失效期、拒付追溯观察期及禁入红线），严禁放入 `build/` 或 `build_v2/`。

## Task List
- [x] 更新两目录 `static/v2-common.js`（新增 `nav_partner_program` / `nav_partner_program_desc` 及路由高亮）
- [x] 在 `build_v2/` 与 `build/` 全部 7 个核心源页接入 `partners.html` 入口（桌面下拉、移动端抽屉、页脚）
- [x] 扩展 `scripts/geo_pages_data.cjs`（`PARTNERS_PAGE`）、`scripts/build_geo.cjs`（`buildPartnersBody`、`llms.txt`、`sitemap.xml` 34 URL）及 `scripts/verify_geo.cjs`
- [x] 运行 `scripts/build_geo.cjs` 与 `scripts/verify_geo.cjs` 验证通过
- [x] 编写内部谈判版《渠道合作伙伴商务方案模板（Markdown）》并归档项目文档

## Execute & Test
### 实际执行命令
1. 首次运行 `node "AurellixPay_new_website\scripts\build_geo.cjs"` + `node "AurellixPay_new_website\scripts\verify_geo.cjs"`
   - 结果：构建成功（每目录 17 EN + 17 ZH = 34 页），校验 `PASSED: 2909, FAILED: 2`。
   - 失败原因：`zh/partners.html` FAQ 第 5 题文案含「分成比例」字样，触发了新增的公开页禁披露私下谈判条款校验。
   - 修复：将 `scripts/geo_pages_data.cjs` 中对应中文答复调整为「官网公开页面不披露内部报价结构与私下商务条款」，保留语义同时避免公开页出现分成/底价字样。
2. 再次运行 `node "AurellixPay_new_website\scripts\build_geo.cjs"` + `node "AurellixPay_new_website\scripts\verify_geo.cjs"`
   - 结果：退出码 `0`，**`[verify_geo] PASSED: 2911, FAILED: 0`**。
   - 覆盖校验：全部 68 个静态 HTML（`build_v2` 34 + `build` 34）JSON-LD、34 URL `sitemap.xml`、`partners.html` 5 题 `FAQPage`、相对路径前缀、红线与隐私词 `0` 命中、公开页无内部谈判词、二次构建 SHA-256 幂等一致、本地 HTTP 全路由 `200 OK`。

## 浏览器预览验收（2026-12-22）
- 预览地址：`http://127.0.0.1:18088`（`node "AurellixPay_new_website\serve_v2.cjs"`）。
- `http://127.0.0.1:18088/zh/partners.html`：**通过**
  - 无内容重叠或横向溢出（视口宽 `1682px`，滚动宽 `1667px`）。
  - 顶部导航「开发与生态」及下拉项「渠道与代理合作」正确高亮（`aria-current="page"` + 蓝色底部指示线）。
  - 5 大产品模块、3 档合作模式分层（主推：渠道引荐 / 联合品牌与 API 生态集成；高门槛定制：独立白标）、4 项保障机制、4 步启动流程、5 条 FAQ（默认展开第 1 条，点击第 2 条正常展开）及页脚链接均正常。
  - 无异常业务控制台报错（仅本地无后端预期的 `/cw/api/chatwoot?action=presence` `502`、Tailwind CDN 提示及浏览器扩展噪声）。
- 中英文切换：**通过**（`English` 跳转至 `/partners.html`，`Resources` 高亮与英文内容正常；切回 `简体中文` 返回 `/zh/partners.html`）。
- `http://127.0.0.1:18088/zh/compliance.html`：**通过**（顶部两张主体卡片 `RDWW - 1395` 与 `KRS 0001116042` 全部 `<dt>` 标签单行显示，无异常折行）。
- 录屏与截图归档于当前会话 Artifacts 目录（`recording.mp4`、`recording_2.mp4`）。

## 当前状态
- 自动化校验与桌面端浏览器预览检查均已通过；待按用户指令提交并推送至 `origin/dev`。
