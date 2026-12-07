# 移动端生词弹窗动画修复 & 双端本地词典优先查词实现方案

## Goal Description

解决两个阅读体验问题：
1. **移动端底部弹窗遮罩层动画异常**：`WordWiseCardModal`（及所有复用 `SheetShell` 的底部弹窗）目前在 React Native `<Modal>` 上直接使用了 `animationType="slide"`，导致半透明黑色遮罩层跟着内容卡片一起从下往上滑入。将其改造为**遮罩层原地淡入淡出（fade）+ 底部内容卡片独立上下滑动（translateY）**，保持底部弹窗形态不变，并确保所有关闭与动作按钮都统一走完退场动画再卸载。
2. **非提示生词翻译速度慢（只能走 AI/在线翻译）**：项目已内置离线英汉词典 `wordwise-en-zh.bin`（43,000 词条 + 32,804 词形变化，含音标、简明释义与详细词性释义），但目前仅用于 Word Wise 生词提示。将其接入**移动端 `TranslationPanel` 和桌面端 `TranslationPopover`**（共用 `@readany/core` 的选区翻译状态机）：划词/长按选中单个英文单词并点击「翻译」时（目标语言为简体中文 `zh-CN`），优先离线查词秒出结果、**不默认启动 AI/在线翻译**；在词典释义下方提供手动触发按钮（"使用 {{provider}} 翻译"），点击后在下方追加展示 AI/在线译文以便对照；非单词、非 `zh-CN` 或词典未命中时自动无缝回退到原有在线/AI 翻译流程。

## Confirmed Decisions

- **问题 1**：保留 `WordWiseCardModal` 的底部弹窗形态，统一修复 `SheetShell` 的底部弹窗动画（遮罩层原地淡入淡出，仅内容卡片从底部滑入/滑出；`placement="center"` 保持不变），并通过 `SheetShellHandle.dismiss` 让内部关闭与动作按钮同样播放退场动画。
- **问题 2 入口与平台**：保持现有划词/长按 -> 点「翻译」的触发方式（不改动单击翻页/工具栏手势）；**移动端（`packages/app-expo`）和桌面端（`packages/app`）同步支持**，共用 `@readany/core/wordwise/dictionary` 与 `@readany/core/hooks/useSelectionTranslation`。
- **问题 2 展示与交互**：命中本地词典时默认不发起 AI/在线请求，词典释义（音标 + 简明释义 + 详细词性释义）常驻顶部，下方提供「使用 `{{provider}}` 翻译」按钮；点击后在下方追加展开在线/AI 译文。手动切换翻译引擎或切换目标语言为非简体中文（`targetLang !== "zh-CN"`）时，自动触发在线/AI 翻译。

---

## Architecture Overview

```mermaid
flowchart TD
    A["用户划词/长按选中文本 -> 点击翻译"] --> B{"targetLang === 'zh-CN'<br/>且清理首尾标点后为单个英文单词?"}
    B -- 否 --> F["自动调用已配置的在线/AI 翻译引擎"]
    B -- 是 --> C["加载本地离线词典 wordwise-en-zh.bin<br/>(内存单例缓存, 首次 ~40ms, 后续 <1ms)"]
    C --> D{"lookupSelectionWord 命中词条?"}
    D -- 否 / 加载异常 --> F2{"当前选区是否已手动<br/>触发过远程翻译?"}
    F2 -- 否 --> F
    F2 -- 是 --> Z["不重复发起第二次远程请求"]
    D -- 是 --> E["接纳并展示顶部本地词典释义<br/>(单词/词元、音标、简明释义、详细释义)<br/>不自动请求 AI/在线翻译"]
    E --> G{"用户点击「使用 xxx 翻译」<br/>或切换顶部引擎?"}
    G -- 是 --> H["保留顶部词典释义<br/>按当前请求序号在下方加载并展示在线/AI 译文"]
```

---

## Proposed Changes

### 1. 共享核心词典查词与选区翻译状态机 (`@readany/core`)

#### [MODIFY] [dictionary.ts](file:///Users/yangchen/Code/myGithub/ReadAny/packages/core/src/wordwise/dictionary.ts)

在 `@readany/core/wordwise/dictionary` 中新增划词查词专用类型与纯函数，供移动端和桌面端共用：

