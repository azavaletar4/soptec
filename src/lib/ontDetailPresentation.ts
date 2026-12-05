// Presentación local: no consulta equipos ni modifica la evidencia recibida.
export function formatOntDate(value: unknown): string {
  if (typeof value !== 'string' || !value || !Number.isFinite(Date.parse(value))) return 'Sin fecha disponible';
  return new Intl.DateTimeFormat('es-PE', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Lima',
  }).format(new Date(value));
}

export function ontReadingAge(value: unknown, now: number): string {
  if (typeof value !== 'string' || !value || !Number.isFinite(Date.parse(value))) return 'Sin fecha disponible';
  const minutes = Math.floor(Math.max(0, now - Date.parse(value)) / 60000);
  if (minutes < 1) return 'hace instantes';
  if (minutes < 60) return `hace ${minutes} min`;
  if (minutes < 1440) return `hace ${Math.floor(minutes / 60)} h`;
  return `hace ${Math.floor(minutes / 1440)} d`;
}

export function formatOntPower(value: unknown, missing = 'Sin lectura actual'): string {
  return typeof value === 'number' && Number.isFinite(value) ? `${value} dBm` : missing;
}

export function ontRxTone(value: number | null): 'muted' | 'warning' | 'healthy' {
  if (value == null || !Number.isFinite(value)) return 'muted';
  // Mismo umbral operativo existente de OltDetailView / LOW_SIGNAL_THRESHOLD_DBM.
  return value < -27 ? 'warning' : 'healthy';
}
