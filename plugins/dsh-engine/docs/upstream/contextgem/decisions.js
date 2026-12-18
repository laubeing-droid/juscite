// P06-W05（A0848/A0849/A1177/A1178）：矩阵决策模型——封闭问题构造/答案转换/阈值/
// 拒答回退/概率校验与 aspect 归属编排。
// 来源：contextgem 1.7.0（Apache-2.0，20261206_克隆）
//   - internal/decisions.py：_build_concept_questions(162)/_build_aspect_questions(246)/
//     _convert_concept_answers(445)/_convert_aspect_answer(558)/_get_decision_threshold(605)/
//     _validate_answers(630)/_get_concept_question_name/_get_aspect_question_name +
//     _guard/清洗/概率校验辅助（677–1024）
//   - internal/base/decision_models.py：_get_answers_by_question_names(349)/
//     _get_option_probabilities_by_labels(443)/_ask_fallbacks_about_refused(1720–1952)/
//     _copy_aspect_for_fallback(289)/_get_sentence_position(271)/
//     _is_whole_paragraph_sentence(414)、_get_paragraph_text_for_aspects/
//     _get_sentence_text_for_aspects(319/358)
// 改法：转 ESM 导出纯函数；Python 对象/异常 → 普通对象与具名 code 的 Error；
// 模型调用/取消信号/持久步骤全部由 deps 注入（不复制任何 LLM 客户端）；概率/阈值/
// refused 子范围原样保留，NaN/Infinity/布尔概率拒收；复用的原文件不加文件头声明。
import {
  decisionAspectQuestionPrompt,
  decisionConceptQuestionPrompt,
} from './extraction-prompts.js'

export const DEFAULT_DECISION_THRESHOLD = 0.5
/** 原 litellm Decisions API 每请求最多题数（decision_models.py _get_answers）。 */
export const MAX_DECISION_QUESTIONS = 128
const MAX_ANSWER_CAP = 10000 // 保留常量为边界说明（响应答案上限，非法超大答案由调用方拒）

export class DecisionResponseError extends Error {
  constructor(message, code = 'invalid_decision_response', question = '') {
    super(message)
    this.name = 'DecisionResponseError'
    this.code = code
    this.question = question
  }
}

export class RefusedDecisionAnswerError extends DecisionResponseError {
  constructor(message, question = '') {
    super(message, 'answer_refused', question)
    this.name = 'RefusedDecisionAnswerError'
  }
}

function decisionError(code, question, message) {
  return new DecisionResponseError(`${code}${question ? ` [${question}]` : ''}: ${message}`, code, question ?? '')
}

function refusedError(question, message) {
  return new RefusedDecisionAnswerError(`answer_refused${question ? ` [${question}]` : ''}: ${message}`, question)
}

// ---------------------------------------------------------------------------
// 文本清洗（utils.py _clean_text_for_llm_prompt(preserve_linebreaks=False, strip_text=True)）
// ---------------------------------------------------------------------------
export function cleanTextForQuestion(text) {
  let value = String(text ?? '')
  value = value.replace(/[\u0000-\u0008\u000E-\u001F\u007F-\u009F]/g, '')
  value = value.replace(/[\t\r\n\f\v]+/g, ' ')
  value = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '')
  value = value.replace(/\s+/g, ' ')
  return value.trim()
}

function conceptKindOf(concept) {
  const raw = String(concept?.type ?? concept?.valueType ?? concept?.value_type ?? '').trim().toLowerCase()
  if (raw === 'bool' || raw === 'boolean') return 'bool'
  if (raw === 'labels' || raw === 'label') return 'labels'
  if (raw === 'rating') return 'rating'
  return ''
}

function unsupportedConceptError(concept) {
  const name = typeof concept?.name === 'string' ? concept.name : String(concept ?? '')
  return Object.assign(
    new TypeError(`unsupported_concept_type: Concept \`${name}\` 不能由决策模型抽取：只支持 Boolean、label 与 rating 概念`),
    { code: 'unsupported_concept_type', concept: name },
  )
}

function labelsOf(concept) {
  const labels = Array.isArray(concept?.labels) ? concept.labels : []
  if (labels.length < 2 || labels.some(label => typeof label !== 'string' || label.trim() === '')) {
    throw Object.assign(new Error('invalid_label_config: 标签概念需要至少 2 个非空标签'), { code: 'invalid_label_config' })
  }
  return labels.map(label => label.trim())
}

function classificationTypeOf(concept) {
  const raw = String(concept?.classificationType ?? concept?.classification_type ?? concept?.multi_label ?? 'multi_class').trim()
  if (concept?.multi_label === true) return 'multi_label'
  if (raw === 'multi_label' || raw === 'multi_class') return raw
  if (raw === 'multi-label') return 'multi_label'
  throw Object.assign(new Error('invalid_label_config: classificationType 只允许 multi_class 或 multi_label'), { code: 'invalid_label_config' })
}

function ratingScaleOf(concept) {
  const scale = concept?.ratingScale ?? concept?.rating_scale
  let start
  let end
  if (Array.isArray(scale) && scale.length === 2) {
    ;[start, end] = scale
  } else if (scale && typeof scale === 'object' && 'start' in scale && 'end' in scale) {
    start = scale.start
    end = scale.end
  } else {
    throw Object.assign(new Error('invalid_rating_scale: 评分概念需提供 [start, end] 或 {start, end} 整数对量表'), { code: 'invalid_rating_scale' })
  }
  if (typeof start !== 'number' || typeof end !== 'number' || !Number.isInteger(start) || !Number.isInteger(end)) {
    throw Object.assign(new Error('invalid_rating_scale: 评分量表起点与终点必须是整数'), { code: 'invalid_rating_scale' })
  }
  if (start < 0) throw Object.assign(new Error('invalid_rating_scale: 评分量表起点必须 >= 0'), { code: 'invalid_rating_scale' })
  if (end <= 0) throw Object.assign(new Error('invalid_rating_scale: 评分量表终点必须 > 0'), { code: 'invalid_rating_scale' })
  if (end <= start) throw Object.assign(new Error('invalid_rating_scale: 评分量表终点必须大于起点'), { code: 'invalid_rating_scale' })
  return { start, end }
}

// ---------------------------------------------------------------------------
// 问题构造
// ---------------------------------------------------------------------------

/** 概念问题名：C{position}，multi_label 每标签 C{position}-L{labelPosition}。 */
export function getConceptQuestionName(position, labelPosition = null) {
  if (!Number.isInteger(position) || position < 0) throw new TypeError('invalid_question_position: position 必须是非负整数')
  if (labelPosition === null || labelPosition === undefined) return `C${position}`
  if (!Number.isInteger(labelPosition) || labelPosition < 0) throw new TypeError('invalid_question_position: labelPosition 必须是非负整数')
  return `C${position}-L${labelPosition}`
}

/** aspect 问题名：A{position}。 */
export function getAspectQuestionName(position) {
  if (!Number.isInteger(position) || position < 0) throw new TypeError('invalid_question_position: position 必须是非负整数')
  return `A${position}`
}

/**
 * 形态/模型决策阈值：概念或 aspect 自身的 decision_threshold 覆盖模型的
 * decision_threshold（0 < threshold <= 1）；未设置回退模型阈值（默认 0.5）。
 */
export function getDecisionThreshold(instance, modelDecisionThreshold = DEFAULT_DECISION_THRESHOLD) {
  const own = instance?.decisionThreshold ?? instance?.decision_threshold
  const threshold = own === undefined || own === null ? modelDecisionThreshold : own
  if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold <= 0 || threshold > 1) {
    const name = typeof instance?.name === 'string' ? instance.name : ''
    throw decisionError('invalid_decision_threshold', name, 'decision threshold 必须是 (0, 1] 内的有限数值')
  }
  return threshold
}

function labelOptionsOf(concept) {
  return labelsOf(concept).map(label => ({ value: label, label }))
}

function ratingOptionsOf(scale) {
  const options = []
  for (let level = scale.start; level <= scale.end; level += 1) {
    options.push({ value: level, label: String(level), description: `${level} on a scale from ${scale.start} to ${scale.end}` })
  }
  return options
}

function conceptInstructions(concept, questionType, extra = {}) {
  return decisionConceptQuestionPrompt({
    questionType,
    conceptName: String(concept?.name ?? ''),
    conceptDescription: String(concept?.description ?? concept?.prompt ?? ''),
    ...extra,
  })
}

