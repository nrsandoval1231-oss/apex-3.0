/** Canonical identity boundaries; persistence and external IDs stay outside the domain. */
export type LeadStatus = 'accepted' | 'qualified' | 'proposal' | 'signed' | 'rejected';
export type ProposalStatus = 'draft' | 'issued' | 'signed' | 'superseded';
export type ProjectStatus = 'active' | 'on-hold' | 'complete' | 'closed' | 'cancelled';
export type UserRole = 'owner' | 'admin' | 'estimator' | 'office' | 'sales' | 'field' | 'customer';

export interface EntityRef<K extends string> { readonly kind: K; readonly id: string }
export type LeadRef = EntityRef<'lead'>;
export type CustomerRef = EntityRef<'customer'>;
export type PropertyRef = EntityRef<'property'>;
export type ProjectRef = EntityRef<'project'>;

export interface ProposalVersionRef {
  readonly proposalId: string;
  readonly versionId: string;
  readonly takeoffRevisionId: string;
  readonly quantityDigest: string;
}

/** A project may originate only after acceptance of an exact issued version. */
export function canCreateProject(leadStatus: LeadStatus, proposalStatus: ProposalStatus, customerAcceptanceConfirmed: boolean): boolean {
  return customerAcceptanceConfirmed && proposalStatus === 'issued' && ['accepted', 'qualified', 'proposal'].includes(leadStatus);
}

export function canMutateProject(status: ProjectStatus): boolean {
  return status === 'active' || status === 'on-hold';
}
