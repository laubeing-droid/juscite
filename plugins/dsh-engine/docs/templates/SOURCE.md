# docs/templates 来源登记（P02-W05）

| 文件 | 来源 | 说明 |
|---|---|---|
| `民间借贷起诉状模板.docx` | juscite-doc-worker-261205-v1.3.7 `source/resources/民间借贷起诉状模板.docx`（仓库无许可文件=NONE，未授予复制权，按业主 2026-12-08 取材方式照搬） | 字节复制，未改动。模板内为 Docxtemplater `{tag}` 语法（72 处正文标签），由 `upstream/doc-worker/main/services/complaintService.js` 的 PizZip+Docxtemplater 窄导出函数渲染；字段映射见该文件 `formToTemplateData`（pn_*/pl_*/att_*/dn_*/dl_*/tn_*/principal_*/interest_*/facts_* 等）。原标签语法不兼容现 Python docxtpl，按记录 A0991 不做语法转换。缺变量渲染为【待核实】并出 missingFields 清单（原 nullGetter 静默空串已改）。 |