/**
 * 概念 → 封闭问题（A0848）：
 * - Boolean → predicate C{i}；
 * - Label multi_class → choice C{i}（每标签一选项）；
 * - Label multi_label → 每标签 predicate C{i}-L{j}；
 * - Rating → score C{i}（量表每整数一级，升序）。
 * 每题带模板生成 prompt、选项（predicate 为空数组）与阈值。
 */
export function buildConceptQuestions(concepts, options = {}) {
  if (!Array.isArray(concepts)) throw new TypeError('invalid_concepts: concepts 必须是数组')
  const modelThreshold = options.decisionThreshold ?? options.decision_threshold ?? DEFAULT_DECISION_THRESHOLD
  const questions = []
  concepts.forEach((concept, position) => {
    if (!concept || typeof concept !== 'object' || Array.isArray(concept)) {
      throw Object.assign(new TypeError(`invalid_concept: 概念 #${position} 必须是对象`), { code: 'invalid_concept' })
    }
    const kind = conceptKindOf(concept)
    if (!kind) throw unsupportedConceptError(concept)
    const threshold = getDecisionThreshold(concept, modelThreshold)
    if (kind === 'bool') {
      const instructions = conceptInstructions(concept, 'boolean')
      questions.push({
        name: getConceptQuestionName(position), kind: 'predicate', type: 'predicate',
        instructions, prompt: instructions, options: [], threshold, decisionThreshold: threshold,
        conceptPosition: position, conceptType: 'bool',
      })
      return
    }
    if (kind === 'labels') {
      const labels = labelsOf(concept)
      const classificationType = classificationTypeOf(concept)
      if (classificationType === 'multi_class') {
        const instructions = conceptInstructions(concept, 'multi_class')
        const opts = labelOptionsOf(concept)
        questions.push({
          name: getConceptQuestionName(position), kind: 'choice', type: 'choice',
          instructions, prompt: instructions, options: opts, threshold, decisionThreshold: threshold,
          conceptPosition: position, conceptType: 'labels', classificationType,
        })
      } else {
        labels.forEach((label, labelPosition) => {
          const instructions = conceptInstructions(concept, 'multi_label', { label })
          questions.push({
            name: getConceptQuestionName(position, labelPosition), kind: 'predicate', type: 'predicate',
            instructions, prompt: instructions, options: [], threshold, decisionThreshold: threshold,
            conceptPosition: position, conceptType: 'labels', classificationType, labelPosition, label,
          })
        })
      }
      return
    }
    const scale = ratingScaleOf(concept)
    const instructions = conceptInstructions(concept, 'rating', { ratingStart: scale.start, ratingEnd: scale.end })
    const opts = ratingOptionsOf(scale)
    questions.push({
      name: getConceptQuestionName(position), kind: 'score', type: 'score',
      instructions, prompt: instructions, options: opts, threshold, decisionThreshold: threshold,
      conceptPosition: position, conceptType: 'rating',
    })
  })
  return questions
}

/**
 * aspect → predicate 问题（A1178）：每题 name=A{i}，instructions 按
 * textUnit(paragraph|sentence)×hasAdditionalContext 四态分支生成；带阈值。
 */
export function buildAspectQuestions(aspects, hasAdditionalContext = false, textUnit = 'paragraph', options = {}) {
  if (!Array.isArray(aspects)) throw new TypeError('invalid_aspects: aspects 必须是数组')
  const unit = String(textUnit ?? 'paragraph')
  if (unit !== 'paragraph' && unit !== 'sentence') {
    throw Object.assign(new Error(`invalid_decision_text_unit: ${unit}`), { code: 'invalid_decision_text_unit' })
  }
  const modelThreshold = options.decisionThreshold ?? options.decision_threshold ?? DEFAULT_DECISION_THRESHOLD
  const contextFlag = hasAdditionalContext === true
  return aspects.map((aspect, position) => {
    if (!aspect || typeof aspect !== 'object' || Array.isArray(aspect)) {
      throw new TypeError(`invalid_aspect: aspect #${position} 必须是对象`)
    }
    const threshold = getDecisionThreshold(aspect, modelThreshold)
    const instructions = decisionAspectQuestionPrompt({
      textUnit: unit,
      hasAdditionalContext: contextFlag,
      aspectName: String(aspect.name ?? ''),
      aspectDescription: String(aspect.description ?? aspect.prompt ?? ''),
    })
    return {
      name: getAspectQuestionName(position), kind: 'predicate', type: 'predicate',
      instructions, prompt: instructions, options: [], threshold, decisionThreshold: threshold,
      aspectPosition: position,
    }
  })
}

// ---------------------------------------------------------------------------
// 段落/句子文本（A1178：四态 context 分支与整段单句判定）
// ---------------------------------------------------------------------------

function paragraphRawText(paragraph) {
  return String(paragraph?.rawText ?? paragraph?.raw_text ?? paragraph?.text ?? '')
}

function paragraphContext(paragraph) {
  return String(paragraph?.additionalContext ?? paragraph?.additional_context ?? '')
}

function sentenceRawText(sentence) {
  return typeof sentence === 'string' ? sentence : String(sentence?.rawText ?? sentence?.raw_text ?? sentence?.text ?? '')
}

function sentenceContext(sentence, paragraph) {
  if (typeof sentence === 'string') return paragraphContext(paragraph)
  const own = sentence?.additionalContext ?? sentence?.additional_context
  return own === undefined || own === null ? paragraphContext(paragraph) : String(own)
}

/** 段落判定文本：无上下文=原文；有上下文=带标签两段。 */
export function getParagraphTextForAspects(paragraph) {
  const text = cleanTextForQuestion(paragraphRawText(paragraph))
  const additionalContext = cleanTextForQuestion(paragraphContext(paragraph))
  if (!text || !additionalContext) return { text, hasAdditionalContext: false }
  return { text: `Paragraph: ${text}\n\nAdditional context of the paragraph: ${additionalContext}`, hasAdditionalContext: true }
}

/** 句子判定文本：句 + 所在段为上下文，附加句/段上下文按是否与段共享去重。 */
export function getSentenceTextForAspects(sentence, paragraph) {
  const sentenceText = cleanTextForQuestion(sentenceRawText(sentence))
  if (!sentenceText) return { text: '', hasAdditionalContext: false }
  const parts = [
    `Sentence: ${sentenceText}`,
    `Paragraph that the sentence is from: ${cleanTextForQuestion(paragraphRawText(paragraph))}`,
  ]
  const sContext = cleanTextForQuestion(sentenceContext(sentence, paragraph))
  const pContext = cleanTextForQuestion(paragraphContext(paragraph))
  if (sContext && sContext !== pContext) parts.push(`Additional context of the sentence: ${sContext}`)
  if (pContext) parts.push(`Additional context of the paragraph: ${pContext}`)
  return { text: parts.join('\n\n'), hasAdditionalContext: parts.length > 2 }
}

/** 整段恰一句且句文本=段文本、句上下文为空或同段上下文 → 可复用段答案。 */
export function isWholeParagraphSentence(paragraph) {
  const sentences = Array.isArray(paragraph?.sentences) ? paragraph.sentences : []
  if (sentences.length !== 1) return false
  const sentence = sentences[0]
  const sContext = cleanTextForQuestion(sentenceContext(sentence, paragraph))
  return cleanTextForQuestion(sentenceRawText(sentence)) === cleanTextForQuestion(paragraphRawText(paragraph))
    && (sContext === '' || sContext === cleanTextForQuestion(paragraphContext(paragraph)))
}

/** 句子在段内位置（按对象身份，退化为 index 属性）。 */
export function getSentencePosition(paragraph, sentence) {
  const sentences = Array.isArray(paragraph?.sentences) ? paragraph.sentences : []
  const identity = sentences.findIndex(item => item === sentence)
  if (identity >= 0) return identity
  const index = Number(sentence?.index)
  if (Number.isSafeInteger(index) && index >= 0 && index < sentences.length) return index
  return -1
}

// ---------------------------------------------------------------------------
// 答案读取与校验
// ---------------------------------------------------------------------------

export function isProbability(value) {
  return typeof value === 'number' && !Number.isNaN(value) && Number.isFinite(value) && value >= 0 && value <= 1
}

export function isRefusedAnswer(answers, questionName) {
  const answer = answers?.[questionName]
  return answer !== null && answer !== undefined && answer.refused === true
}

