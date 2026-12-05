import { supabaseAdmin } from '../lib/supabaseAdmin';
import { mikrotikRequest, type MikrotikTarget } from '../mikrotik/client';
import { isPppoeAdminRole } from '../mikrotik/deviceRole';
import { inspectDebtService } from './debtHoldEligibility';
import { limaDate } from '../../../src/lib/financeMoney';

// Corte y reactivacion por deuda — Fase 25 original, reconstruida en Fase 39
// SOLO vía PPPoE en MikroTik (decision expresa del propietario, 05/12/2026,
// tras probar en vivo sobre un equipo de prueba, "oficina ofi"):
// 1) Deshabilitar el secreto PPPoE SÍ corta internet de verdad (confirmado
//    real), pero el router del cliente reintenta solo cada ~30s para
//    siempre mientras dure el corte, llenando el log de MikroTik de
//    "authentication failed" — con pocos contratos no se nota, pero con
//    muchos suspendidos a la vez tapa los logs que sí importan (hallazgo
//    real del propietario, confirmado con el log en vivo del router).
// 2) Cambiar el PERFIL del secreto a uno de "morosos" ya existente en el
//    router (Profile_Morosos: remote-address=Pool_Morosos,
//    address-list=List_Morosos, con una regla de firewall real que ya
//    bloquea esa lista) SÍ corta internet real Y la autenticación PPPoE
//    sigue funcionando normalmente — cero "authentication failed", cero
//    reintentos, log limpio. Confirmado real sobre el mismo equipo de
//    prueba. Es ademas el patron estandar de la industria para evitar este
//    problema a escala.
// La OLT se descartó por completo: el comando para cambiar el perfil de
// una ONU ya activa SÍ se validó (changeOntProfileCommands), pero el
// comando para apagarla via admin-state (lo que el propietario realmente
// quería al principio) lo rechazó el equipo real dos veces con sintaxis
// distinta — se abandonó esa vía a favor de este mecanismo, ya probado y
// mucho mas simple/estandar (PPPoE/MikroTik, sin tocar la OLT).
export interface StepResult { ok: boolean; error?: string }
export interface ApplyResult { ok: boolean; mikrotik: StepResult }

interface MikrotikDeviceRow {
  id: string; name: string; host: string; port: number; use_tls: boolean; username: string; password: string; device_role: string;
}
function targetFor(device: MikrotikDeviceRow): MikrotikTarget {
  return { host: device.host, port: device.port, useTls: device.use_tls, username: device.username, password: device.password };
}

export interface DebtSuspensionPlan { id: string; name: string; mikrotik_profile: string | null }

async function getDebtSuspensionPlan(): Promise<DebtSuspensionPlan> {
  const { data, error } = await supabaseAdmin
    .from('plans')
    .select('id, name, mikrotik_profile')
    .eq('is_debt_suspension_plan', true)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error('No hay ningún plan marcado como "corte por deuda" (ver sección Planes)');
  if (!data.mikrotik_profile) throw new Error(`El plan "${data.name}" no tiene un perfil de MikroTik configurado`);
  return data;
}

async function logEvent(contractId: string, eventType: 'flagged' | 'applied' | 'reactivated' | 'error', detail: string | null, invoiceId?: string | null) {
  await supabaseAdmin.from('debt_hold_events').insert({ contract_id: contractId, event_type: eventType, invoice_id: invoiceId ?? null, detail });
}

/**
 * Cambia el perfil del secreto PPPoE de este contrato y fuerza la
 * reconexión (RouterOS no renegocia una sesión ya conectada) para que el
 * perfil nuevo aplique de inmediato — mismo mecanismo ya usado y probado
 * real para el perfil de "morosos" y para restaurar el original.
 */