- 新增 `WordDictionaryResult` 接口：
  ```ts
  export interface WordDictionaryResult {
    word: string;
    lemma: string;
    gloss: string;
    phonetic: string;
    detail: string;
    level?: WordWiseLevel;
  }
  ```
- `WordWiseDictionary` 保持 `v: 1`，并增加可选的 `b?: Record<string, LookupOnlyEntry>` 与 `bi?: Record<string, string>`。`LookupOnlyEntry` 的结构为 `[gloss: string, phonetic: string, detail: string]`，`bi` 将词形映射到 `b` 或 `w` 中的词元。`b` 中的词条查询结果不带 `level`。
- `scripts/build-wordwise-dict.mjs` 从 ECDICT 扩充划词词典，在 `b` 中收录基础词及其他有译义的补充词条，并在 `bi` 中生成可用词形。正文 Word Wise 标注继续使用 `w` 和 `i`。
- 新增 `extractLookupWord(text: string): string | null`：
  - 去除软连字符 `\u00ad`，标准化弯引号 `’`/`‘` -> `'` 与常见连字符；
  - 去除首尾空白与常见中英文标点/引号/括号（解决移动端长按选词容易顺带选中末尾逗号、句号或引号的问题）；
  - 校验是否为单个英文单词（`/^[A-Za-z]+(?:['-][A-Za-z]+)*$/`），多词短语、句子、非拉丁字母文本或数字返回 `null`。
- 新增 `canUseWordWiseDictionary(text: string, targetLang: string): string | null`：
  - 当 `targetLang === "zh-CN"` 时返回 `extractLookupWord(text)`，否则返回 `null`。
- 新增 `lookupSelectionWord(dictionary: WordWiseDictionary, text: string, targetLang: string): WordDictionaryResult | null`：
  - 先调用 `canUseWordWiseDictionary`，再调用现有 `lookupWordWise(dictionary, word)`，优先按 `i` 和 `w` 查找正文词条；
  - 正文未命中时，依次尝试原词形和剥离 `'s` 的词形（如适用）。每个词形优先通过 `bi`、再通过 `i` 解析词元，无映射时直接使用该词形。依次查询 `b` 和 `w`，命中时返回 `WordDictionaryResult`，全部未命中时返回 `null`。

#### [NEW] [useSelectionTranslation.ts](file:///Users/yangchen/Code/myGithub/ReadAny/packages/core/src/hooks/useSelectionTranslation.ts)

抽出双端共用的选区翻译状态机 Hook（通过 `packages/core/package.json` 已有的 `"./hooks/*": "./src/hooks/*.ts"` 导出），彻底解决竞态、缓存命中残留错误与重复回退请求问题：

- **输入参数**：`{ text, targetLang, loadDictionary, translateRemote }`
- **独立双序号与选区门控**：
  - `selectionSeqRef`：仅在 `(text, targetLang)` 变化时递增，用于校验异步词典查询返回时是否仍属于当前选区与目标语言；
  - `remoteSeqRef`：每次发起远程翻译时递增，由 Hook **按单次请求独立维护** `remoteLoading`、`remoteError`、`remoteTranslation`（桌面端不再读取 `useTranslator` 共享的 `loading`/`error`，避免缓存命中在清错前直接返回以及旧请求乱序覆盖最新结果）；
  - `remoteStartedForSelectionRef`：在 `(text, targetLang)` 变化时重置为 `false`，任意远程请求启动时置为 `true`。
- **执行流程**：
  1. `(text, targetLang)` 变化时：重置 `dictResult = null`、`dictChecking = false`、`remoteRequested = false`、`remoteLoading = false`、`remoteError = null`、`remoteTranslation = null`、`remoteStartedForSelectionRef.current = false`，并递增 `selectionSeqRef` 与 `remoteSeqRef` 使旧请求失效。
  2. 调用 `canUseWordWiseDictionary(text, targetLang)`：
     - 若为 `null`：直接调用 `triggerRemote()`；
     - 若为英文单词：设置 `dictChecking = true`，记录当前 `selSeq`，调用 `loadDictionary()` + `lookupSelectionWord(...)`。
  3. 词典查询结束且 `selSeq === selectionSeqRef.current`：
     - 设置 `dictChecking = false`；
     - **命中**：无条件设置 `dictResult = hit`（即使冷查词期间用户已切过引擎并触发过远程翻译，顶部仍能展示词典卡片），**不自动触发远程翻译**；
     - **未命中或加载异常**：仅在 `!remoteStartedForSelectionRef.current` 时自动调用 `triggerRemote()` 回退到在线/AI 翻译（防止冷查词期间用户已切换引擎触发过远程请求后，miss/error 再发第二次重复请求）。
  4. `triggerRemote()`（供手动按钮「使用 `{{provider}}` 翻译」、顶部切换引擎、错误重试共用）：
     - 设置 `remoteStartedForSelectionRef.current = true`、`remoteRequested = true`；
     - 递增 `seq = ++remoteSeqRef.current`，置 `remoteLoading = true`、`remoteError = null`、`remoteTranslation = null`；
     - 调用 `translateRemote(normalizedInput, targetLang)`；仅当 `seq === remoteSeqRef.current` 且组件未卸载时提交 `remoteTranslation` 或 `remoteError` 并置 `remoteLoading = false`。

