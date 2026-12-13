import type { Credential, CredentialStore, AuthOperationOptions } from '@earendil-works/pi-ai';
import type { HostKeychainFace } from '../server/keychain-bridge.js';

export const oauthProviders = ['github-copilot', 'openai-codex'];

export class HostCredentialStore implements CredentialStore {
  private queues = new Map<string, Promise<unknown>>();
  private closed = false;
  constructor(private readonly options: { keychain: HostKeychainFace; providers?: string[] }) {}
  private key(id: string, opts?: AuthOperationOptions) {
    opts?.signal?.throwIfAborted();
    if (this.closed || !(this.options.providers ?? oauthProviders).includes(id)) throw Error('credential_unavailable');
    return 'modelAuth.' + id;
  }
  private serial<T>(id: string, fn: () => Promise<T>) {
    const queued = (this.queues.get(id) ?? Promise.resolve()).then(fn,fn);
    this.queues.set(id, queued);
    return queued.finally(() => { if (this.queues.get(id) === queued) this.queues.delete(id); });
  }
  async read(id: string, opts?: AuthOperationOptions): Promise<Credential | undefined> {
    if (!(this.options.providers ?? oauthProviders).includes(id)) return undefined;
    const stored = await this.options.keychain.get(this.key(id,opts));
    return stored ? JSON.parse(stored) : undefined;
  }
  async list(opts?: AuthOperationOptions) {
    const result = [];
    for (const providerId of this.options.providers ?? oauthProviders) {
      const credential = await this.read(providerId,opts);
      if (credential) result.push({providerId,type:credential.type});
    }
    return result;
  }
  modify(id:string, fn:(c:Credential|undefined)=>Promise<Credential|undefined>, opts?:AuthOperationOptions) {
    return this.serial(id,async()=>{
      const previous = await this.read(id,opts);
      const next = await fn(previous);
      if (!next) return previous;
      const key = this.key(id,opts);
      await this.options.keychain.set(key,JSON.stringify(next));
      if (opts?.signal?.aborted || this.closed) {
        if (previous) await this.options.keychain.set(key,JSON.stringify(previous));
        else await this.options.keychain.delete(key);
        throw Error('credential_cancelled');
      }
      return next;
    });
  }
  delete(id:string,opts?:AuthOperationOptions) {
    return this.serial(id,()=>this.options.keychain.delete(this.key(id,opts)));
  }
  async close() {
    this.closed=true;
    await Promise.allSettled(this.queues.values());
  }
}
