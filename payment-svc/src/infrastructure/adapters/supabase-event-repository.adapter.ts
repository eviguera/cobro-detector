import type { SupabaseClient } from '@supabase/supabase-js'
import type { AppEvent, EventRepository } from '../../domain/ports/event-repository.port.js'

export class SupabaseEventRepositoryAdapter implements EventRepository {
  constructor(private readonly supabase: SupabaseClient) {}

  async track(event: AppEvent): Promise<void> {
    try {
      const { error } = await this.supabase
        .from('events')
        .insert({
          user_id: event.user_id,
          event_type: event.event_type,
          metadata: event.metadata,
        })

      if (error) {
        // Telemetría no crítica: se loguea y se sigue. El pago ya fue acreditado.
        console.warn('Failed to track product event', {
          error: error.message,
          eventType: event.event_type,
        })
      }
    } catch (err) {
      console.warn('Failed to track product event', {
        error: err instanceof Error ? err.message : String(err),
        eventType: event.event_type,
      })
    }
  }
}
