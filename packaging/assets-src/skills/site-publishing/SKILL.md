---
name: site-publishing
description: 从选定文章生成可离线预览的个人/律所静态网站产物并按用户显式确认导出发布包
license: MIT
来源: 本产品自写技能（业主自有）
---

# site-publishing

从现 `docs` 已定稿文章生成个人或律所静态网站本地产物（首页、栏目页、响应式样式、相对路径图片目录与 `manifest.json`），支持离线预览与手机宽度检查，并严格遵循「发布 = 用户显式动作、禁止自动外发」原则。

## 工作流程

1. **选定文章**：选定现 `docs` 文档 ID 及对应定稿 Markdown（`articles: [{docId, title, section, bodyMd, images?}]`），并保持原稿可追溯。
2. **填写站点配置**：配置 `siteId`、`siteName`、`sections`、`outputDir` 与可选 `ownerProfile`（如执业号、业绩、阅读量、简介）。
   - 未提供的执业号/业绩/阅读量必须留空：生成器输出待填占位注释（如 `<!-- 待填：执业号 -->`）或中性待填标记，**严禁凭空生成虚假数字或执业信息**。
3. **运行生成器**：执行本目录标准库脚本（零第三方依赖）：
   ```
   py -X utf8 packaging/assets-src/skills/site-publishing/scripts/build_site.py --config <site-config.json> --output <outputDir>
   ```
   产出目录包含：
   - `index.html`（站点名、栏目导航、文章卡片与简介占位）
   - `section-<n>.html`（按栏目生成的独立页面，含文章正文与相对路径图片引用）
   - `style.css`（响应式样式，适配手机宽度）
   - `assets/`（图片资源，仅使用相对路径 `assets/<filename>`，禁止本机绝对路径进入交付网页）
   - `manifest.json`（含 `siteId`、`generatedAt`、`articles: [docId...]` 与各文件 SHA-256，供重开一致性校验）
   - 同名文件覆盖前自动备份为 `.bak`。
4. **离线预览检查**：在无外网环境下打开 `index.html` 与全部 `section-<n>.html`，核对导航跳转、图片加载、手机宽度布局与待填占位；把整个输出目录换到另一目录后仍可离线预览。
5. **显式确认导出 / 发布**：
   - 仅当用户显式传入 `--confirm-export`（或交互确认）时，`manifest.json` 才记录 `confirmExport: true` 并在 `publish-log.jsonl` 追加一次显式确认记录，视为「已导出发布包」。
   - 多站点场景通过 `siteId` 锁定目标目录；若目标目录现有 `manifest.json` 属于不同 `siteId`，具名拒绝覆盖（`site_id_mismatch`）并保留既有文件。
   - 若用户明确选择通过已授权入口推送（例如合成回环验收端点），必须同时显式传入 `--publish-url` 与 `--confirm-publish`；默认仅允许回环地址，非回环地址须用户另行显式授权（`--allow-external-publish`）。

## 硬性约束与负向边界

- **禁止自动外发**：生成静态站过程绝不发起任何网络上传请求、不设后台定时上传任务、不内嵌任何供应商部署 SDK。
- **失败保留本地**：输出目录不可写（`output_not_writable`）、离线/连接失败（`publish_offline`）或认证失败（`publish_auth_failed`）时一律具名报错（退出码 1），本地已生成文件与既有 `.bak` 备份完整保留。
- **不做额外供应商平台假设**：不默认购买域名、不修改 DNS、不公开客户材料；外部部署只经由用户显式选择的已授权入口操作。
