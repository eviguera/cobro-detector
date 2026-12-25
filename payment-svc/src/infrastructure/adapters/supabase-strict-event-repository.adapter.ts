import type { SupabaseClient } from '@supabase/supabase-js'
import type { AppEvent, EventRepository } from '../../domain/ports/event-repository.port.js'

/**
 * Variante "fail-fast" de `SupabaseEventRepositoryAdapter`: propaga los
 * errores de inserción para que `ResilientEventRepositoryAdapter` pueda
 * reintentar. El adapter histórico (`supabase-event-repository.adapter.ts`)
 * atrapa y loguea todo internamente, así que envolverlo no reintenta nada.
 *
 * Un conflicto `23505` (unique violation) se considera éxito idempotente:
 * corresponde al índice único propuesto sobre
 * `events ((metadata->>'idempotency_key'))` cuando el evento ya fue emitido.
 */
export class SupabaseStrictEventRepositoryAdapter implements EventRepository {
  constructor(private readonly supabase: SupabaseClient) {}

  async track(event: AppEvent): Promise<void> {
    const { error } = await this.supabase
      .from('events')
      .insert({
        user_id: event.user_id,
        event_type: event.event_type,
        metadata: event.metadata,
      })

    if (!error) return
    if (error.code === '23505') return
    throw new Error(`Error tracking product event: ${error.message}`)
  }
}
