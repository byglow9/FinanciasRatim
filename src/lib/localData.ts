// Limpeza dos dados locais de um grupo (Fase 8, T-08-16). Guardam numeros do mes e historico de falas
// sem o id do grupo; num aparelho compartilhado nada disso pode sobrar para o grupo seguinte.
// So remove: nunca le nem grava valores (como legacyAuthCleanup). As preferencias do aparelho (tema,
// onboarding e modo do calendario) nao entram aqui e ficam.

// Prefixos de chave com dados (uma chave por pessoa e, em parte, por ciclo).
const LOCAL_PREFIXES = [
  'oinc:usadas:v1:', // historico de falas do OINC (src/lib/oincHistory.ts)
  'vintem:baseline:v1:', // linha de base com numeros do mes (src/lib/vintemBaseline.ts)
  'vintem:written:v1:', // insights ja gravados (src/services/vintemInsights.service.ts)
  'vintem:seen:v1:', // marco de insights vistos (src/hooks/useVintemInsights.ts)
]

// Chaves exatas com dados do grupo ou do registro de push deste aparelho.
const LOCAL_KEYS = [
  'oinc:rejeitadas:v1', // falas rejeitadas (src/services/oinc.service.ts)
  'coinc:push:fid', // FID do push (src/lib/push/messaging.ts)
  'coinc:push:off', // preferencia de push do aparelho (src/lib/push/messaging.ts)
]

// Chave de sessionStorage com falas recentes (src/contexts/VintemContext.tsx).
const SESSION_KEYS = ['vintem:recent:v1']

/** Remove do aparelho as chaves com dados do usuario. Sem armazenamento vale "nada a limpar". */
export function purgeLocalData(): void {
  try {
    const found: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key !== null && LOCAL_PREFIXES.some((p) => key.startsWith(p))) found.push(key)
    }
    for (const key of [...found, ...LOCAL_KEYS]) localStorage.removeItem(key)
  } catch {
    // sem armazenamento: nada a limpar
  }
  try {
    for (const key of SESSION_KEYS) sessionStorage.removeItem(key)
  } catch {
    // sem armazenamento: nada a limpar
  }
}
