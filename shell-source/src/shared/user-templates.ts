/**
 * Shared types for user-created legal document templates
 * and the inline template-generation request face.
 *
 * #116 D08 死按钮清退（2026-11-24）：TemplateLearningRequest/Result 与
 * UserTemplate.learningStatus/learningError 随 templates:learn 死面退役——
 * 模板学习能力由 docs 插件 learn_template 工具承接（确定性 OOXML 结构抽取）。
 */

import { z } from 'zod'

/** User-confirmed party whose perspective the generated document must represent. */
export const DOCUMENT_SUBJECT_FIELD_ID = '__documentSubject'

/** Template field definition (same as LegalTemplateField in legal-templates.ts) */
export interface UserTemplateField {
  id: string
  label: string
  type: 'text' | 'textarea' | 'date' | 'select' | 'array'
  placeholder?: string
  options?: string[]
  required?: boolean
}

/** A user-created template stored on disk */
export interface UserTemplate {
  /** Unique id (uuid or timestamp-based) */
  id: string
  /** User-assigned name */
  name: string
  /** Optional description */
  description: string
  /** Category: always 'custom' */
  category: 'custom'
  /** Template content (Markdown with {{fieldName}} placeholders) */
  content: string
  /** Extracted field definitions */
  fields: UserTemplateField[]
  /** Legal basis if known */
  legalBasis?: string[]
  /** Path to the original uploaded file (if any) */
  sourceFile?: string
  /** ISO timestamp of creation */
  createdAt: string
  /** ISO timestamp of last modification */
  updatedAt: string
}

// B0-R1b R3（#165 S5 批尾）：TemplateSourceSaveRequest/Result 与壳本地 DOCX 侧车
// （templates:save-source / template-sources.json）一并退役——原件上传链保留
// （正文进 docs 模板库 + learn_template 学习域），壳不再留副本；旧用户数据文件留存。

/** Request to generate a document from a template + user materials */
export interface TemplateGenerateWithMaterialsRequest {
  /** The selected template */
  template: {
    id?: string
    name: string
    description: string
    content: string
    fields: UserTemplateField[]
    legalBasis?: string[]
    /** User-uploaded templates outrank hidden built-ins and autonomous drafting. */
    source?: 'user' | 'catalog'
  }
  /** Field values already filled by user */
  fieldValues: Record<string, string>
  /** New material files uploaded for this generation (raw text) */
  materials?: Array<{
    fileName: string
    content: string
  }>
  /** Free-form instructions from user */
  instructions?: string
}

/** Result of template-based generation */
export type TemplateGenerateWithMaterialsResult =
  | {
      ok: true
      content: string
      model?: string
    }
  | {
      ok: false
      message: string
    }

// ─── Zod schemas for IPC validation ───────────────────────────────────────

export const userTemplateFieldSchema = z.object({
  id: z.string().min(1).max(200),
  label: z.string().min(1).max(200),
  type: z.enum(['text', 'textarea', 'date', 'select', 'array']),
  placeholder: z.string().max(1000).optional(),
  options: z.array(z.string().max(200)).max(100).optional(),
  required: z.boolean().optional()
})

export const userTemplateSchema = z.object({
  id: z.string().min(1).max(200),
  name: z.string().min(1).max(200),
  description: z.string().max(2000),
  category: z.literal('custom'),
  content: z.string().max(50_000),
  fields: z.array(userTemplateFieldSchema).max(200),
  legalBasis: z.array(z.string().max(1000)).max(50).optional(),
  sourceFile: z.string().max(1000).optional(),
  // B0-R1b R3：sourceDocument 键随侧车退役（zod 非严格模式自动剥离旧记录残留键）。
  createdAt: z.string(),
  updatedAt: z.string()
})

export const templateGenerateWithMaterialsRequestSchema = z.object({
  template: z.object({
    id: z.string().max(200).optional(),
    name: z.string().min(1).max(200),
    description: z.string().max(2000),
    content: z.string().min(1).max(50_000),
    fields: z.array(userTemplateFieldSchema).max(200),
    legalBasis: z.array(z.string().max(1000)).max(50).optional(),
    source: z.enum(['user', 'catalog']).optional()
  }),
  fieldValues: z.record(z.string(), z.string().max(50_000)),
  materials: z
    .array(
      z.object({
        fileName: z.string().max(500),
        content: z.string().max(100_000)
      })
    )
    .max(20)
    .optional(),
  instructions: z.string().max(5000).optional()
})
