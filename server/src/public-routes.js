import { Router } from 'express'
import { InviteError } from './invites.js'

// Rotas publicas do convite (fora de /api: nao ha token do Firebase, so o token do convite autentica).
// Freio por IP e global antes de qualquer trabalho, corpo validado campo a campo e respostas fixas:
// nunca ecoa o corpo nem registra token, e-mail, senha ou nome (so codigos de erro).

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
const isString = (v, max) => typeof v === 'string' && v.length <= max

// createPublicInviteRouter({ service, ipLimiter, globalLimiter }) -> express.Router montado em /public/invite.
export function createPublicInviteRouter({ service, ipLimiter, globalLimiter }) {
  const router = Router()

  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })

  // Freio: por IP e depois global. 429 com Retry-After.
  const throttle = (req, res) => {
    for (const [limiter, key] of [
      [ipLimiter, req.ip ?? 'sem-ip'],
      [globalLimiter, 'global'],
    ]) {
      if (!limiter) continue
      const gate = limiter.take(key)
      if (!gate.ok) {
        res.set('Retry-After', String(Math.max(1, Math.ceil(gate.retryAfterMs / 1000))))
        res.status(429).json({ error: 'Muitas tentativas, tente mais tarde' })
        return false
      }
    }
    return true
  }

  const handle = (fn) => async (req, res) => {
    if (!throttle(req, res)) return
    try {
      await fn(req, res)
    } catch (err) {
      if (err instanceof InviteError) {
        // Convite desligado, invalido, expirado, usado ou cancelado: a mesma resposta.
        if (err.code === 'disabled' || err.code === 'invite_invalid') {
          return res.status(404).json({ error: 'Convite invalido' })
        }
        return res.status(err.status).json({ error: err.message })
      }
      console.error(`[public] ${req.method} ${req.path}:`, String(err?.code ?? 'erro'))
      res.status(500).json({ error: 'Erro interno' })
    }
  }

  router.post(
    '/peek',
    handle(async (req, res) => {
      const body = req.body
      if (!isObject(body) || !isString(body.token, 200)) {
        return res.status(400).json({ error: 'Dados invalidos' })
      }
      const found = await service.peek(body.token)
      res.json({ ok: true, kind: found.kind })
    })
  )

  router.post(
    '/accept',
    handle(async (req, res) => {
      const body = req.body
      if (
        !isObject(body) ||
        !isString(body.token, 200) ||
        !isString(body.nome, 200) ||
        !isString(body.genero, 20) ||
        !isString(body.email, 320) ||
        !isString(body.senha, 200) ||
        (body.modo !== undefined && !isString(body.modo, 20))
      ) {
        return res.status(400).json({ error: 'Dados invalidos' })
      }
      const { token, nome, genero, modo, email, senha } = body
      await service.accept({ token, nome, genero, modo, email, senha })
      res.status(201).json({ ok: true })
    })
  )

  return router
}
