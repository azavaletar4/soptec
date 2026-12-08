// Doble de prueba minimo, acotado a lo que GET /:id/summary y GET /:id/health
// realmente llaman: .from(tabla).select(...).eq(...).is(...).maybeSingle()/
// await directo. No es un framework de mocks general — solo las tablas y
// formas de esta ruta (olt_devices, olt_sync_cache, olt_onts).

export interface FakeTableResponse {
  data: unknown;
  error: { message: string } | null;
}

export interface FakeOltSupabaseConfig {
  olt_devices?: FakeTableResponse;
  olt_sync_cache?: FakeTableResponse;
  olt_onts?: FakeTableResponse;
}

const DEFAULT_RESPONSE: FakeTableResponse = { data: null, error: null };

export function createFakeOltSupabase(config: FakeOltSupabaseConfig) {
  const calls: string[] = [];

  function chain(table: string, response: FakeTableResponse) {
    const node: Record<string, unknown> = {
      select: () => node,
      eq: () => node,
      is: () => node,
      maybeSingle: async () => {
        calls.push(`${table}:maybeSingle`);
        return response;
      },
      single: async () => {
        calls.push(`${table}:single`);
        return response;
      },
      // El fallback de ONTs en /summary no llama .single()/.maybeSingle():
      // se usa como PostgrestFilterBuilder "thenable" (se hace await directo).
      then: (resolve: (value: FakeTableResponse) => void) => {
        calls.push(`${table}:await`);
        resolve(response);
      },
    };
    return node;
  }

  return {
    calls,
    from: (table: string) => chain(table, (config as Record<string, FakeTableResponse>)[table] ?? DEFAULT_RESPONSE),
  };
}
