# SOURCE — upstream/docassemble（P01-W52 问卷会话文件模型复制原件）

- 来源仓库：docassemble（jhpyle/docassemble，**MIT**，Copyright (c) 2015-2026
  Jonathan Pyle），克隆版本 `__version__ = "1.10.18"`；克隆目录
  `竞品情报工作区/产品/juscite线/2-观察/docassemble/20261206_克隆/docassemble/`。
- 来源许可：MIT——本目录 `LICENSE.txt` 为该仓库根 LICENSE 全文原样复制。
- 复制日期：2026-12-10（施工包 P01-W52）。

## 复制件（1 件；三个文件类段逐字 + 宿主投影段）

| 本目录文件 | 来源文件 | 改动 |
|---|---|---|
| base/util.py | docassemble_base/docassemble/base/util.py | 见该文件头注：DAFile 6315–7314 / DAFileCollection 7317–7567 / DAFileList 7570–7847 三个类段逐字（保持原类名/继承/编号 variant/list 委托语义与行段注释），另随取同文件 fix_* 698–731、DATemplate 8152–8199；DAObject/DAList 基类只取三形态实际调用的方法面（原文逐字）；hooks 分发改 backend 注入（install_file_backend），Celery/OCR/S3/qpdf/pandoc/pikepdf 页抽取/docx 渲染/requests 直连下载触即具名 backend_unavailable；this_thread 为 contextvars 同字段投影；secure_filename 因原件依赖 werkzeug 按公开行为等价内联。另有 error.py/error 类、generate_key.py/random_string、functions.py/get_uid·get_gathering_mode、docassemble_webapp utils/filenames.py/三个 secure_filename·get_ext_and_mimetype 纯函数随取（secure_filename 为等价内联）。 |

## 义务

- 上游 MIT 许可保留（LICENSE.txt）；本目录文件及其改产物按上游许可登记，
  不得标成其他许可。
- 逐文件改动说明见 `base/util.py` 文件头注；插件级登记见
  `plugins/dsh-engine/PROVENANCE.md`「cases 包 P01-W52」节。

## 运行时接线（不在本目录）

`cases/interview-worker.py`（JSON worker：install_file_backend 绑定本作业
session file map、SavedFile 本机投影、PDF 页数探测失败保 unknown）、
`cases/interviews.js`（interview_files/interview_leases 两表与授权下载面）——
登记见 plugins/dsh-engine/PROVENANCE.md。

## 邮件与传真

P14-W56 / A0518、A0523。docassemble 12332fcfe7bc992cff96c4b4ab993949bb632412 的 docassemble_webapp/docassemble/webapp/mail/{helpers,azure_mail,mailgun_mail,sendgrid_mail}.py 与 fax/{telnyx,clicksend}.py。MIT 许可原文见 LICENSE.txt。

后端分派、邮件地址与附件转换、传真请求和回执验证在 cases/mail.js、mail-graph.js、mail-worker.py、fax.js 中适配。不依赖 Flask、Celery 或另一个发件队列。Graph 采用 OAuth2 客户端凭据，202 只表示通道接纳。传真需部署者配置 faxMedia.url 的 HTTPS 限时媒体端点，接收二进制 PDF 与 x-expires-in 秒数，返回同源 url 和 expires_at 时间，最长十分钟。未配置时拒绝发送，无本地文件路径或临时目录发布。
