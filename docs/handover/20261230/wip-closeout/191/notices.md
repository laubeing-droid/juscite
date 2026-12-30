# #191 随包声明核查

`3cdf0d85` 新增的声明在 `3729575b` 均已保留。共同祖先 `b71696eb` 列 61 项。旧分支重生成后列 69 项，含 §12 和 §13。主线 `12b0c57f` 曾只列 61 项和 §13，`e17a39ce` 已恢复并补全。无需回移旧稿或改许可。

以下行号同时适用于 `packaging/THIRD-PARTY-NOTICES.md` 和 `packaging/assets-src/document/THIRD-PARTY-NOTICES.md`。各版本两份同字节。

| 旧分支行 | 主线行 | 实证 |
|---|---|---|
| 3、5、12–80 | 3、5、12–153 | 旧 69 项按名称、版本、许可、URL 四字段和 wheel 文件字节全部匹配。主线另列 interview 下 73 个路径。 |
| 21、38、45、48、50、51、52、60 | 21、111、118、121、123、124、125、133 | 顺序对应新增的 docxtpl、lxml、opencv-python-headless、packaging、pdfminer.six、pdfplumber、pikepdf、pypdf。各版本及许可见 wip-wheels.tsv。 |
| 150–154 | 216–220 | §12 Flint Chart MCP 1.2.0 及 resvg、canvas 两个原生依赖均在。196 包实为顶层 184、嵌套 12。来源 SOURCE.md 第 7 行写 196 顶层，现行声明已准确区分。 |
| 155–161 | 221–227 | §13 逐字保留。zod 4.6.7 MIT、semver 7.8.6 ISC、node-pty 1.1.0 MIT 的原件为 LICENSE，传递依赖 node-addon-api 7.1.1 MIT 的原件为 LICENSE.md。 |

`packaging/scripts/gen-notices.mjs` 第 197–201 行对应现 199–203，第 202–208 行对应现 204–210。后者为旧分支相对共同祖先新增的完整 §13。旧第 93 行只枚举顶层，现 94–97 行递归。旧第 112 行写入生成时刻，现 121 行使用稳定标题。

分别从两个提交导出生成器和素材，在临时目录各运行两次。旧版每次与提交仅第 3 行时间不同，原始摘要见 receipt.json。现行两次与提交及 Windows 52697442911 安装声明均为 `357b731b…`。实编译壳并调用 stageShellDeps，四包许可文件与源包一致。Windows 清单中 142 个 wheel、Flint 目录 8,620 个文件和 node-pty 解包目录 265 个文件逐件对应。其余三个壳包只验证到临时装配，未独立解开 Windows ASAR。本项不裁决再分发授权。

在 `3729575b` 根目录用已有 shell-source 依赖和 unzipper 0.12.5 复跑。脚本只向新建的临时目录写入，首行输出该目录。

```bash
JUSCITE_TOOLS_ROOT=/path/to/tools python3 /path/to/compare.py
```