#### [MODIFY] [wordwise.test.ts](file:///Users/yangchen/Code/myGithub/ReadAny/packages/core/src/wordwise/__tests__/wordwise.test.ts)

补充单元测试覆盖：
- 带前后标点/引号/空格/软连字符的英文单词提取（如 `"“pursued,”"` -> `"pursued"` -> 命中 `pursue`）；
- 所有格与连字符词（如 `"detective’s"`）；
- 多词短语、整句、中文、纯数字返回 `null`；
- 非 `zh-CN` 目标语言（如 `"en"`, `"ja"`, `"zh-TW"`）返回 `null`；
- 未收录生词返回 `null`。

#### [NEW] [useSelectionTranslation.test.ts](file:///Users/yangchen/Code/myGithub/ReadAny/packages/core/src/hooks/__tests__/useSelectionTranslation.test.ts)

使用与 `wordwise.test.ts` 一致的 `// @vitest-environment jsdom` + `react-dom/client` 宿主验证状态机核心行为：
1. 词典命中时远程请求次数为 **0**；调用 `triggerRemote()` 后恰好发起 **1** 次远程请求；
2. 远程请求失败后再次触发缓存命中的远程请求，旧 `remoteError` 被清除并正确展示缓存译文；
3. 冷查词期间切换引擎（先触发 `triggerRemote()`）：
   - 若词典随后命中：顶部词典结果仍被接纳显示；
   - 若词典随后未命中/异常：不会重复发起第二次远程请求；
4. 乱序远程响应：先发后到的慢请求不会覆盖后发先到的 `remoteTranslation`、`remoteError` 或 `remoteLoading`。

---

### 2. 多语言文案 (`@readany/core` i18n)

#### [MODIFY] `packages/core/src/i18n/locales/{zh,zh-TW,en,ja,ko,fr,es}/translation.json`

在所有 7 个语言包的 `translation` 命名空间下新增 3 个 key：
- `localDictionary`：`"本地词典"` / `"本地詞典"` / `"Offline Dictionary"` / `"オフライン辞書"` / `"오프라인 사전"` / `"Dictionnaire hors ligne"` / `"Diccionario sin conexión"`
- `translateWithProvider`：`"使用 {{provider}} 翻译"` / `"使用 {{provider}} 翻譯"` / `"Translate with {{provider}}"` / `"{{provider}} で翻訳"` / `"{{provider}}(으)로 번역"` / `"Traduire avec {{provider}}"` / `"Traducir con {{provider}}"`
- `lookingUpDictionary`：`"查词中..."` / `"查詞中..."` / `"Looking up..."` / `"辞書を検索中..."` / `"사전 검색 중..."` / `"Recherche..."` / `"Buscando..."`

---

### 3. 移动端底部弹窗动画修复 (`packages/app-expo`)

#### [MODIFY] [SheetShell.tsx](file:///Users/yangchen/Code/myGithub/ReadAny/packages/app-expo/src/components/ui/SheetShell.tsx)

修复 `placement === "bottom"` 时遮罩层跟随卡片从底部滑出的问题，并统一所有关闭/动作按钮的退场动画（`placement === "center"` 行为保持不变）：

1. **Modal 动画分离**：
   - 将 `<Modal animationType={bottom ? "slide" : "fade"} visible={bottom ? modalVisible : visible} ...>` 改为 `animationType="none"`（bottom 时），避免系统 Modal 将整个遮罩层作为整体上下平移。
