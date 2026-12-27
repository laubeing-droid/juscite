# leaflet 1.9.4

- 官方 npm 原包 https://registry.npmjs.org/leaflet/-/leaflet-1.9.4.tgz ，版本和 integrity 固定在 viz/package-lock.json。
- BSD-2-Clause。原文来自 leaflet/LICENSE，同目录 LICENSE.txt 保留原字节。
- P09-W50 在 client/geo-map.tsx 使用原包脚本及 CSS，经 PREP-01 单次构建内联。图库未改，不从 CDN 获取。
