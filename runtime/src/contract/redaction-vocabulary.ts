/**
 * M06 token 词表 ↔ M07 privacy_rule 15 类 entity_type 双向映射（批1-04 #12）。
 *
 * 两侧出处（映射依据，非本文件发明）：
 *   - M06 token 词表：anonymizer 公开口径 mapping.py `_TOKEN_LIKE`
 *     （P-n\d+|ORG_\d+|LOC_\d+|ROLE_\d+|PROJ_\d+|DATE_\d+|ID_\d+|X_\d+|
 *     EMAIL_\d+|URL_\d+|HANDLE_\d+|PHONE_\d+|CONTACT_\d+|R_\d+），juscite 侧
 *     镜像在 modules/redaction-anonymizer.ts TOKEN_PATTERN；前缀语义 =
 *     mapping.py `_PREFIX`/`_CONTACT_PREFIX`/PERSON_NEW_PREFIX/OPAQUE_PREFIX +
 *     spans.py 闭集 9 category（person/org/location/role/project/date/
 *     contact/id/other）。
 *   - M07 15 类：技术储备原型 DEFAULT_REDACTION_STRATEGY.enabledTypes（OCR 时代契约），
 *     modules/privacy-vault.ts PRIVACY_RULE_TYPES 同值镜像（本文件 = 单一定义
 *     源，privacy-vault re-export）。
 *
 * 共享层落位：两模块均可 import contract（§5.4.2 红线管「模块目录不得 import
 * 其它模块目录」，contract 层既有先例 contract/types.js）。
 *
 * null 行（具名不冒充，无对应 = 不映射）：
 *   - secret/face/seal：face/seal 属视觉域（redaction-ocr.exe 二进制页面域，
 *     具名顺延不接）；secret 在 anonymizer 文本域无检测类（R 前缀 = policy=max
 *     全类型不透明 token，非 secret 专类）。
 *   - ROLE/PROJ/DATE/X/URL/HANDLE/CONTACT/R：15 类中无对应类（15 类是 OCR
 *     时代细粒度契约，词表是引擎闭集 9+contact 子类 category，两集不对称，
 *     不对称处不硬凑）。
 */

/** M07 privacy_rule entity_type 白名单 15 类（技术储备原型 enabledTypes 同序）。 */
export const PRIVACY_RULE_TYPES = [
  'person_name', 'organization', 'case_number', 'id_card', 'mobile', 'landline',
  'bank_card', 'email', 'address', 'passport', 'credit_code', 'vehicle_plate',
  'secret', 'face', 'seal',
] as const;

export type PrivacyRuleType = (typeof PRIVACY_RULE_TYPES)[number];

/** M06 token 前缀闭集（TOKEN_PATTERN 口径；P 含 P-n 新 token 与既有 P- 占位，
 * 与 redaction-anonymizer tokenType 的前缀提取同口径）。 */
export const TOKEN_PREFIXES = [
  'P', 'ORG', 'LOC', 'ROLE', 'PROJ', 'DATE', 'ID', 'X',
  'EMAIL', 'URL', 'HANDLE', 'PHONE', 'CONTACT', 'R',
] as const;

export type TokenPrefix = (typeof TOKEN_PREFIXES)[number];

/** M07 15 类 → M06 token 前缀（null = 词表无对应，具名不映射）。
 * id 族 4 类同落 ID（标识符族 spans.py CAT_ID"gov id, card, account"）；
 * mobile/landline 同落 PHONE（电话号族 mapping.py cn-mobile/phone-e164）；
 * person_name 落 P（token 实际形态 P-n\d+，前缀键归 P 与 tokenType 同口径）。 */
export const RULE_TYPE_TO_TOKEN_PREFIX: Record<PrivacyRuleType, TokenPrefix | null> = {
  person_name: 'P',
  organization: 'ORG',
  case_number: 'ID',
  id_card: 'ID',
  mobile: 'PHONE',
  landline: 'PHONE',
  bank_card: 'ID',
  email: 'EMAIL',
  address: 'LOC',
  passport: 'ID',
  credit_code: 'ID',
  vehicle_plate: 'ID',
  secret: null,
  face: null,
  seal: null,
};

/** M06 token 前缀 → M07 15 类（null = 15 类无对应，具名不映射）。
 * ID→id_card、PHONE→mobile 为多对一钉代表类：候选原值的细粒度类型在
 * anonymizer 进程内（M06 评审面只见假名 token），具名适配非检测复刻。 */
export const TOKEN_PREFIX_TO_RULE_TYPE: Record<TokenPrefix, PrivacyRuleType | null> = {
  P: 'person_name',
  ORG: 'organization',
  LOC: 'address',
  ROLE: null,
  PROJ: null,
  DATE: null,
  ID: 'id_card',
  X: null,
  EMAIL: 'email',
  URL: null,
  HANDLE: null,
  PHONE: 'mobile',
  CONTACT: null,
  R: null,
};

/** person 类专用前缀（mapping.py PERSON_NEW_PREFIX；P-n\d+ 形态）。 */
export const TOKEN_PERSON_NEW_PREFIX = 'P-n';
