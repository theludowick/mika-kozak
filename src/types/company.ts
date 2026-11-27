// Company layer (034_company_layer.sql). A user belongs to one or more
// companies with one role each; platform super-admins sit above all of them.

export type CompanyRole = 'company_admin' | 'manager' | 'user';

/** Effective role in the active company — super_admin outranks any membership. */
export type EffectiveRole = 'super_admin' | CompanyRole;

export interface Company {
  id: string;
  name: string;
  slug: string;
  timezone: string;
}

export interface CompanyMembership {
  company: Company;
  role: CompanyRole;
}

export interface CompanyLocation {
  id: string;
  code: string;
  name: string;
  /** IANA timezone; falls back to the company's when the location has none. */
  timezone: string;
  sortOrder: number;
}

export type Permission =
  /** Menu, SOPs, categories, questions, glossary. */
  | 'manage_content'
  /** Invite people, change roles, location/position assignments. */
  | 'manage_people'
  /** Team progress for the locations a manager runs. */
  | 'view_team'
  /** Create companies, switch between them. */
  | 'manage_companies';

export const ROLE_LABELS: Record<EffectiveRole, string> = {
  super_admin: 'Super admin',
  company_admin: 'Company admin',
  manager: 'Manager',
  user: 'Staff',
};
