# Aurellix 集团官网 P0 阶段 GEO 改造测试与验收报告（2026-12-21）

## Plan
将 `AurellixPay_new_website/` 下 `build_v2/`（含 `cw/` 在线客服插件）与 `build/`（Cloudflare Pages 发布目录）同步完成 P0 阶段 GEO（Generative Engine Optimization）改造：
1. 统一正式域名 `https://rail.aurellix.com`（实测首页与分享图均返回 `HTTP 200`）。
2. 将 `static/v2-common.js` 升级为路径级双语切换（英文根路径 `/` 与简体中文静态目录 `/zh/`），保持干净 URL。
3. 生成机器可读 `llms.txt`、`data/coverage.json`、`data/coverage.csv`，升级 `robots.txt` 与 14 URL 双向对称 `sitemap.xml`。
4. 在 `index.html`、`fx.html`、`otc.html` 补齐可见双语 FAQ 区块与 `FAQPage` JSON-LD，在 `coverage.html` 补齐开放数据入口条与 `Dataset` + `DataDownload` JSON-LD，全站补齐 `@graph` 实体互连与 `BreadcrumbList`。
5. 编写零依赖、幂等的静态预渲染脚本 `scripts/build_geo.cjs` 与全量校验脚本 `scripts/verify_geo.cjs`，确保所有通道表/卡片直接预渲染进中英文静态 HTML，无需执行 JS 即可被 AI 爬虫完整读取。

## Task List
- [x] 对比 `build/` 与 `build_v2/` 差异并升级两处 `static/v2-common.js`
- [x] 统一 7 页 `<head>` 域名/`hreflang`/分享图版本，修正 `fx.html` 中旧 `19+1` / 结汇描述
- [x] 为 `index.html`（6 问）、`fx.html`（4 问）、`otc.html`（4 问）添加可见 FAQ 区块及双语字典；为 `coverage.html` 添加机器可读数据集入口条
- [x] 编写并运行 `scripts/build_geo.cjs`，生成 `llms.txt`、`data/coverage.{json,csv}`、14 个静态预渲染中英文 HTML、`robots.txt`、`sitemap.xml`
- [x] 编写并运行 `scripts/verify_geo.cjs` 完成预渲染、Schema、合规红线、幂等性与本地 HTTP 200 校验
- [x] 归档提示词、沟通记录与维护指南更新

## Execute & Test
### 实际执行命令
1. `node "AurellixPay_new_website\scripts\build_geo.cjs"`
   - 结果：退出码 `0`
   - 统计指标（`build_v2` 与 `build` 一致）：
     `{"va_markets_count":22,"fx_currencies_count":19,"ewallet_countries_count":11,"ewallet_total_count":29,"conversion_currencies_count":26,"dual_channel_markets_count":35,"acquiring_countries_count":94}`
2. 首次运行 `node "AurellixPay_new_website\scripts\verify_geo.cjs"`
   - 结果：`PASSED: 1160, FAILED: 36`
   - 原因：合规扫描正则 `/\botc\b/i` 误命中了保留兼容的旧文件名 `otc.html`（位于 `href` / `url` / `<loc>` 等属性中）。
   - 修复：在 `verify_geo.cjs` 的 `stripNonVisible()` 中剥离 HTML 标签与属性，并对 JSON-LD / `llms.txt` / `sitemap.xml` 仅临时遮蔽精确文件名 `otc.html` 后再扫描独立词 `OTC`。
3. 再次运行 `node "AurellixPay_new_website\scripts\verify_geo.cjs"`
   - 结果：退出码 `0`，**`[verify_geo] PASSED: 1196, FAILED: 0`**
   - 覆盖验证项：
     - 文件完整性：`build_v2/` 与 `build/` 各自 7 EN + 7 ZH HTML、`llms.txt`、`robots.txt`、`sitemap.xml`、`data/coverage.json`、`data/coverage.csv`
     - 预渲染数量（不执行 JS）：22 VA 行、19 换汇币种（无在岸 `CNY`）、11 国 29 钱包、6 类 KYB 主体、26 承兑行、35 双渠道行（无在岸 `CNY`）、18 付款枢纽（隐藏 `cn`）、94 收单国家卡片（26/32/17/19）
     - `/zh/` 静态镜像：`lang="zh-CN"`、`canonical` 指向 `/zh/`、`share_zh.png`、`../static/` 与 `../data/` 路径完整、`data-keep-icon` 图标数量一致、`privacy.html` / `terms.html` 正文可见性正确切换
     - JSON-LD：28 个 HTML 文件全部通过 `JSON.parse`，`@type` 节点与 `FAQPage` / `Dataset` / `SoftwareApplication` / `BreadcrumbList` 齐全
     - 合规红线：`Pyvio`、`MCE`、`MetaComp`、`StableX`、`Unlimit`、`GateFi`、`PYUSD`、独立词 `OTC`、`pay.tianao1128.xyz` 及在岸 CNY 结汇在对外可见文本、JSON-LD、`llms.txt`、`data/coverage.{json,csv}` 中均为 `0` 命中
     - 幂等性：重复运行 `build_geo.cjs` 后所有 28 个 HTML 文件 SHA-256 哈希完全一致
     - 本地 HTTP 实测：临时本地服务探测两目录全部 14 路由 + 静态资源 + 数据集文件均返回 `HTTP 200`

## 未验证事项
- 未执行真实浏览器人工点击/截图回归（本次未改动 CSS 视觉结构，仅新增 FAQ `.ax-accordion` 与开放数据入口条，并保持 JS 动态交互代码原样）。
- 未推送 GitHub / Cloudflare Pages（按要求等待用户确认后再提交发布）。
