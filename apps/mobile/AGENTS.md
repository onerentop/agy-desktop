# Mobile App Engineering Guide (`apps/mobile`)

本规范适用于 `apps/mobile`（`@agy-desktop/mobile`：Capacitor 6 + React 19.3 + Vite 8 + Tailwind v4 + Zustand 5）。全局规则见根目录 `AGENTS.md`。

## 移动端表单与触控铁律

- **缩放可访问性**：`index.html` 与运行期严禁设置 `user-scalable=no` 或 `maximum-scale=1`。
- **防 iOS 自动缩放**：所有 `<input>`、`<textarea>`、`<select>` 计算字号必须 `>= 16px`（显式使用 `text-[16px]`），避免 iOS WebView 聚焦时强制放大视口。
- **IME 输入法保护**：所有 `Enter` 键提交逻辑必须拦截 `e.nativeEvent.isComposing || e.keyCode === 229`。
- **技术文本输入属性**：分支名、路径、Token、代码或命令输入框必须设置 `autoCapitalize="none" autoCorrect="off" spellCheck={false}`。
- **触控与热区**：全局保持 `touch-action: manipulation` 消除双击缩放延迟；所有可点击按钮与图标热区满足 `>= 40px`（推荐 `44px`）。
- **视口与安全区弹层**：全屏页、底部抽屉与浮层使用 `dvh` 高度、安全区工具类（`safe-px` / `safe-pb`）与 `overscroll-contain` 防止背景滚动穿透。
- **关闭态抽屉隔离**：抽屉或侧栏关闭时必须同时添加 `aria-hidden="true"` 与 `inert` 属性，防止键盘焦点与读屏穿透到不可见区域。

## SSR 冒烟测试与分包契约

- **首屏同步契约**：`test/mobile-ui.test.ts` 通过 `renderToStaticMarkup(createElement(App))` 同步验证 `PairingScreen` 与首屏 `ChatScreen`；二者必须保持同步静态导入，禁止改为 `React.lazy`。
- **非首屏按需懒加载**：非首屏重页面与重浮层（设置、文件/Git 预览、审批详情、扫码等）必须使用 `React.lazy` 包装，且仅在打开态条件挂载。
- **避免无效动态导入**：不要在同一模块既被 `React.lazy` 动态导入、又被其他文件静态导入（会触发 Vite `[INEFFECTIVE_DYNAMIC_IMPORT]` 警告并破坏分包）；公共类型请使用 `import type`，共享工具拆至独立轻模块。
- **Vendor 分包**：`vite.config.ts` 维护 `vendor-react`、`vendor-zod`、`vendor-ui` 分包规则，新增大型依赖时确保不污染首屏主包。

## 主题、设计系统与动效

- `src/styles/app.css` 已配置 `@custom-variant dark`、`@theme inline`、语义变量（含 `--text-on-warning`）以及全局 `prefers-reduced-motion` 降级策略。
- 颜色 100% 使用语义 CSS 变量，零硬编码 hex/rgba 与 Tailwind 固定色盘，须通过 `node scripts/lint-design-system.mjs --strict`。
- 切换明暗主题必须经由 `src/utils/theme.ts` 的单帧过渡抑制函数执行。
- 禁止使用 `transition-all`；按钮与可交互卡片按压态统一使用 `enabled:active:scale-[0.96]`。
- **实时播报无障碍**：
  - 错误提示 Toast 使用 `role="alert" aria-live="assertive"`。
  - 审批状态、语音识别/播报状态与后台进度提示补齐 `aria-live="polite"`。

## 移动端验证命令

```bash
pnpm --filter @agy-desktop/mobile typecheck
pnpm --filter @agy-desktop/mobile test
pnpm --filter @agy-desktop/mobile build
node scripts/lint-design-system.mjs --strict
pnpm lint
```
