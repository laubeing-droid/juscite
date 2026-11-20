/** @type {import('tailwindcss').Config} */
// B0-R7 批3a：CJS 形态（本壳 package.json 无 "type":"module"，主进程产物为 CJS）。
// 内容与 0.3.34 参照源仓 tailwind.config.js 逐字段一致，仅文件名/导出形态适配。
module.exports = {
  darkMode: ['selector', '[data-theme="dark"]'],
  content: [
    './src/renderer/index.html',
    './src/renderer/src/**/*.{ts,tsx}',
    './node_modules/streamdown/dist/**/*.js'
  ],
  theme: {
    extend: {
      fontFamily: {
        // Platform-specific stacks live in src/renderer/src/styles/apple-typography.css.
        // Tailwind utilities resolve these variables so font-sans/display/mono
        // follow the OS automatically (SF Pro/PingFang on macOS, Segoe UI /
        // Microsoft YaHei + Cascadia Mono on Windows).
        sans: 'var(--font-apple-ui)',
        display: 'var(--font-apple-display)',
        mono: 'var(--font-apple-mono)'
      },
      fontSize: {
        // 批4-01 令牌收敛（issue #4 第 0 步）：caption/label 死档退役（全库零
        // 消费 + 14px 地板）；body 双定义收敛为 apple-typography.css 变量单正本
        // （原 Tailwind 16px vs --type-body 17px 同名两值）。
        secondary: ['14px', { lineHeight: '1.5' }],
        body: ['var(--type-body)', { lineHeight: 'var(--leading-body)' }],
        'title-3': ['18px', { lineHeight: '1.3' }],
        'title-2': ['22px', { lineHeight: '1.22' }],
        'title-1': ['28px', { lineHeight: '1.16' }]
      },
      colors: {
        accent: {
          DEFAULT: 'var(--ds-accent)',
          foreground: '#ffffff',
          soft: 'var(--ds-accent-soft)'
        },
        background: 'var(--ds-bg-canvas)',
        foreground: 'var(--ds-text)',
        border: 'var(--ds-border)',
        muted: {
          DEFAULT: 'var(--ds-surface-subtle)',
          foreground: 'var(--ds-text-muted)'
        },
        sidebar: 'var(--ds-surface-subtle)',
        primary: {
          DEFAULT: 'var(--ds-accent)',
          foreground: '#ffffff'
        },
        ds: {
          main: 'var(--ds-bg-main)',
          sidebar: 'var(--ds-bg-sidebar)',
          canvas: 'var(--ds-bg-canvas)',
          card: 'var(--ds-surface-card)',
          elevated: 'var(--ds-surface-elevated)',
          subtle: 'var(--ds-surface-subtle)',
          hover: 'var(--ds-surface-hover)',
          border: 'var(--ds-border)',
          'border-muted': 'var(--ds-border-muted)',
          ink: 'var(--ds-text)',
          muted: 'var(--ds-text-muted)',
          faint: 'var(--ds-text-faint)',
          success: 'var(--ds-success)',
          'success-soft': 'var(--ds-success-soft)',
          danger: 'var(--ds-danger)',
          'danger-soft': 'var(--ds-danger-soft)',
          'diff-added': 'var(--ds-diff-added)',
          'diff-added-soft': 'var(--ds-diff-added-soft)',
          'diff-removed': 'var(--ds-diff-removed)',
          'diff-removed-soft': 'var(--ds-diff-removed-soft)',
          skill: 'var(--ds-skill)',
          'skill-soft': 'var(--ds-skill-soft)',
          userbubble: 'var(--ds-bubble-user)',
          userbubbleFg: 'var(--ds-bubble-user-fg)'
        }
      },
      boxShadow: {
        composer: 'var(--ds-shadow-composer)',
        shell: 'var(--ds-shadow-shell)',
        panel: 'var(--ds-shadow-panel)'
      },
      borderRadius: {
        xl: '14px',
        '2xl': '18px',
        '3xl': '22px'
      }
    }
  },
  plugins: []
}
