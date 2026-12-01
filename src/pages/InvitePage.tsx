import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Eye, EyeOff, Lock, Mail, User } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { CoincWordmark } from '@/components/brand/CoincWordmark'
import { Onboarding } from '@/components/onboarding/Onboarding'
import { Vintem } from '@/components/vintem/Vintem'
import { VintemSay } from '@/components/vintem/VintemSay'
import { ApiError } from '@/lib/api'
import { readOnboardingSeen } from '@/lib/onboarding'
import { acceptInvite, peekInvite, type InviteGender, type InviteKind, type InviteMode } from '@/services/invite.service'
import { cn } from '@/lib/utils'

// Tela publica do convite (D-01, D-03, D-04). O token vem do fragmento da URL (#), e lido uma unica
// vez ao montar, a URL e trocada por /convite com replaceState e o token fica so em estado de
// memoria: nunca em storage, em query string, em log nem em outra URL.

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/
const SAY_ID = 'invite-say'

// Falas fixas e curtas do OINC. O texto cru de erro, o e-mail e o nome digitados nunca vao para a tela.
const SAY_CHECKING = 'Um instante, estou conferindo seu convite.'
const SAY_INVALID = 'Esse convite não vale mais. Peça um novo para quem te convidou.'
const SAY_FAILED = 'Não consegui conferir agora. Confere a internet e tenta de novo.'
const SAY_READY = 'Oi, eu sou o OINC! Cria sua conta e a gente começa.'
const SAY_SIGNED_IN = 'Você já está com uma conta aberta neste aparelho. Saia dela para usar este convite.'
const SAY_OFFLINE = 'Sem internet por aqui. Liga o Wi-Fi ou os dados e tenta de novo.'
const SAY_CONFLICT = 'Não deu para criar a conta com esses dados. Tenta outro e-mail.'
const SAY_LIMIT = 'Muitas tentativas. Espera um pouco e tenta de novo.'
const SAY_BAD_DATA = 'Confere os dados e tenta de novo.'
const SAY_OOPS = 'Algo deu errado. Tenta de novo daqui a pouco.'
const SAY_DONE = 'Conta criada! Agora é só entrar com o e-mail e a senha que você escolheu.'

// Campo em pilula, igual ao do Login: 56px, rotulo dentro do campo, icone a esquerda.
const fieldShell =
  'relative h-14 rounded-full border-[1.5px] border-input bg-card transition-colors focus-within:border-action focus-within:ring-4 focus-within:ring-action/20'
const fieldInvalid = 'border-danger-ink focus-within:border-danger-ink focus-within:ring-danger-ink/20'
const fieldLabel = 'pointer-events-none absolute left-12 top-2 text-xs font-bold leading-none text-muted-foreground'
const fieldInput =
  'h-full rounded-btn border-0 bg-transparent pb-1 pl-12 pr-4 pt-6 focus-visible:ring-0 focus-visible:ring-offset-0'
const fieldIcon = 'pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground'
const fieldError = 'mt-1 px-1 text-xs font-bold text-danger-ink'

const formSchema = z
  .object({
    nome: z.string().trim().min(1, 'Informe seu nome').max(30, 'Use no máximo 30 caracteres'),
    email: z.string().trim().min(1, 'Informe o e-mail').email('E-mail inválido'),
    senha: z.string().min(8, 'Use no mínimo 8 caracteres').max(128, 'Use no máximo 128 caracteres'),
    confirma: z.string().min(1, 'Repita a senha'),
  })
  .refine((v) => v.senha === v.confirma, { path: ['confirma'], message: 'As senhas não batem' })

type FormData = z.infer<typeof formSchema>

type Phase = 'conferindo' | 'invalido' | 'falha' | 'pronto' | 'feito'

const GENDERS: { value: InviteGender; label: string }[] = [
  { value: 'm', label: 'Masculino' },
  { value: 'f', label: 'Feminino' },
  { value: 'x', label: 'Neutro' },
]

const MODES: { value: InviteMode; label: string }[] = [
  { value: 'sozinho', label: 'Sozinho' },
  { value: 'casal', label: 'Em casal' },
]