function getAnswerOf(answers, questionName, kind) {
  const answer = answers?.[questionName]
  if (answer === null || answer === undefined) throw decisionError('answer_missing', questionName, 'the answer is missing.')
  if (answer.refused === true) throw refusedError(questionName, 'the model refused to answer.')
  if (answer.kind !== kind) {
    throw decisionError('answer_kind_mismatch', questionName, `the answer is of the kind \`${answer.kind}\`, while the question is of the kind \`${kind}\`.`)
  }
  return answer
}

export function getPredicateProbability(answers, questionName) {
  const answer = getAnswerOf(answers, questionName, 'predicate')
  if (answer.probability === null || answer.probability === undefined) {
    throw decisionError('answer_missing_probability', questionName, 'the answer has no probability.')
  }
  if (!isProbability(answer.probability)) {
    throw decisionError('invalid_probability', questionName, 'the probability of the answer is not a number within [0, 1].')
  }
  return answer.probability
}

function offeredLabelsOf(options) {
  return (options ?? []).map(option => String(option.label ?? option.value))
}

function getOptionProbabilities(answers, questionName, kind, options) {
  const answer = getAnswerOf(answers, questionName, kind)
  const optionProbabilities = answer.optionProbabilities
  const isMap = optionProbabilities && typeof optionProbabilities === 'object' && !Array.isArray(optionProbabilities)
  if (!isMap || Object.keys(optionProbabilities).length === 0) {
    throw decisionError('answer_missing_options', questionName, 'the answer has no probabilities of the options.')
  }
  const optionLabels = offeredLabelsOf(options)
  const provided = Object.keys(optionProbabilities)
  if (provided.some(label => !optionLabels.includes(label))) {
    throw decisionError('answer_extra_option', questionName, `the answer has options that were not offered. Options offered: ${JSON.stringify(optionLabels)}.`)
  }
  const missing = optionLabels.filter(label => !Object.prototype.hasOwnProperty.call(optionProbabilities, label))
  if (missing.length > 0) {
    throw decisionError('answer_missing_option', questionName, `the answer has no probabilities of the options ${JSON.stringify(missing)}.`)
  }
  const probabilities = {}
  for (const option of options) {
    const label = String(option.label ?? option.value)
    const probability = optionProbabilities[label]
    if (!isProbability(probability)) {
      throw decisionError('invalid_probability', questionName, `the probability of the option \`${label}\` is not a number within [0, 1].`)
    }
    probabilities[String(option.value)] = probability
  }
  if (answer.chosenOption !== null && answer.chosenOption !== undefined && !optionLabels.includes(String(answer.chosenOption))) {
    throw decisionError('answer_chosen_option_not_offered', questionName, `the answer picks an option that was not offered. Options offered: ${JSON.stringify(optionLabels)}.`)
  }
  if (!Object.values(probabilities).some(value => value > 0)) {
    throw decisionError('answer_all_zero_probabilities', questionName, 'the probability of each option is zero, i.e. the answer has no usable probabilities of the options offered.')
  }
  return probabilities
}

function mostProbableValue(probabilities, options) {
  let bestKey = null
  let bestValue = -Infinity
  for (const [key, probability] of Object.entries(probabilities)) {
    if (probability > bestValue) {
      bestValue = probability
      bestKey = key
    }
  }
  const matched = (options ?? []).find(option => String(option.value) === bestKey)
  return matched ? matched.value : bestKey
}

/**
 * 概念答案 → 抽取项值与概率分布（A0848）：
 * - Boolean: p>=threshold 为 True，概率 {true: p, false: 1-p}；
 * - Label multi_class: 最高概率标签（并列取标签顺序第一个），概率按标签；
 * - Label multi_label: 各标签 predicate 概率 >= threshold 的标签（按标签顺序），否则无项；
 * - Rating: 最高概率等级（并列取量表升序第一个），概率按等级。
 * 阈值取概念自身覆盖否则参数；概率/选项非法具名拒绝。
 */
export function convertConceptAnswers(concept, position, answers, decisionThreshold = DEFAULT_DECISION_THRESHOLD) {
  const kind = conceptKindOf(concept)
  if (!kind) throw unsupportedConceptError(concept)
  const threshold = getDecisionThreshold(concept, decisionThreshold)
  if (kind === 'bool') {
    const probability = getPredicateProbability(answers, getConceptQuestionName(position))
    const probabilities = { true: probability, false: 1 - probability }
    return [probability >= threshold, probabilities]
  }
  if (kind === 'labels') {
    const labels = labelsOf(concept)
    const classificationType = classificationTypeOf(concept)
    if (classificationType === 'multi_class') {
      const options = labelOptionsOf(concept)
      const probabilities = getOptionProbabilities(answers, getConceptQuestionName(position), 'choice', options)
      return [[mostProbableValue(probabilities, options)], probabilities]
    }
    const probabilities = {}
    labels.forEach((label, labelPosition) => {
      probabilities[label] = getPredicateProbability(answers, getConceptQuestionName(position, labelPosition))
    })
    const selected = labels.filter(label => probabilities[label] >= threshold)
    return selected.length > 0 ? [selected, probabilities] : null
  }
  const scale = ratingScaleOf(concept)
  const options = ratingOptionsOf(scale)
  const probabilities = getOptionProbabilities(answers, getConceptQuestionName(position), 'score', options)
  return [mostProbableValue(probabilities, options), probabilities]
}

/**
 * aspect predicate 答案转换：refused → null（未决，不参与该 aspect）；
 * 否则 [probability >= threshold, {true: p, false: 1-p}]。
 */
export function convertAspectAnswer(position, answers, decisionThreshold = DEFAULT_DECISION_THRESHOLD) {
  const name = getAspectQuestionName(position)
  if (isRefusedAnswer(answers, name)) return null
  const probability = getPredicateProbability(answers, name)
  return [probability >= decisionThreshold, { true: probability, false: 1 - probability }]
}

/** 整批校验每題可被转换消费（acceptRefusals 为 aspect 题接受拒答）。 */
export function validateAnswers(questions, answers, acceptRefusals = false) {
  for (const question of questions) {
    if (acceptRefusals && isRefusedAnswer(answers, question.name)) continue
    if (question.kind === 'predicate') {
      getPredicateProbability(answers, question.name)
    } else {
      getOptionProbabilities(answers, question.name, question.kind, question.options ?? [])
    }
  }
}

/** 题 → 请求体形态（litellm/OpenAI Decisions 子集；不含阈值等本地字段）。 */
export function getRequestQuestion(question) {
  const base = {
    type: question.kind,
    name: question.name,
    instructions: question.instructions ?? question.prompt ?? '',
  }
  if (question.kind === 'predicate') return base
  const optionsKey = question.kind === 'choice' ? 'choices' : 'levels'
  const labelKey = question.kind === 'choice' ? 'value' : 'label'
  const options = (question.options ?? []).map(option => {
    const label = option.label ?? String(option.value)
    return {
      [labelKey]: labelKey === 'label' ? label : String(option.value),
      ...(option.description !== undefined && option.description !== null ? { description: option.description } : {}),
    }
  })
  return { ...base, [optionsKey]: options }
}

/**
 * 响应答案数组（litellm 位置对应）→ 按题名的答案映射。
 * refusal → refused 答案（题 kind）；probabilities 标签按返回值取（choice 读 value、
 * score 读 label），重复选项具名拒绝；其他形状不合格留待转换/校验具名拒绝。
 */
export function getOptionProbabilitiesByLabels(question, responseAnswer, labelAttrName = 'value') {
  const out = {}
  const list = Array.isArray(responseAnswer?.probabilities) ? responseAnswer.probabilities : null
  for (const optionProbability of list ?? []) {
    const label = optionProbability?.[labelAttrName]
    const key = String(label)
    if (Object.prototype.hasOwnProperty.call(out, key)) {
      throw decisionError('answer_repeated_option', question.name, 'the answer repeats an option.')
    }
    out[key] = optionProbability?.probability
  }
  return out
}

function normalizeOptionProbabilities(question, responseAnswer, labelAttrName, fallbackKey) {
  if (Array.isArray(responseAnswer?.probabilities)) {
    return getOptionProbabilitiesByLabels(question, responseAnswer, labelAttrName)
  }
  const source = responseAnswer?.probabilities ?? responseAnswer?.optionProbabilities ?? responseAnswer?.[fallbackKey]
  if (source && typeof source === 'object') return { ...source }
  return {}
}

