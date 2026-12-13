# P05-W03

mike · https://github.com/open-legal-products/mike · 72266139d777539ca8404b815402b87b19760d92。MIT，Copyright (c) 2026 Open Legal Products, Inc.。仓根 LICENSE 原文在 LICENSE.txt。

2026-12-13 将 backend/src/lib/courtlistener.ts 的 v4 查询参数、判例压缩、意见页、citation-lookup 和三字段查询改编到 legal/courtlistener.js。参考 backend/schema.sql 的 courtlistener_citation_index、src/modules/user/user.routes.ts / user.courtlistener.ts 的连接器状态和 src/modules/chat/engine/tools/courtlistenerTools.ts 五工具语义。去除 Supabase、R2 和外部缓存。采用宿主钥匙串、本机 SQLite、固定官方域名和 DNS/TLS 限制。只核单项意见文本，不判断法律效力。无附带数据、密钥或服务授权。
