---
name: weather
description: "Get current weather and forecasts (no API key required)."
description_zh: "查询天气预报，无需 API 密钥"
description_en: "Weather forecasts, no API key needed"
builtin: true
license: MIT
来源: 本产品自写技能（业主自有）
---

# Weather

Two free services, no API keys needed. 联网一律走本产品现有网络工具，不用 shell curl：
网页正文抓取用 **web-content-fetcher**（Jina Reader / Scrapling / web_fetch 三级降级），
需要完整网页访问或登录态时用 **web-access**；对应技能名即 `web-content-fetcher` 与 `web-access`。

约束（本包补丁，逐条遵守）：
- 地点按用户指定或已明确的行程地点；用户未明确时**不取精确定位**（不读 GPS/系统位置）。
- 仅按需查询，不在后台自动轮询；回复中注明**观测/预报时间与地点**；
  天气预报只作参考信息，**不作为停庭、交通或法定期限的认定事实**，不自动改庭期或期限。

## wttr.in (primary)

用 web-content-fetcher 抓取（URL 中的 `format` 参数决定返回格式）：

```
web-content-fetcher "https://wttr.in/London?format=3"
web-content-fetcher "https://wttr.in/London?format=%l:+%c+%t+%h+%w"
web-content-fetcher "https://wttr.in/London?T"
```

Format codes: `%c` condition, `%t` temp, `%h` humidity, `%w` wind, `%l` location

Tips:
- URL-encode spaces: `wttr.in/New+York`
- Airport codes: `wttr.in/JFK`
- Units: `?m` (metric) `?u` (USCS)
- Today only: `?1`, Current only: `?0`

## Open-Meteo (fallback, JSON)

主源失败或超时时回退到 Open-Meteo（JSON，经 web-content-fetcher 抓取并解析）；
两源都失败时如实报告失败原因，不编造天气结果：

```
web-content-fetcher "https://api.open-meteo.com/v1/forecast?latitude=51.5&longitude=-0.12&current_weather=true"
```