2. **独立动画驱动（React Native `Animated` + `useNativeDriver: true`）**：
   - 维护 `backdropOpacity`（初始 `0`）与 `sheetTranslateY`（初始为估算/测量滑出距离 `slideDistance`）。
   - 维护内部 `modalVisible` 状态、`closingRef`、`activeAnimRef`、`mountedRef` 与 `surfaceHeightRef`，并通过 `forwardRef` + `useImperativeHandle` 暴露 `SheetShellHandle`：
     ```ts
     export interface SheetShellHandle {
       dismiss: (afterClose?: () => void) => void;
     }
     ```
   - 同时兼容三种关闭/卸载路径：
     - **受控 `visible` 切换**（如 `WordWiseSheet`、`ChapterTranslationSheet`、`BookCardActionSheet`）：`visible` 从 `false -> true` 时打开 Modal 并并行执行遮罩淡入（200ms）+ 卡片上滑至 `0`（240ms）；`visible` 从 `true -> false` 时先并行执行遮罩淡出（160ms）+ 卡片下滑（190ms），动画完成后再将 `modalVisible` 设为 `false`。
     - **遮罩点击 / Android 返回键**（条件挂载模式如 `WordWiseCardModal`、`TranslationPanel`）：调用内部 `dismiss(onClose)`，先播完淡出 + 下滑退场动画再执行 `onClose()`。
     - **内部动作/关闭按钮**：通过 `sheetRef.current?.dismiss(action)` 先播完同一套淡出 + 下滑退场动画，再在动画结束回调中提交动作（如标记已掌握、问 AI、关闭面板），防止直接卸载导致瞬间消失。
   - 滑出距离取实测 `surfaceHeightRef.current`（未测量前使用 `maxHeight` 或窗口高度兜底）。
   - 处理快速重复点击或开关竞态：新一轮动画开始前调用 `activeAnimRef.current?.stop()`，并通过 `finished`、`closingRef` 与 `mountedRef.current` 保护回调，确保退场动作不重复触发、卸载后不更新状态。
3. **视图层级**：
   - `bottom` 遮罩使用 `<Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: backdropColor, opacity: backdropOpacity }]}>` 包裹响应点击关闭的 `Pressable`，退场期间禁用遮罩触摸。`center` 遮罩直接使用带 `backgroundColor` 的 `Pressable`；
   - 底部卡片容器改为 `<Animated.View onLayout={onSurfaceLayout} style={[..., bottom ? { transform: [{ translateY: sheetTranslateY }] } : null]}>`，保留所有现有 `maxWidth`、`maxHeight`、`hidden`、`testID` 及无障碍属性。

#### [MODIFY] [WordWiseCardModal.tsx](file:///Users/yangchen/Code/myGithub/ReadAny/packages/app-expo/src/components/reader/WordWiseCardModal.tsx)

- 为 `SheetShell` 绑定 `sheetRef = useRef<SheetShellHandle>(null)`；
- 「已掌握」（`onKnown`）和「问 AI」（`onAskAI`）按钮点击时分别调用 `sheetRef.current ? sheetRef.current.dismiss(onKnown) : onKnown()` 与 `sheetRef.current ? sheetRef.current.dismiss(onAskAI) : onAskAI()`，统一先播完退场动画再提交状态更新与卸载。

#### [NEW] [SheetShell.test.tsx](file:///Users/yangchen/Code/myGithub/ReadAny/packages/app-expo/src/components/ui/SheetShell.test.tsx)

复用仓库 `packages/app-expo/src/components/rag/ExtractorWebView.test.tsx` / `BookChatContent.test.tsx` 的 `esbuild.transformSync` + 轻量 React/RN 替身宿主，验证：
- `placement="bottom"` 使用 `animationType="none"`（不再使用 `"slide"`），`placement="center"` 保持 `"fade"`；
- 遮罩点击、`onRequestClose` 与 `ref.dismiss(action)` 均先执行退场动画后触发一次回调，连续重复触发不会多次回调。

---

### 4. 移动端本地离线词典加载与翻译面板 (`packages/app-expo`)

#### [MODIFY] [wordwise-dict-mobile.ts](file:///Users/yangchen/Code/myGithub/ReadAny/packages/app-expo/src/lib/wordwise/wordwise-dict-mobile.ts)

