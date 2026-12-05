# 阅读器 AI 分栏与引用生命周期修复计划

## Context

针对提交 `668a36478a23588733e845a1b9d7238d3e7bdc03` 的审查结果，修复三个问题：Android 键盘高度重复补偿导致横屏分栏切成全屏；聊天常驻后已发送的选区引用混入后续消息；全局设置 store 反向依赖阅读页面目录。

目标是保留常驻聊天、草稿和流式回答，以及现有分栏拖拽与比例持久化行为，只修正窗口尺寸来源、引用消费时点和模块归属。计划已批准并完成代码实施；验收结果见文末执行记录。

## Approach

- `ReaderScreen` 将 `useWindowDimensions()` 的宽高直接交给 `getReaderAISplitLayout`，删除 `getReaderAIWindowHeight` 及“键盘压缩前高度”的错误注释。保留 `useKeyboardInsets().isVisible` 对音量翻页的现有控制；不把键盘高度引入分栏资格或比例计算。
- 在共享 `useStreamingChat.sendMessage` 的现有六个参数后追加可选 `onAccepted?: () => void`，保留原有参数和等待流结束的 Promise 语义，现有 Web 调用方继续按原方式工作。回调在用户消息经 `addMessage` 加入当前会话并建立流式状态之后、开始模型请求之前触发一次。空消息、已有流或接受前抛错不触发；接受后的网络失败或停止不恢复已发送草稿。
- Expo `ChatInput` 将本次提交的确认回调传给两个现有调用方：`BookChatContent` 与 `ChatScreen`。输入只在收到确认时清空正文、思考选项和高度；校验期间用局部提交门禁防止重复点击并保护正文，拒绝或异常时解除门禁、保留草稿。书籍组件按本次发送快照中的 quote ID 过滤引用，避免清掉期间新附加的引用。
- `addMessage` 现有实现会记录数据库错误并继续更新内存；本次“已接受”沿用消息进入当前会话的语义，不改成 SQLite 持久化成功保证，也不改 chat store 的错误策略。
- 将不依赖 UI 的 `reader-ai-layout` 模块移到 `src/lib/reader`，页面与设置 store 引用同一实现。

## Files to modify

- `packages/app-expo/src/screens/ReaderScreen.tsx`
- `packages/app-expo/src/screens/reader/reader-ai-layout.ts` → `packages/app-expo/src/lib/reader/reader-ai-layout.ts`：移动纯模块。
- `packages/app-expo/src/screens/reader/reader-ai-layout.test.ts`：此文件同时验证拖拽组件和设置 store，保留原位置，更新导入与模块替身路径，替换错误的键盘补偿用例。
- `packages/app-expo/src/stores/settings-store.ts`
- `packages/app-expo/src/components/chat/BookChatContent.tsx` 与对应测试。
- `packages/core/src/hooks/use-streaming-chat.ts` 与新增 `use-streaming-chat.test.ts`：发送接受确认及真实 hook 边界测试。
- `packages/app-expo/src/components/chat/ChatInput.tsx`、`packages/app-expo/src/screens/ChatScreen.tsx`：确认传递、输入清理与提交门禁。
- `packages/app-expo/src/screens/reader/ReaderAIResizeHandle.tsx`、`packages/app-expo/src/screens/reader/reader-ai-integration.test.ts`：模块导入与动态测试依赖路径。

## Reuse

- 复用 `getReaderAISplitLayout`、比例归一化、拖拽计算和现有分栏状态模型。
- 复用 `selectionRequest.id`、`AttachedQuote.id`、`consumedSelectionIds` 和现有按书籍管理的流式会话；消费引用后保留请求去重记录，避免重新注入。
- 复用 `packages/core/src/hooks/use-streaming-chat.ts` 内 `addMessage` → `startStreamingSession` 的发送顺序；不以流完成、响应成功或组件隐藏作为接受信号。
- 复用 `packages/app-expo/src/components/chat/BookChatContent.test.tsx` 和 `packages/app-expo/src/screens/reader/reader-ai-integration.test.ts` 的真实源码加载及原生替身；扩充 hook 测试时仅替换数据库和模型网络边界。
- 扩展现有 Vitest 测试，不新增依赖或新的聊天状态管理层。

## Steps

