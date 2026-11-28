/** Canonical identity boundaries; persistence and external IDs stay outside the domain. */
import type { ProposalWorkflowState } from "./proposal.js";

export type LeadStatus = 'accepted' | 'qualified' | 'proposal' | 'signed' | 'rejected';
export type ProjectStatus = 'active' | 'on-hold' | 'complete' | 'closed' | 'cancelled';
export type UserRole = 'owner' | 'admin' | 'estimator' | 'office' | 'sales' | 'field' | 'customer';

/** A contract may only be executed after the exact accepted proposal version is pinned. */
export type ContractState = "pending-signature" | "executed" | "voided";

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

export interface CreateProjectGate {
  readonly proposalState: ProposalWorkflowState;
  readonly contractState: ContractState;
}

/** A project may originate only from an executed contract on an accepted proposal. */
export function canCreateProject(input: CreateProjectGate): boolean {
  return input.proposalState === "accepted" && input.contractState === "executed";
}

export function canMutateProject(status: ProjectStatus): boolean {
  return status === 'active' || status === 'on-hold';
}