重构现有文件，让 React Native JS 侧可以直接加载并缓存离线词典（不依赖 `localFileServer`，即使未开启 Word Wise 也可即时查词）：

- 抽出 `ensureWordWiseDictionaryFile(): Promise<File>`：复用现有的 `Asset.fromModule(require("../../../assets/dicts/wordwise-en-zh.bin"))` 拷贝与 `.version` hash 校验逻辑，返回本地 `<appDataDir>/dicts/wordwise-en-zh.bin` 的 `File` 对象。
- `getWordWiseDictionaryUrl(serverUrl: string)` 继续调用 `ensureWordWiseDictionaryFile()` 后返回 `${serverUrl}/dicts/wordwise-en-zh.bin`，保持 WebView 侧行为不变。
- 新增 `loadWordWiseDictionaryMobile(): Promise<WordWiseDictionary>`：
  - 模块级单例 Promise 缓存 `loadedDict`（失败时自动清除缓存允许重试）；
  - 使用 `await file.bytes()` 读取压缩字节，使用项目已安装的 `pako.ungzip(bytes, { to: "string" })` 解压（兼容 Hermes，无需 `DecompressionStream`），`JSON.parse` 并校验 `v === 1 && w && i`。

#### [MODIFY] [TranslationPanel.tsx](file:///Users/yangchen/Code/myGithub/ReadAny/packages/app-expo/src/components/reader/TranslationPanel.tsx)

接入 `SheetShellHandle` 退场动画与共享 `@readany/core/hooks/useSelectionTranslation`：

1. **退出动画统一**：为 `SheetShell` 绑定 `sheetRef`，头部关闭 `X` 按钮改为 `sheetRef.current ? sheetRef.current.dismiss(onClose) : onClose()`。
2. **词典优先 + 手动远程翻译**：
   - 传入 `loadDictionary: loadWordWiseDictionaryMobile` 与 `translateRemote`（从 `useSettingsStore.getState()` 读取最新 `translationConfig` 与 `aiConfig`，执行微软/DeepL/AI 翻译）到 `useSelectionTranslation`；
   - 点击下方「`使用 {{provider}} 翻译`」按钮、错误重试或顶部切换翻译引擎（`handleProviderChange`）时调用 `triggerRemote()`；
   - 顶部切换目标语言为非简体中文时，由 `useSelectionTranslation` 自动触发远程翻译。
3. **UI 排布**：
   - 当 `dictResult` 存在时，顶部展示本地词典区块（单词 + `本地词典` 胶囊标签、词元与 `/${phonetic}/`、简明释义 `gloss`、带分割线的多行 `detail`）；
   - 分割线下方展示在线/AI 翻译区块：未请求远程时显示「`使用 {{provider}} 翻译`」按钮；请求后展示独立维护的 `remoteLoading` / `remoteError`+重试 / `remoteTranslation`（保留顶部词典释义方便对照）；
   - `dictResult` 为 `null` 且 `dictChecking` 为 `true` 时显示「`查词中...`」，未命中时无缝回退原有「原文 + 译文」界面。

---

### 5. 桌面端翻译弹窗接入本地词典 (`packages/app`)

#### [MODIFY] [TranslationPopover.tsx](file:///Users/yangchen/Code/myGithub/ReadAny/packages/app/src/components/reader/TranslationPopover.tsx)

与移动端保持一致的词典优先与按需 AI/在线翻译体验：

1. **复用共享词典缓存与状态机**：
   - 使用 `@readany/core/hooks/useSelectionTranslation`，传入 `loadDictionary: () => loadWordWiseDictionary(\`${import.meta.env.BASE_URL}dicts/wordwise-en-zh.bin\`)`（与 `FoliateViewer.tsx:977` 使用同一 URL 与模块级缓存）；
   - `translateRemote` 调用 `useTranslator({ targetLang }).translate([input])` 并由 `useSelectionTranslation` 独立管理 `remoteLoading`、`remoteError`、`remoteTranslation`，彻底避免 `useTranslator` 缓存命中不清空旧 `error` 或并发乱序覆盖的问题。