async function applyPppoeProfile(contractId: string, profile: string): Promise<StepResult> {
  const { data: contract, error } = await supabaseAdmin.from('service_contracts').select('id, mikrotik_device_id, pppoe_username').eq('id', contractId).single();
  if (error || !contract) return { ok: false, error: 'Contrato no encontrado' };
  if (!contract.mikrotik_device_id || !contract.pppoe_username) return { ok: false, error: 'Este contrato no tiene usuario PPPoE identificado — no se puede operar sin equipo identificado.' };
  const { data: device, error: devErr } = await supabaseAdmin.from('mikrotik_devices').select('id, name, host, port, use_tls, username, password, device_role').eq('id', contract.mikrotik_device_id).single();
  if (devErr || !device) return { ok: false, error: devErr?.message ?? 'Router no encontrado' };
  if (!isPppoeAdminRole((device as MikrotikDeviceRow).device_role)) return { ok: false, error: `"${device.name}" está clasificado como router de borde — no administra PPPoE de clientes` };
  const target = targetFor(device as MikrotikDeviceRow);
  try {
    const secrets = await mikrotikRequest<Array<{ '.id': string; name: string }>>(target, '/ppp/secret');
    const secret = secrets.find((s) => s.name === contract.pppoe_username);
    if (!secret) return { ok: false, error: `Secreto PPPoE "${contract.pppoe_username}" no encontrado en el router` };
    await mikrotikRequest(target, `/ppp/secret/${secret['.id']}`, { method: 'PATCH', body: { profile } });

    const active = await mikrotikRequest<Array<{ '.id': string; name: string }>>(target, '/ppp/active');
    const session = active.find((a) => a.name === contract.pppoe_username);
    if (session) await mikrotikRequest(target, `/ppp/active/${session['.id']}`, { method: 'DELETE' });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Error al aplicar el perfil en MikroTik' };
  }
  return { ok: true };
}

export async function previewDebtService(contractId: string) {
  const { data: contract, error } = await supabaseAdmin.from('service_contracts')
    .select('id,client_id,status,service_type,finance_reconciled_at,finance_start_date,mikrotik_device_id,pppoe_username,is_courtesy').eq('id', contractId).single();
  if (error || !contract) throw new Error('No se pudo verificar el contrato y su conciliación.');
  const [onts, invoices, samePppoe, promises] = await Promise.all([
    supabaseAdmin.from('olt_onts').select('id,client_id,contract_id,retired_at').eq('contract_id', contractId).is('retired_at', null).limit(3),
    supabaseAdmin.from('invoices').select('id,contract_id,finance_reconciled,amount_due,due_date,status').eq('contract_id', contractId).eq('status', 'pending').limit(1001),
    contract.pppoe_username && contract.mikrotik_device_id ? supabaseAdmin.from('service_contracts').select('id').eq('pppoe_username', contract.pppoe_username).eq('mikrotik_device_id', contract.mikrotik_device_id).neq('status', 'cancelled').limit(3) : Promise.resolve({ data: [], error: null }),
    supabaseAdmin.from('finance_payment_promises').select('invoice_id').eq('contract_id', contractId).is('superseded_at', null).is('cancelled_at', null)
      .then(r => r, () => ({ data: [] as { invoice_id: string }[], error: null })),
  ]);
  if (onts.error || invoices.error || samePppoe.error || (invoices.data?.length ?? 0) > 1000) throw new Error('No se pudo completar la verificación de identidad y saldo.');
  const result = inspectDebtService(contract, onts.data ?? [], invoices.data ?? [], limaDate(), promises.error ? [] : (promises.data ?? []));
  if (samePppoe.data?.length !== 1) result.reasons.push('El usuario PPPoE está compartido o no se puede verificar.');
  result.hasVerifiedOverdue = result.hasVerifiedOverdue && result.reasons.length === 0;
  return result;
}

