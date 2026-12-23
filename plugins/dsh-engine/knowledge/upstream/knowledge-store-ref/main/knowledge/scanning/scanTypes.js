/**
 * 扫描服务核心类型定义 - Story 1.4: 案件目录扫描与文件监听
 *
 * 定义扫描服务所需的接口、类型和常量
 */
import { KNOWLEDGE_READABLE_EXTENSIONS, isKnowledgeReadableFile } from '../../../shared/knowledgeReadableTypes.shared.js';
// ============================================================================
// 支持的文件扩展名
// ============================================================================
/**
 * 支持索引的文件扩展名集合（PDF / Word / Excel / 文本 / CSV / 图片 OCR）。
 *
 * 清单单源在 `shared/knowledgeReadableTypes.shared.ts`：文件树右键「加入阅读」
 * 用同一份列表做前置提示，两处各留一套会漂移成「菜单能点、后台默默跳过」。
 */
export const SUPPORTED_EXTENSIONS = new Set(KNOWLEDGE_READABLE_EXTENSIONS);
/**
 * 检查文件扩展名是否支持
 */
export function isSupportedFile(filePath) {
    return isKnowledgeReadableFile(filePath);
}
/**
 * 默认去抖配置
 */
export const DEFAULT_DEBOUNCE_CONFIG = {
    delay: 1000, // 1秒去抖
    maxWait: 5000 // 最大等待5秒
};
