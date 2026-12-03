/** Native assembly for the public anonymizer interface; one existing plugin manifest owns configuration. */
import { existsSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import type { PluginManifestOwner } from './plugin-manifest.js';
export type AnonymizerConfigurationPatch = { vaultDir?: string; rulesFile?: string; policy?: 'light' | 'balanced' | 'max' };
export class AnonymizerConfigurationOwner {
  constructor(private readonly options: { manifest: PluginManifestOwner; root: string; nodeExecutable: string; dataDir: string; compliance: { webRoot: string; pythonExecutable: string } }) {}
  private settings() {
    const manifest = this.options.manifest.get();
    const workspace = manifest.plugins.find(row => /(?:^|[\\/])workspace[\\/]?$/.test(row.bundledSource || row.source));
    if (!workspace) throw new Error('anonymizer_workspace_owner_missing');
    const previous = workspace.config?.documentReview as Record<string, unknown> | undefined;
    const root = typeof previous?.anonymizerRoot === 'string' && isAbsolute(previous.anonymizerRoot) ? previous.anonymizerRoot : this.options.root;
    const source = join(root, 'dsh-bundle');
    const bundle = manifest.plugins.find(row => resolve(row.source).toLowerCase() === resolve(source).toLowerCase());
    const publicConfig = bundle?.config || {};
    const vaultDir = String(previous?.vaultDir || publicConfig.vaultDir || join(this.options.dataDir, 'anonymizer-vault'));
    const documentReview = {
      anonymizerRoot: root,
      vaultDir,
      rulesFile: String(previous?.rulesFile || join(vaultDir, 'rules.json')),
      nodeExecutable: this.options.nodeExecutable,
    };
    const policy = publicConfig.policy === 'light' || publicConfig.policy === 'max' ? publicConfig.policy : 'balanced';
    return { manifest, workspace, bundle, source, documentReview, policy };
  }
  get() {
    const state = this.settings(), { documentReview, bundle } = state;
    const available = existsSync(join(documentReview.anonymizerRoot, 'packages/engine/dist/cli/lca.js')) && existsSync(join(state.source, 'index.js')) && existsSync(documentReview.nodeExecutable);
    const consistent = !!bundle && bundle.config?.anonymizerRoot === documentReview.anonymizerRoot && bundle.config?.vaultDir === documentReview.vaultDir;
    return { readonly: !available, configured: available && consistent && bundle?.disabled !== true,
      documentReview, policy: state.policy, restartRequired: false,
      reason: !available ? 'anonymizer_staged_runtime_unavailable' : !consistent ? 'anonymizer_configuration_not_applied' : bundle?.disabled ? 'anonymizer_plugin_disabled' : undefined };
  }
  ensure(): void {
    const state = this.settings();
    if (!this.get().readonly && (!state.bundle || !state.workspace.config?.documentReview || !state.workspace.config?.compliance)) this.write({});
  }
  set(value: unknown) {
    if (this.get().readonly) throw new Error('anonymizer_staged_runtime_unavailable');
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !['vaultDir', 'rulesFile', 'policy'].includes(key))) throw new Error('anonymizer_configuration_invalid');
    this.write(value as AnonymizerConfigurationPatch);
    return { ...this.get(), restartRequired: true };
  }
  private write(patch: AnonymizerConfigurationPatch): void {
    const state = this.settings();
    for (const key of ['vaultDir', 'rulesFile'] as const) if (patch[key] !== undefined && (typeof patch[key] !== 'string' || !isAbsolute(patch[key]!) || patch[key]!.includes('\0'))) throw new Error('anonymizer_configuration_absolute_path_required');
    if (patch.policy !== undefined && !['light', 'balanced', 'max'].includes(patch.policy)) throw new Error('anonymizer_configuration_invalid_policy');
    const documentReview = { ...state.documentReview, ...(patch.vaultDir === undefined ? {} : { vaultDir: resolve(patch.vaultDir) }), ...(patch.rulesFile === undefined ? {} : { rulesFile: resolve(patch.rulesFile) }) };
    const config = { ...state.bundle?.config, anonymizerRoot: documentReview.anonymizerRoot, vaultDir: documentReview.vaultDir, policy: patch.policy || state.policy };
    if (state.bundle) state.bundle.config = config;
    else state.manifest.plugins.push({ source: state.source, config });
    state.workspace.config = { ...state.workspace.config, documentReview, compliance: this.options.compliance };
    this.options.manifest.set(state.manifest);
  }
}