/** Aplica el corte real: cambia el perfil PPPoE en MikroTik al de "morosos" (nunca toca la OLT). Revalida elegibilidad en vivo justo antes de escribir. */
export async function applyDebtHold(contractId: string): Promise<ApplyResult> {
  const { data: contract, error } = await supabaseAdmin.from('service_contracts').select('id, debt_hold_status, mikrotik_profile').eq('id', contractId).single();
  if (error || !contract) throw new Error('Contrato no encontrado');
  if (contract.debt_hold_status === 'suspended') throw new Error('Este contrato ya tiene el corte aplicado');

  const check = await previewDebtService(contractId);
  if (!check.hasVerifiedOverdue) throw new Error(`Este contrato no es elegible para corte en este momento${check.reasons.length ? ': ' + check.reasons.join('; ') : ''}`);

  const debtPlan = await getDebtSuspensionPlan();
  const mikrotik = await applyPppoeProfile(contractId, debtPlan.mikrotik_profile!);

  if (mikrotik.ok) {
    await supabaseAdmin.from('service_contracts').update({
      debt_hold_status: 'suspended', debt_hold_applied_at: new Date().toISOString(),
      mikrotik_profile_before_hold: contract.mikrotik_profile, mikrotik_profile: debtPlan.mikrotik_profile,
    }).eq('id', contractId);
    await logEvent(contractId, 'applied', `Perfil de corte aplicado: ${debtPlan.name}`);
  } else {
    // Queda en 'pending' (nunca pasa a 'suspended' sin aplicarse de verdad); el error queda auditado para reintentar.
    await logEvent(contractId, 'error', mikrotik.error ?? 'Error desconocido al aplicar el corte');
  }
  return { ok: mikrotik.ok, mikrotik };
}

/** Restaura el perfil PPPoE contratado original en MikroTik. */
export async function reactivateContract(contractId: string): Promise<ApplyResult> {
  const { data: contract, error } = await supabaseAdmin.from('service_contracts').select('id, debt_hold_status, mikrotik_profile_before_hold').eq('id', contractId).single();
  if (error || !contract) throw new Error('Contrato no encontrado');
  if (contract.debt_hold_status !== 'suspended') throw new Error('Este contrato no está en corte por deuda');
  if (!contract.mikrotik_profile_before_hold) throw new Error('No se registró el perfil original antes del corte — no se puede restaurar automáticamente');

  const mikrotik = await applyPppoeProfile(contractId, contract.mikrotik_profile_before_hold);

  if (mikrotik.ok) {
    await supabaseAdmin.from('service_contracts').update({
      debt_hold_status: 'none', debt_hold_flagged_at: null, debt_hold_applied_at: null, debt_hold_invoice_id: null,
      mikrotik_profile: contract.mikrotik_profile_before_hold, mikrotik_profile_before_hold: null,
    }).eq('id', contractId);
    await logEvent(contractId, 'reactivated', 'Perfil original restaurado');
  } else {
    await logEvent(contractId, 'error', mikrotik.error ?? 'Error desconocido al reactivar');
  }
  return { ok: mikrotik.ok, mikrotik };
}

export interface FlagResult { scanned: number; flagged: number; errors: number }

/**
 * Marca debt_hold_status='pending' (no toca ningún equipo) SOLO en
 * contratos con el interruptor por contrato encendido
 * (service_contracts.debt_hold_auto_enabled, Fase 35.2) — primera vez que
 * ese interruptor tiene efecto real en algo; antes solo era un dato
 * guardado. Reusa la misma elegibilidad completa de previewDebtService
 * (cortesía, compromisos de pago, conciliación, identidad PPPoE) para
 * nunca marcar un contrato que no sería realmente elegible para corte.
 */
