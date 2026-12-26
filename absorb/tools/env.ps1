# absorb/absorb/tools/env.ps1 — #201 门禁 CWD 兼容垫片（2026-12-27 登记）。
# 门禁运行器以仓根 absorb/ 为 CWD 时，文档形式 `-File absorb/tools/env.ps1`
# 会按相对路径解析到本文件；此处转发到真身 ../../tools/env.ps1。真身内部以
# 自身 $PSScriptRoot 归一 repoRoot 并把子命令 CWD 设到仓根，语义与调用方
# CWD 无关；从工作区根调用时命中的是真身，本垫片不参与。
# 退出码：真身 dot-source 时其末尾 exit 若被作用域吞掉，由本文件末行
# `exit $LASTEXITCODE` 兜底透传（-Check=0；-cmd=子命令 $LASTEXITCODE）。
. (Join-Path $PSScriptRoot '..\..\tools\env.ps1') @args
exit $LASTEXITCODE