/**
 * 原生/litellm 响应答案 → 按题名映射。支持两种输入：
 * 1) 数组：与 questions 位置对应，name 出现时必须一致；
 * 2) 对象映射：按题名取值（缺题留待转换时 answer_missing 具名拒绝）。
 */
export function getAnswersByQuestionNames(questions, responseAnswers) {
  if (!Array.isArray(questions) || questions.length === 0) {
    throw decisionError('invalid_questions', '', 'questions 必须是非空数组')
  }
  if (Array.isArray(responseAnswers)) {
    if (responseAnswers.length !== questions.length) {
      const position = Math.min(responseAnswers.length, questions.length - 1)
      throw decisionError('answer_count_mismatch', questions[position]?.name ?? '', `the response has ${responseAnswers.length} answers, while ${questions.length} questions were asked.`)
    }
    const answers = {}
    questions.forEach((question, index) => {
      const responseAnswer = responseAnswers[index] ?? {}
      const answerName = responseAnswer.name
      if (answerName !== null && answerName !== undefined && answerName !== '' && answerName !== question.name) {
        throw decisionError('answer_name_mismatch', question.name, 'the answer at the position of the question has another name.')
      }
      const type = responseAnswer.type ?? responseAnswer.kind
      if (type === 'refusal') {
        answers[question.name] = { name: question.name, kind: question.kind, refused: true }
        return
      }
      if (type === 'predicate' || type === 'bool') {
        answers[question.name] = {
          name: question.name, kind: 'predicate',
          probability: responseAnswer.probability ?? null, refused: false,
        }
        return
      }
      if (type === 'choice') {
        answers[question.name] = {
          name: question.name, kind: 'choice',
          optionProbabilities: normalizeOptionProbabilities(question, responseAnswer, 'value', 'choiceProbabilities'),
          chosenOption: responseAnswer.choice ?? responseAnswer.chosenOption ?? null, refused: false,
        }
        return
      }
      if (type === 'score') {
        answers[question.name] = {
          name: question.name, kind: 'score',
          optionProbabilities: normalizeOptionProbabilities(question, responseAnswer, 'label', 'scoreProbabilities'),
          refused: false,
        }
        return
      }
      throw decisionError('answer_unknown_type', question.name, 'the answer is of an unknown type.')
    })
    return answers
  }
  if (responseAnswers && typeof responseAnswers === 'object') {
    const answers = {}
    for (const question of questions) {
      if (!Object.prototype.hasOwnProperty.call(responseAnswers, question.name)) continue
      const responseAnswer = responseAnswers[question.name]
      if (!responseAnswer || typeof responseAnswer !== 'object') {
        throw decisionError('answer_unknown_type', question.name, 'the answer is not an object.')
      }
      const type = responseAnswer.type ?? responseAnswer.kind
      if (type === 'refusal') {
        answers[question.name] = { name: question.name, kind: question.kind, refused: true }
      } else if (type === 'predicate' || type === 'bool') {
        answers[question.name] = { name: question.name, kind: 'predicate', probability: responseAnswer.probability ?? null, refused: false }
      } else if (type === 'choice') {
        answers[question.name] = {
          name: question.name, kind: 'choice',
          optionProbabilities: normalizeOptionProbabilities(question, responseAnswer, 'value', 'choiceProbabilities'),
          chosenOption: responseAnswer.choice ?? responseAnswer.chosenOption ?? null, refused: false,
        }
      } else if (type === 'score') {
        answers[question.name] = {
          name: question.name, kind: 'score',
          optionProbabilities: normalizeOptionProbabilities(question, responseAnswer, 'label', 'scoreProbabilities'),
          refused: false,
        }
      } else {
        throw decisionError('answer_unknown_type', question.name, 'the answer is of an unknown type.')
      }
    }
    return answers
  }
  throw decisionError('answers_not_sequence', questions[0].name, 'the response has no sequence of answers.')
}

/** 按 questions 的每批 ≤ MAX_DECISION_QUESTIONS 切题（原每请求上限）。 */
export function chunkQuestions(questions, maxPerRequest = MAX_DECISION_QUESTIONS) {
  const size = Number.isSafeInteger(maxPerRequest) && maxPerRequest > 0 ? Math.min(maxPerRequest, MAX_DECISION_QUESTIONS) : MAX_DECISION_QUESTIONS
  const chunks = []
  const list = Array.isArray(questions) ? questions : []
  for (let index = 0; index < list.length; index += size) chunks.push(list.slice(index, index + size))
  return chunks
}

// ---------------------------------------------------------------------------
// 拒答子范围回退（A0849；decision_models.py _ask_fallbacks_about_refused 1720–1952）
// ---------------------------------------------------------------------------

/** 为回退模型复制 aspect：保留参数，清掉子 aspect/概念/items/引用与处理标记。 */
export function copyAspectForFallback(aspect) {
  let cloned = {}
  try { cloned = JSON.parse(JSON.stringify(aspect ?? {})) } catch { cloned = { ...(aspect ?? {}) } }
  return {
    ...cloned,
    id: aspect?.id,
    name: aspect?.name,
    description: aspect?.description,
    referenceDepth: aspect?.referenceDepth ?? aspect?.reference_depth ?? 'paragraphs',
    aspects: [],
    concepts: [],
    extractedItems: [],
    items: [],
    referenceParagraphs: [],
    referenceSentences: [],
    isProcessed: false,
    refusedParagraphIds: [],
    refusedSentenceIds: [],
  }
}

function paragraphIdOf(paragraph, index) {
  return String(paragraph?.uniqueId ?? paragraph?.unique_id ?? paragraph?.id ?? `P${index}`)
}

function sentenceIdOf(sentence, paragraph, paragraphIndex, sentenceIndex) {
  return String(sentence?.uniqueId ?? sentence?.unique_id ?? sentence?.id ?? `${paragraphIdOf(paragraph, paragraphIndex)}-S${sentenceIndex}`)
}

function aspectRefusedSummary(refused, aspects) {
  return (refused ?? []).map((entry, position) => ({
    aspectIndex: position,
    aspectName: aspects?.[position]?.name ?? '',
    paragraphs: (entry?.paragraphs ?? []).map(paragraph => ({ index: paragraph.index, text: paragraph.rawText ?? paragraph.raw_text ?? paragraph.text ?? '' })),
    sentences: (entry?.sentences ?? []).map(entry2 => ({
      paragraphIndex: entry2.paragraphIndex,
      sentenceIndex: entry2.sentenceIndex,
      text: entry2.text ?? '',
    })),
  }))
}

/**
 * 拒答子范围回退：按 fallback 顺序，仅对仍拒答的 aspect/段落/句子子范围请求备用
 * 抽取（备用只拿到被拒段落；已成功题目不重发），把备用在未决范围上的决定按来源
 * 重链接回原 bool/sentence 对象并加进 itemsOfAspects；备用也可拒答，传给下一个；
 * 取消立即停止且不进入下一备用。最后各 aspect items 按原文段落/句子顺序排序。
 *
 * deps.askFallback(fallback, { aspect, paragraphs, sourceParagraphs, signal, maxParagraphsToAnalyzePerCall })
 *   → { items?: [{ value?, referenceParagraphs|reference_paragraphs, referenceSentences|reference_sentences, probabilities?, ... }],
 *       refusedParagraphIds?, refusedSentenceIds?, usage?, model?, transport? }
 * 也接受等价形参 (async (fallback, job) => ...)。
 */
