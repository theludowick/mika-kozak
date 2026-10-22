# Graph Report - Mika  (2026-08-16)

## Corpus Check
- Large corpus: 176 files · ~679,774 words. Semantic extraction will be expensive (many Claude tokens). Consider running on a subfolder.

## Summary
- 1183 nodes · 2528 edges · 110 communities (62 shown, 48 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 34 edges (avg confidence: 0.66)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Quiz Tab & Adaptive Difficulty
- SOP Tab & Category Management
- App Alert Component
- Quiz Admin Bulk Generation & Locations
- SOP Viewer Block Editor
- Notion Migration Script
- Expo App Config
- Quiz Filters & Image Lightbox
- Auth Layout & Login
- Home Screen & Topics
- Tab Bar Icons
- README Project Overview
- App Route Screens
- Menu Field Editor
- Tabs Layout & Profile Screen
- Kozak Ops: Checkout & Merchandising
- Root Layout & Location Provider
- TypeScript Config
- CSV Import Script
- Menu List Screen & Empty State
- Quiz Question Generation Function
- Menu Admin Edit Panel
- Category Map Generator Script
- SOP Block Text Helpers
- SOP Web Editor DOM Helpers
- Package Dev Dependencies
- Notion Block Scanner Script
- Menu Photo Carousel & Fallback Image
- Menu Filters & CSV Parsing
- Chat Edge Function
- Kozak Bread & Promotions Menu
- Notion Dry-Run Script
- Menu Item Detail Screen
- NPM Scripts
- Legacy Quiz Migration Script
- Button & Error State Components
- Position Management
- Gamification Service
- Kozak Sourdough Knowledge
- Notion Title Scanner Script
- Quiz Hub Screen
- Menu & Location Domain Types
- Jest Config
- Kozak Delivery & Takeout Ops
- Package Dependencies (Router/Auth)
- Quiz Answer Normalizer
- Caption Image Edge Function
- Image Caption Backfill Script
- Image Caption Modal & Service
- SOP Blocks-to-Text Converter
- Chat Service & Types
- AI Question Generation
- Kozak Bags & Packaging
- Kozak Discount Tiers
- Kozak Phone Etiquette
- Report Issue Modal & Service
- SOP Inline Content Rendering
- SOP Block Prop Types
- ESLint Config
- Metro Bundler Config
- Adaptive Icon Brand Color
- Grid/List View Toggle Icons
- Undo/Redo Icons
- Build Shell Script
- ESLint Dependency
- ESLint Config Expo Dependency
- Expo SDK Dependency
- Expo Font Dependency
- Archivo Font Dependency
- Inter Font Dependency
- Expo Image Dependency
- Expo Image Manipulator Dependency
- Expo Image Picker Dependency
- Expo Linking Dependency
- Expo Metro Runtime Dependency
- Expo Splash Screen Dependency
- Expo Status Bar Dependency
- Expo Web Browser Dependency
- Jest Expo Dependency
- Papaparse Dependency
- React Dependency
- React DOM Dependency
- React Native Dependency
- Gesture Handler Dependency
- Reanimated Dependency
- Safe Area Context Dependency
- React Native Screens Dependency
- React Native Web Dependency
- Worklets Dependency
- Emoji Keyboard Dependency
- Supabase JS Dependency
- TanStack Query Dependency
- Zod Dependency
- Prettier Dependency
- Testing Library Dependency
- Jest Types Dependency
- Papaparse Types Dependency
- React Types Dependency
- React Native Types Dependency
- TS ESLint Plugin Dependency
- TS ESLint Parser Dependency
- App Favicon Asset
- App Icon Asset
- Add Icon Asset
- Filter Icon Asset
- Search Icon Asset

## God Nodes (most connected - your core abstractions)
1. `C` - 55 edges
2. `FONT` - 50 edges
3. `showAppAlert()` - 41 edges
4. `Touchable` - 39 edges
5. `useAuth()` - 36 edges
6. `LocationCode` - 32 edges
7. `Shift 2 (Training Module)` - 28 edges
8. `MenuItem` - 24 edges
9. `QUERY_KEYS` - 22 edges
10. `supabase` - 22 edges

## Surprising Connections (you probably didn't know these)
- `Quiz Tab Icon` --conceptually_related_to--> `TabsLayout()`  [INFERRED]
  assets/icons/quiz.svg → app/(tabs)/_layout.tsx
- `Home Icon` --conceptually_related_to--> `TabIcon()`  [INFERRED]
  assets/icons/home.svg → src/components/ui/TabIcon.tsx
- `Three Dot (More Options) Icon` --conceptually_related_to--> `ListActionsMenu()`  [INFERRED]
  assets/icons/three dot.svg → src/components/ui/ListActionsMenu.tsx
- `Quiz Tab Icon` --conceptually_related_to--> `TabIcon()`  [INFERRED]
  assets/icons/quiz.svg → src/components/ui/TabIcon.tsx
- `Index()` --calls--> `useAuth()`  [EXTRACTED]
  app/index.tsx → src/features/auth/AuthContext.tsx

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Kozak Discount Tiers** — alex_s_input_to_claude_notion_test_page_discounts, alex_s_input_to_claude_notion_test_page_neighbourhood_discount, alex_s_input_to_claude_notion_test_page_first_responders_discount, alex_s_input_to_claude_notion_test_page_staff_discount_50, alex_s_input_to_claude_notion_test_page_staff_discount_70 [EXTRACTED 1.00]

## Communities (110 total, 48 thin omitted)

### Community 0 - "Quiz Tab & Adaptive Difficulty"
Cohesion: 0.05
Nodes (66): QuizTab(), Card(), styles, QUERY_KEYS, AdaptiveDifficultySettingsModal(), hashSeed(), mulberry32(), QUIZ_OF_DAY_QUESTION_COUNT (+58 more)

### Community 1 - "SOP Tab & Category Management"
Cohesion: 0.05
Nodes (63): styles, calcTarget(), CatRow(), CatRowProps, EditingState, ModalView, SopCategoryManagementModal(), SopCategoryManagementModalProps (+55 more)

### Community 2 - "App Alert Component"
Cohesion: 0.07
Nodes (60): AppAlertButton, AppAlertHost(), AppAlertState, dismiss(), emit(), listeners, showAppAlert(), styles (+52 more)

### Community 3 - "Quiz Admin Bulk Generation & Locations"
Cohesion: 0.06
Nodes (56): LocationMultiSelect(), BulkGenerateScreen(), fetchMissingSources(), MissingSource, RowState, styles, EditableQuestion, FORMAT_LABELS (+48 more)

### Community 4 - "SOP Viewer Block Editor"
Cohesion: 0.07
Nodes (25): BLOCK_COMMANDS, BlockCommand, CALLOUT_COLORS, CharEntry, CommandPalette(), CommandPaletteState, filterCommands(), FormatToolbar() (+17 more)

### Community 5 - "Notion Migration Script"
Cohesion: 0.11
Nodes (28): buildStyles(), CHECKPOINT_FILE, cleanTitle(), collectSopLinks(), __dirname, downloadAndUpload(), fetchBlockTree(), fetchChildren() (+20 more)

### Community 6 - "Expo App Config"
Cohesion: 0.07
Nodes (29): backgroundColor, foregroundImage, adaptiveIcon, package, typedRoutes, expo, android, experiments (+21 more)

### Community 7 - "Quiz Filters & Image Lightbox"
Cohesion: 0.09
Nodes (21): styles, FilterChip(), FilterChipProps, styles, ImageLightbox(), ImageLightboxProps, styles, InteractiveState (+13 more)

### Community 8 - "Auth Layout & Login"
Cohesion: 0.13
Nodes (15): LoginScreen(), mapAuthError(), styles, styles, styles, Input(), InputProps, styles (+7 more)

### Community 9 - "Home Screen & Topics"
Cohesion: 0.10
Nodes (14): TOPIC_LIST, TopicName, AskProps, CHAT_ICON, HomeScreen(), LastScoreCard(), pickRandom(), SEND_ICON (+6 more)

### Community 10 - "Tab Bar Icons"
Cohesion: 0.11
Nodes (22): Home Icon, Menu Tab Icon (Food Dome/Plate on Document), Quiz Tab Icon, Settings Gear Icon, SOP Icon (Open Book), Three Dot (More Options) Icon, IconSpec, renderSvgIcon() (+14 more)

### Community 11 - "README Project Overview"
Cohesion: 0.11
Nodes (24): Assumptions, EXPO_PUBLIC_MENU_CSV_URL, EXPO_PUBLIC_QUIZ_CSV_URL, EXPO_PUBLIC_SUPABASE_ANON_KEY, EXPO_PUBLIC_SUPABASE_URL, expo-image, Expo Router 56, Expo SDK 56 (+16 more)

### Community 12 - "App Route Screens"
Cohesion: 0.16
Nodes (15): Index(), MenuItemPage(), styles, SopEditPage(), styles, SopDetailPage(), styles, expo-router (+7 more)

### Community 13 - "Menu Field Editor"
Cohesion: 0.14
Nodes (19): applyOverride(), buildGroups(), FieldEditor(), FieldEditorProps, InlineOverrideForm, removeOverride(), styles, LocationMultiSelectProps (+11 more)

### Community 14 - "Tabs Layout & Profile Screen"
Cohesion: 0.16
Nodes (14): styles, TabsLayout(), LocationHeaderButton(), useAuth(), ProfileScreen(), ProfileScreenProps, styles, formatDate() (+6 more)

### Community 15 - "Kozak Ops: Checkout & Merchandising"
Cohesion: 0.11
Nodes (20): Common Mistakes & How to Avoid Them, Gluten-Friendly Labeling Policy, Cake Cutting & Decoration (Notion page), Checkout (Notion page), Gluten-Free and Vegan Items (Notion page), How to replace a Printer Paper (Notion page), Lost & Found (Notion page), Merchandising (Notion page) (+12 more)

### Community 16 - "Root Layout & Location Provider"
Cohesion: 0.16
Nodes (12): styles, Splash Icon (Solid Orange Background), LocationContext, LocationProvider(), styles, useAssignmentsQuery(), usePositionsQuery(), AuthContext (+4 more)

### Community 17 - "TypeScript Config"
Cohesion: 0.11
Nodes (17): expo-env.d.ts, expo/tsconfig.base, .expo/types/**/*.d.ts, .expo/types/**/*.ts, jest, node_modules, supabase/functions, **/*.ts (+9 more)

### Community 18 - "CSV Import Script"
Cohesion: 0.18
Nodes (16): ALL_LOCATIONS, __dirname, djb2(), envVars, fetchCsv(), main(), normaliseImageUrl(), normaliseMenuHeader() (+8 more)

### Community 19 - "Menu List Screen & Empty State"
Cohesion: 0.16
Nodes (14): EmptyState(), EmptyStateProps, styles, buildRows(), FlatRow, getGridCols(), GridRow(), ListCard() (+6 more)

### Community 20 - "Quiz Question Generation Function"
Cohesion: 0.12
Nodes (12): admin, ALL_LOCATIONS, bucketMenuLocations(), CORS_HEADERS, json(), MENU_FIELDS, MenuBucket, MenuItemRow (+4 more)

### Community 21 - "Menu Admin Edit Panel"
Cohesion: 0.20
Nodes (13): AdminEditPanel(), headerStyles, pickerStyles, stripStyles, styles, ENV, requestImageCaption(), contentHash() (+5 more)

### Community 22 - "Category Map Generator Script"
Cohesion: 0.12
Nodes (13): byCat, CATEGORIES, CATEGORY_RULES, __dirname, map, needsReview, outPath, output (+5 more)

### Community 23 - "SOP Block Text Helpers"
Cohesion: 0.15
Nodes (16): applyStyleToRange(), blockText(), charsFromNodes(), charsToNodes(), continueType(), makeBlock(), newId(), nodesPlainText() (+8 more)

### Community 24 - "SOP Web Editor DOM Helpers"
Cohesion: 0.16
Nodes (16): calloutBg(), domPlainText(), editableWebStyle(), getCaretOffset(), injectEditorCss(), InlineBlock(), inlineContainerStyle(), inlinePlaceholder() (+8 more)

### Community 25 - "Package Dev Dependencies"
Cohesion: 0.13
Nodes (15): @babel/core, babel-jest, jest, @notionhq/client, devDependencies, @babel/core, babel-jest, jest (+7 more)

### Community 26 - "Notion Block Scanner Script"
Cohesion: 0.23
Nodes (12): accumulateGlobal(), analyzeBlocks(), BLOCK_MAP, __dirname, emptyPageResult(), fetchBlockTree(), fetchChildren(), main() (+4 more)

### Community 27 - "Menu Photo Carousel & Fallback Image"
Cohesion: 0.20
Nodes (10): ImageWithFallback(), ImageWithFallbackProps, styles, PhotoReorderStrip(), PhotoCarousel(), PhotoCarouselProps, Slide, styles (+2 more)

### Community 28 - "Menu Filters & CSV Parsing"
Cohesion: 0.24
Nodes (7): useMenuFilters(), MenuFilters, parseCSVToObjects(), splitDelimited(), isAvailableAt(), parseLocations(), ITEMS

### Community 29 - "Chat Edge Function"
Cohesion: 0.15
Nodes (11): ALL_LOCATIONS, anthropic, ChatHistoryTurn, ChatRequestBody, CORS_HEADERS, fetchSopContent(), LocationCode, MenuPhotoRow (+3 more)

### Community 30 - "Kozak Bread & Promotions Menu"
Cohesion: 0.15
Nodes (13): Buckwheat Sourdough, Challah Bread, Country Sourdough, Free Country Sourdough with 2 Family Packs, Happy Hour (BOGO Varenyky), Kid's Cookie, Kozatskyi Rye Sourdough, Lithuanian Rye Sourdough (+5 more)

### Community 31 - "Notion Dry-Run Script"
Cohesion: 0.23
Nodes (11): BLOCK_MAP, blockText(), __dirname, fetchBlocks(), issues, main(), notion, printBlock() (+3 more)

### Community 32 - "Menu Item Detail Screen"
Cohesion: 0.21
Nodes (9): DesktopDashboard(), getSections(), { HeaderBackButton }, MenuItemDetailScreen(), MenuItemDetailScreenProps, Section, styles, resolveField() (+1 more)

### Community 33 - "NPM Scripts"
Cohesion: 0.17
Nodes (12): scripts, android, eas:build:dev, eas:build:preview, eas:build:prod, ios, lint, start (+4 more)

### Community 34 - "Legacy Quiz Migration Script"
Cohesion: 0.23
Nodes (10): ALL_LOCATIONS, buildQuestionFields(), __dirname, LETTERS, main(), normalise(), parseCorrectIndices(), resolveLocations() (+2 more)

### Community 35 - "Button & Error State Components"
Cohesion: 0.24
Nodes (9): Button(), ButtonProps, styles, Variant, ErrorState(), ErrorStateProps, styles, FeedbackMode (+1 more)

### Community 36 - "Position Management"
Cohesion: 0.32
Nodes (10): PositionManagementModal(), PositionManagementModalProps, styles, fetchPositions(), fetchUserAssignments(), useCreatePosition(), useDeletePosition(), usePositions() (+2 more)

### Community 37 - "Gamification Service"
Cohesion: 0.23
Nodes (11): AchievementSummary, fetchAllAchievements(), fetchDailyQuests(), fetchUserAchievements(), fetchUserStats(), RecordGamificationRpcRow, useAllAchievements(), useDailyQuests() (+3 more)

### Community 38 - "Kozak Sourdough Knowledge"
Cohesion: 0.18
Nodes (11): 3-Ingredient Sourdough, From Field to Bread, Why our Sourdough is cool (Notion page), Red Fife (Wheat Variety), Sourdough, Starter (Sourdough Culture), Stone-Milled, Types of Grains (Wheat, Rye) (+3 more)

### Community 39 - "Notion Title Scanner Script"
Cohesion: 0.27
Nodes (9): __dirname, getChildren(), getPageTitle(), LOCATION_CODES, main(), normalizeTitle(), notion, richTextToPlain() (+1 more)

### Community 40 - "Quiz Hub Screen"
Cohesion: 0.25
Nodes (8): LABEL, QuizHubScreen(), QuizHubScreenProps, styles, AchievementDefinition, DailyQuest, UserStats, QuizOfDayStatus

### Community 41 - "Menu & Location Domain Types"
Cohesion: 0.27
Nodes (10): LocationContextValue, SavedLP, AdminEditPanelProps, OverrideGroup, LocationCode, DbPosition, PositionCode, POSITIONS (+2 more)

### Community 42 - "Jest Config"
Cohesion: 0.20
Nodes (9): jest, moduleNameMapper, preset, transformIgnorePatterns, main, name, private, version (+1 more)

### Community 43 - "Kozak Delivery & Takeout Ops"
Cohesion: 0.22
Nodes (9): Adjusting Prep Time, Assembling the Order, Deliverect (Delivery Management App), Delivery & Takeout, Garnishes, Delivery & Takeout Orders Assembly (Notion page), Garnishes for Takeout & Delivery Dishes (Notion page), Ordered Item Not Available (+1 more)

### Community 44 - "Package Dependencies (Router/Auth)"
Cohesion: 0.22
Nodes (9): expo-constants, expo-router, expo-secure-store, dependencies, expo-constants, expo-router, expo-secure-store, @react-native-async-storage/async-storage (+1 more)

### Community 45 - "Quiz Answer Normalizer"
Cohesion: 0.36
Nodes (7): buildShuffledOptions(), isActiveQuestion(), Letter, LETTERS, normaliseForCompare(), parseCorrectIndices(), parseFormat()

### Community 46 - "Caption Image Edge Function"
Cohesion: 0.28
Nodes (7): admin, CORS_HEADERS, json(), RequestBody, requireAdmin(), anthropic, captionImage()

### Community 47 - "Image Caption Backfill Script"
Cohesion: 0.32
Nodes (6): collectImageUrls(), __dirname, main(), ROOT, sleep(), supabase

### Community 48 - "Image Caption Modal & Service"
Cohesion: 0.46
Nodes (6): ImageCaptionModal(), ImageCaptionModalProps, styles, fetchImageCaption(), regenerateImageCaption(), updateImageCaption()

### Community 49 - "SOP Blocks-to-Text Converter"
Cohesion: 0.32
Nodes (7): makeGetSopContent(), blocksToText(), BnBlock, BnInlineNode, extractHeaders(), ImageResolver, inlineToText()

### Community 50 - "Chat Service & Types"
Cohesion: 0.33
Nodes (6): ChatMessage, ChatHistoryTurn, ChatImage, ChatReference, ChatRequest, ChatResponse

### Community 51 - "AI Question Generation"
Cohesion: 0.29
Nodes (6): anthropic, GeneratedQuestion, GeneratedQuestionSchema, generateQuestions(), GenerateQuestionsParams, GenerationResponseSchema

### Community 52 - "Kozak Bags & Packaging"
Cohesion: 0.40
Nodes (5): Bags and Boxes, Bags, Shopping Torba, and Pastry Boxes (Notion page), Paper Bags, Pastry Box, White Bags

### Community 53 - "Kozak Discount Tiers"
Cohesion: 0.40
Nodes (5): Discounts, First Responders Discount (25%), Neighbourhood Discount (10%), Staff Discount (50%), Staff Discount (70% Coffee/Tea)

### Community 54 - "Kozak Phone Etiquette"
Cohesion: 0.40
Nodes (5): Phone etiquette (Notion page), Missing Calls and Voicemails, Phone Etiquette, Phone Scenarios, Silencing the Call

### Community 55 - "Report Issue Modal & Service"
Cohesion: 0.50
Nodes (4): ReportIssueModal(), ReportIssueModalProps, styles, submitIssue()

### Community 56 - "SOP Inline Content Rendering"
Cohesion: 0.50
Nodes (4): buildEditableDom(), highlightBg(), InlineContent(), styledSpan()

### Community 57 - "SOP Block Prop Types"
Cohesion: 0.50
Nodes (4): InlineBlockProps, ReadOnlyBlockProps, BnBlock, BnInlineNode

## Knowledge Gaps
- **407 isolated node(s):** `ITEMS`, `name`, `slug`, `version`, `orientation` (+402 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **48 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `C` connect `Auth Layout & Login` to `SOP Tab & Category Management`, `App Alert Component`, `Quiz Admin Bulk Generation & Locations`, `SOP Viewer Block Editor`, `Quiz Filters & Image Lightbox`, `Home Screen & Topics`, `Tab Bar Icons`, `App Route Screens`, `Menu Field Editor`, `Tabs Layout & Profile Screen`, `Root Layout & Location Provider`, `Menu List Screen & Empty State`, `Menu Admin Edit Panel`, `Menu Photo Carousel & Fallback Image`, `Menu Item Detail Screen`, `Button & Error State Components`, `Position Management`, `Quiz Hub Screen`, `Image Caption Modal & Service`, `Report Issue Modal & Service`?**
  _High betweenness centrality (0.032) - this node is a cross-community bridge._
- **Why does `expo-router` connect `App Route Screens` to `Menu Item Detail Screen`, `SOP Tab & Category Management`, `SOP Viewer Block Editor`, `Expo App Config`, `Quiz Filters & Image Lightbox`, `Auth Layout & Login`, `Home Screen & Topics`, `Tabs Layout & Profile Screen`, `Root Layout & Location Provider`, `Menu List Screen & Empty State`, `Menu Admin Edit Panel`?**
  _High betweenness centrality (0.028) - this node is a cross-community bridge._
- **Why does `FONT` connect `Auth Layout & Login` to `SOP Tab & Category Management`, `App Alert Component`, `Quiz Admin Bulk Generation & Locations`, `SOP Viewer Block Editor`, `Quiz Filters & Image Lightbox`, `Home Screen & Topics`, `Tab Bar Icons`, `App Route Screens`, `Menu Field Editor`, `Tabs Layout & Profile Screen`, `Root Layout & Location Provider`, `Menu List Screen & Empty State`, `Menu Admin Edit Panel`, `Menu Photo Carousel & Fallback Image`, `Menu Item Detail Screen`, `Button & Error State Components`, `Position Management`, `Quiz Hub Screen`, `Image Caption Modal & Service`, `Report Issue Modal & Service`?**
  _High betweenness centrality (0.024) - this node is a cross-community bridge._
- **What connects `ITEMS`, `name`, `slug` to the rest of the system?**
  _407 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Quiz Tab & Adaptive Difficulty` be split into smaller, more focused modules?**
  _Cohesion score 0.05225718194254446 - nodes in this community are weakly interconnected._
- **Should `SOP Tab & Category Management` be split into smaller, more focused modules?**
  _Cohesion score 0.05092276144907724 - nodes in this community are weakly interconnected._
- **Should `App Alert Component` be split into smaller, more focused modules?**
  _Cohesion score 0.06584723441615452 - nodes in this community are weakly interconnected._