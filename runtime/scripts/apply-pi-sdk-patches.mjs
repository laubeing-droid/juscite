import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [option, root] = process.argv.slice(2);
if (option !== '--package-root' || !root || process.argv.length !== 4) {
  throw new Error('pi_sdk_patch_usage: --package-root <runtime-or-packaged-root>');
}

const packagePath = join(resolve(root), 'node_modules', '@earendil-works', 'pi-ai');
const manifest = join(packagePath, 'package.json');
if (!existsSync(manifest)) throw new Error('pi_sdk_patch_package_missing');
const { name, version } = JSON.parse(readFileSync(manifest, 'utf8'));
if (name !== '@earendil-works/pi-ai' || version !== '1.7.0') {
  throw new Error(`pi_sdk_patch_version_mismatch: ${name}@${version}, expected @earendil-works/pi-ai@1.7.0`);
}

// Preserve the provider's field presence before the SDK normalizes absent fields into zeroes.
const reported = (fields) => {
  const entries = Object.entries(fields).map(([key, expression]) => `${key}: Number.isFinite(${expression})`);
  return `{ ${entries.join(', ')} }`;
};

const completionsFields = reported({
  input: 'rawUsage.prompt_tokens',
  output: 'rawUsage.completion_tokens',
  cacheRead: 'rawUsage.prompt_tokens_details?.cached_tokens ?? rawUsage.prompt_cache_hit_tokens ?? rawUsage.cached_tokens',
  cacheWrite: 'rawUsage.prompt_tokens_details?.cache_write_tokens',
});
const responseFields = reported({
  input: 'response.usage.input_tokens',
  output: 'response.usage.output_tokens',
  cacheRead: 'inputDetails?.cached_tokens',
  cacheWrite: 'inputDetails?.cache_write_tokens',
});
const anthropicFields = (source) => reported({
  input: `${source}.input_tokens`,
  output: `${source}.output_tokens`,
  cacheRead: `${source}.cache_read_input_tokens`,
  cacheWrite: `${source}.cache_creation_input_tokens`,
});

const googleFields = reported({
  input: 'chunk.usageMetadata.promptTokenCount',
  output: 'chunk.usageMetadata.candidatesTokenCount',
  cacheRead: 'chunk.usageMetadata.cachedContentTokenCount',
  cacheWrite: 'undefined',
});

const patches = {
  'api/google-generative-ai.js': [
    ['                        reasoning: chunk.usageMetadata.thoughtsTokenCount || 0,',
      '                        reasoning: Number.isFinite(chunk.usageMetadata.thoughtsTokenCount) ? chunk.usageMetadata.thoughtsTokenCount : undefined,'],
    ['                    };\n                    calculateCost(model, output.usage);', `                    };
                    output.usage.usageFields = ${googleFields};
                    output.usage.usageKnown = Object.values(output.usage.usageFields).some(Boolean)
                        || Number.isFinite(chunk.usageMetadata.thoughtsTokenCount);
                    calculateCost(model, output.usage);`],
  ],
  'types.d.ts': [
    ['export interface Usage {', `export interface Usage {
    /** At least one token count was present in the provider response. */
    usageKnown?: boolean;
    /** Token counts explicitly reported by the provider before normalization. */
    usageFields?: { input: boolean; output: boolean; cacheRead: boolean; cacheWrite: boolean };`],
  ],
  'api/openai-completions.js': [
    ['    calculateCost(model, usage);', `    usage.usageFields = ${completionsFields};
    usage.usageKnown = Object.values(usage.usageFields).some(Boolean);
    calculateCost(model, usage);`],
    ['                const name = toolCall.function?.name ?? toolCall.custom?.name ?? "";', `                const prior = toolCall.id ? toolCallBlocksById.get(toolCall.id) : undefined;
                const priorIndex = prior ? toolCallStates.get(prior)?.streamIndex : undefined;
                if (streamIndex !== undefined && priorIndex !== undefined && streamIndex !== priorIndex) {
                    throw new Error("provider_tool_id_conflict");
                }
                const name = toolCall.function?.name ?? toolCall.custom?.name ?? "";`],
  ],
  'api/openai-responses-shared.js': [
    ['            };\n        }\n        calculateCost(model, output.usage);', `            };
            output.usage.usageFields = ${responseFields};
            output.usage.usageKnown = Object.values(output.usage.usageFields).some(Boolean);
        }
        calculateCost(model, output.usage);`],
  ],
  'api/anthropic-messages.js': [
    [`                    output.usage.input = event.message.usage.input_tokens || 0;
                    output.usage.output = event.message.usage.output_tokens || 0;
                    output.usage.cacheRead = event.message.usage.cache_read_input_tokens || 0;
                    output.usage.cacheWrite = event.message.usage.cache_creation_input_tokens || 0;
                    output.usage.cacheWrite1h = event.message.usage.cache_creation?.ephemeral_1h_input_tokens || 0;`, `                    const initialUsage = event.message.usage ?? {};
                    output.usage.usageFields = ${anthropicFields('initialUsage')};
                    output.usage.usageKnown = Object.values(output.usage.usageFields).some(Boolean);
                    output.usage.input = initialUsage.input_tokens || 0;
                    output.usage.output = initialUsage.output_tokens || 0;
                    output.usage.cacheRead = initialUsage.cache_read_input_tokens || 0;
                    output.usage.cacheWrite = initialUsage.cache_creation_input_tokens || 0;
                    output.usage.cacheWrite1h = initialUsage.cache_creation?.ephemeral_1h_input_tokens || 0;`],
    ['                    if (event.usage) {\n                        if (event.usage.input_tokens != null) {', `                    if (event.usage) {
                        const deltaFields = ${anthropicFields('event.usage')};
                        const earlier = output.usage.usageFields;
                        output.usage.usageFields = {
                            input: earlier?.input === true || deltaFields.input,
                            output: earlier?.output === true || deltaFields.output,
                            cacheRead: earlier?.cacheRead === true || deltaFields.cacheRead,
                            cacheWrite: earlier?.cacheWrite === true || deltaFields.cacheWrite,
                        };
                        output.usage.usageKnown = Object.values(output.usage.usageFields).some(Boolean);
                        if (event.usage.input_tokens != null) {`],
  ],
  'api/transform-messages.js': [
    ['text: "No result provided"', 'text: "Tool outcome unknown. Check the current state before retrying. Retry only read-only or idempotent actions."'],
  ],
};

const changed = [];
for (const [entry, edits] of Object.entries(patches)) {
  const path = join(packagePath, 'dist', entry);
  const raw = readFileSync(path, 'utf8');
  const original = raw.replaceAll('\r\n', '\n');
  let current = original;
  for (const [anchor, replacement] of edits) {
    const occurrences = (value) => current.split(value).length - 1;
    if (occurrences(replacement) === 1) continue;
    if (occurrences(replacement) !== 0 || occurrences(anchor) !== 1) {
      throw new Error(`pi_sdk_patch_anchor_mismatch: ${entry}: ${anchor.trim().split('\n')[0]}`);
    }
    current = current.replace(anchor, replacement);
  }
  if (current !== original) changed.push([path, raw.includes('\r\n') ? current.replaceAll('\n', '\r\n') : current]);
}
for (const [path, value] of changed) writeFileSync(path, value, 'utf8');
console.log(`pi_sdk_patch_ok: ${changed.length} changed, @earendil-works/pi-ai@${version}`);