2. **真实高度限制与视口定位适配**：
   - 将 `POPOVER_MAX_HEIGHT` 调整为 `340`，并将总高度限制直接落到卡片容器 CSS（`className="flex flex-col rounded-lg border border-border bg-background shadow-lg"` + `style={{ maxHeight: POPOVER_MAX_HEIGHT }}`，注意**不在外层卡片加 `overflow-hidden`**，确保头部语言/引擎下拉菜单 `top-full` 仍可正常展开不被裁切）；
   - 头部设为 `shrink-0`，正文区改为 `min-h-0 flex-1 overflow-y-auto p-3`，词典 `detail` 与远程译文均在有限高度的正文容器内滚动；
   - `calculatePosition()` 直接读取受 CSS `maxHeight` 约束后的真实 `containerRef.current?.offsetHeight || POPOVER_MIN_HEIGHT`，并在 `dictResult`、`dictChecking`、`remoteRequested`、`remoteLoading`、`remoteError`、`remoteTranslation` 变化时重新定位，确保长释义 + 长译文在屏幕顶部/底部边缘也不会越界溢出。
   - 保留复制按钮体验（有远程译文时复制译文；仅展示本地词典时支持复制简明释义）。

---

## Verification Plan

### Automated Tests
1. 核心词典查词 & 选区翻译状态机单测（含命中零请求、手动点击一次请求、失败后缓存命中清错、冷查词期切引擎不重复请求、乱序响应防覆盖）：
   ```bash
   pnpm --filter @readany/core test src/wordwise/__tests__/wordwise.test.ts src/hooks/__tests__/useSelectionTranslation.test.ts
   ```
2. 移动端测试与类型检查（`SheetShell.test.tsx` 采用项目现有 `esbuild.transformSync` + RN 替身宿主）：
   ```bash
   pnpm --filter @readany/app-expo test
   pnpm --filter @readany/app-expo exec tsc --noEmit
   ```
3. 桌面端类型检查与构建检查（注：`packages/app/package.json` 的包名为 `app` 且无 `test` 脚本，因此桌面逻辑的自动化行为覆盖由 `@readany/core` 的 `useSelectionTranslation.test.ts` 承担，桌面端通过 `tsc --noEmit` 与 `build` 校验）：
   ```bash
   pnpm --filter app exec tsc --noEmit
   pnpm --filter app build
   ```
4. 代码规范检查：
   ```bash
   pnpm exec biome check packages/core/src/wordwise packages/core/src/hooks/useSelectionTranslation.ts packages/core/src/hooks/__tests__/useSelectionTranslation.test.ts packages/core/src/i18n packages/app-expo/src/components/ui/SheetShell.tsx packages/app-expo/src/components/ui/SheetShell.test.tsx packages/app-expo/src/components/reader/WordWiseCardModal.tsx packages/app-expo/src/lib/wordwise/wordwise-dict-mobile.ts packages/app-expo/src/components/reader/TranslationPanel.tsx packages/app/src/components/reader/TranslationPopover.tsx
   ```

### Manual Verification
1. **移动端生词提示弹窗动画**：
   - 打开英文书籍并开启 Word Wise，点击带生词提示的单词：确认黑色半透明遮罩层在全屏原地淡入，只有底部词卡从屏幕底部滑出；点击遮罩层、Android 返回键、以及词卡上的「已掌握」或「问 AI」按钮时，均先平滑淡出/下滑退场再执行后续动作与卸载，无瞬间消失或遮罩上滑残影。
   - 顺带检查 `WordWiseSheet`、`TranslationPanel`（含右上角 `X` 关闭按钮）等底部弹窗动画是否一致流畅。
2. **移动端 & 桌面端划词翻译本地词典优先与边缘场景**：
   - 在目标语言为「简体中文」、翻译引擎为「AI 翻译」的情况下，划选一个未显示生词提示的英文单词（含带末尾逗号/句号的单词），点击「翻译」：
     - 确认弹窗**瞬间**显示本地词典的音标、简明释义与详细词性释义，且**未自动发起 AI 请求**；
     - 点击下方「使用 xxx 翻译」按钮仅发起一次请求并在词典释义下方展示译文，顶部词典保留；
     - 制造一次远程翻译失败后切换到已有缓存的查询，确认错误提示被清空；
     - 在冷查词瞬间快速切换引擎，确认不会重复发起请求且命中后顶部词典仍正常展示；
     - 桌面端针对长词典 `detail` + 长 AI 译文，分别在视口顶部和底部边缘触发翻译弹窗，确认弹窗整体不超过最大高度、内部正常滚动且不越出视口、头部下拉菜单不被裁切。
