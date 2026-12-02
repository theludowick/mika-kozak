export const QUERY_KEYS = {
  menuItems: ['menu', 'items'] as const,
  menuPhotos: (itemId: string) => ['menu', 'photos', itemId] as const,
  categories: ['menu', 'categories'] as const,
  subCategories: ['menu', 'sub_categories'] as const,
  profile: (userId: string) => ['profile', userId] as const,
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
  irtProgress: ['irt', 'progress'] as const,
} as const;