// Le o token do fragmento uma vez. Valor fora do formato conta como convite invalido.
function readTokenFromHash(): string | null {
  try {
    const raw = window.location.hash.replace(/^#/, '')
    return TOKEN_RE.test(raw) ? raw : null
  } catch {
    return null
  }
}

// Troca a URL por /convite, sem fragmento nem query.
function scrubUrl(): void {
  try {
    window.history.replaceState(window.history.state, '', '/convite')
  } catch {
    // sem history: a URL fica como veio
  }
}

interface ChoiceGroupProps<T extends string> {
  name: string
  legend: string
  hint?: string
  options: { value: T; label: string }[]
  value: T | null
  onChange: (value: T) => void
  error?: string | null
  disabled?: boolean
}

// Escolha unica com botoes de radio nativos (teclado e leitor de tela de graca), desenhada como chips.
function ChoiceGroup<T extends string>({ name, legend, hint, options, value, onChange, error, disabled }: ChoiceGroupProps<T>) {
  const errorId = `${name}-error`
  return (
    <fieldset className="space-y-2" aria-describedby={error ? errorId : undefined}>
      <legend className="px-1 text-base font-bold leading-snug">{legend}</legend>
      {hint ? <p className="px-1 text-xs font-normal text-muted-foreground">{hint}</p> : null}
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label key={o.value} className="relative">
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              disabled={disabled}
              onChange={() => onChange(o.value)}
              className="peer sr-only"
            />
            <span
              className={cn(
                'inline-flex h-11 min-w-24 cursor-pointer items-center justify-center rounded-full border border-border bg-surface-2 px-4 text-base font-bold text-foreground transition-colors',
                'peer-checked:border-transparent peer-checked:bg-action peer-checked:text-action-text',
                'peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2',
              )}
            >
              {o.label}
            </span>
          </label>
        ))}
      </div>
      {error ? (
        <p id={errorId} role="alert" className={fieldError}>
          {error}
        </p>
      ) : null}
    </fieldset>
  )
}