export async function askFallbacksAboutRefused(options = {}, deps = {}) {
  const aspects = Array.isArray(options.aspects) ? options.aspects : []
  const itemsOfAspects = Array.isArray(options.itemsOfAspects)
    ? options.itemsOfAspects.map(list => (Array.isArray(list) ? list : []))
    : aspects.map(() => [])
  const sourceParagraphs = Array.isArray(options.sourceParagraphs) ? options.sourceParagraphs : []
  const fallbacks = Array.isArray(options.fallbacks)
    ? options.fallbacks
    : (Array.isArray(deps.fallbacks) ? deps.fallbacks : [])
  const signal = deps.signal ?? options.signal
  const askFallback = deps.askFallback ?? options.askFallback
  const maxParagraphsToAnalyzePerCall = options.maxParagraphsToAnalyzePerCall ?? deps.maxParagraphsToAnalyzePerCall ?? 0
  const fallbackSourceId = options.sourceId ?? deps.sourceId ?? ''
  const fallbackSourceRevision = options.sourceRevision ?? deps.sourceRevision ?? 0
  const sourcePositions = new Map(sourceParagraphs.map((paragraph, position) => [paragraph, position]))
  const paragraphSourceIndex = paragraph => {
    if (sourcePositions.has(paragraph)) return sourcePositions.get(paragraph)
    const index = Number(paragraph?.index ?? paragraph?.paragraphIndex)
    return Number.isSafeInteger(index) ? index : 0
  }
  const undecidedOnAspects = (Array.isArray(options.refusedOnAspects) ? options.refusedOnAspects : []).map(refused => ({
    paragraphs: Array.isArray(refused?.paragraphs) ? refused.paragraphs.map(paragraph => ({
      ...paragraph,
      index: Number.isSafeInteger(Number(paragraph?.index)) ? Number(paragraph.index) : paragraphSourceIndex(paragraph),
    })) : [],
    sentences: Array.isArray(refused?.sentences) ? refused.sentences.map(entry => ({ ...entry })) : [],
  }))
  const hasRefusals = entry => entry.paragraphs.length > 0 || entry.sentences.length > 0
  const paragraphsBySourceIndex = new Map()
  for (const paragraph of sourceParagraphs) paragraphsBySourceIndex.set(paragraphSourceIndex(paragraph), paragraph)
  for (const entry of undecidedOnAspects) {
    for (const paragraph of entry.paragraphs) paragraphsBySourceIndex.set(paragraphSourceIndex(paragraph), paragraphsBySourceIndex.get(paragraphSourceIndex(paragraph)) ?? paragraph)
    for (const item of entry.sentences) {
      const pIndex = paragraphSourceIndex(item.paragraph ?? item.paragraphObject ?? sourceParagraphs[item.paragraphIndex] ?? { index: item.paragraphIndex })
      if (!paragraphsBySourceIndex.has(pIndex)) paragraphsBySourceIndex.set(pIndex, item.paragraph ?? sourceParagraphs[item.paragraphIndex] ?? { index: pIndex })
    }
  }
  const paragraphKey = paragraph => paragraphSourceIndex(paragraph)
  const sentenceKey = entry => `${paragraphKey(entry.paragraph ?? { index: entry.paragraphIndex })}:${Number.isSafeInteger(Number(entry.sentenceIndex)) ? Number(entry.sentenceIndex) : Number(entry.index ?? 0)}`
  const usageRecords = []
  const askedLog = []
  let cancelled = false
  let cancelledFallback = null
  const itemSourcePosition = item => {
    const rawParagraph = item?.paragraphIndex ?? item?.source?.paragraphIndex
    const paragraphIndex = Number.isSafeInteger(Number(rawParagraph)) && rawParagraph !== null && rawParagraph !== undefined
      ? Number(rawParagraph)
      : paragraphSourceIndex(item?.referenceParagraphs?.[0] ?? item?.reference_paragraphs?.[0] ?? item?.source?.paragraph ?? { index: 0 })
    const rawSentence = item?.sentenceIndex ?? item?.source?.sentenceIndex
      ?? item?.referenceSentences?.[0]?.index ?? item?.reference_sentences?.[0]?.index
      ?? item?.location?.sentenceIndex
    const sentenceIndex = rawSentence !== null && rawSentence !== undefined && Number.isSafeInteger(Number(rawSentence)) ? Number(rawSentence) : -1
    return [paragraphIndex, sentenceIndex]
  }
  const allSorted = () => {
    for (const items of itemsOfAspects) {
      items.sort((left, right) => {
        const [lp, ls] = itemSourcePosition(left)
        const [rp, rs] = itemSourcePosition(right)
        return lp - rp || ls - rs
      })
    }
  }
  for (const fallback of fallbacks) {
    if (signal?.aborted) { cancelled = true; cancelledFallback = fallback; break }
    const pending = []
    undecidedOnAspects.forEach((undecided, position) => { if (hasRefusals(undecided)) pending.push(position) })
    if (pending.length === 0) break
    for (const position of pending) {
      if (signal?.aborted) { cancelled = true; cancelledFallback = fallback; break }
      const undecided = undecidedOnAspects[position]
      const askedParagraphKeys = new Set()
      for (const paragraph of undecided.paragraphs) askedParagraphKeys.add(paragraphKey(paragraph))
      for (const entry of undecided.sentences) askedParagraphKeys.add(paragraphKey(entry.paragraph ?? { index: entry.paragraphIndex }))
      const fallbackParagraphs = [...askedParagraphKeys].sort((a, b) => a - b).map(index => paragraphsBySourceIndex.get(index)).filter(Boolean)
      const copy = copyAspectForFallback(aspects[position])
      askedLog.push({
        fallback: fallback?.id ?? fallback?.model ?? 'fallback',
        aspectIndex: position,
        aspectName: aspects[position]?.name ?? '',
        paragraphIndices: [...askedParagraphKeys].sort((a, b) => a - b),
        paragraphCount: fallbackParagraphs.length,
      })
      let outcome = null
      try {
        if (typeof askFallback !== 'function') {
          throw Object.assign(new Error('fallback_unavailable: 未注入 askFallback'), { code: 'fallback_unavailable' })
        }
        outcome = await askFallback(fallback, {
          aspect: copy,
          paragraphs: fallbackParagraphs,
          sourceParagraphs,
          signal,
          maxParagraphsToAnalyzePerCall,
        })
      } catch (error) {
        if (signal?.aborted || error?.code === 'cancelled' || error?.code === 'aborted' || error?.name === 'AbortError') {
          cancelled = true
          cancelledFallback = fallback
          break
        }
        outcome = null // 备用模型失败决定不了任何东西，试下一个
      }
      if (!outcome || outcome.ok === false) {
        if (outcome?.cancelled) { cancelled = true; cancelledFallback = fallback; break }
        if (outcome?.usage !== undefined) usageRecords.push({ fallback: fallback?.id ?? fallback?.model ?? 'fallback', aspectIndex: position, usage: outcome.usage, costKnown: outcome.costKnown ?? false })
        continue
      }
      usageRecords.push({
        fallback: fallback?.id ?? fallback?.model ?? 'fallback',
        aspectIndex: position,
        usage: outcome.usage ?? null,
        costKnown: outcome.costKnown ?? (outcome.usage?.costUsd !== undefined || outcome.usage?.cost !== undefined),
      })
      const refusedParagraphKeys = new Set((outcome.refusedParagraphIds ?? outcome.refused_paragraph_ids ?? []).map(value => {
        const numeric = Number(value)
        if (Number.isSafeInteger(numeric) && !String(value).includes(':')) return numeric
        return String(value)
      }))
      const refusedSentenceKeys = new Set((outcome.refusedSentenceIds ?? outcome.refused_sentence_ids ?? []).map(value => String(value)))
      const undecidedParagraphKeys = new Set(undecided.paragraphs.map(paragraphKey))
      const undecidedSentenceKeys = new Set(undecided.sentences.map(sentenceKey))
      for (const item of Array.isArray(outcome.items) ? outcome.items : []) {
        const refParagraphs = item.referenceParagraphs ?? item.reference_paragraphs ?? []
        if (!Array.isArray(refParagraphs) || refParagraphs.length === 0) continue
        const refSentences = item.referenceSentences ?? item.reference_sentences ?? []
        const paragraphIndex = paragraphSourceIndex(refParagraphs[0])
        const sentenceIndex = Array.isArray(refSentences) && refSentences.length > 0
          ? (Number.isSafeInteger(Number(refSentences[0]?.index)) ? Number(refSentences[0].index) : (Number.isSafeInteger(Number(item.sentenceIndex)) ? Number(item.sentenceIndex) : 0))
          : null
        const targetParagraphKey = undecidedParagraphKeys.has(paragraphIndex) || undecided.paragraphs.some(p => paragraphKey(p) === paragraphIndex) || fallbackParagraphs.some(p => paragraphKey(p) === paragraphIndex)
        const targetSentenceKey = sentenceIndex === null ? null : `${paragraphIndex}:${sentenceIndex}`
        if (!targetParagraphKey && !(targetSentenceKey && undecidedSentenceKeys.has(targetSentenceKey))) continue
        if (undecided.paragraphs.length > 0 && !undecided.paragraphs.some(p => paragraphKey(p) === paragraphIndex) && !(targetSentenceKey && undecidedSentenceKeys.has(targetSentenceKey))) continue
        const canonicalParagraph = paragraphsBySourceIndex.get(paragraphIndex) ?? refParagraphs[0]
        const canonicalSentence = sentenceIndex === null ? null
          : (Array.isArray(canonicalParagraph?.sentences) ? canonicalParagraph.sentences[sentenceIndex] : null)
        const itemSourceId = typeof item.sourceId === 'string' ? item.sourceId
          : (typeof item.source?.sourceId === 'string' ? item.source.sourceId : fallbackSourceId)
        const itemSourceRevision = item.sourceRevision !== undefined ? item.sourceRevision
          : (item.source?.sourceRevision !== undefined ? item.source.sourceRevision : fallbackSourceRevision)
        const {
          referenceParagraphs: _rp, reference_paragraphs: _rp2,
          referenceSentences: _rs, reference_sentences: _rs2,
          ...rest
        } = item
        const nextItem = {
          ...rest,
          ...(item.value === undefined ? {} : { value: item.value }),
          referenceParagraphs: [canonicalParagraph],
          ...(canonicalSentence ? { referenceSentences: [canonicalSentence] } : {}),
          source: {
            sourceId: itemSourceId,
            sourceRevision: itemSourceRevision,
            paragraphIndex,
            ...(sentenceIndex === null ? {} : { sentenceIndex }),
          },
          ...(itemSourceId !== '' ? { sourceId: itemSourceId } : {}),
          ...(itemSourceRevision !== undefined ? { sourceRevision: itemSourceRevision } : {}),
          paragraphIndex,
          ...(sentenceIndex === null ? {} : { sentenceIndex }),
          fallbackModel: outcome.model ?? fallback?.model ?? fallback?.id ?? 'fallback',
          transport: outcome.transport ?? 'fallback',
          autoAdmitted: false,
          status: 'candidate',
          relinked: true,
        }
        itemsOfAspects[position].push(nextItem)
      }
      const refusedParagraphList = undecided.paragraphs.filter(paragraph => {
        const key = paragraphKey(paragraph)
        return refusedParagraphKeys.has(key) || refusedParagraphKeys.has(String(paragraphIdOf(paragraph, key)))
      })
      const stillUndecidedParagraphKeys = new Set(refusedParagraphList.map(paragraphKey))
      const nextParagraphs = undecided.paragraphs.filter(paragraph => stillUndecidedParagraphKeys.has(paragraphKey(paragraph)))
      const nextSentences = []
      for (const entry of undecided.sentences) {
        const pKey = paragraphKey(entry.paragraph ?? { index: entry.paragraphIndex })
        const sKey = sentenceKey(entry)
        if (stillUndecidedParagraphKeys.has(pKey)) nextSentences.push(entry)
        else if (refusedSentenceKeys.has(sKey)) nextSentences.push(entry)
      }
      for (const paragraph of undecided.paragraphs) {
        if (stillUndecidedParagraphKeys.has(paragraphKey(paragraph))) continue
        const sentences = Array.isArray(paragraph.sentences) ? paragraph.sentences : []
        sentences.forEach((sentence, sentenceIndex) => {
          const sKey = `${paragraphKey(paragraph)}:${sentenceIndex}`
          const altKey = sentenceIdOf(sentence, paragraph, paragraphKey(paragraph), sentenceIndex)
          if (refusedSentenceKeys.has(sKey) || refusedSentenceKeys.has(altKey)) {
            if (!nextSentences.some(entry => sentenceKey(entry) === sKey)) {
              nextSentences.push({ paragraph, paragraphIndex: paragraphKey(paragraph), sentenceIndex, sentence })
            }
          }
        })
      }
      nextSentences.sort((left, right) => {
        const lp = paragraphKey(left.paragraph ?? { index: left.paragraphIndex })
        const rp = paragraphKey(right.paragraph ?? { index: right.paragraphIndex })
        return lp - rp || (left.sentenceIndex ?? 0) - (right.sentenceIndex ?? 0)
      })
      undecidedOnAspects[position] = { paragraphs: nextParagraphs, sentences: nextSentences }
    }
    if (cancelled) break
  }
  allSorted()
  const undecided = undecidedOnAspects.map((entry, position) => ({
    aspectIndex: position,
    aspectName: aspects[position]?.name ?? '',
    paragraphs: entry.paragraphs.map(paragraph => ({ index: paragraphKey(paragraph), text: paragraph.rawText ?? paragraph.raw_text ?? paragraph.text ?? '' })),
    sentences: entry.sentences.map(entry2 => ({
      paragraphIndex: paragraphKey(entry2.paragraph ?? { index: entry2.paragraphIndex }),
      sentenceIndex: entry2.sentenceIndex,
      text: entry2.sentence ? sentenceRawText(entry2.sentence) : (entry2.text ?? ''),
    })),
  }))
  return {
    ok: true,
    cancelled,
    ...(cancelled ? { cancelledFallback: cancelledFallback?.id ?? cancelledFallback?.model ?? 'fallback', code: 'cancelled' } : {}),
    undecidedOnAspects,
    undecided,
    itemsOfAspects,
    usage: usageRecords,
    asked: askedLog,
    refused: aspectRefusedSummary(undecidedOnAspects, aspects),
  }
}

