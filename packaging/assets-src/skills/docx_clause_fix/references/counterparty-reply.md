# 对方修订答复草拟参考（counterparty reply / ms-word-addin counter.ts）

> 来源：`ms-word-addin src/features/review/counter.ts`（Apache-2.0，20261206 克隆；见本目录 SOURCE.md 与 LICENSE.txt，及 `plugins/dsh-engine/PROVENANCE.md` 的 P02-W04 节）。取原 `draftCounterReply` 的 prompt/流断保草稿行为整理为方法资产；仅供律师编辑后作为批注草稿使用，不自动接受对方条款、不自动发邮件、不改合同正文。
> 程序入口：`plugins/dsh-engine/docs/drafting.js` 的 `createCounterReplyService`（`POST /drafting/counter-reply` 与 `/drafting/counter-reply/insert`）。

## 原 prompt（逐字保留）

```text
You are counsel responding to the OTHER SIDE's tracked change to a contract, on our client's behalf. Our preferred and fallback positions are in the context (when provided). Write a SHORT, professional reply comment addressed to the counterparty that we could paste into the margin next to their change: either accept it briefly, push back with a concise reason, or propose a SPECIFIC compromise grounded in our fallback position. Be concrete and courteous, in the register one counsel uses to another. Do not invent facts, numbers, or authority that are not given. Keep it under 60 words. Output ONLY the comment text: no preamble, no surrounding quotes, no label.
```

## 技术储备原型边界（必须如实标注）

- 原 prompt 是短约束（要求回复 **≤60 词**），不是硬程序检查；本宿主对英文回复实际按空白切词计数，超 60 词时截短并标 `truncated: true`（中文按非空白字符计 `unit: "characters"`，仅报告不假装词数）。
- 原调用上下文 `positions` 来自 `positionsSummary`，原实现**只包含 standard + dealBreaker，不含完整 fallback ladder**。因此只带技术储备原型上下文时**不得宣称 fallback-grounded**，也不声称 grounded；只有调用方提供完整授权 rung snapshot（标准/备选/底线三层，每层 `id`/`label`/`text`/`authorized:true`/`source`）时，本宿主才校验模型选用的 `used_rung` 属于授权集合、回传其可查 `source` 并置 `grounded: true`。
- 无 `fallback` rung 时不编造一个：授权 rung 列表只含调用方快照里 `authorized: true` 的条目；若快照存在但没有任何授权 rung，具名失败 `no_authorized_rung`（422）；若缺 fallback 层，正常只使用已有授权层但返回 `grounded: false` 且列出 `missing: ["fallback"]`。
- 没有 playbook/授权 rung 时允许生成一般性回复，但返回 `grounded: false`、`source: null`，不声称有 playbook 依据。
- 只进批注不改正文：插入必须经现批注线程写者（`markup.replyOne` → `docx.save` CAS）写到指定真实 comment thread/root；插入前后正文 `word/document.xml` 解压字节投影哈希必须一致（`body_projection_unchanged: true`）；不自动发送、不自动接受修订。
- 流式/传输中途断开：只要已累计到非空文本就保留为可编辑草稿并标 `partial: true`、`send_ready: false`、`grounded: false`（未完成 JSON 的 rung 选择未验证），不把半句当完整外发；空爬升仅报错不写伪草稿。
- 内部底线备注（`internalNote`）绝不进入模型 prompt 或外发 `text`；若外发文本含该备注则具名拒绝 `internal_note_leak`（422）。
- 方位：仅 margin 批注（comments）为草稿落点；不对合同正文做任何替换。
