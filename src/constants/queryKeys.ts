export const QUERY_KEYS = {
  quizQuestions: (location: string, position: string) =>
    ['quiz', 'questions', location, position] as const,
  menuItems: ['menu', 'items'] as const,
  menuPhotos: (itemId: string) => ['menu', 'photos', itemId] as const,
  categories: ['menu', 'categories'] as const,
  subCategories: ['menu', 'sub_categories'] as const,
  profile: (userId: string) => ['profile', userId] as const,
  quizAttempts: (userId: string) => ['quiz', 'attempts', userId] as const,
  reportedIssues: ['issues', 'reported'] as const,
  unresolvedIssueCount: ['issues', 'unresolved_count'] as const,
  positions: ['positions'] as const,
  companyLocations: (companyId: string) => ['company', 'locations', companyId] as const,
  companyMembers: (companyId: string) => ['company', 'members', companyId] as const,
  userAssignments: (userId: string) => ['user', 'assignments', userId] as const,
  sopCategories: ['sop', 'categories'] as const,
  sopList: (location: string, position: string) => ['sop', 'list', location, position] as const,
  sopVersions: (sopId: string, location: string, position?: string) =>
    position
      ? (['sop', 'versions', sopId, location, position] as const)
      : (['sop', 'versions', sopId, location] as const),
  sopVersionsAll: (sopId: string) => ['sop', 'versions-all', sopId] as const,
  sopVersion: (versionId: string) => ['sop', 'version', versionId] as const,
  quizOfDay: (location: string, position: string, date: string) =>
    ['quiz', 'of-day', location, position, date] as const,
  quizOfDayStatus: (userId: string, date: string) =>
    ['quiz', 'of-day-status', userId, date] as const,
  gamificationStats: (userId: string) => ['gamification', 'stats', userId] as const,
  gamificationAchievements: (userId: string) => ['gamification', 'achievements', userId] as const,
  achievementDefinitions: ['gamification', 'achievement-definitions'] as const,
  dailyQuests: (userId: string, date: string) => ['gamification', 'quests', userId, date] as const,
  irtProgress: ['irt', 'progress'] as const,
  missedQuestions: (userId: string) => ['quiz', 'missed', userId] as const,
  quizHubInsights: (userId: string) => ['quiz', 'hub-insights', userId] as const,
  quizHistory: (userId: string) => ['quiz', 'history', userId] as const,
  guestTagsConfirmed: ['quiz', 'guest-tags', 'confirmed'] as const,
  guestTagsAdmin: ['quiz', 'guest-tags', 'admin'] as const,
} as const;