// ---------------------------------------------------------------------------
// aspect 归属编排（A1178/A0849）
// ---------------------------------------------------------------------------

function normalizeAspectParagraphs(paragraphs) {
  return (Array.isArray(paragraphs) ? paragraphs : []).map((paragraph, paragraphIndex) => {
    const normalized = {
      index: paragraphIndex,
      rawText: paragraphRawText(paragraph),
      additionalContext: paragraphContext(paragraph),
      pageNumbers: Array.isArray(paragraph?.pageNumbers) ? paragraph.pageNumbers.slice() : (Array.isArray(paragraph?.page_numbers) ? paragraph.page_numbers.slice() : []),
      customData: paragraph?.customData ?? paragraph?.custom_data ?? null,
      sentences: [],
    }
    if (Array.isArray(paragraph?.sentences)) {
      normalized.sentences = paragraph.sentences.map((sentence, sentenceIndex) => {
        const text = sentenceRawText(sentence)
        return {
          index: sentenceIndex,
          rawText: text,
          additionalContext: sentenceContext(sentence, paragraph),
          customData: typeof sentence === 'object' && sentence !== null ? (sentence.customData ?? sentence.custom_data ?? null) : null,
        }
      })
    }
    return normalized
  })
}

function normalizeResponseEnvelope(response) {
  const value = response ?? {}
  const answers = value.answers ?? value.body?.answers ?? value.raw?.answers ?? (Array.isArray(value) ? value : null)
  return {
    answers,
    raw: value.raw ?? value.body ?? response ?? null,
    usage: value.usage ?? value.body?.usage ?? value.raw?.usage ?? null,
    model: value.model ?? null,
    transport: value.transport ?? 'plain',
    threadId: value.threadId ?? '',
    turnId: value.turnId ?? '',
    cached: value.cached === true,
    costKnown: value.costKnown ?? (value.usage?.costUsd !== undefined || value.usage?.cost !== undefined),
  }
}

function normalizeAnswerMap(questions, answersPayload, raw) {
  if (answersPayload === null || answersPayload === undefined) {
    if (Array.isArray(raw)) return getAnswersByQuestionNames(questions, raw)
    if (raw && typeof raw === 'object' && (Array.isArray(raw.answers) || Array.isArray(raw.body?.answers))) {
      return getAnswersByQuestionNames(questions, raw.answers ?? raw.body.answers)
    }
    throw decisionError('answers_not_sequence', questions[0]?.name ?? '', 'the response has no sequence of answers.')
  }
  return getAnswersByQuestionNames(questions, answersPayload)
}

/**
 * 逐批发送问题（每批 ≤ maxQuestionsPerRequest，默认 128；绝不每题一次），合并答案。
 * deps.ask({ text, questions, stage, meta, signal }) → 响应对象（answers/raw/usage/model/transport）。
 * 取消在每批前/后检查，抛 { code:'cancelled' }。
 */
