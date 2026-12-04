/** Native assembly for the public anonymizer interface; one existing plugin manifest owns configuration. */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import type { PluginManifestOwner } from './plugin-manifest.js';
export type AnonymizerConfigurationPatch = { engineRoot?: string; vaultDir?: string; rulesFile?: string; policy?: 'light' | 'balanced' | 'max' };
export class AnonymizerConfigurationOwner {
  constructor(private readonly options: { manifest: PluginManifestOwner; root: string; nodeExecutable: string; dataDir: string; connectionsDir: string; compliance: { webRoot: string; pythonExecutable: string } }) {}
  private settings() {
    const manifest = this.options.manifest.get();
    const workspace = manifest.plugins.find(row => /(?:^|[\\/])workspace[\\/]?$/.test(row.bundledSource || row.source));
    if (!workspace) throw new Error('anonymizer_workspace_owner_missing');
    const previous = workspace.config?.documentReview as Record<string, unknown> | undefined;
    const root = typeof previous?.anonymizerRoot === 'string' && isAbsolute(previous.anonymizerRoot) ? previous.anonymizerRoot : this.options.root;
    const source = join(this.options.root, 'dsh-bundle');
    const bundle = manifest.plugins.find(row => resolve(row.source).toLowerCase() === resolve(source).toLowerCase())
      || manifest.plugins.find(row => resolve(row.source).toLowerCase() === resolve(join(root, 'dsh-bundle')).toLowerCase());
    const publicConfig = bundle?.config || {};
    const vaultDir = String(previous?.vaultDir || publicConfig.vaultDir || join(this.options.dataDir, 'anonymizer-vault'));
    const documentReview = {
      anonymizerRoot: root,
      vaultDir,
      rulesFile: String(previous?.rulesFile || join(vaultDir, 'rules.json')),
      nodeExecutable: this.options.nodeExecutable,
      ...(typeof previous?.engineRoot === 'string' ? { engineRoot: previous.engineRoot } : root !== this.options.root ? { engineRoot: root } : {}),
      ...(typeof previous?.releaseChannel === 'string' ? { releaseChannel: previous.releaseChannel } : {}),
    };
    const policy = publicConfig.policy === 'light' || publicConfig.policy === 'max' ? publicConfig.policy : 'balanced';
    return { manifest, workspace, bundle, source, documentReview, policy };
  }
  get() {
    const state = this.settings(), { documentReview, bundle } = state;
    const platformAvailable = existsSync(join(state.source, 'index.js')) && existsSync(documentReview.nodeExecutable);
    const available = existsSync(join(documentReview.anonymizerRoot, 'packages/engine/dist/cli/lca.js')) && existsSync(join(documentReview.anonymizerRoot, 'packages/engine/dist/index.js'));
    const consistent = !!bundle && resolve(bundle.source).toLowerCase() === resolve(state.source).toLowerCase() && bundle.config?.anonymizerRoot === documentReview.anonymizerRoot && bundle.config?.vaultDir === documentReview.vaultDir;
    return { readonly: !platformAvailable, configured: platformAvailable && available && consistent && bundle?.disabled !== true,
      documentReview, policy: state.policy, restartRequired: false,
      reason: !platformAvailable ? 'anonymizer_staged_runtime_unavailable' : !available ? 'anonymizer_selected_runtime_unavailable' : !consistent ? 'anonymizer_configuration_not_applied' : bundle?.disabled ? 'anonymizer_plugin_disabled' : undefined };
  }
  ensure(): void {
    const state = this.settings();
    if (!this.get().readonly && (!state.bundle || resolve(state.bundle.source).toLowerCase() !== resolve(state.source).toLowerCase() || !state.workspace.config?.documentReview || !state.workspace.config?.compliance)) this.write({});
  }
  set(value: unknown) {
    if (this.get().readonly) throw new Error('anonymizer_staged_runtime_unavailable');
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !['engineRoot', 'vaultDir', 'rulesFile', 'policy'].includes(key))) throw new Error('anonymizer_configuration_invalid');
    this.write(value as AnonymizerConfigurationPatch);
    return { ...this.get(), restartRequired: true };
  }
  private write(patch: AnonymizerConfigurationPatch): void {
    const state = this.settings();
    for (const key of ['vaultDir', 'rulesFile'] as const) if (patch[key] !== undefined && (typeof patch[key] !== 'string' || !isAbsolute(patch[key]!) || patch[key]!.includes('\0'))) throw new Error('anonymizer_configuration_absolute_path_required');
    if (patch.policy !== undefined && !['light', 'balanced', 'max'].includes(patch.policy)) throw new Error('anonymizer_configuration_invalid_policy');
    const documentReview = { ...state.documentReview, ...(patch.vaultDir === undefined ? {} : { vaultDir: resolve(patch.vaultDir) }), ...(patch.rulesFile === undefined ? {} : { rulesFile: resolve(patch.rulesFile) }) };
    if (patch.engineRoot !== undefined) {
      if (typeof patch.engineRoot !== 'string' || patch.engineRoot.includes('\0') || patch.engineRoot && !isAbsolute(patch.engineRoot)) throw new Error('anonymizer_configuration_absolute_path_required');
      const selected = patch.engineRoot ? resolve(patch.engineRoot) : this.options.root;
      const staged = join(selected, 'packages/engine/dist'), portable = join(selected, 'app/dist');
      if (existsSync(join(staged, 'index.js')) && existsSync(join(staged, 'cli/lca.js'))) documentReview.anonymizerRoot = selected;
      else if (existsSync(join(portable, 'index.js')) && existsSync(join(portable, 'cli/lca.js'))) {
        if (state.documentReview.engineRoot !== selected || !existsSync(join(documentReview.anonymizerRoot, 'packages/engine/dist/index.js'))) {
          mkdirSync(this.options.connectionsDir, { recursive: true });
          const connected = mkdtempSync(join(this.options.connectionsDir, 'local-'));
          mkdirSync(join(connected, 'packages/engine'), { recursive: true });
          symlinkSync(realpathSync(portable), join(connected, 'packages/engine/dist'), 'junction');
          documentReview.anonymizerRoot = connected;
        }
      } else throw new Error('anonymizer_engine_layout_unsupported');
      if (selected === this.options.root) delete documentReview.engineRoot;
      else documentReview.engineRoot = selected;
      if (existsSync(join(selected, 'models'))) documentReview.releaseChannel = join(selected, 'models');
      else delete documentReview.releaseChannel;
    }
    const config = { ...state.bundle?.config, anonymizerRoot: documentReview.anonymizerRoot, vaultDir: documentReview.vaultDir, policy: patch.policy || state.policy };
    if (state.bundle) { state.bundle.source = state.source; state.bundle.config = config; }
    else state.manifest.plugins.push({ source: state.source, config });
    state.workspace.config = { ...state.workspace.config, documentReview, compliance: this.options.compliance };
    this.options.manifest.set(state.manifest);
  }
}
