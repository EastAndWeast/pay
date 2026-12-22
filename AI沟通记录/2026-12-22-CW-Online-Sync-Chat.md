# 沟通记录：在线客服方案 A 接入与线上地址对齐（2026-12-22）

## 用户需求
1. 反馈线上 `https://pay.tianao1128.xyz/zh/` 顶部仍显示「咨询顾问」，未生效「在线客服」。
2. 提供线上主站 `https://www.aurellix.com/` 要求查看在线客服实际地址。
3. 确认采用 **方案 A**（Cloudflare Pages Function 同域反代 + 将 `cw/` 同步至 `build/`），并要求排查线上其他地址与本地 Demo 差异并一并修正，便于直接部署使用。

## 关键发现
1. 线上 `pay.tianao1128.xyz` 部署的是 `build/`（此前不含 `cw/`，按钮为「咨询顾问」），而在线客服仅存在于 `build_v2/`。
2. 线上 `https://www.aurellix.com/` 与 `https://rail.aurellix.com/` 当前运行同一套 Vite + React SPA，均已启用同套自研 `cw` 挂件（`/cw/api/chatwoot`），但上游接口未返回 `Access-Control-Allow-Origin` 跨域头，无法直接跨站调用。
3. **关键地址差异**：此前本地（以及静态镜像生成脚本）将 `RWA 平台` 指向 `https://www.aurellix.com/`，而线上真实 RWA 平台已迁至 **`https://rwa.aurellix.com/`**（`www.aurellix.com` 当前实际托管的是 Pay 站）。
4. 其他地址经核验均与本地一致：`docs.rail.aurellix.com/`（中文根路径）、`/en/`（英文）、`demo.rail.aurellix.com`、`merchant.rail.aurellix.com/`、`testflight.apple.com/join/DFSw6TPa`、`download.aurellix.com`、`t.me/cs_aurellix`、`info@aurellix.com`。另外发现 `docs.rail.aurellix.com/zh/` 与 `www.aurellix.com/download` 线上均无效（本地已避开）。

## 已执行修改与技术决策
- 新增 [chatwoot.js](file:///d:/ShuangXiangTongBu/Aurellix/1.产品&开发/3.原型/Aurellix/Aurellix%20client（最新）/AurellixPay_new_website/functions/cw/api/chatwoot.js) 作为 Cloudflare Pages Function 同域反代（白名单 `action` + `GET/POST/HEAD/OPTIONS` + 过滤请求头/响应头 + `no-store` + 支持 `CW_UPSTREAM_URL` 环境变量覆盖）。
- 同步 `cw/` 至 `build/cw/`，升级 `cw.js` 支持 `window.__CW_API_BASE__` 配置优先；`build/` 全量接入 `cw.css` / `cw.js` 并将文案统一为「咨询客服」。
- `serve_v2.cjs` 默认改为代理至 `https://www.aurellix.com/cw/api/chatwoot`（支持 `CW_UPSTREAM_URL` 覆盖为本地 `127.0.0.1:18080`）。
- 全量迁移 `RWA 平台` 链接与 `WALLET_SITE_URL` 至 `https://rwa.aurellix.com/`（双语带 `?lang=zh` / `?lang=en`）；Schema.org `Organization.sameAs` 同时保留 `https://www.aurellix.com/` 与 `https://rwa.aurellix.com/`。
- 扩展 `verify_geo.cjs` 并通过全部 3540 项校验、Function 14 项单测及本地代理对线上 `action=presence` 的真实 HTTP 200 探活。

## 待确认事项
- 本次修改已全部就绪并留在本地，待用户确认后提交推送至 GitHub `origin/dev` 触发 Cloudflare Pages 部署。
- **提醒**：先前推送的 `7213aa4` 中包含 `build/` 更新，线上 `pay.tianao1128.xyz` 部署目录是否为 `build/` 及是否启用根目录 `functions/` 需在 Cloudflare Pages 后台一并留意（推送后访问 `https://pay.tianao1128.xyz/cw/api/chatwoot?action=presence` 即可验证）。
