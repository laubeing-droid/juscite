# P01-W02 · Office Python 的 PDF 依赖

A1060 词级预览与后续 P10-W08 使用现有 Windows x64 CPython 3.11。离线安装源取自本仓 packaging/pip-wheels，新增的三件来自 PyPI 官方发布轮。保留发行包元数据、版权及 dist-info/licenses 许可原文。不分发 pip 生成的命令行脚本和编译缓存。

| 包 | 版本 | 许可文件位置 |
|---|---|---|
| [pypdf](https://pypi.org/project/pypdf/6.11.0/) | 6.11.0 | pypdf-6.11.0.dist-info/licenses |
| [pdfplumber](https://pypi.org/project/pdfplumber/0.11.10/) | 0.11.10 | pdfplumber-0.11.10.dist-info/licenses |
| [pdfminer.six](https://pypi.org/project/pdfminer.six/20260107/) | 20260107 | pdfminer_six-20260107.dist-info/licenses |
| cryptography | 50.0.2 | cryptography-50.0.2.dist-info/licenses |
| cffi | 2.1.1 | cffi-2.1.1.dist-info/licenses |
| pycparser | 3.12 | pycparser-3.12.dist-info/licenses |

目录均相对 python/Lib/site-packages。复用 Pillow 12.3、pypdfium2 5.15.2 与 charset-normalizer 3.5.1。pypdf 降级抽取不提供可用于涂黑的词框。