export function InvitePage() {
  const { user, loading, signIn, signOut } = useAuth()
  const navigate = useNavigate()

  // Lido uma unica vez na montagem; depois so existe neste estado.
  const [token] = useState<string | null>(() => readTokenFromHash())
  const [phase, setPhase] = useState<Phase>(() => (token ? 'conferindo' : 'invalido'))
  const [kind, setKind] = useState<InviteKind | null>(null)
  const [genero, setGenero] = useState<InviteGender | null>(null)
  const [modo, setModo] = useState<InviteMode | null>(null)
  const [choiceError, setChoiceError] = useState<{ genero?: string; modo?: string }>({})
  const [submitSay, setSubmitSay] = useState<string | null>(null)
  const [showPassword, setShowPassword] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [attempt, setAttempt] = useState(0)
  // Lido uma vez: aparelho que ja viu a apresentacao vai direto ao formulario.
  const [presented, setPresented] = useState(() => readOnboardingSeen())

  // Tira o token da barra de enderecos e do historico assim que a tela monta.
  useEffect(() => {
    scrubUrl()
  }, [])

  // Confere o convite (so leitura no servidor; repetir e inofensivo). O formulario so aparece depois.
  useEffect(() => {
    if (!token) return
    let cancelled = false
    peekInvite(token)
      .then((res) => {
        if (cancelled) return
        if (res.ok && (res.kind === 'grupo' || res.kind === 'parceiro')) {
          setKind(res.kind)
          setPhase('pronto')
        } else {
          setPhase('invalido')
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return
        // So resposta de convite invalido (404) fecha a porta; falha de rede permite tentar de novo.
        setPhase(err instanceof ApiError && err.code === 'http' && err.status === 404 ? 'invalido' : 'falha')
      })
    return () => {
      cancelled = true
    }
  }, [token, attempt])

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormData>({ resolver: zodResolver(formSchema), shouldFocusError: true })

  const retry = () => {
    setPhase('conferindo')
    setAttempt((n) => n + 1)
  }

  const leaveSession = async () => {
    setSigningOut(true)
    try {
      await signOut()
    } finally {
      setSigningOut(false)
    }
  }

  const sayForError = (err: unknown): string => {
    if (!(err instanceof ApiError)) return SAY_OOPS
    if (err.code === 'network') return SAY_OFFLINE
    if (err.code !== 'http') return SAY_OOPS
    if (err.status === 409) return SAY_CONFLICT
    if (err.status === 429) return SAY_LIMIT
    if (err.status === 400) return SAY_BAD_DATA
    return SAY_OOPS
  }

  const onSubmit = async (data: FormData) => {
    if (!token || !kind) return
    setSubmitSay(null)
    const next: { genero?: string; modo?: string } = {}
    if (!genero) next.genero = 'Escolha uma opção'
    if (kind === 'grupo' && !modo) next.modo = 'Escolha como vai usar'
    setChoiceError(next)
    if (!genero || (kind === 'grupo' && !modo)) return
    if (navigator.onLine === false) {
      setSubmitSay(SAY_OFFLINE)
      return
    }

    try {
      await acceptInvite({
        token,
        nome: data.nome.trim(),
        genero,
        ...(kind === 'grupo' && modo ? { modo } : {}),
        email: data.email.trim(),
        senha: data.senha,
      })
    } catch (err) {
      if (err instanceof ApiError && err.code === 'http' && err.status === 404) {
        setPhase('invalido')
        return
      }
      setSubmitSay(sayForError(err))
      return
    }

    // Conta criada: a pessoa entra sozinha com o e-mail e a senha que acabou de definir.
    setPhase('feito')
    try {
      await signIn(data.email, data.senha)
      navigate('/', { replace: true })
    } catch {
      setSubmitSay(SAY_DONE)
    }
  }

  // Fala do OINC: uma por vez, derivada no render.
  const signedIn = !loading && user !== null && phase !== 'feito'
  const say: { text: string; tone: 'padrao' | 'aviso'; live: 'alert' | 'status' } | null = signedIn
    ? { text: SAY_SIGNED_IN, tone: 'aviso', live: 'alert' }
    : phase === 'conferindo'
      ? { text: SAY_CHECKING, tone: 'padrao', live: 'status' }
      : phase === 'invalido'
        ? { text: SAY_INVALID, tone: 'padrao', live: 'alert' }
        : phase === 'falha'
          ? { text: SAY_FAILED, tone: 'aviso', live: 'alert' }
          : submitSay
            ? { text: submitSay, tone: submitSay === SAY_DONE ? 'padrao' : 'aviso', live: 'alert' }
            : phase === 'pronto'
              ? { text: SAY_READY, tone: 'padrao', live: 'status' }
              : null

  const vintemState = phase === 'invalido' ? 'triste' : phase === 'falha' || signedIn ? 'surpreso' : phase === 'feito' ? 'feliz' : 'neutro'
  const showForm = phase === 'pronto' && !signedIn && !loading
  const describedBy = (errorId: string, hasError: boolean) => (hasError ? errorId : undefined)

  // Convite conferido num aparelho novo: a apresentacao vem antes do cadastro. Fica depois de todos os
  // hooks e a pagina continua montada, entao o token (so em estado) atravessa as quatro telas. A saida
  // grava a marca; `presented` cobre o aparelho que recusa a gravacao.
  if (showForm && !presented) {
    return <Onboarding mode="first" invited onFinish={() => setPresented(true)} />
  }

  return (
    <div className="min-h-dvh bg-background">
      <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-6 pb-[max(22px,env(safe-area-inset-bottom))] pt-[max(30px,env(safe-area-inset-top))]">
        {/* Espaco reservado no topo: a fala de tres linhas nunca sai da tela a 360 px. */}
        <div aria-hidden="true" className="min-h-28" />

        <div className="entrada-stage">
          <div aria-hidden="true" className="entrada-halo" />
          <div aria-hidden="true" className="entrada-vintem">
            <Vintem look="entrada" state={vintemState} size="stage" follow decorative className="h-auto w-full" />
          </div>
          {say ? <VintemSay key={say.text} id={SAY_ID} text={say.text} tone={say.tone} live={say.live} /> : null}
        </div>

        <CoincWordmark className="mb-6 mt-1" />

        {signedIn ? (
          <Button
            type="button"
            size="circleLg"
            onClick={() => void leaveSession()}
            disabled={signingOut}
            aria-busy={signingOut}
            className="h-14 w-full rounded-full bg-action text-action-text hover:bg-action/90"
          >
            {signingOut ? 'Saindo...' : 'Sair'}
          </Button>
        ) : null}

        {phase === 'falha' && !signedIn ? (
          <Button type="button" variant="outline" size="circleLg" onClick={retry} className="h-14 w-full rounded-full">
            Tentar de novo
          </Button>
        ) : null}

        {phase === 'invalido' && !signedIn ? (
          <Button type="button" variant="outline" size="circleLg" onClick={() => navigate('/', { replace: true })} className="h-14 w-full rounded-full">
            Ir para o login
          </Button>
        ) : null}

        {phase === 'feito' && submitSay === SAY_DONE ? (
          <Button
            type="button"
            size="circleLg"
            onClick={() => navigate('/', { replace: true })}
            className="h-14 w-full rounded-full bg-action text-action-text hover:bg-action/90"
          >
            Ir para o login
          </Button>
        ) : null}

        {showForm ? (
          <form onSubmit={handleSubmit(onSubmit)} noValidate aria-label="Criar conta" aria-busy={isSubmitting} className="space-y-4">
            <div>
              <div className={cn(fieldShell, errors.nome && fieldInvalid)}>
                <User className={fieldIcon} aria-hidden="true" />
                <Label htmlFor="nome" className={fieldLabel}>
                  Nome
                </Label>
                <Input
                  id="nome"
                  type="text"
                  autoComplete="given-name"
                  maxLength={30}
                  aria-invalid={errors.nome ? 'true' : 'false'}
                  aria-describedby={describedBy('nome-error', Boolean(errors.nome))}
                  readOnly={isSubmitting}
                  className={fieldInput}
                  {...register('nome')}
                />
              </div>
              {errors.nome && (
                <p id="nome-error" role="alert" className={fieldError}>
                  {errors.nome.message}
                </p>
              )}
            </div>

            <ChoiceGroup
              name="genero"
              legend="Como o porco trata você?"
              hint="O porco usa isso para falar com você."
              options={GENDERS}
              value={genero}
              onChange={(v) => {
                setGenero(v)
                setChoiceError((e) => ({ ...e, genero: undefined }))
              }}
              error={choiceError.genero}
              disabled={isSubmitting}
            />

            {kind === 'grupo' ? (
              <ChoiceGroup
                name="modo"
                legend="Como você vai usar?"
                options={MODES}
                value={modo}
                onChange={(v) => {
                  setModo(v)
                  setChoiceError((e) => ({ ...e, modo: undefined }))
                }}
                error={choiceError.modo}
                disabled={isSubmitting}
              />
            ) : null}

            <div>
              <div className={cn(fieldShell, errors.email && fieldInvalid)}>
                <Mail className={fieldIcon} aria-hidden="true" />
                <Label htmlFor="email" className={fieldLabel}>
                  E-mail
                </Label>
                <Input
                  id="email"
                  type="email"
                  inputMode="email"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="voce@email.com"
                  aria-invalid={errors.email ? 'true' : 'false'}
                  aria-describedby={describedBy('email-error', Boolean(errors.email))}
                  readOnly={isSubmitting}
                  className={fieldInput}
                  {...register('email')}
                />
              </div>
              {errors.email && (
                <p id="email-error" role="alert" className={fieldError}>
                  {errors.email.message}
                </p>
              )}
            </div>

            <div>
              <div className={cn(fieldShell, errors.senha && fieldInvalid)}>
                <Lock className={fieldIcon} aria-hidden="true" />
                <Label htmlFor="senha" className={fieldLabel}>
                  Senha (mínimo 8 caracteres)
                </Label>
                <Input
                  id="senha"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  aria-invalid={errors.senha ? 'true' : 'false'}
                  aria-describedby={describedBy('senha-error', Boolean(errors.senha))}
                  readOnly={isSubmitting}
                  className={cn(fieldInput, 'pr-14')}
                  {...register('senha')}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-0.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                >
                  {showPassword ? (
                    <EyeOff className="h-5 w-5" aria-hidden="true" />
                  ) : (
                    <Eye className="h-5 w-5" aria-hidden="true" />
                  )}
                </Button>
              </div>
              {errors.senha && (
                <p id="senha-error" role="alert" className={fieldError}>
                  {errors.senha.message}
                </p>
              )}
            </div>

            <div>
              <div className={cn(fieldShell, errors.confirma && fieldInvalid)}>
                <Lock className={fieldIcon} aria-hidden="true" />
                <Label htmlFor="confirma" className={fieldLabel}>
                  Repita a senha
                </Label>
                <Input
                  id="confirma"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  aria-invalid={errors.confirma ? 'true' : 'false'}
                  aria-describedby={describedBy('confirma-error', Boolean(errors.confirma))}
                  readOnly={isSubmitting}
                  className={fieldInput}
                  {...register('confirma')}
                />
              </div>
              {errors.confirma && (
                <p id="confirma-error" role="alert" className={fieldError}>
                  {errors.confirma.message}
                </p>
              )}
            </div>

            <Button
              type="submit"
              size="circleLg"
              disabled={isSubmitting}
              aria-busy={isSubmitting}
              className="h-14 w-full rounded-full bg-action text-action-text hover:bg-action/90"
            >
              {isSubmitting ? 'Criando...' : 'Criar conta'}
            </Button>
          </form>
        ) : null}

        <div aria-hidden="true" className="min-h-6 flex-1" />
      </div>
    </div>
  )
}
