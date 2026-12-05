import { Hono } from 'hono';
import { requireAuth, requireRole } from '../middleware/auth';
import { supabaseAdmin } from '../lib/supabaseAdmin';
import { flagOverdueContracts, applyDebtHold, reactivateContract, previewDebtService } from '../services/debtHoldService';

// Corte y reactivacion por deuda — ver Fase 25, reconstruida en Fase 39
// SOLO vía PPPoE/MikroTik (decision final del propietario, 05/12/2026, tras
// probar en vivo sobre una ONT de prueba): cambia el perfil del secreto
// PPPoE a uno de "morosos" ya armado en el router (perfil real, con lista
// de direcciones bloqueada por firewall) y fuerza la reconexion — confirmado
// real que corta internet de verdad y, a diferencia de deshabilitar el
// secreto, no genera reintentos ni ensucia el log del router con muchos
// clientes suspendidos a la vez. La OLT se descarto por completo (ver
// advertencia en server/src/ssh/zteCommands.ts, setAdminStateCommands).
// Lectura (y re-escaneo, que solo marca, nunca toca equipos) para todo el
// staff de facturacion; aplicar/reactivar el corte REAL (toca MikroTik de
// verdad) queda restringido a SUPERADMIN/ADMIN — pedido explicito: el corte
// es semiautomatico, pero confirmarlo siempre lo hace un administrador,
// nunca FACTURACION. Sin boton en el panel todavia — solo alcanzable vía la
// API directa, a proposito.
export const debtHoldRoutes = new Hono();

const STAFF_READ = ['SUPERADMIN', 'ADMIN', 'FACTURACION'] as const;
// El re-escaneo solo marca (no toca equipos), igual criterio que STAFF_READ.
const STAFF_SCAN = ['SUPERADMIN', 'ADMIN', 'FACTURACION'] as const;
// Aplicar/reactivar el corte real (OLT + MikroTik) — solo administracion.
const CORTE_CONFIRM = ['SUPERADMIN', 'ADMIN'] as const;

debtHoldRoutes.use('*', requireAuth, requireRole(...STAFF_READ));

const CONTRACT_SELECT =
  'id, contract_number, client_id, status, service_type, zone_id, finance_reconciled_at, finance_start_date, debt_hold_status, debt_hold_flagged_at, debt_hold_applied_at, debt_hold_invoice_id, ' +
  'clients(id, first_name, last_name, document_number, phone), plans(id, name), ' +
  'invoices:debt_hold_invoice_id(id, invoice_number, due_date, amount)';

debtHoldRoutes.get('/pending', async (c) => {
  const { data, error } = await supabaseAdmin
    .from('service_contracts')
    .select(CONTRACT_SELECT)
    .in('debt_hold_status', ['pending', 'suspended'])
    .order('debt_hold_flagged_at', { ascending: true }).range(0, 199);
  if (error) return c.json({ error: error.message }, 400);
  return c.json(data ?? []);
});

debtHoldRoutes.get('/:contractId/events', async (c) => {
  const { data, error } = await supabaseAdmin
    .from('debt_hold_events')
    .select('*')
    .eq('contract_id', c.req.param('contractId'))
    .order('created_at', { ascending: false }).limit(100);
  if (error) return c.json({ error: error.message }, 400);
  return c.json(data ?? []);
});

debtHoldRoutes.get('/:contractId/preview', async (c) => {
  try { return c.json(await previewDebtService(c.req.param('contractId'))); }
  catch (e) { return c.json({ error: e instanceof Error ? e.message : 'No se pudo verificar el servicio' }, 409); }
});

// Disparo manual del escaneo (ademas del scheduler automatico) — util para
// probar o para re-escanear al toque despues de cargar facturas.
debtHoldRoutes.post('/scan', requireRole(...STAFF_SCAN), async (c) => {
  try {
    const result = await flagOverdueContracts();
    return c.json(result);
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : 'Error al escanear vencidos' }, 500);
  }
});

debtHoldRoutes.post('/:contractId/apply', requireRole(...CORTE_CONFIRM), async (c) => {
  try {
    const result = await applyDebtHold(c.req.param('contractId') ?? '');
    return c.json(result, result.ok ? 200 : 502);
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : 'Error al aplicar el corte' }, 400);
  }
});

debtHoldRoutes.post('/:contractId/reactivate', requireRole(...CORTE_CONFIRM), async (c) => {
  try {
    const result = await reactivateContract(c.req.param('contractId') ?? '');
    return c.json(result, result.ok ? 200 : 502);
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : 'Error al reactivar' }, 400);
  }
});
