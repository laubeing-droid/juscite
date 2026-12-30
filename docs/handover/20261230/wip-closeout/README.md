# 三条旧施工分支的处置与恢复

核查起点为 `3729575bdd325ca2a72d96c48b3a2e2c3a630507`。GitHub [全分页分支记录](branches-before.tsv) 与 Git 引用逐项相符。三条旧分支各自只有一个独有提交，各落后主线 134 个提交，父提交同为 `b71696eb35a243934b15b51430256532e33521d1`。逐个普通合并保留第二父提交，后续可直接从 main 取回原始补丁。原有产品功能、依赖、许可、哈希、探针及工作流均未改动。

| 原提交 | 逐路径证据 | 处置 |
|---|---|---|
| [3cdf0d856fc23d8cbbd6160f3cdbc9794a390733](191/) | #191 七个文件 | 保留主线装配、解包校验和完整声明。旧清单三处改写均未采用。 |
| [671f7454eb0eef642041769edabeaa21d0a86703](200/) | #200 一个文件 | 保留精确的字节长度、冲突头清理、原有请求限制和 #206 的 413 回包。 |
| [7a72899bef2489b6631c230c794ba045b85de7e7](210/) | #210 五个文件 | 保留现行组件和完整的模板可操作性检查。 |

## 既有 Windows 结果

[3729575b 的 Windows 作业 52705744516](https://github.com/laubeing-droid/juscite/actions/runs/52705744516) 整体失败。功能和 UI 72 通过、2 项环境不足。打包安装 25 通过、2 失败、1 未跑。三次冷启、试装、安装后律师流程、迁移、覆盖和卸载通过。独立清单 73,570 件，缺失、错配和多余均为零。应用清单 SHA-256 为 `dd7098db678f4921668890213db28eeb95c1e82736279e0ee0719c8de57f8089`，与[上次安装存档](../windows/52697442911/)相同。两次 NSIS 外壳的摘要不同。

- 冻结 verify.ps1 仍报缺失 3,705、错配 2,586、多余 4,025。原始归档仍缺。[取证范围](../historical/)与[旧差异对照](../windows/52697442911/audit/)保留。
- probe-b10-licenses 仍报 A2、A4、A5、A6。新增原件证据见 [#191](191/)，未变更任何授权或白名单。
- 真实 N-1 安装包、B9 原始文档和 Word/WPS COM 仍缺。[其他未验项与复验路径](../README.md)继续适用。本次仅做相关局部复验，无公开发版裁决。文档路径在 `.github/workflows/win-gates.yml` 的 push 忽略范围内。

## 从远端恢复原提交

在含完整历史的本仓执行。此处使用明确的第三次合并点，可在主线继续前进后复查。命令仅向新临时目录写出补丁。

```bash
set -euo pipefail
git fetch origin main
begin=3729575bdd325ca2a72d96c48b3a2e2c3a630507
base=b71696eb35a243934b15b51430256532e33521d1
end=$(git rev-list --first-parent --reverse "$begin..origin/main" | sed -n '3p')
test "$(git rev-parse "$end~3")" = "$begin"
git diff --exit-code "$begin" "$end" -- . ':(exclude)docs/handover/20261230/wip-closeout/**'
dest=$(mktemp -d)
while read -r ref sha; do
  if [ "$ref" = main ]; then continue; fi
  git merge-base --is-ancestor "$sha" "$end"
  test "$(git rev-parse "$sha^")" = "$base"
  git format-patch --stdout --binary -1 "$sha" > "$dest/${sha}.patch"
  git diff --stat "$base" "$sha"
done < docs/handover/20261230/wip-closeout/branches-before.tsv
```
