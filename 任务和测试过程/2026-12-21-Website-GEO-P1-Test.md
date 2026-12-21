# Aurellix 集团官网 P1 阶段全量 GEO 制作测试与验收报告（2026-12-21）

## Plan
在 P0 改造基础上完成技术收口与 P1 高意图内容矩阵建设（同步 `build_v2/` 含 `cw/` 与 `build/` 不含 `cw/`）：
1. 技术收口：`serve_v2.cjs` 增加 `.csv` MIME 类型；修复 `static/v2-common.js` 多级目录语言切换与相对路径保留逻辑；补全 `/zh/` 页面 `keywords` 与 `og:image:alt` 中文化。
2. 独立合规核验页：`compliance.html` / `zh/compliance.html`（基于用户提供的 4 份波兰官方 PDF 中可公开的公司与 VASP/RDWW 登记信息，严禁披露自然人姓名、出生日期与私人股东信息）。
3. 精简版 B2B 术语库：`glossary.html` / `zh/glossary.html`（16 个高频术语 + `DefinedTermSet` Schema）。
4. 6 大走廊与对比专题指南：`guides/index.html` + 6 个 `guides/*.html`（+ `zh/guides/` 镜像，合计 14 页，`Article` + `FAQPage` + `BreadcrumbList` Schema）。
5. 全站互联：更新 7 页顶部导航 `compliance.html`、首页波兰 VASP 卡片标注 `RDWW-1395` 与合规核验入口按钮、7 页页脚追加合规/指南/术语库链接。
6. 升级 `llms.txt`、`data/coverage.json`（含 `regulated_entity`）、`sitemap.xml`（32 URL）与 `scripts/verify_geo.cjs`。

## Task List
- [x] 更新 `serve_v2.cjs`（`text/csv; charset=utf-8`）及两目录 `static/v2-common.js`
- [x] 更新 7 个主站源页（`build_v2/` 与 `build/`）导航、页脚及首页合规卡片入口
- [x] 创建 `scripts/geo_pages_data.cjs`（波兰公开核验字段、16 术语、6 专题指南）并升级 `scripts/build_geo.cjs`
- [x] 运行 `scripts/build_geo.cjs` 生成每目录 16 EN + 16 ZH = 32 个静态 HTML 页面
- [x] 升级并运行 `scripts/verify_geo.cjs` 校验全部 64 个页面与隐私/合规红线
- [x] 归档提示词、沟通记录与维护指南更新

## Execute & Test
### 实际执行命令
1. `node "AurellixPay_new_website\scripts\build_geo.cjs"`
   - 结果：退出码 `0`
   - 产物：`build_v2`（`includeCw=true`）与 `build`（`includeCw=false`）各生成 16 EN + 16 ZH = 32 HTML、`llms.txt`、`robots.txt`、`sitemap.xml`（32 URL）、`data/coverage.{json,csv}`。
2. 首次运行 `node "AurellixPay_new_website\scripts\verify_geo.cjs"`
   - 结果：`PASSED: 2737, FAILED: 4`
   - 原因：`privacy.html` 与 `terms.html` 原始 `<head>` 缺少 `<meta name="keywords">` 标签，导致 `/zh/privacy.html` 与 `/zh/terms.html` 未能替换为中文关键词。
   - 修复：在 `scripts/build_geo.cjs` 的 `convertHtmlToZhMirror()` 中增加分支，当不存在 `meta[name="keywords"]` 时自动紧跟 `meta[name="description"]` 插入中文 `keywords`。
3. 再次运行 `node "AurellixPay_new_website\scripts\build_geo.cjs"` 及 `node "AurellixPay_new_website\scripts\verify_geo.cjs"`
   - 结果：退出码 `0`，**`[verify_geo] PASSED: 2741, FAILED: 0`**
   - 核心校验结论：
     - 全部 64 个 HTML（`build_v2` 32 + `build` 32）`JSON-LD` 解析通过，`Organization.subOrganization` 关联 `EMIDA SPÓŁKA Z OGRANICZONĄ ODPOWIEDZIALNOŚCIĄ`（`RDWW-1395` / `KRS 0001116042`）
     - `glossary.html` / `zh/glossary.html`：`DefinedTermSet` 精确包含 16 条 `DefinedTerm`
     - `guides/*.html` / `zh/guides/*.html`：`Article` + `FAQPage` + `BreadcrumbList` 齐全
     - 目录深度资源路径（`static/v2.css`、`../static/v2.css`、`../../static/v2.css`）及 `cw/` 存在性断言全部通过
     - 合规与隐私红线 `0` 命中：`Pyvio`、`MCE`、`MetaComp`、`StableX`、`Unlimit`、`GateFi`、`PYUSD`、可见独立词 `OTC`、`pay.tianao1128.xyz`、在岸 CNY 结汇、`09.06.1966`、`XU MIN`、`SILVERHOUSE`
     - 二次构建 SHA-256 幂等校验与本地 HTTP 探测全部 32×2 路由 `HTTP 200` 全部通过

## 未验证 / 仓库外待办
- **未执行编译态 Tailwind CSS 打包**：当前环境无本地 `tailwindcss` CLI 或 `node_modules`，遵循最小改动不私自引入外部依赖。
- **未提交/推送 GitHub**（等待用户确认发布）。
- **未执行真实浏览器人工点击验收**（此前 `chrome_devtools` 远程调试连接超时）。
- **另两站（`docs.rail.aurellix.com`、`www.aurellix.com`）不在当前本地仓库内**，需用户在其对应仓库补充 `robots.txt` / `sitemap.xml` / `llms.txt`。
