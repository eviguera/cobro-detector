export interface AppEvent {
  user_id: string
  event_type: string
  metadata: Record<string, unknown>
}

export interface EventRepository {
  /**
   * Registra un evento de producto en la tabla canónica `events`.
   * Best-effort: un fallo de telemetría no debe tumbar el flujo de cobro.
   */
  track(event: AppEvent): Promise<void>
}