export async function flagOverdueContracts(): Promise<FlagResult> {
  // A proposito SIN filtrar por debt_hold_auto_enabled: marca TODOS los
  // contratos realmente elegibles (con o sin el interruptor encendido) para
  // que "Cortes por deuda" los muestre para revisión manual — el interruptor
  // solo decide si, ADEMAS de marcarse, el corte se aplica solo (ver
  // autoApplyFlaggedContracts).
  const { data: candidates, error } = await supabaseAdmin
    .from('service_contracts')
    .select('id')
    .eq('status', 'active')
    .eq('debt_hold_status', 'none');
  if (error) throw new Error(error.message);
  let flagged = 0;
  let errors = 0;
  for (const contract of candidates ?? []) {
    try {
      const check = await previewDebtService(contract.id);
      if (!check.hasVerifiedOverdue) continue;
      // La factura más vieja vencida y conciliada, solo para mostrarla en el panel — previewDebtService ya confirmó que hay al menos una.
      const { data: oldest } = await supabaseAdmin.from('invoices').select('id, due_date').eq('contract_id', contract.id).eq('status', 'pending').eq('finance_reconciled', true).order('due_date', { ascending: true }).limit(1).maybeSingle();
      const { error: updateErr } = await supabaseAdmin
        .from('service_contracts')
        .update({ debt_hold_status: 'pending', debt_hold_flagged_at: new Date().toISOString(), debt_hold_invoice_id: oldest?.id ?? null })
        .eq('id', contract.id)
        .eq('debt_hold_status', 'none');
      if (updateErr) { errors += 1; continue; }
      await logEvent(contract.id, 'flagged', `Deuda vencida verificada desde ${oldest?.due_date ?? 'fecha no disponible'} (conciliada, sin compromiso vigente, identidad confirmada)`, oldest?.id ?? null);
      flagged += 1;
    } catch {
      errors += 1;
    }
  }
  return { scanned: candidates?.length ?? 0, flagged, errors };
}

export interface AutoApplyResult { scanned: number; applied: number; errors: number }

/**
 * Para contratos YA marcados 'pending' (por flagOverdueContracts) que además
 * tienen el interruptor "Corte automático por deuda" encendido en su ficha
 * (service_contracts.debt_hold_auto_enabled, decisión manual del
 * administrador, por contrato — nunca masiva): aplica el corte real sin
 * esperar confirmación humana. Los que NO tienen el interruptor encendido
 * se quedan en 'pending' esperando revisión manual en "Cortes por deuda".
 * applyDebtHold ya revalida elegibilidad completa justo antes de escribir,
 * así que un cambio entre el marcado y este paso (p.ej. un pago que llegó
 * justo en el medio) nunca produce un corte indebido.
 */
export async function autoApplyFlaggedContracts(): Promise<AutoApplyResult> {
  const { data: candidates, error } = await supabaseAdmin
    .from('service_contracts')
    .select('id')
    .eq('debt_hold_status', 'pending')
    .eq('debt_hold_auto_enabled', true);
  if (error) throw new Error(error.message);
  let applied = 0;
  let errors = 0;
  for (const contract of candidates ?? []) {
    try {
      const result = await applyDebtHold(contract.id);
      if (result.ok) applied += 1; else errors += 1;
    } catch {
      errors += 1;
    }
  }
  return { scanned: candidates?.length ?? 0, applied, errors };
}

/**
 * Pensada para llamarse justo después de registrar un pago (ver
 * POST /api/invoices/payments): si este contrato está suspendido por corte
 * y el pago ya le quitó toda deuda vencida verificada, lo reactiva solo —
 * así el único trabajo humano es registrar el pago, nunca reactivar a mano.
 * Nunca lanza: cualquier fallo queda auditado en debt_hold_events, nunca
 * interrumpe ni retrasa la confirmación del pago en sí.
 */
export async function maybeAutoReactivateAfterPayment(contractId: string): Promise<void> {
  try {
    const { data: contract } = await supabaseAdmin.from('service_contracts').select('id, debt_hold_status').eq('id', contractId).single();
    if (!contract || contract.debt_hold_status !== 'suspended') return;
    const check = await previewDebtService(contractId);
    if (check.hasVerifiedOverdue) return; // todavia tiene deuda vencida verificada - no reactivar
    await reactivateContract(contractId);
  } catch (e) {
    await logEvent(contractId, 'error', `Reactivación automática tras pago falló: ${e instanceof Error ? e.message : 'error desconocido'}`).catch(() => {});
  }
}
