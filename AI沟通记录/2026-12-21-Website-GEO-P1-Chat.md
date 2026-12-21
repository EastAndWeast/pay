# 2026-12-21 Aurellix 官网 P1 阶段全量 GEO 制作沟通记录

## 用户需求
- 在 P0 完成后指示「开始全部制作」，并提供 4 份波兰官方 PDF（2 份原件 + 2 份宣誓英文公证译本），要求甄别可用信息并说明还差什么。

## 波兰 4 份 PDF 甄别与隐私脱敏决策
- **可直接用于官网合规公开核验的 2 组材料**：
  1. 波兰卡托维兹税务管理厅签发的《虚拟货币业务登记册登记证书》（原件 + 宣誓译本 TP/130/14，`Repertory No. 401/2024`）：公开主体 `EMIDA SPÓŁKA Z OGRANICZONĄ ODPOWIEDZIALNOŚCIĄ`、登记号 `RDWW - 1395`、证书号 `2401-CKRDST.4225.553.2024`、生效日 `2024-07-22`、法律依据《反洗钱与反恐怖主义融资法》第 129m 条。
  2. 波兰国家法院登记处（KRS）商业摘录（原件 + 宣誓译本 TP/130/14，`Repertory No. 62/2025`）：公开 `KRS: 0001116042`、`NIP: 8762511559`、`REGON: 529159700`、注册日 `2024-07-16`、主营代码 `PKD 64.99.Z`、注册地址与官方查询网址 `https://prs.ms.gov.pl`。
- **严禁放到公开网页上的内容（已全部过滤脱敏）**：
  - PDF 原始扫描件本身（含个人签名、印章及自然人信息，不建议直接挂载公网下载）；
  - 董事自然人姓名（`XU MIN`）、出生日期（`09.06.1966`）及单一股东名称（`SILVERHOUSE CAPITAL MANAGEMENT CO., LIMITED`）。
- **表述口径**：客观标明 `EMIDA Sp. z o.o.` 为 Aurellix 集团旗下欧盟合规虚拟货币登记主体，并提示最新状态以官方登记册实时查询为准。

## 当前状态
- P1 全部页面与脚本已在本地完成并通过校验（`verify_geo.cjs`: `PASSED: 2741, FAILED: 0`）。
- 待用户确认：是否推送 GitHub 上线、补充 `docs.rail.aurellix.com` / `www.aurellix.com` 对应文件、提交 Google Search Console / Bing Webmaster Tools，以及是否开启 Cloudflare Web Analytics。