async function askQuestionBatches(questions, text, deps, context = {}) {
  const signal = context.signal ?? deps.signal
  const maxPerRequest = context.maxQuestionsPerRequest ?? MAX_DECISION_QUESTIONS
  const chunks = chunkQuestions(questions, maxPerRequest)
  const merged = {}
  const batches = []
  for (let index = 0; index < chunks.length; index += 1) {
    if (signal?.aborted) throw Object.assign(new Error('cancelled'), { code: 'cancelled' })
    const chunk = chunks[index]
    if (typeof deps.ask !== 'function') {
      throw Object.assign(new Error('decision_channel_unavailable: 未注入决策请求通道'), { code: 'decision_channel_unavailable' })
    }
    const envelope = normalizeResponseEnvelope(await deps.ask({
      text, questions: chunk, stage: context.stage ?? 'concept', meta: context.meta ?? {}, signal,
      ...(context.requestIndex !== undefined ? { requestIndex: context.requestIndex } : {}),
      ...(context.batchNo !== undefined ? { batchNo: index } : {}),
    }))
    if (signal?.aborted) throw Object.assign(new Error('cancelled'), { code: 'cancelled' })
    const answers = normalizeAnswerMap(chunk, envelope.answers, envelope.raw)
    validateAnswers(chunk, answers, context.acceptRefusals === true)
    for (const [name, answer] of Object.entries(answers)) merged[name] = answer
    batches.push({
      stage: context.stage ?? 'concept',
      batchNo: index,
      questionNames: chunk.map(question => question.name),
      raw: envelope.raw,
      answers,
      usage: envelope.usage,
      model: envelope.model,
      transport: envelope.transport,
      threadId: envelope.threadId,
      turnId: envelope.turnId,
      cached: envelope.cached === true,
      costKnown: envelope.costKnown,
    })
  }
  return { answers: merged, batches }
}

/**
 * aspect 归属决策编排（A1178/A0849）：
 * 1) 逐段 predicate（按段上下文变体只建一次问题）→ 各 aspect 阈值判定；达到阈值的
 *    sentence 深度 aspect 才逐句细分（整段单句且上下文同复用段答案，不再请求；重复句
 *    按真实段/句位置回填不串）；每批最多 128 题分组，非每题一次；
 * 2) refusal 记为未决（refused 明细含段/句与原文顺序），不擦其他已成功 aspect；
 * 3) 有 fallbacks/askFallback 且存在未决时调用 askFallbacksAboutRefused 只补未决子范围，
 *    取消立即停止且不进入下一备用；
 * 4) 返回 items（候选、不自动入案）带原文位置/sourceId/sourceRevision/页码、
 *    probabilities/threshold/coverage/batches（raw 整批响应保留）。
 */
