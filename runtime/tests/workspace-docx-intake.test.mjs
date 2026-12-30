import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../../.github/scripts/probe-installed-lawyer.mjs';
import { extractIntakeDocument } from '../../plugins/dsh-engine/workspace/intake-document.js';

test('material worker reads the contract paragraph and table through the bundled DOCX parser', async () => {
  const original = await fixture();
  const doc = await extractIntakeDocument({ name: '合同.docx' }, { stage: 'local', original });
  assert.match(doc.sourceText, /合成合同价款为100元。/);
  assert.match(doc.sourceText, /表格中的交付日为六月一日。/);
});

test('damaged DOCX cannot produce a successful intake receipt', async () => {
  await assert.rejects(
    extractIntakeDocument({ name: '损坏.docx' }, { stage: 'local', original: Buffer.from('broken') }),
    { code: 'extract_worker_CORRUPTED_FILE' }
  );
});
