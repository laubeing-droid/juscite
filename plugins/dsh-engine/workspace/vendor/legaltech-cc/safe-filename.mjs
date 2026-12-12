/** LegalTech CC v1.4.1, _support/tool/contract_app_server.py:104; ported for both path separators and control characters. */
export function safeFileName(name) {
  const leaf = String(name || '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').split(/[\\/]/).at(-1).replace(/^[A-Za-z]:/, '').trim()
  return leaf && leaf !== '.' && leaf !== '..' ? leaf : 'upload.bin'
}
