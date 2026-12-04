# Desktop App Engineering Guide (`apps/desktop`)

本规范适用于 `apps/desktop`（`@agy-desktop/desktop`：Electron 45 + React 19.3 + Vite 8 + Tailwind v4 + Zustand 5）。全局规则见根目录 `AGENTS.md`。

## Electron 45 沙箱与窗口边界

- **严格沙箱**：所有 Renderer 窗口保持 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`。
- **唯一原生桥接**：Renderer 禁止直接引入 Node/Electron API；所有原生与 Host 能力必须经由 preload 暴露的 `window.agyDesktop`（`AgyDesktopApi`）调用，并在 IPC 边界执行 Zod 校验。
- **标题栏约束**：Windows/macOS 自定义标题栏遵循 `titleBarOverlay` `46px` 高度约束，顶部可拖拽区与窗口控制按钮区不得重叠遮挡。
- **WebContentsView 层级**：Electron 45 的 `WebContentsView` 无 `.setVisible()` 方法；当模态弹窗、遮罩或全屏浮层打开时，必须显式卸载或从父窗口移除对应的 `WebContentsView`，避免原生视图穿透覆盖 DOM 弹窗。

## React 19 与 Zustand v5 规范

- **高频流式隔离**：流式 token、思考过程、计时器与进度条等高频更新状态必须拆入独立叶节点子组件订阅，避免驱动消息列表或工作区容器整树重渲染。
- **列表与输入区隔离**：长消息列表项、Markdown 渲染块与巨型输入区使用 `React.memo` 隔离无关 prop 变化。
- **派生状态计算**：所有可由现有 state/props 推导的值在渲染期直接计算（必要时用 `useMemo`），禁止通过 `useEffect` + `setState` 做派生同步。
- **React 19 Ref 写法**：直接将 `ref` 作为普通 prop 传递，禁止新增 `forwardRef`。
- **Zustand v5 Selector 稳定性**：严格通过 `test/zustand-selector-stability.test.ts` 守卫；selector 内部禁止返回新引用，包括：
  - `?? []` / `|| []`（应使用模块级冻结常量空数组）
  - `.filter(...)` / `.map(...)` / `.slice(...)`
  - 对象字面量 `=> ({ ... })`（需多字段订阅时拆分为原子 selector 或使用 `useShallow`）

## Tailwind v4 设计系统

- `src/styles/globals.css` 已配置 `@custom-variant dark` 与 `@theme inline`。
- 颜色必须 100% 使用语义 CSS 变量：
  - 背景与表面：`--bg-*`、`--bg-scrim`
  - 文本与前景：`--text-*`、`--overlay-fg`
  - 边框与分隔：`--border-*`
  - 语义状态：`--status-*`（含 `-soft`、`-border`、`-contrast` 变体）
- 禁止硬编码 hex/rgb/rgba 颜色与 Tailwind 固定色盘（如 `bg-zinc-900`、`text-emerald-500`）；所有改动必须通过 `node scripts/lint-design-system.mjs --strict`。
- 切换明暗主题时必须调用 `withThemeTransitionSuppression`（`src/stores/appStore.ts`）单帧抑制过渡，避免全局闪烁。

## 无障碍、输入法与交互细节

- **弹窗焦点管理**：模态弹窗打开时启用焦点陷阱（Focus Trap），关闭后将焦点恢复至触发元素；支持 `Escape` 关闭。
- **组合控件 ARIA**：下拉选择器、命令面板与搜索列表必须补齐 `combobox` / `listbox` / `option` 及 `aria-expanded`、`aria-activedescendant` 语义。
- **键盘可达性**：禁止使用 `hidden group-hover:flex` 隐藏可交互操作按钮（会阻断键盘 Tab 与读屏访问）；改用 `opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100`。
- **IME 组合输入保护**：监听 `Enter` 提交或快捷键时，必须拦截 `e.nativeEvent.isComposing || e.keyCode === 229`。
- **动效与几何规范**：禁止使用 `transition-all`（仅过渡明确属性如 `transition-colors`、`transition-opacity`、`transition-transform`）；嵌套圆角容器保持同心圆角（外圆角 = 内圆角 + 间距）。

## 构建分包与懒加载

- `electron.vite.config.ts` 使用 Vite 8 / Rolldown 的 `rolldownOptions.output.codeSplitting.groups` 管理分包，修改构建配置时保持该结构。
- 重型渲染依赖（`katex`、`mermaid`、`shiki`）必须严格保持动态 `import()` 按需懒加载，禁止在首屏路径中静态引入。

## 桌面端验证命令

```bash
pnpm --filter @agy-desktop/desktop typecheck
pnpm --filter @agy-desktop/desktop test
pnpm --filter @agy-desktop/desktop build
node scripts/lint-design-system.mjs --strict
pnpm lint
```
