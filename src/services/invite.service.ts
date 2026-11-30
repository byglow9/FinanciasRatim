import { apiFetch } from '@/lib/api'

// Convites de cadastro (contrato do plano 08-05). O token e um segredo de uso unico: so passa por
// aqui como argumento e corpo de requisicao; nunca e guardado em storage, registrado em log nem
// colocado em URL de requisicao.

export type InviteKind = 'grupo' | 'parceiro'
export type InviteGender = 'm' | 'f' | 'x'
export type InviteMode = 'sozinho' | 'casal'

export interface AcceptInviteInput {
  token: string
  nome: string
  genero: InviteGender
  /** So no convite de grupo; o convite do par ignora. */
  modo?: InviteMode
  email: string
  senha: string
}

export interface PendingInvite {
  id: string
  kind: InviteKind
  createdAt: string
  expiresAt: string
}

export interface InviteList {
  enabled: boolean
  canInviteGroup?: boolean
  canInvitePartner?: boolean
  invites?: PendingInvite[]
}

export interface CreatedInvite {
  id: string
  kind: InviteKind
  token: string
  expiresAt: string
}

// Chamadas publicas (sem token do Firebase).

export function peekInvite(token: string): Promise<{ ok: boolean; kind: InviteKind }> {
  return apiFetch('/public/invite/peek', { method: 'POST', body: JSON.stringify({ token }) })
}

export function acceptInvite(input: AcceptInviteInput): Promise<{ ok: boolean }> {
  return apiFetch('/public/invite/accept', { method: 'POST', body: JSON.stringify(input) })
}

// Chamadas autenticadas (cabecalho Authorization com o ID token do Firebase, posto por apiFetch).

export function listInvites(): Promise<InviteList> {
  return apiFetch('/api/invites', {}, { auth: true })
}

export function createInvite(kind: InviteKind): Promise<CreatedInvite> {
  return apiFetch('/api/invites', { method: 'POST', body: JSON.stringify({ kind }) }, { auth: true })
}

export async function cancelInvite(id: string): Promise<void> {
  await apiFetch(`/api/invites/${encodeURIComponent(id)}`, { method: 'DELETE' }, { auth: true })
}
