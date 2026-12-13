# P05-W03

OpenContracts · https://github.com/Open-Source-Legal/OpenContracts · 86e7653463ea06edb1732d38c07da24e1dbd30e6。MIT，Copyright (c) 2026 John Scrudato IV。仓根 LICENSE 原文在 LICENSE.txt。

2026-12-13 改编 opencontractserver/enrichment/{extractor,grammars,abbreviations,constants,authorities}.py。保留注册表与通用文法、缩写、候选键回退，改为包内相对导入，移除 Django、整站 registry 和 YAML 运行时依赖，受控启动参数提供别名、分类与补充缩写。baseline.json 节选 data/authority_mappings.yaml 中有行内别名的六个前缀，并非全库。

services/authority_mapping_loader.py、authority_equivalence_ingest.py、authority_frontier_service.py 的归属保护、双向无自环、按键领取与尝试记录语义适配到 legal/authorities.js，未带入 ORM。纯解析入口 legal/authority-worker.py 只读标准输入，在随包 Office Python 内运行，无网络、模型或 Django。
