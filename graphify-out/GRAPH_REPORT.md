# Graph Report - Mika  (2026-08-21)

## Corpus Check
- cluster-only mode — file stats not available

## Summary
- 1218 nodes · 2600 edges · 111 communities (63 shown, 48 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 33 edges (avg confidence: 0.67)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `8f41c4b0`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- MenuListScreen.tsx
- sopService.ts
- quizService.ts
- quizAdminService.ts
- supabase.ts
- SopViewerScreen.tsx
- SopListScreen.tsx
- expo
- notion-migrate.mjs
- Kozak Training Hub - Mika (Project README)
- HomeScreen.tsx
- FONT
- useAuth
- theme.ts
- Touchable.tsx
- Shift 2 (Training Module)
- quiz.tsx
- AppAlert.tsx
- include
- importFromSheets.mjs
- queryKeys.ts
- LocationContext.tsx
- generate-quiz-questions/index.ts
- gamificationService.ts
- chat/index.ts
- generate-category-map.mjs
- AdminEditPanel.tsx
- devDependencies
- useMenuFilters.ts
- MenuItemDetailScreen.tsx
- notion-scan-blocks.mjs
- InlineBlock
- Sourdough Flour Mixes
- quizOfDayService.ts
- notion-dryrun.mjs
- SopViewerScreen
- sop.ts
- scripts
- migrate-legacy-quiz.mjs
- menu.ts
- PositionManagementModal.tsx
- BulkGenerateScreen.tsx
- Sourdough
- notion-scan-titles.mjs
- FieldEditor.tsx
- package.json
- caption-image/index.ts
- blocksToText.ts
- Delivery & Takeout
- HomeScreen
- dependencies
- backfill-image-captions.mjs
- generateQuestions.ts
- chatService.ts
- Bags and Boxes
- Discounts
- Phone Etiquette
- ReportIssueModal.tsx
- buildEditableDom
- eslint.config.js
- metro.config.js
- Adaptive Icon Background (Solid Rust Orange)
- Grid View Icon
- Redo Icon
- babel-jest
- build.sh
- eslint-config-expo
- expo
- expo-constants
- expo-font
- @expo-google-fonts/archivo
- @expo-google-fonts/inter
- expo-image-manipulator
- expo-image-picker
- expo-linking
- @expo/metro-runtime
- expo-splash-screen
- expo-status-bar
- expo-web-browser
- jest-expo
- papaparse
- react-dom
- react-native-gesture-handler
- react-native-reanimated
- react-native-safe-area-context
- react-native-screens
- react-native-svg
- react-native-web
- react-native-worklets
- rn-emoji-keyboard
- @supabase/supabase-js
- @tanstack/react-query
- zod
- prettier
- eslint
- @types/jest
- @types/papaparse
- @types/react
- @types/react-native
- @typescript-eslint/eslint-plugin
- @typescript-eslint/parser
- getCaretOffset
- App Favicon (Solid Rust/Orange Square)
- Mika App Icon (Solid Burnt-Orange Square)
- Add Icon
- Filter Icon
- Search Icon (Magnifying Glass)

## God Nodes (most connected - your core abstractions)
1. `C` - 57 edges
2. `FONT` - 52 edges
3. `showAppAlert()` - 41 edges
4. `Touchable` - 41 edges
5. `useAuth()` - 36 edges
6. `LocationCode` - 29 edges
7. `Shift 2 (Training Module)` - 28 edges
8. `supabase` - 24 edges
9. `MenuItem` - 22 edges
10. `QUERY_KEYS` - 22 edges

## Surprising Connections (you probably didn't know these)
- `Quiz Tab Icon` --conceptually_related_to--> `TabsLayout()`  [INFERRED]
  assets/icons/quiz.svg → app/(tabs)/_layout.tsx
- `Home Icon` --conceptually_related_to--> `TabIcon()`  [INFERRED]
  assets/icons/home.svg → src/components/ui/TabIcon.tsx
- `Quiz Tab Icon` --conceptually_related_to--> `TabIcon()`  [INFERRED]
  assets/icons/quiz.svg → src/components/ui/TabIcon.tsx
- `Three Dot (More Options) Icon` --conceptually_related_to--> `ListActionsMenu()`  [INFERRED]
  assets/icons/three dot.svg → src/components/ui/ListActionsMenu.tsx
- `Kozak Training Hub - Mika (Project README)` --references--> `expo-image`  [EXTRACTED]
  README.md → package.json

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Kozak Discount Tiers** — alex_s_input_to_claude_notion_test_page_discounts, alex_s_input_to_claude_notion_test_page_neighbourhood_discount, alex_s_input_to_claude_notion_test_page_first_responders_discount, alex_s_input_to_claude_notion_test_page_staff_discount_50, alex_s_input_to_claude_notion_test_page_staff_discount_70 [EXTRACTED 1.00]

## Communities (111 total, 48 thin omitted)

### Community 0 - "MenuListScreen.tsx"
Cohesion: 0.06
Nodes (61): MenuItemPage(), styles, showAppAlert(), BulkActionBar(), BulkActionBarProps, calcTarget(), CategoryEditModal(), CategoryEditModalProps (+53 more)

### Community 1 - "sopService.ts"
Cohesion: 0.06
Nodes (60): SopEditPage(), styles, SopDetailPage(), styles, useLocation(), calcTarget(), CatRow(), CatRowProps (+52 more)

### Community 2 - "quizService.ts"
Cohesion: 0.06
Nodes (51): Card(), styles, QuizResultsScreen(), QuizResultsScreenProps, styles, clearSession(), loadSession(), saveSession() (+43 more)

### Community 3 - "quizAdminService.ts"
Cohesion: 0.08
Nodes (50): FilterChip(), EditableQuestion, FORMAT_LABELS, FORMATS, QuestionEditModal(), QuestionEditModalProps, styles, QuizQuestionsPanel() (+42 more)

### Community 4 - "supabase.ts"
Cohesion: 0.08
Nodes (31): EditHistoryModal(), EditHistoryModalProps, FIELD_LABELS, formatWhen(), styles, truncate(), AdaptiveDifficultySettingsModal(), ImageCaptionModal() (+23 more)

### Community 5 - "SopViewerScreen.tsx"
Cohesion: 0.06
Nodes (27): BLOCK_COMMANDS, BlockCommand, CALLOUT_COLORS, CharEntry, CommandPalette(), CommandPaletteState, filterCommands(), FormatToolbar() (+19 more)

### Community 6 - "SopListScreen.tsx"
Cohesion: 0.08
Nodes (27): Home Icon, Menu Tab Icon (Food Dome/Plate on Document), Quiz Tab Icon, Settings Gear Icon, SOP Icon (Open Book), Three Dot (More Options) Icon, EmptyState(), IconSpec (+19 more)

### Community 7 - "expo"
Cohesion: 0.06
Nodes (30): backgroundColor, foregroundImage, adaptiveIcon, package, typedRoutes, expo, android, experiments (+22 more)

### Community 8 - "notion-migrate.mjs"
Cohesion: 0.12
Nodes (28): buildStyles(), CHECKPOINT_FILE, cleanTitle(), collectSopLinks(), __dirname, downloadAndUpload(), fetchBlockTree(), fetchChildren() (+20 more)

### Community 9 - "Kozak Training Hub - Mika (Project README)"
Cohesion: 0.11
Nodes (25): expo-image, expo-image, Assumptions, EXPO_PUBLIC_MENU_CSV_URL, EXPO_PUBLIC_QUIZ_CSV_URL, EXPO_PUBLIC_SUPABASE_ANON_KEY, EXPO_PUBLIC_SUPABASE_URL, Expo Router 56 (+17 more)

### Community 10 - "HomeScreen.tsx"
Cohesion: 0.09
Nodes (15): ImageLightbox(), ImageLightboxProps, styles, TOPIC_LIST, TopicName, AskProps, CHAT_ICON, ChatMessage (+7 more)

### Community 11 - "FONT"
Cohesion: 0.13
Nodes (18): LoginScreen(), mapAuthError(), styles, styles, Button(), ButtonProps, styles, Variant (+10 more)

### Community 12 - "useAuth"
Cohesion: 0.14
Nodes (13): Index(), styles, TabsLayout(), expo-router, LoadingState(), LoadingStateProps, styles, LocationHeaderButton() (+5 more)

### Community 13 - "theme.ts"
Cohesion: 0.14
Nodes (10): styles, styles, ProgressBar(), ProgressBarProps, styles, C, LABEL, AdaptiveDifficultySettingsModalProps (+2 more)

### Community 14 - "Touchable.tsx"
Cohesion: 0.13
Nodes (15): FilterChipProps, styles, InteractiveState, styles, Touchable, TouchableProps, styles, EMPTY_FORM (+7 more)

### Community 15 - "Shift 2 (Training Module)"
Cohesion: 0.11
Nodes (20): Common Mistakes & How to Avoid Them, Gluten-Friendly Labeling Policy, Cake Cutting & Decoration (Notion page), Checkout (Notion page), Gluten-Free and Vegan Items (Notion page), How to replace a Printer Paper (Notion page), Lost & Found (Notion page), Merchandising (Notion page) (+12 more)

### Community 16 - "quiz.tsx"
Cohesion: 0.14
Nodes (14): styles, QuizReviewQueueModal(), QuizReviewQueueModalProps, styles, QuizHubScreen(), OPTION_LETTERS, QuizQuestionScreen(), QuizQuestionScreenProps (+6 more)

### Community 17 - "AppAlert.tsx"
Cohesion: 0.14
Nodes (14): styles, Splash Icon (Solid Orange Background), AppAlertButton, AppAlertHost(), AppAlertState, dismiss(), emit(), listeners (+6 more)

### Community 18 - "include"
Cohesion: 0.11
Nodes (17): expo-env.d.ts, expo/tsconfig.base, .expo/types/**/*.d.ts, .expo/types/**/*.ts, jest, node_modules, supabase/functions, **/*.ts (+9 more)

### Community 19 - "importFromSheets.mjs"
Cohesion: 0.18
Nodes (16): ALL_LOCATIONS, __dirname, djb2(), envVars, fetchCsv(), main(), normaliseImageUrl(), normaliseMenuHeader() (+8 more)

### Community 20 - "queryKeys.ts"
Cohesion: 0.18
Nodes (13): QUERY_KEYS, calcTarget(), ItemRow(), styles, EditingState, styles, formatDate(), ReportedIssuesModal() (+5 more)

### Community 21 - "LocationContext.tsx"
Cohesion: 0.19
Nodes (15): LocationContext, LocationContextValue, LocationProvider(), SavedLP, styles, useAssignmentsQuery(), usePositionsQuery(), LocationMultiSelectProps (+7 more)

### Community 22 - "generate-quiz-questions/index.ts"
Cohesion: 0.12
Nodes (12): admin, ALL_LOCATIONS, bucketMenuLocations(), CORS_HEADERS, json(), MENU_FIELDS, MenuBucket, MenuItemRow (+4 more)

### Community 23 - "gamificationService.ts"
Cohesion: 0.16
Nodes (16): QuizHubScreenProps, AchievementDefinition, AchievementSummary, DailyQuest, fetchAllAchievements(), fetchDailyQuests(), fetchUserAchievements(), fetchUserStats() (+8 more)

### Community 24 - "chat/index.ts"
Cohesion: 0.13
Nodes (14): ALL_LOCATIONS, anthropic, ChatHistoryTurn, ChatRequestBody, CORS_HEADERS, fetchSopContent(), LocationCode, MenuPhotoRow (+6 more)

### Community 25 - "generate-category-map.mjs"
Cohesion: 0.12
Nodes (13): byCat, CATEGORIES, CATEGORY_RULES, __dirname, map, needsReview, outPath, output (+5 more)

### Community 26 - "AdminEditPanel.tsx"
Cohesion: 0.17
Nodes (13): AdminEditPanel(), AdminEditPanelProps, headerStyles, PhotoReorderStrip(), pickerStyles, stripStyles, styles, PhotoCarousel() (+5 more)

### Community 27 - "devDependencies"
Cohesion: 0.13
Nodes (15): @babel/core, jest, @notionhq/client, devDependencies, @babel/core, jest, @notionhq/client, @react-native/jest-preset (+7 more)

### Community 28 - "useMenuFilters.ts"
Cohesion: 0.22
Nodes (8): useMenuFilters(), ALL_LOCATIONS, MenuFilters, parseCSVToObjects(), splitDelimited(), isAvailableAt(), parseLocations(), ITEMS

### Community 29 - "MenuItemDetailScreen.tsx"
Cohesion: 0.18
Nodes (10): ImageWithFallback(), ImageWithFallbackProps, styles, getSections(), { HeaderBackButton }, MenuItemDetailScreen(), MenuItemDetailScreenProps, Section (+2 more)

### Community 30 - "notion-scan-blocks.mjs"
Cohesion: 0.23
Nodes (12): accumulateGlobal(), analyzeBlocks(), BLOCK_MAP, __dirname, emptyPageResult(), fetchBlockTree(), fetchChildren(), main() (+4 more)

### Community 31 - "InlineBlock"
Cohesion: 0.19
Nodes (14): calloutBg(), domPlainText(), editableWebStyle(), injectEditorCss(), InlineBlock, inlineContainerStyle(), inlinePlaceholder(), inlineTextStyle() (+6 more)

### Community 32 - "Sourdough Flour Mixes"
Cohesion: 0.15
Nodes (13): Buckwheat Sourdough, Challah Bread, Country Sourdough, Free Country Sourdough with 2 Family Packs, Happy Hour (BOGO Varenyky), Kid's Cookie, Kozatskyi Rye Sourdough, Lithuanian Rye Sourdough (+5 more)

### Community 33 - "quizOfDayService.ts"
Cohesion: 0.31
Nodes (11): QuizTab(), hashSeed(), mulberry32(), QUIZ_OF_DAY_QUESTION_COUNT, seededShuffle(), selectQuizOfDayQuestions(), todayUtcDateString(), fetchQuizOfDayQuestions() (+3 more)

### Community 34 - "notion-dryrun.mjs"
Cohesion: 0.23
Nodes (11): BLOCK_MAP, blockText(), __dirname, fetchBlocks(), issues, main(), notion, printBlock() (+3 more)

### Community 35 - "SopViewerScreen"
Cohesion: 0.19
Nodes (13): applyStyleToRange(), blockText(), charsFromNodes(), charsToNodes(), continueType(), makeBlock(), newId(), nodesPlainText() (+5 more)

### Community 36 - "sop.ts"
Cohesion: 0.17
Nodes (12): BnBlock, BnInlineNode, BnInlineStyle, BnLinkNode, BnTableCell, BnTableContent, BnTableRow, BnTextNode (+4 more)

### Community 37 - "scripts"
Cohesion: 0.17
Nodes (12): scripts, android, eas:build:dev, eas:build:preview, eas:build:prod, ios, lint, start (+4 more)

### Community 38 - "migrate-legacy-quiz.mjs"
Cohesion: 0.23
Nodes (10): ALL_LOCATIONS, buildQuestionFields(), __dirname, LETTERS, main(), normalise(), parseCorrectIndices(), resolveLocations() (+2 more)

### Community 39 - "menu.ts"
Cohesion: 0.18
Nodes (10): PhotoCarouselProps, Slide, styles, EATERY_LOCATIONS, EateryLocationCode, MenuItemPhoto, MenuRow, MenuRowSchema (+2 more)

### Community 40 - "PositionManagementModal.tsx"
Cohesion: 0.32
Nodes (10): PositionManagementModal(), PositionManagementModalProps, styles, fetchPositions(), fetchUserAssignments(), useCreatePosition(), useDeletePosition(), usePositions() (+2 more)

### Community 41 - "BulkGenerateScreen.tsx"
Cohesion: 0.21
Nodes (9): BulkGenerateScreen(), fetchMissingSources(), MissingSource, RowState, styles, QuizBulkGenerateModal(), QuizBulkGenerateModalProps, styles (+1 more)

### Community 42 - "Sourdough"
Cohesion: 0.18
Nodes (11): 3-Ingredient Sourdough, From Field to Bread, Why our Sourdough is cool (Notion page), Red Fife (Wheat Variety), Sourdough, Starter (Sourdough Culture), Stone-Milled, Types of Grains (Wheat, Rye) (+3 more)

### Community 43 - "notion-scan-titles.mjs"
Cohesion: 0.27
Nodes (9): __dirname, getChildren(), getPageTitle(), LOCATION_CODES, main(), normalizeTitle(), notion, richTextToPlain() (+1 more)

### Community 44 - "FieldEditor.tsx"
Cohesion: 0.27
Nodes (10): applyOverride(), buildGroups(), FieldEditor(), FieldEditorProps, InlineOverrideForm, OverrideGroup, removeOverride(), styles (+2 more)

### Community 45 - "package.json"
Cohesion: 0.20
Nodes (9): jest, moduleNameMapper, preset, transformIgnorePatterns, main, name, private, version (+1 more)

### Community 46 - "caption-image/index.ts"
Cohesion: 0.24
Nodes (8): admin, CORS_HEADERS, json(), RequestBody, requireAdmin(), requireUser(), anthropic, CaptionContext

### Community 47 - "blocksToText.ts"
Cohesion: 0.31
Nodes (9): makeGetSopContent(), blocksToText(), BnInlineNode, buildText(), collectImageEntries(), extractHeaders(), ImageContext, ImageResolver (+1 more)

### Community 48 - "Delivery & Takeout"
Cohesion: 0.22
Nodes (9): Adjusting Prep Time, Assembling the Order, Deliverect (Delivery Management App), Delivery & Takeout, Garnishes, Delivery & Takeout Orders Assembly (Notion page), Garnishes for Takeout & Delivery Dishes (Notion page), Ordered Item Not Available (+1 more)

### Community 49 - "HomeScreen"
Cohesion: 0.28
Nodes (6): HomeScreen(), pickRandom(), byteLength(), loadChatHistory(), saveChatHistory(), useChatMutation()

### Community 50 - "dependencies"
Cohesion: 0.25
Nodes (8): dependencies, expo-router, react, react-native, @react-native-async-storage/async-storage, react-native, react, @react-native-async-storage/async-storage

### Community 51 - "backfill-image-captions.mjs"
Cohesion: 0.32
Nodes (6): collectImageUrls(), __dirname, main(), ROOT, sleep(), supabase

### Community 52 - "generateQuestions.ts"
Cohesion: 0.29
Nodes (6): anthropic, GeneratedQuestion, GeneratedQuestionSchema, generateQuestions(), GenerateQuestionsParams, GenerationResponseSchema

### Community 53 - "chatService.ts"
Cohesion: 0.33
Nodes (5): ChatHistoryTurn, ChatImage, ChatReference, ChatRequest, ChatResponse

### Community 54 - "Bags and Boxes"
Cohesion: 0.40
Nodes (5): Bags and Boxes, Bags, Shopping Torba, and Pastry Boxes (Notion page), Paper Bags, Pastry Box, White Bags

### Community 55 - "Discounts"
Cohesion: 0.40
Nodes (5): Discounts, First Responders Discount (25%), Neighbourhood Discount (10%), Staff Discount (50%), Staff Discount (70% Coffee/Tea)

### Community 56 - "Phone Etiquette"
Cohesion: 0.40
Nodes (5): Phone etiquette (Notion page), Missing Calls and Voicemails, Phone Etiquette, Phone Scenarios, Silencing the Call

### Community 57 - "ReportIssueModal.tsx"
Cohesion: 0.50
Nodes (4): ReportIssueModal(), ReportIssueModalProps, styles, submitIssue()

### Community 58 - "buildEditableDom"
Cohesion: 0.50
Nodes (4): buildEditableDom(), highlightBg(), InlineContent(), styledSpan()

## Knowledge Gaps
- **423 isolated node(s):** `EditingState`, `ModalView`, `FlatRow`, `ViewMode`, `EditingState` (+418 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **48 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `expo-router` connect `useAuth` to `MenuListScreen.tsx`, `sopService.ts`, `SopViewerScreen.tsx`, `SopListScreen.tsx`, `expo`, `HomeScreen.tsx`, `FONT`, `theme.ts`, `quiz.tsx`, `AppAlert.tsx`, `dependencies`, `AdminEditPanel.tsx`, `MenuItemDetailScreen.tsx`?**
  _High betweenness centrality (0.184) - this node is a cross-community bridge._
- **Why does `dependencies` connect `dependencies` to `expo`, `Kozak Training Hub - Mika (Project README)`, `package.json`, `expo`, `expo-constants`, `expo-font`, `@expo-google-fonts/archivo`, `@expo-google-fonts/inter`, `expo-image-manipulator`, `expo-image-picker`, `expo-linking`, `@expo/metro-runtime`, `expo-splash-screen`, `expo-status-bar`, `expo-web-browser`, `papaparse`, `react-dom`, `react-native-gesture-handler`, `react-native-reanimated`, `react-native-safe-area-context`, `react-native-screens`, `react-native-svg`, `react-native-web`, `react-native-worklets`, `rn-emoji-keyboard`, `@supabase/supabase-js`, `@tanstack/react-query`, `zod`?**
  _High betweenness centrality (0.156) - this node is a cross-community bridge._
- **Why does `expo-router` connect `dependencies` to `useAuth`?**
  _High betweenness centrality (0.144) - this node is a cross-community bridge._
- **What connects `EditingState`, `ModalView`, `FlatRow` to the rest of the system?**
  _423 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `MenuListScreen.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.05594679186228482 - nodes in this community are weakly interconnected._
- **Should `sopService.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.061457418788410885 - nodes in this community are weakly interconnected._
- **Should `quizService.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.058173076923076925 - nodes in this community are weakly interconnected._