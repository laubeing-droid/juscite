# P14-W02 · 团队成员与对象授权

mike 72266139d777539ca8404b815402b87b19760d92，MIT，许可原文见 LICENSE.txt。backend/src/lib/orgs.ts、access.ts、contentAccess.ts、orgs.preferences.ts、orgs.memberDataPolicy.ts、orgs.logo.ts 的成员层级、邀请、授权和政策行为在 workspace/team-access.js 改为本机 SQLite 事务，访问凭据复用 access.js，密钥校验见 api-keys.js。不引入 SaaS、RPC 或外发邮件。
