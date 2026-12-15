import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { SupabaseApiKeyRepository } from '../infrastructure/supabase-api-key-repository.js'
import { createServiceClient } from '../infrastructure/supabase-client.js'
import { VerifyKeyUseCase } from '../application/verify-key.use-case.js'
import { requireSelfOr403 } from '../security/supabase-jwt.js'

let supabase: ReturnType<typeof createServiceClient> | null = null
let keyRepo: SupabaseApiKeyRepository | null = null

function getRepo() {
  if (!supabase) {
    supabase = createServiceClient()
    keyRepo = new SupabaseApiKeyRepository(supabase)
  }
  return keyRepo!
}

export async function authRoutes(app: FastifyInstance) {
  app.post('/v1/verify', {
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const schema = z.object({
      apiKey: z.string().min(1),
    })

    const parsed = schema.safeParse(request.body)
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0].message })
    }

    const useCase = new VerifyKeyUseCase(getRepo())
    const result = await useCase.execute(parsed.data.apiKey)

    if (!result.authenticated) {
      return reply.status(401).send({ authenticated: false })
    }

    return reply.send(result)
  })

  app.get('/v1/keys/:userId', async (request, reply) => {
    const paramsSchema = z.object({ userId: z.string().min(1) })
    const parsedParams = paramsSchema.safeParse(request.params ?? {})
    if (!parsedParams.success) {
      return reply.status(400).send({ error: parsedParams.error.issues[0].message })
    }
    const { userId } = parsedParams.data

    // HARDENED (2026-11): solo el dueño puede listar sus API keys (antes público).
    const ok = await requireSelfOr403(request, reply, userId)
    if (!ok) return reply

    const querySchema = z.object({
      limit: z.coerce.number().int().min(1).max(100).default(50),
      offset: z.coerce.number().int().min(0).default(0),
    })
    const parsedQuery = querySchema.safeParse(request.query ?? {})
    if (!parsedQuery.success) {
      return reply.status(400).send({ error: parsedQuery.error.issues[0].message })
    }
    const { limit, offset } = parsedQuery.data

    try {
      const { items, total } = await getRepo().findPageByUserId(userId, { limit, offset })
      const page = items.map(k => ({
        id: k.id,
        name: k.name,
        key_prefix: k.key_prefix,
        permissions: k.permissions,
        is_active: k.is_active,
        expires_at: k.expires_at,
        created_at: k.created_at,
      }))
      reply.header('X-Total-Count', String(total))
      return reply.send(page)
    } catch (err) {
      request.log.error({ err, requestId: request.id }, 'failed to list api keys')
      return reply.status(500).send({ error: 'Internal Server Error', requestId: request.id })
    }
  })
}
