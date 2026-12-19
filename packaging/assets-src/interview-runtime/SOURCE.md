# 要素式问卷离线运行时

## 来源与许可

[docassemble.base 1.10.18](https://github.com/jhpyle/docassemble/tree/12332fcfe7bc992cff96c4b4ab993949bb632412/docassemble_base/docassemble/base) 取自同一提交的本地公开克隆。上游 1041 件完整保留在 upstream/docassemble/base。MIT 许可原文取自同提交 docassemble_base/LICENSE.txt，置于 upstream/docassemble/LICENSE.txt。2026-12-14 按 P02-W11 修改下列文件。

- parse.py 在 Question 构造时拒绝未知指令并给源路径及块行号。on change 编译记录文件和行，执行异常抛出 DASourceError。未更换求解器、问题类、求值图、对象类或 500 层限制。
- util.py、filter/utils.py、filter/pandoc.py、pandoc.py、pdftk.py 将非问卷所需的 Twilio、Google Cloud、CairoSVG、pyzbar、convertapi、img2pdf 导入移到使用处，缺件返回带名称的 unavailable。此运行时不提供在线服务、图像条码、文件格式转换或 pandas 报表导出。
- pattern.py 关闭导入即下载语料逻辑。装配时从 Docassemble-Pattern 3.6.7 的 text/en/__init__.py 移除 WordNet 自动导入。保留六种语言的原词形运算，未提供 NLTK 语料或服务。原始发行包及其 BSD 许可见来源清单和 licenses/docassemble-pattern。

## 构建与分发

[CPython 3.12.10 Windows amd64 嵌入包](https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip) 随附 PSF 许可。sources.json 逐项记录原始版本、URL、文件名、SHA-256。requirements.txt 锁定 69 项依赖。原始文件存于 packaging/pip-wheels/interview。65 个 wheel 直接解包，Docassemble-Pattern、docopt、PyLaTeX、titlecase 四个纯 Python 源发行包只静态取模块及许可，不执行 setup。原 Python 模块可在独立 site 目录替换。保留各自许可和 dist-info。缺单独原文者补取如下。

- docxtpl 0.20.2 LGPL-2.1-only，取同版本 [上游许可](https://github.com/elapouya/python-docx-template/tree/1f143fbe86c19ecb28c3205d5f4b1547c7e2d7ad)，与既有 Office 组件所附原文相同。提供可修改的 Python 源码。
- [ordered-set MIT-LICENSE](https://github.com/rspeer/ordered-set/blob/master/MIT-LICENSE) 保留版权及授权原文。ua-parser-builtins 使用同项目 ua-parser 随附的 Apache-2.0 全文，Hyphenate 随原始 METADATA 声明 Public Domain。
- [oauth2client 4.1.3](https://files.pythonhosted.org/packages/a6/7b/17244b1083e8e604bf154cf9b716aecd6388acd656dd01893d0d244c94d9/oauth2client-4.1.3.tar.gz)、[user-agents 2.2.0](https://files.pythonhosted.org/packages/e3/e1/63c5bfb485a945010c8cbc7a52f85573561737648d36b30394248730a7bc/user-agents-2.2.0.tar.gz) 补取同版本源码发行包 LICENSE。

## 接入边界

b9x-repack 在镜像前调用 stage-interview-runtime.mjs，使用现有 Office Python 仅执行标准库装配脚本，将签入的问卷、原引擎和固定解释器装至独立 resources/interview-runtime。仅在三份问卷都能读出首题后替换目标目录。构建可单独运行以下命令。

```
node --input-type=module -e "import {stageInterviewRuntime} from './packaging/scripts/stage-interview-runtime.mjs';stageInterviewRuntime('packaging/out/app-dir/resources')"
```

业务入口为 cases/interview-worker.py --questionnaire。questions 下包含自编可信的中文问卷，输入为隔离 JSON 事件，求值重放无写案、发信或外部程序副作用。生产接口不接受外部任意 YAML、脚本、路径或模块名。Juscite 原有限问卷和会话文件处理仍按各自原有依赖加载。

## P02-W12 问卷翻译和词形

沿用 W11 同一公开提交，不改 upstream/docassemble/base/language。离线装配从 packaging/pip-wheels 的 et_xmlfile 2.0.0 和 openpyxl 3.1.5 纯 Python wheel 安装 XLSX 能力。锁定文件名和 SHA256 见 unpack-interview.py，原许可保留在各自 dist-info/LICENCE.rst 及 et_xmlfile 的 LICENCE.python。没有引入 Flask、在线翻译或本机 Python。

问卷作者区从同提交 docassemble_webapp/static 路径下的 cm6.js 适配，完整仓库相对路径为 docassemble_webapp/docassemble/webapp/static/app/cm6.js。原 MIT 及 CodeMirror、Lezer、键位和工具包许可见 licenses/docassemble-editor/LICENSE.txt。原分发文件未列内嵌依赖的精确版本，附带 webapp、Replit 键位、CodeMirror search/basic-setup 上游许可与 shell 已有对应模块的 LICENSE，不推断确切版本。

## P06-W09 本地学习（2026-12-14）

沿用 docassemble 1.10.18 上游 docassemble_webapp/pyproject.toml 的固定版本。PyPI 官方 Win64 CPython 3.12 或通用 wheel，按 PyPI 版本 JSON 的 SHA256 校验。narwhals 2.29.0、joblib 1.6.0、numpy 2.5.5、pandas 3.1.1、scikit-learn 1.9.1、scipy 1.18.1、threadpoolctl 3.8.0、cloudpickle 3.1.3（joblib 依赖，不接收 pickle）。原件在 packaging/pip-wheels/interview，sources.json 逐件列来源与摘要，许可、NOTICE 随原 wheel 内 dist-info 一并解包，含科学计算库嵌入组件。无安装脚本、运行时下载或在线推理。

[LIBSVM v322](https://github.com/cjlin1/libsvm/tree/v322) 来自补读源码/libsvm-v322/libsvm-322/windows/libsvm.dll（x64，259072 字节），原 COPYRIGHT 见 licenses/libsvm/LICENSE.txt。stage 复制到 site/docassemble_pattern/vector/svm/windows/libsvm-3.22/libsvm.dll。沿 W11 的 Docassemble-Pattern 3.6.7 原 sdist，在 unpack-interview.py 解包时修 vector/__init__.py 的 LIBSVM 概率映射，严格按 M.get_labels() 与 p[2][0] 配对。stage 通过 interview-worker.py --questionnaire-ml 执行三算法合成训练和预测。

## P12-W53 问卷作者区（2026-12-14）

沿用上列 docassemble 1.10.18 与 MIT 原许可。functions.py 未改，SHA256 08ce1f86a9af8d906da1fc299204cf7295fc3c7d259756affd2defee2f6ab9bd。保留 173 个函数定义与 136 项 __all__。只有受控表达式可调用开放子集，协作和身份由宿主传入。日期来自 dates.py，二维码沿 functions.py、filter/html.py、filter/docx.py 的真实过滤器。延迟导入 qrcode 8.2，缺件仅对应操作返回 qr_unavailable。Pillow 13.0.0、python-docx 1.2.0、reportlab 5.1.1 仍来自既有锁定轮子。

sources.json 和 requirements.txt 的原始包摘要与 unpack-interview.py 校验流程不变。以下为本次相对上一版本的文件 SHA256，包含前序适配。

| upstream/docassemble/base 下文件 | 修改前 | 修改后 |
| --- | --- | --- |
| parse.py | b66ec23316dc643bc9e614f508afec02d833bae5cdaf9329d9e1704d06e51821 | 8c9b46f2f8273d563a24072638a851dc33d34decd95cb02fae01ad428facf02a |
| filter/docx.py | 27c81391a13bcee0615fca07184a170cdc375c819990bc332cb519b9cf25a45f | bb62204c1ffb03e73adfc0955d6e52f23f28d812af79d135e1eef6d4925b12b2 |
| filter/html.py | 37f57c8a792b27176462a281277a9e4768ec88e671d75089edfa4ceedc56c149 | 775dc85f8be5c548a1eb986e6dc23827bbc5f6fe37015b5eef578d3d6c24548d |
| filter/pandoc.py | 2e484a8f85fdacbc471a33d54544967c682ff828ae7c2ee498d7823009f5c6db | c2fa9e939eb5ca25a7104ed3718543c40da219b6c1b725c73b946d75e0a42238 |
