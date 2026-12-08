/** 吸收套件登记处：每个施工包在 absorb-<组>.suite.mjs 末尾登记自己的一段。 */
export const sections = [];
export function section(id, title, body) {
  if (sections.some(s => s.id === id)) throw new Error('absorb_section_duplicate: ' + id);
  sections.push({ id, title, body });
}
