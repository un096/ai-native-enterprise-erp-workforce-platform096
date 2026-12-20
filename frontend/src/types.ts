export type Role =
  | 'SUPER_ADMIN'
  | 'HR_ADMIN'
  | 'FINANCE_ADMIN'
  | 'MANAGER'
  | 'EMPLOYEE'
  | 'SUPPORT_AGENT';

export interface AuthUser {
  id: number;
  org_id: number;
  name: string;
  email: string;
  role: Role;
  team_id: number | null;
  department_id: number | null;
}

export type ModuleKey =
  | 'dashboard'
  | 'org'
  | 'employees'
  | 'recruitment'
  | 'attendance'
  | 'leaves'
  | 'performance'
  | 'payroll'
  | 'expenses'
  | 'procurement'
  | 'inventory'
  | 'projects'
  | 'crm'
  | 'tickets'
  | 'audit'
  | 'ai-observability';

export interface NavItem {
  key: ModuleKey;
  label: string;
  group: 'Core' | 'People & HR' | 'Finance & Ops' | 'Projects & CRM' | 'Support & AI';
  roles?: Role[];
}