export async function runAspectDecisions(input = {}, deps = {}) {
  const aspects = Array.isArray(input.aspects) ? input.aspects : []
  const paragraphs = normalizeAspectParagraphs(input.paragraphs ?? input.source?.paragraphs ?? [])
  const sourceId = input.sourceId !== undefined ? String(input.sourceId) : String(input.source?.sourceId ?? '')
  const sourceRevision = Number(input.sourceRevision ?? input.source?.sourceRevision ?? 0) || 0
  const modelThreshold = input.modelThreshold ?? deps.modelThreshold ?? DEFAULT_DECISION_THRESHOLD
  const signal = deps.signal ?? input.signal
  const acceptRefusals = true
  const resultBase = {
    mode: input.mode ?? deps.mode ?? 'plain',
    transport: deps.transport ?? 'plain',
    model: deps.model ?? null,
    aspects: aspects.map((aspect, aspectIndex) => ({
      aspectIndex,
      id: aspect?.id,
      name: aspect?.name ?? '',
      referenceDepth: aspect?.referenceDepth ?? aspect?.reference_depth ?? 'paragraphs',
      threshold: getDecisionThreshold(aspect, modelThreshold),
      items: [],
    })),
  }
  const refusedOnAspects = aspects.map(() => ({ paragraphs: [], sentences: [] }))
  const itemsOfAspects = aspects.map(() => [])
  const batches = []
  const coverage = {
    paragraphsAsked: 0,
    paragraphsRefused: 0,
    paragraphRequests: 0,
    sentenceRequests: 0,
    sentencesAsked: 0,
    sentencesRefused: 0,
    wholeParagraphReused: 0,
    batches: 0,
    questionCount: 0,
    answeredQuestions: 0,
    refusedQuestions: 0,
  }
  const thresholdOf = aspectIndex => resultBase.aspects[aspectIndex].threshold
  const aspectDepthOf = aspectIndex => {
    const aspect = aspects[aspectIndex]
    const depth = aspect?.referenceDepth ?? aspect?.reference_depth ?? 'paragraphs'
    return depth === 'sentences' ? 'sentences' : 'paragraphs'
  }
  try {
    // ---- 1. 段落阶段：只对非空段建 unit；同一 hasAdditionalContext 变体共享问题 ----
    const paragraphVariants = new Map()
    const paragraphUnits = []
    for (const paragraph of paragraphs) {
      const { text, hasAdditionalContext } = getParagraphTextForAspects(paragraph)
      if (!text) continue
      if (!paragraphVariants.has(hasAdditionalContext)) {
        paragraphVariants.set(hasAdditionalContext, buildAspectQuestions(aspects, hasAdditionalContext, 'paragraph', { decisionThreshold: modelThreshold }))
      }
      paragraphUnits.push({
        paragraph,
        text,
        hasAdditionalContext,
        questions: paragraphVariants.get(hasAdditionalContext),
        answers: {},
        location: ` on paragraph ${paragraph.index + 1} of ${paragraphs.length} (index ${paragraph.index})`,
      })
    }
    const paragraphAnswersByIndex = new Map()
    // 单元数量通常 1..n，每个单元的题共享同一批分组；按单元分批调用，每批题数 ≤ 128
    for (let unitIndex = 0; unitIndex < paragraphUnits.length; unitIndex += 1) {
      const unit = paragraphUnits[unitIndex]
      const asked = await askQuestionBatches(unit.questions, unit.text, deps, {
        signal, stage: 'aspect-paragraph', acceptRefusals, maxQuestionsPerRequest: input.maxQuestionsPerRequest,
        meta: { location: unit.location, paragraphIndex: unit.paragraph.index, unitIndex },
      })
      coverage.paragraphsAsked += 1
      coverage.questionCount += unit.questions.length
      coverage.answeredQuestions += Object.values(asked.answers).filter(answer => !answer.refused).length
      coverage.refusedQuestions += Object.values(asked.answers).filter(answer => answer.refused).length
      coverage.paragraphRequests += asked.batches.length
      batches.push(...asked.batches)
      unit.answers = asked.answers
      paragraphAnswersByIndex.set(unit.paragraph.index, unit.answers)
    }
    // ---- 2. 句阶段：仅对段判定达到阈值的 sentence 深度 aspect 发句请求 ----
    const sentenceAnswersByParagraph = new Map()
    const sentenceVariants = new Map()
    const sentenceRefusedKeys = aspects.map(() => new Set())
    const paragraphRefusedPrincipal = aspects.map(() => new Set())
    for (const unit of paragraphUnits) {
      const paragraph = unit.paragraph
      const answers = unit.answers
      const aspectPositions = []
      for (let position = 0; position < aspects.length; position += 1) {
        let converted
        try { converted = convertAspectAnswer(position, answers, thresholdOf(position)) } catch (error) {
          if (error?.code === 'answer_refused') { refusedOnAspects[position].paragraphs.push(paragraph); paragraphRefusedPrincipal[position].add(paragraph.index); coverage.paragraphsRefused += 1; continue }
          throw error
        }
        if (converted === null) {
          refusedOnAspects[position].paragraphs.push(paragraph)
          paragraphRefusedPrincipal[position].add(paragraph.index)
          coverage.paragraphsRefused += 1
          continue
        }
        if (converted[0] && aspectDepthOf(position) === 'sentences') aspectPositions.push(position)
      }
      if (aspectPositions.length === 0) continue
      // 整段单句且上下同：复用段答案，不发句请求
      if (isWholeParagraphSentence(paragraph)) {
        const sentence = paragraph.sentences[0]
        const reusedAnswers = {}
        for (const position of aspectPositions) {
          const name = getAspectQuestionName(position)
          if (Object.prototype.hasOwnProperty.call(answers, name)) reusedAnswers[name] = answers[name]
        }
        const list = sentenceAnswersByParagraph.get(paragraph.index) ?? []
        list.push({ sentence, sentenceIndex: 0, answers: reusedAnswers, reusedWholeParagraph: true })
        sentenceAnswersByParagraph.set(paragraph.index, list)
        coverage.wholeParagraphReused += 1
        continue
      }
      for (let sentenceIndex = 0; sentenceIndex < paragraph.sentences.length; sentenceIndex += 1) {
        const sentence = paragraph.sentences[sentenceIndex]
        const { text, hasAdditionalContext } = getSentenceTextForAspects(sentence, paragraph)
        if (!text) continue
        if (!sentenceVariants.has(hasAdditionalContext)) {
          sentenceVariants.set(hasAdditionalContext, buildAspectQuestions(aspects, hasAdditionalContext, 'sentence', { decisionThreshold: modelThreshold }))
        }
        const allQuestions = sentenceVariants.get(hasAdditionalContext)
        const questions = aspectPositions.map(position => allQuestions[position])
        const asked = await askQuestionBatches(questions, text, deps, {
          signal, stage: 'aspect-sentence', acceptRefusals, maxQuestionsPerRequest: input.maxQuestionsPerRequest,
          meta: {
            location: ` on sentence ${sentenceIndex + 1} of ${paragraph.sentences.length} of paragraph ${paragraph.index + 1} of ${paragraphs.length} (index ${paragraph.index})`,
            paragraphIndex: paragraph.index, sentenceIndex, aspectPositions,
          },
        })
        coverage.sentencesAsked += 1
        coverage.questionCount += questions.length
        coverage.answeredQuestions += Object.values(asked.answers).filter(answer => !answer.refused).length
        coverage.refusedQuestions += Object.values(asked.answers).filter(answer => answer.refused).length
        coverage.sentenceRequests += asked.batches.length
        batches.push(...asked.batches)
        const list = sentenceAnswersByParagraph.get(paragraph.index) ?? []
        list.push({ sentence, sentenceIndex, answers: asked.answers, reusedWholeParagraph: false })
        sentenceAnswersByParagraph.set(paragraph.index, list)
        for (const position of aspectPositions) {
          if (isRefusedAnswer(asked.answers, getAspectQuestionName(position))) sentenceRefusedKeys[position].add(`${paragraph.index}:${sentenceIndex}`)
        }
      }
    }
    // ---- 3. 结果 items：按原文段/句顺序回填，概率/阈值/来源可查，候选未入案 ----
    for (let position = 0; position < aspects.length; position += 1) {
      const threshold = thresholdOf(position)
      for (const unit of paragraphUnits) {
        const paragraph = unit.paragraph
        if (paragraphRefusedPrincipal[position].has(paragraph.index)) continue
        let converted
        try { converted = convertAspectAnswer(position, unit.answers, threshold) } catch (error) {
          if (error?.code === 'answer_refused') { refusedOnAspects[position].paragraphs.push(paragraph); paragraphRefusedPrincipal[position].add(paragraph.index); continue }
          throw error
        }
        if (converted === null) {
          refusedOnAspects[position].paragraphs.push(paragraph)
          paragraphRefusedPrincipal[position].add(paragraph.index)
          continue
        }
        if (!converted[0]) continue
        if (aspectDepthOf(position) === 'sentences') {
          const sentenceAnswers = sentenceAnswersByParagraph.get(paragraph.index) ?? []
          for (const entry of sentenceAnswers) {
            let sentenceConverted
            try { sentenceConverted = convertAspectAnswer(position, entry.answers, threshold) } catch (error) {
              if (error?.code === 'answer_refused') {
                refusedOnAspects[position].sentences.push({ paragraph, paragraphIndex: paragraph.index, sentenceIndex: entry.sentenceIndex, sentence: entry.sentence, text: entry.sentence.rawText })
                coverage.sentencesRefused += 1
                continue
              }
              throw error
            }
            if (sentenceConverted === null) {
              refusedOnAspects[position].sentences.push({ paragraph, paragraphIndex: paragraph.index, sentenceIndex: entry.sentenceIndex, sentence: entry.sentence, text: entry.sentence.rawText })
              coverage.sentencesRefused += 1
              continue
            }
            if (!sentenceConverted[0]) continue
            itemsOfAspects[position].push({
              aspectIndex: position,
              aspectName: aspects[position]?.name ?? '',
              value: entry.sentence.rawText,
              textUnit: 'sentence',
              sourceId,
              sourceRevision,
              paragraphIndex: paragraph.index,
              sentenceIndex: entry.sentenceIndex,
              pageNumbers: paragraph.pageNumbers.slice(),
              probabilities: sentenceConverted[1],
              threshold,
              reusedWholeParagraphAnswer: entry.reusedWholeParagraph === true,
              ...(paragraph.additionalContext ? { additionalContext: paragraph.additionalContext } : {}),
              status: 'candidate',
              autoAdmitted: false,
              transport: resultBase.transport,
            })
          }
          continue
        }
        itemsOfAspects[position].push({
          aspectIndex: position,
          aspectName: aspects[position]?.name ?? '',
          value: paragraph.rawText,
          textUnit: 'paragraph',
          sourceId,
          sourceRevision,
          paragraphIndex: paragraph.index,
          pageNumbers: paragraph.pageNumbers.slice(),
          probabilities: converted[1],
          threshold,
          ...(paragraph.additionalContext ? { additionalContext: paragraph.additionalContext } : {}),
          status: 'candidate',
          autoAdmitted: false,
          transport: resultBase.transport,
        })
      }
    }
    let fallback = null
    let undecided = null
    const fallbackSignals = (Array.isArray(input.fallbacks) ? input.fallbacks.length : 0) > 0 || typeof deps.askFallback === 'function'
    if (fallbackSignals && refusedOnAspects.some(entry => entry.paragraphs.length > 0 || entry.sentences.length > 0)) {
      const knownUndecided = refusedOnAspects.map(entry => ({ paragraphs: entry.paragraphs.slice(), sentences: entry.sentences.slice() }))
      fallback = await askFallbacksAboutRefused({
        aspects,
        itemsOfAspects,
        refusedOnAspects: knownUndecided,
        sourceParagraphs: paragraphs,
        sourceId,
        sourceRevision,
        fallbacks: Array.isArray(input.fallbacks) ? input.fallbacks : (deps.fallbacks ?? []),
      }, {
        askFallback: deps.askFallback,
        signal,
        maxParagraphsToAnalyzePerCall: deps.maxParagraphsToAnalyzePerCall ?? input.maxParagraphsToAnalyzePerCall ?? 0,
      })
      undecided = fallback.undecided
      if (fallback.cancelled) {
        return {
          ok: false, cancelled: true, code: 'cancelled', error: '已取消（不进入下一备用）',
          ...resultBase, aspects: resultBase.aspects.map((aspect, index) => ({ ...aspect, items: itemsOfAspects[index] })),
          items: itemsOfAspects, batches, coverage, refused: { original: aspectRefusedSummary(refusedOnAspects, aspects), undecided },
          fallback, partial: true,
        }
      }
    } else if (refusedOnAspects.some(entry => entry.paragraphs.length > 0 || entry.sentences.length > 0)) {
      undecided = refusedOnAspects.map((entry, position) => ({
        aspectIndex: position,
        aspectName: aspects[position]?.name ?? '',
        paragraphs: entry.paragraphs.map(paragraph => ({ index: paragraph.index, text: paragraph.rawText })),
        sentences: entry.sentences.map(item => ({ paragraphIndex: item.paragraphIndex, sentenceIndex: item.sentenceIndex, text: item.text ?? '' })),
      }))
    }
    coverage.batches = batches.length
    return {
      ok: true,
      cancelled: false,
      ...resultBase,
      aspects: resultBase.aspects.map((aspect, index) => ({ ...aspect, items: itemsOfAspects[index] })),
      items: itemsOfAspects,
      batches,
      coverage,
      refused: {
        original: aspectRefusedSummary(refusedOnAspects, aspects),
        ...(undecided ? { undecided } : {}),
      },
      ...(fallback ? { fallback: { usage: fallback.usage, asked: fallback.asked, cancelled: fallback.cancelled === true } } : {}),
      candidatesOnly: true,
      autoAdmitted: false,
    }
  } catch (error) {
    if (signal?.aborted || error?.code === 'cancelled' || error?.code === 'aborted' || error?.name === 'AbortError') {
      return {
        ok: false, cancelled: true, code: 'cancelled', error: '已取消',
        ...resultBase, aspects: resultBase.aspects.map((aspect, index) => ({ ...aspect, items: itemsOfAspects[index] })),
        items: itemsOfAspects, batches, coverage,
        partial: itemsOfAspects.some(items => items.length > 0),
      }
    }
    return {
      ok: false, code: error?.code || 'decision_failed', error: String(error?.message ?? error).slice(0, 300),
      ...(error?.question ? { question: error.question } : {}),
      items: itemsOfAspects, batches, coverage,
    }
  }
}