- [x] 先补能复现现状的回归：窗口 1000×800、键盘高度 0→300 时分栏保持；同一聊天实例执行 A→发送→关闭→B→发送，第二次仅带 B。
- [x] 移动纯布局模块，更新 `ReaderScreen`、拖拽组件、settings store 及测试加载器的全部引用；删除高度补偿函数，保留比例默认值、归一化与迁移逻辑。
- [x] 为共享发送 hook 加接受回调及边界测试；在消息加入会话并启动流式状态后确认，保持原有流结束语义。
- [x] 更新 Expo `ChatInput.onSend` 和两个调用方传递确认回调；输入在确认后清空，书籍组件按发送快照 ID 消费引用，并以同步门禁拦住校验期间的重复提交。
- [x] 扩充现有组件测试，验证拒绝/接受前异常保留正文、选项、引用，接受后网络失败或停止不恢复旧引用，异步期间新增引用仍在草稿中。
- [x] 执行下列受影响检查和设备验收；记录实际通过项与缺失的设备证据。

## Verification

自动化检查已按下列范围执行；结果及设备验收缺口见文末执行记录。

- Expo：`pnpm --filter @readany/app-expo exec vitest run src/screens/reader/reader-ai-layout.test.ts src/screens/reader/reader-ai-integration.test.ts src/components/chat/BookChatContent.test.tsx`。
- Core：`pnpm --filter @readany/core exec vitest run src/hooks/use-streaming-chat.test.ts src/stores/chat-store.test.ts`。执行真实发送 hook 和 store；数据库、模型请求可控，断言消息可见后确认一次，且模型流未结束时已经确认；空输入、已有流和接受前异常不确认。
- 在现有 `BookChatContent.test.tsx` 内覆盖真实 `ChatInput`，确认配置缺失、重复点击和接受前异常不丢草稿；异步校验期间附加的新引用不被旧请求清除；关闭或横竖屏切换保留尚未发送草稿。
- 在真实 `ReaderScreen` 测试内固定 1000×800，改变键盘高度 0→300→0，确认 AI 始终分栏；竖屏保持全屏，实际旋转/窗口缩窄正确切换，聊天和 WebView 结构身份保持。原有拖拽边界、取消手势、比例持久化及非法比例恢复用例继续通过。
- 类型检查：分别对 `@readany/core`、`@readany/app-expo`、`app` 执行 `exec tsc --noEmit`，覆盖共享 hook 的既有 Web 调用方。对本次改动文件执行 `pnpm exec biome check <改动文件>`，不使用自动写入选项；若发现既有错误，明确归属。
- 最终检查全部引用已转向 `src/lib/reader/reader-ai-layout`，settings store 不再导入 `screens`，没有旧路径转发文件或重复布局实现。

Android 设备验收：使用已有开发构建，横屏打开 AI→聚焦输入→关闭键盘，确认分栏与输入可达；再旋转、分屏和拖拽，确认正文与未发送草稿保持。用隔离书籍执行 A→发送→关闭→B→发送，检查第二条用户消息只有 B；配置缺失时正文与引用仍在。设备不可用时保留该验收为未完成，不以原生替身测试代替。

本次修改 JavaScript/TypeScript，无原生配置或 reader HTML 变化，不需要为修复重新 prebuild 或生成阅读器资源。

## 执行记录

- 回归先验证失败，再完成修复：固定 1000×800 窗口、键盘 0→300→0 仍分栏；同一聊天实例 A→发送→关闭→B→发送，第二次只带 B。
- Expo 指定三个测试文件：32 项通过。Core 指定两个测试文件：9 项通过，共 41 项。
- `@readany/core`、`@readany/app-expo`、`app` 的 `tsc --noEmit` 均通过，既有 Web 调用方保持兼容。
- Biome：`pnpm exec biome` 启动包装器异常终止，改用已安装的 `node_modules/@biomejs/cli-darwin-arm64/biome` 1.9.4 执行相同只读检查。本次新增的格式与导入问题已修正；剩余 41 个错误和 13 个警告逐文件与 HEAD 基线一致：`ReaderScreen.tsx` 40 个依赖数组错误、5 个警告，`settings-store.ts` 1 个既有格式错误、1 个警告，`use-streaming-chat.ts` 7 个既有 `any` 警告。未扩大修改范围清理这些既有诊断。
- `git diff --check` 通过；布局实现仅保留在 `src/lib/reader/reader-ai-layout.ts`，旧补偿函数及旧导入已清除，settings store 不再依赖 `screens`。
- Android 真机验收未完成：ADB 可连接设备，但仅安装正式版 `com.readany.app` 1.3.7，无 development/preview 构建，无法加载本次本地 JavaScript。后续需在包含本次代码的开发构建中执行上面的键盘、旋转、分屏、拖拽及引用验收；原生替身测试未作为真机证据。

