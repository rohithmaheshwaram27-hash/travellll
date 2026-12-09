import type { UserRole } from '../types/domain';

export type PermissionAction =
  | 'crm:write'
  | 'quotes:write'
  | 'ops:write'
  | 'visa:write'
  | 'docai:run'
  | 'finance:write'
  | 'invoice:lock'
  | 'wallet:topup'
  | 'audit:view'
  | 'tenant:admin';

const ROLE_PERMISSIONS: Record<UserRole, PermissionAction[]> = {
  'Super Admin': [
    'crm:write',
    'quotes:write',
    'ops:write',
    'visa:write',
    'docai:run',
    'finance:write',
    'invoice:lock',
    'wallet:topup',
    'audit:view',
    'tenant:admin',
  ],
  'Agency Owner': [
    'crm:write',
    'quotes:write',
    'ops:write',
    'visa:write',
    'docai:run',
    'finance:write',
    'invoice:lock',
    'wallet:topup',
    'audit:view',
  ],
  'Manager/Team Lead': ['crm:write', 'quotes:write', 'ops:write', 'visa:write', 'audit:view'],
  'Sales Exec': ['crm:write', 'quotes:write'],
  'Visa/Ops Exec': ['ops:write', 'visa:write', 'docai:run'],
  'Accounts Exec': ['finance:write', 'invoice:lock', 'audit:view'],
  Auditor: ['audit:view'],
};

export function canPerform(role: UserRole, action: PermissionAction): boolean {
  return ROLE_PERMISSIONS[role]?.includes(action) ?? false;
}

export function getRoleSummary(role: UserRole): string {
  switch (role) {
    case 'Super Admin':
      return 'Full platform access, tenant administration, plan & usage controls';
    case 'Agency Owner':
      return 'Full agency CRM, operations, finance, invoice lock & wallet top-up';
    case 'Manager/Team Lead':
      return 'Team pipeline, lead assignment, discount approval, operations oversight & reports';
    case 'Sales Exec':
      return 'Leads, customers, follow-ups & quotation builder (finance read-only)';
    case 'Visa/Ops Exec':
      return 'Bookings, 9-service ops, visa pipeline, flights, Doc AI & Photo Studio';
    case 'Accounts Exec':
      return 'Invoices, receipts, 3 ledgers, refunds & financial reports';
    case 'Auditor':
      return 'Strict read-only access across records and immutable audit trails';
  }
}

export const ALL_ROLES: UserRole[] = [
  'Super Admin',
  'Agency Owner',
  'Manager/Team Lead',
  'Sales Exec',
  'Visa/Ops Exec',
  'Accounts Exec',
  'Auditor',
];
