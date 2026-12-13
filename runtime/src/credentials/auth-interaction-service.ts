import { randomUUID } from 'node:crypto';
import type { AuthEvent, AuthInteraction, AuthPrompt, Models } from '@earendil-works/pi-ai';
import { HostCredentialStore, oauthProviders } from './host-credential-store.js';

type Login = {
  id:string; providerId:string; controller:AbortController; timer:NodeJS.Timeout;
  challengeId:string; event?:AuthEvent; prompt?:AuthPrompt; finish?:(value?:string)=>void;
};

export class AuthInteractionService {
  #sessions=new Map<string,Login>();
  #outcome=new Map<string,string>();
  constructor(private readonly ensure:()=>Promise<Models>,private readonly store:HostCredentialStore,
    private readonly probe?:(model:string)=>Promise<unknown>) {}
  #find(challengeId:string) {
    const login=[...this.#sessions.values()].find(s=>s.challengeId===challengeId);
    if (!login) throw Error('challenge_expired');
    return login;
  }
  #finishPrompt(login:Login,value?:string) {
    const finish=login.finish;
    login.prompt=undefined;
    login.finish=undefined;
    login.challengeId=login.id;
    finish?.(value);
  }
  respond(challengeId:string,value:string) {
    const login=this.#find(challengeId);
    if (!login.finish || typeof value!=='string' || value.length>8192) throw Error('invalid_challenge');
    if (login.providerId==='github-copilot' && login.prompt?.type==='text' && value.trim()) throw Error('github_public_only');
    this.#finishPrompt(login,value);
    return {pending:true};
  }
  completeLogin(id:string,outcome:string) {
    const login=this.#sessions.get(id);
    if (!login) return;
    this.#sessions.delete(id);
    clearTimeout(login.timer);
    this.#finishPrompt(login);
    login.controller.abort();
    this.#outcome.set(login.providerId,outcome);
  }
  cancelLogin(challengeId:string) {
    this.completeLogin(this.#find(challengeId).id,'cancelled');
    return {cancelled:true};
  }
  cancelAll() {
    for (const id of this.#sessions.keys()) this.completeLogin(id,'cancelled');
  }
  beginLogin(providerId:string) {
    if (!oauthProviders.includes(providerId) || [...this.#sessions.values()].some(s=>s.providerId===providerId)) throw Error('login_unavailable');
    const id=randomUUID(),controller=new AbortController();
    const timer=setTimeout(()=>this.completeLogin(id,'expired'),180000);
    timer.unref();
    const login:Login={id,providerId,controller,timer,challengeId:id};
    this.#sessions.set(id,login);
    const interaction:AuthInteraction={
      signal:controller.signal,
      notify:event=>{ if (event.type==='device_code'||event.type==='auth_url') login.event=event; },
      prompt:prompt=>new Promise<string>((resolve,reject)=>{
        if (login.finish || controller.signal.aborted || prompt.signal?.aborted) return reject(Error('prompt_unavailable'));
        login.prompt=prompt;
        login.challengeId=randomUUID();
        const abort=()=>this.#finishPrompt(login);
        prompt.signal?.addEventListener('abort',abort,{once:true});
        login.finish=value=>{
          prompt.signal?.removeEventListener('abort',abort);
          if (value===undefined) reject(Error('login_cancelled'));
          else resolve(value);
        };
      }),
    };
    void this.ensure().then(models=>models.login(providerId,'oauth',interaction))
      .then(()=>this.completeLogin(id,'success'),()=>this.completeLogin(id,'failed'));
    return {loginId:id,challengeId:id};
  }
  async status(providerId?:string) {
    const models=await this.ensure(), stored=await this.store.list();
    return {providers:await Promise.all(oauthProviders.filter(id=>!providerId||id===providerId).map(async id=>{
      const loggedIn=stored.some(s=>s.providerId===id && s.type==='oauth');
      const ids=loggedIn?(await models.getAvailable(id)).map(m=>m.id):[];
      const s=[...this.#sessions.values()].find(item=>item.providerId===id);
      const event=s?.event;
      return {providerId:id,loggedIn,models:ids,outcome:s?'pending':this.#outcome.get(id),
        challenge:s?{challengeId:s.challengeId,type:s.prompt?.type,message:s.prompt?.message,
          options:s.prompt?.type==='select'?s.prompt.options:undefined,
          url:event?.type==='auth_url'?event.url:event?.type==='device_code'?event.verificationUri:undefined,
          userCode:event?.type==='device_code'?event.userCode:undefined}:undefined};
    }))};
  }
  async logout(providerId:string) {
    if (!oauthProviders.includes(providerId)) throw Error('provider_unknown');
    for (const s of this.#sessions.values()) if (s.providerId===providerId) this.completeLogin(s.id,'cancelled');
    await (await this.ensure()).logout(providerId);
    this.#outcome.delete(providerId);
    return {loggedIn:false};
  }
  async test(providerId:string,model:string) {
    if (!this.probe || !oauthProviders.includes(providerId) || !model) throw Error('model_unavailable');
    await this.probe('oauth:'+providerId+':'+model);
    return {completed:true};
  }
}
export const createAuthInteractionService=(...args:ConstructorParameters<typeof AuthInteractionService>)=>new AuthInteractionService(...args);
