import { ulid } from 'ulidx';
/**
 * Generate a ULID for cross-domain primary keys.
 * Use for: cases, knowledge entries, wakeup packs, ai review drafts, etc.
 * Do NOT use for internal join tables (use INTEGER AUTOINCREMENT instead).
 */
export function generateId() {
    return ulid();
}
