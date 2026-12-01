import { useEffect, useRef, type ReactNode } from 'react'
import { ChevronLeft } from 'lucide-react'

interface SettingsSubviewProps {
  title: string
  onBack: () => void
  children: ReactNode
}

/**
 * Casca de uma sub-tela de Configuracoes: voltar, titulo para leitor de tela e o cartao. Ao montar
 * a tela comeca no topo da sub-tela e o foco vai para o titulo do cartao.
 */
export function SettingsSubview({ title, onBack, children }: SettingsSubviewProps) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.scrollIntoView({ block: 'start' })
    el.querySelector<HTMLElement>('[data-section-title]')?.focus({ preventScroll: true })
  }, [])

  return (
    <div ref={ref} className="scroll-mt-4 space-y-2">
      <button
        type="button"
        aria-label="Voltar para Configurações"
        onClick={onBack}
        className="flex min-h-11 items-center gap-1 rounded-btn pr-3 text-base font-bold text-muted-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        <ChevronLeft className="h-5 w-5" aria-hidden="true" />
        Configurações
      </button>
      <h1 className="sr-only">{title}</h1>
      {children}
    </div>
  )
}
