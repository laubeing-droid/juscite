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

## P11-W02 表单、压缩和合卷

Office 内置 Python 的 Lib/site-packages 新增 docxcompose 2.2.0（4teamwork AG，MIT）和 Babel 2.19.0（Babel Team，BSD-3-Clause；另保留 babel/locale-data/LICENSE.unicode），用于 Composer.append 顺序合并 DOCX。只收本机同版本纯 Python 分发中逐件核对 dist-info/RECORD 的 1199 个文件，保留对应 dist-info/licenses/LICENSE、METADATA，排除脚本、缓存和本机安装记录。原发行页 https://pypi.org/project/docxcompose/2.2.0/ 和 https://pypi.org/project/Babel/2.19.0/ 。保留原字节，未宣称已从网络复核 wheel 签名。
