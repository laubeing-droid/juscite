import { test, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import i18n from '../i18n'

const shellRequire = createRequire(new URL('../../../../package.json', import.meta.url))
const entries = {
  i18next: shellRequire.resolve('i18next'),
  katex: createRequire(shellRequire.resolve('mermaid/package.json')).resolve('katex')
}
// Each payload gets a separate real Node process. No browser, fetch or application configuration is used.
function isolated(name: 'i18next' | 'katex', scenario: string) {
  const root = mkdtempSync(join(tmpdir(), 'juscite-dependency-security-')), home = join(root, 'home')
  const roaming = join(home, 'AppData/Roaming'), local = join(home, 'AppData/Local'), temp = join(root, 'tmp')
  for (const dir of [home, roaming, local, temp]) mkdirSync(dir, { recursive: true })
  const env = Object.fromEntries(['SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT', 'PATH', 'Path']
    .filter(key => process.env[key]).map(key => [key, process.env[key]!]))
  Object.assign(env, { HOME: home, USERPROFILE: home, APPDATA: roaming, LOCALAPPDATA: local, TEMP: temp, TMP: temp })
  const program = String.raw`
    (async () => {
      const library = require(process.argv[1]), scenario = process.argv[2];
      const own = Object.prototype.hasOwnProperty;
      let result;
      if (scenario === 'deep-merge') {
        const instance = library.createInstance();
        await instance.init({ lng: 'en', fallbackLng: false,
          resources: { en: { translation: { nested: { first: 'kept', replaced: 'old' } } } } });
        instance.addResourceBundle('en', 'translation', { nested: { second: 'added', replaced: 'new' } }, true, true);
        const normalMerge = instance.t('nested.first') === 'kept' && instance.t('nested.second') === 'added' && instance.t('nested.replaced') === 'new';
        const original = own.call, descriptor = Object.getOwnPropertyDescriptor(own, 'call');
        let apiError = null, builtInUnchanged, builtInCallable, payloadCopied;
        try {
          try { instance.addResourceBundle('en', 'translation', { hasOwnProperty: { call: 'synthetic-non-callable' } }, true, true); }
          catch (error) { apiError = error.name; }
          builtInUnchanged = own.call === original;
          builtInCallable = typeof own.call === 'function';
        } finally {
          if (descriptor) Object.defineProperty(own, 'call', descriptor); else delete own.call;
        }
        const bundle = instance.getResourceBundle('en', 'translation');
        payloadCopied = Reflect.apply(own, bundle, ['hasOwnProperty']) && bundle.hasOwnProperty.call === 'synthetic-non-callable';
        result = { normalMerge, builtInUnchanged, builtInCallable, payloadCopied, apiError };
      } else {
        const expression = String.fromCharCode(92) + 'href{https://synthetic.invalid/target}{synthetic}';
        const linked = options => /<a\b[^>]*\bhref=/.test(library.renderToString(expression, options));
        const ordinaryBlocked = !linked(undefined), explicitTrustWorks = linked({ trust: true });
        let inheritedBlocked, explicitFalseBlocks;
        if (scenario === 'inherited-options') {
          inheritedBlocked = !linked(Object.create({ trust: true }));
          explicitFalseBlocks = !linked(Object.assign(Object.create({ trust: true }), { trust: false }));
        } else {
          const descriptor = Object.getOwnPropertyDescriptor(Object.prototype, 'trust');
          try {
            Object.defineProperty(Object.prototype, 'trust', { configurable: true, writable: true, value: true });
            inheritedBlocked = !linked(undefined); explicitFalseBlocks = !linked({ trust: false });
          } finally {
            if (descriptor) Object.defineProperty(Object.prototype, 'trust', descriptor); else delete Object.prototype.trust;
          }
        }
        result = { ordinaryBlocked, explicitTrustWorks, inheritedBlocked, explicitFalseBlocks };
      }
      process.stdout.write(JSON.stringify(result));
    })().catch(error => { console.error(error.stack); process.exitCode = 1; });
  `
  return JSON.parse(execFileSync(process.execPath, ['-e', program, entries[name], scenario],
    { cwd: root, env, encoding: 'utf8', timeout: 10000, windowsHide: true }))
}

test('GHSA-6jcc-5g8w-32mx: deep resource merge preserves shared built-in functions', () => {
  expect(isolated('i18next', 'deep-merge')).toEqual({ normalMerge: true, builtInUnchanged: true,
    builtInCallable: true, payloadCopied: true, apiError: null })
})
test('GHSA-238p-pmpm-9mq7: polluted Object.prototype.trust cannot enable default rendering', () => {
  expect(isolated('katex', 'global-trust')).toEqual({ ordinaryBlocked: true, explicitTrustWorks: true,
    inheritedBlocked: true, explicitFalseBlocks: true })
})
test('GHSA-238p-pmpm-9mq7: options prototype trust cannot enable default rendering', () => {
  expect(isolated('katex', 'inherited-options')).toEqual({ ordinaryBlocked: true, explicitTrustWorks: true,
    inheritedBlocked: true, explicitFalseBlocks: true })
})

test('application locales retain switching, namespaces, interpolation and Chinese fallback', async () => {
  try {
    await i18n.changeLanguage('en')
    expect(i18n.t('newChat')).toBe('New chat')
    expect(i18n.t('settings:save')).toBe('Save')
    expect(i18n.t('windowsMenuAboutMessage', { version: 'synthetic' })).toBe('Juscite\nVersion synthetic')
    await i18n.changeLanguage('zh')
    expect(i18n.t('newChat')).toBe('新建会话')
    expect(i18n.t('settings:save')).toBe('保存')
    await i18n.changeLanguage('de')
    expect(i18n.t('newChat')).toBe('新建会话')
  } finally {
    await i18n.changeLanguage('zh')
  }
})
