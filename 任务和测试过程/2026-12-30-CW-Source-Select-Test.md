# Aurellix Pay 在线客服「了解渠道」必填下拉项测试验收（2026-12-30）

## Plan
1. 在在线客服挂件 `build/cw/cw.js` 的 `#cw-identity-form`（「联系邮箱（选填）」下方）新增必填下拉项 `cw-visitor-source`（「了解渠道 *」），默认选中空值「请选择 / Please select」。
2. 收录需求截图中的 7 个渠道选项，采用稳定英文 `value`（`friend`、`xiaohongshu`、`douyin`、`wechat`、`other_online`、`offline`、`unsure`）以在中英文切换时保留已选值，并保留规范中文名 `canonical` 随 `action=start` 请求体提交（`source`、`meta.source`、`meta.sourceCode`）。
3. 在 `build/cw/cw.css` 补充 `.cw-label-row`、`.cw-required`、`.cw-select-empty`、`.cw-invalid`、`.cw-field-error` 样式。
4. 递增缓存版本号至 `?v=20261230`（`UPDATED_DATE = '2026-12-30'`），更新 `scripts/verify_geo.cjs` 并执行全量构建、校验与内存单元测试（暂不提交推送 GitHub）。

## Task List
- [x] 更新 `build/cw/cw.js`（双语词典、DOM、语言切换保留已选、必填校验与提交字段）
- [x] 更新 `build/cw/cw.css`（必填星号、空态占位灰字、错误红框与提示文案）
- [x] 更新 `scripts/build_geo.cjs`、`scripts/verify_geo.cjs`、`build/cw/index.html` 至 `?v=20261230`
- [x] 运行 `build_geo.cjs`、`verify_geo.cjs`、`node --check` 与 5 项内存单元测试
- [x] 追加原始提示词并归档本测试记录
- [ ] 待用户确认是否同步离线留言表单、本地浏览器预览或提交推送至 `origin/dev`

## Execute & Test
1. **构建与 GEO 校验**：
   - `node "AurellixPay_new_website\scripts\build_geo.cjs"` → `build` 生成 17 EN + 17 ZH = 34 HTML 页（`includeCw=true`）。
   - `node "AurellixPay_new_website\scripts\verify_geo.cjs"` → **`[verify_geo] PASSED: 1869, FAILED: 0`**（含 `cw-visitor-source` 及渠道词条断言、`?v=20261230` 校验及二次构建幂等性）。
   - `node --check "AurellixPay_new_website\build\cw\cw.js"` → 退出码 `0`。
2. **内存 DOM 单元测试（5 场景）**：
   - `1. Default option is 请选择 with 7 choices` — PASS
   - `2. Empty source blocks submit and displays inline error` — PASS
   - `3. Language switch updates label, placeholder, and visible error` — PASS
   - `4. Selection clears error and persists across language switch` — PASS
   - `5. Valid submit sends canonical source & sourceCode in payload` — PASS

## 浏览器实测验收（2026-12-30）
- 预览地址：`http://127.0.0.1:18088/zh/`（托管统一 `build/` 目录）。
- `GET /cw/api/chatwoot?action=presence` → **`200`** / **`{"online":true}`**，面板显示「坐席在线」。
- 表单结构与默认态：**通过**（「了解渠道 *」位于「联系邮箱（选填）」下方，默认选中空值「请选择」，7 项完整呈现）。
- 必填校验：**通过**（填 `Test`、不选渠道点击「开始聊天」无 `action=start` 发出，出现红框与提示「请选择您的了解渠道。」；选中「小红书」后错误立即清除）。
- 双语切换保留已选：**通过**（切换 `EN` 后标签为 `How did you hear about us?` 且选中值保持 `Xiaohongshu (RedNote)`；切回 `中文` 保持 `小红书`）。
- 真实 `action=start` 请求体抓包确认（会话 `#47`）：用户提交 `Bruce` / `PM-003@test.com` / `记不清/不确定` 时，请求 `POST /cw/api/chatwoot?action=start` 返回 **`200`**，载荷已包含 `source: "记不清/不确定"`、`sourceCode: "unsure"`。
- 录屏与截图归档于会话 Artifacts 目录（`recording.mp4`）。

## 后端对接提醒
- 前端已通过 `action=start` 请求体传入 `{ name, email, source: sourceLabel, meta: { ...visitorMeta(), source: sourceLabel, sourceCode } }`，本仓库 Cloudflare Pages Function `functions/cw/api/chatwoot.js` 会完整透传请求体。
- 因上游 `https://www.aurellix.com/cw/api/chatwoot` 后端不在本仓库内，需确认上游服务端已放行并记录 `source` 或 `meta.source` / `meta.sourceCode` 字段，方可在 Chatwoot 客服后台完整展示与统计。
