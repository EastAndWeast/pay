# Aurellix Pay 在线客服（方案 A）接入与线上地址对齐测试验收（2026-12-22）

## Plan
1. 新增 Cloudflare Pages Function `functions/cw/api/chatwoot.js`，将同域 `/cw/api/chatwoot` 请求（支持 `presence`/`start`/`conversation`/`messages`/`send`/`leave`）转发到 `https://www.aurellix.com/cw/api/chatwoot`（支持 `env.CW_UPSTREAM_URL` 覆盖），解决上游无 `Access-Control-Allow-Origin` 跨域头限制。
2. 升级 `build_v2/cw/cw.js`（兼容非空 `window.__CW_API_BASE__`，默认 `./api/chatwoot`），将 `cw/` 静态资源及「咨询客服」文案完整同步至 `build/`。
3. 升级 `serve_v2.cjs` 支持 `CW_UPSTREAM_URL`（同时兼容 HTTP/HTTPS），默认代理至 `https://www.aurellix.com/cw/api/chatwoot`。
4. 按线上实测排查结果对齐外部地址：核心将 `RWA 平台` 从旧 `https://www.aurellix.com/` 迁移为线上真实的 `https://rwa.aurellix.com/?lang=en` / `?lang=zh`（同步 `v2-common.js`、`scripts/build_geo.cjs` 与 `build/`、`build_v2/` 全部 7 个核心源页及生成的 34 页镜像）。
5. 扩展 `scripts/verify_geo.cjs` 校验双目录 `cw/`、`functions/cw/api/chatwoot.js`、RWA 链接迁移与零 `docs.rail.aurellix.com/zh/` 404 链接。

## Task List
- [x] 新建 `functions/cw/api/chatwoot.js`
- [x] 更新 `build_v2/cw/cw.js` 并同步 `cw/{cw.css,cw.js,index.html}` 与「咨询客服」至 `build/`
- [x] 更新 `serve_v2.cjs` 支持 `CW_UPSTREAM_URL`（HTTP/HTTPS）
- [x] 对齐 `RWA 平台` 与 `WALLET_SITE_URL` 至 `https://rwa.aurellix.com/`
- [x] 重建 `build_v2` / `build` 并执行 `verify_geo.cjs`、目录比对、Function 单测及真实上游代理探活
- [ ] 提交并推送至 GitHub `origin/dev`（待用户确认）

## Execute & Test
1. **构建与 GEO 自动化校验**：
   - `node "AurellixPay_new_website\scripts\build_geo.cjs"`
     - 结果：`build_v2` 与 `build` 均生成 17 EN + 17 ZH = 34 HTML 页（均 `includeCw=true`）、`llms.txt`、`robots.txt`、`sitemap.xml`（34 URL）及 `data/coverage.{json,csv}`。
   - `node "AurellixPay_new_website\scripts\verify_geo.cjs"`
     - 结果：退出码 `0`，**`[verify_geo] PASSED: 3540, FAILED: 0`**。
2. **目录差异核对（`build/` vs `build_v2/`）**：
   - `ONLY in build: []`，`ONLY in build_v2: []`。
   - 字节级仅 `fx.html`、`terms.html`、`zh/fx.html`、`zh/terms.html` 存在差异；经归一化比对确认仅为空白/换行与数组逗号空格差异，无任何功能或文案语义差异。
3. **Cloudflare Pages Function 单元测试 & 语法检查**：
   - Node 单测覆盖：`DELETE` 返回 `405`、`OPTIONS` 返回 `204`、缺失/非法 `action` 返回 `400`、`GET` 转发至默认上游且过滤 `cookie` 与私有响应头并强制 `cache-control: no-store`、`POST` 支持 `env.CW_UPSTREAM_URL` 尾部斜杠裁剪、上游异常返回 `502`。
   - 结果：**`Function unit tests PASSED: 14`**；`node --check serve_v2.cjs` 与 `node --check build/cw/cw.js` 均退出码 `0`。
4. **本地代理实测线上上游**：
   - 沙箱内（无外网 DNS）：返回 `HTTP/1.1 502 Bad Gateway` + `{"error":"upstream_unreachable","detail":"getaddrinfo ENOTFOUND www.aurellix.com"}`（符合预期）。
   - 提权后实测 `http://127.0.0.1:18089/cw/api/chatwoot?action=presence`：返回 **`HTTP/1.1 200 OK`**、`cache-control: no-store`、`content-type: application/json; charset=utf-8`、响应体 **`{"online":false}`**（当时无坐席在线）。

