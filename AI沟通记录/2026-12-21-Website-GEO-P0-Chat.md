# 2026-12-21 Aurellix 官网 P0 阶段 GEO 改造沟通记录

## 用户需求
1. 排查 `https://rdvcc.com/` 的 GEO 做法及可借鉴点。
2. 确认启动改造（“开始改造”），在 `AurellixPay_new_website/` 落地 P0 阶段 GEO 工程升级。

## 关键分析与决策
- 对比发现原官网仅 7 个纯静态外壳页，中文文案与全部国家/通道表格均依赖客户端 JS 渲染，且缺少 `llms.txt`、机器可读数据集与 `FAQPage`/`Dataset` 结构化数据；同时 `<head>` 中 `og:url` / `og:image` 仍残留旧域名 `pay.tianao1128.xyz`。
- 本轮采用零外部依赖 Node 脚本（`scripts/build_geo.cjs`）以现有 HTML 内权威 JS 数组为单一数据源，自动完成：
  - 统一 `https://rail.aurellix.com` 域名与 `hreflang`（`en` / `zh-CN` / `x-default`）；
  - 导出脱敏 `data/coverage.json`、`data/coverage.csv` 与规范化 `llms.txt`；
  - 静态预渲染全部中英文通道表格与卡片，并生成独立 `/zh/` 中文静态镜像目录（`build_v2/` 与 `build/` 同步，各自保留是否含 `cw/` 客服插件的差异）；
  - 在 `index.html`、`fx.html`、`otc.html` 增加可见 FAQ 区块与 `FAQPage` Schema，在 `coverage.html` 增加开放数据入口与 `Dataset` Schema。
- 严格遵循合规红线：不删除源码中已隐藏的在岸人民币原始对象，但在静态预渲染、FAQ、`llms.txt`、`data/coverage.{json,csv}`、JSON-LD 中全部过滤；不出现任何上游供应商名、`PYUSD` 或可见独立词 `OTC`（仅保留兼容旧链的 `otc.html` 文件名）。

## 当前状态
- 已完成代码与脚本改造，`scripts/verify_geo.cjs` 全量校验通过（`PASSED: 1196, FAILED: 0`）。
- 尚未提交/推送 GitHub，待用户本地预览确认后再执行提交发布。
- 后续可选 P1 阶段：B2B 高意图走廊落地页（如巴西 PIX、拉美/非洲/东南亚本地收付、稳定币⇄法币清算）、独立合规透明页、精简术语库，以及站外权威信源建设。