## 线上地址核对摘要
| 项目 | 线上实测 | 本地（修改后） | 状态 |
|---|---|---|---|
| 在线客服静态资源 | `/cw/cw.js?v=20261201c`, `/cw/cw.css?v=20261201c` | `build/cw/` 与 `build_v2/cw/`（`window.__CW_API_BASE__` 兼容） | 已对齐 |
| 在线客服 API | `https://www.aurellix.com/cw/api/chatwoot`（无 CORS） | `functions/cw/api/chatwoot.js` 同域透传（`serve_v2.cjs` 本地同步支持） | 已对齐 |
| RWA 平台 | `https://rwa.aurellix.com/?lang=zh` / `?lang=en` | `https://rwa.aurellix.com/?lang=zh` / `?lang=en` | **已修复**（原为 `www.aurellix.com`） |
| App 钱包页（站内） | `/wallet`（iOS TestFlight / Android `download.aurellix.com`） | `wallet.html` / `zh/wallet.html`（同款下载链接与二维码） | 已一致 |
| API 文档 | 中文 `/` · 英文 `/en/`（`/zh/` 为 404） | 中文 `https://docs.rail.aurellix.com/` · 英文 `/en/` | 已一致 |
| 演示 Demo | `https://demo.rail.aurellix.com` | `https://demo.rail.aurellix.com` | 已一致 |
| 商户管理后台 | `https://merchant.rail.aurellix.com/` | `https://merchant.rail.aurellix.com/` | 已一致 |
| Telegram / 邮箱 | `https://t.me/cs_aurellix` / `info@aurellix.com` | `https://t.me/cs_aurellix` / `info@aurellix.com` | 已一致 |
| `www.aurellix.com/download` | 无独立路由（SPA 回退首页） | 未使用该失效地址（使用 `download.aurellix.com` 与 TestFlight） | 无风险 |

## 本地 Chrome 浏览器预览验收（2026-12-22）
- 预览地址：`http://127.0.0.1:18088`（`node "AurellixPay_new_website\serve_v2.cjs"`）。
- `/zh/`（`http://127.0.0.1:18088/zh/`）：**通过**
  - 顶部导航按钮（含移动端）与首屏次按钮均显示「咨询客服」，导航按钮图标已切换为气泡（`fa-comment-dots`）。
  - 点击导航「咨询客服」展开 `#cw-panel` 正常：`GET http://127.0.0.1:18088/cw/api/chatwoot?action=presence` 返回 **HTTP `200`**（无 `502`/CORS 报错），响应体 **`{"online":true}`**，面板显示「坐席在线」（绿色状态点）及 `@cs_aurellix` Telegram 备选入口；收起正常（未发送消息或提交表单）。
  - 导航、正文与页脚「RWA 平台 / RWA 官网」均指向 `https://rwa.aurellix.com/?lang=zh`（无 `www.aurellix.com`），「API 接口文档」指向 `https://docs.rail.aurellix.com/`。
- `/zh/partners.html`：**通过**（`cw.css`、`cw.js`、`presence` `200 / {"online":true}` 均正常，「咨询客服」展开正常，RWA 与 API 文档链接对齐正确）。
- 录屏与截图已归档于会话 Artifacts 目录（`recording.mp4`）。

## 线上缓存问题修复（`?v=20261222`）
- 现象：用户访问 `https://pay.tianao1128.xyz/` 时右上角仍显示旧「咨询顾问」、下拉菜单显示英文「Partner Program」，同时首屏次按钮已是新版「咨询客服」且右上角已切换为气泡图标。
- 根因：静态资源 `static/v2-common.js` 等未带查询版本号，老访客浏览器/CDN 命中旧版缓存，导致共享词典缺失 `nav_partner_program` 且将 `nav_contact` 覆写回「咨询顾问」。
- 修复：
  - 在 `scripts/build_geo.cjs` 新增 `ASSET_VERSION = '20261222'` 与 `stampAssetVersions(html)`，并在 `renderShellPage()` 及核心页面生成阶段统一为 `static/v2.css`、`static/v2-common.js`、`cw/cw.css`、`cw/cw.js` 添加 `?v=20261222`（同步更新 `build/cw/index.html`、`build_v2/cw/index.html`）。
  - 扩展 `scripts/verify_geo.cjs` 校验全部 68 个 HTML 页面的版本号与相对路径前缀。
- 校验结果：
  - `node "AurellixPay_new_website\scripts\build_geo.cjs"` + `verify_geo.cjs`：**`PASSED: 3676, FAILED: 0`**（含二次构建幂等性校验）。
  - Node 断言 `new URL('./api/chatwoot', 'https://pay.tianao1128.xyz/cw/cw.js?v=20261222').href` → **`https://pay.tianao1128.xyz/cw/api/chatwoot`**。

## 备注
- 已按用户指令准备提交并推送至 `origin/dev`，触发 Cloudflare Pages 部署后可在 `https://pay.tianao1128.xyz/zh/` 与 `https://pay.tianao1128.xyz/cw/api/chatwoot?action=presence` 验收。
- **部署注意**：Cloudflare Pages 需保留项目根目录 `functions/` 目录识别（默认开启）；上线后如上游 `www.aurellix.com` 对 Cloudflare 边缘转发有 WAF 限制，可查看 `/cw/api/chatwoot?action=presence` 返回码排查。
