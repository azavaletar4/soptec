import { supabaseAdmin } from '../lib/supabaseAdmin';
import { runTelnetCommands } from '../telnet/client';
import { changeOntProfileCommands, type ZteInterfaceRef } from '../ssh/zteCommands';
import { telnetTargetFor, type OltDeviceRow } from '../lib/oltDevice';
import { withOltLock, type OltLockPriority } from './oltTelnetLock';
import { inspectDebtService } from './debtHoldEligibility';
import { limaDate } from '../../../src/lib/financeMoney';

// Corte y reactivacion por deuda — Fase 25 original, reconstruida en Fase 39
// SOLO en la OLT (decision expresa del propietario, 05/12/2026: "igual que
// SmartOLT", que nunca tocaba MikroTik). La version original (commit
// efc1de0, antes de bloquearse por la fase de conciliacion) si tocaba
// MikroTik ademas de la OLT porque el plan "CORTE POR DEUDA" ya traia un
// mikrotik_profile configurado — se decidio explicitamente no usarlo.
//
// Diseno: service_contracts.plan_id (el plan CONTRATADO) nunca se toca
// durante el corte — solo se cambia lo que esta REALMENTE aplicado en la
// OLT (olt_onts.tcont_profile/traffic_profile/plan_id) al plan marcado
// como "corte por deuda" (plans.is_debt_suspension_plan). Reactivar es
// volver a aplicar los perfiles OLT del plan contratado original.
//
// CORREGIDO respecto al original: la ONT a cortar se busca por
// CONTRACT_ID exacto (olt_onts.contract_id, con indice unico desde fase 37
// "servicios independientes" — no existia cuando se escribio el original),
// nunca por client_id — un cliente con 2 contratos ya no arriesga que se
// corten ambos aunque solo uno este en mora. Si no hay exactamente una ONT
// vinculada a ESE contrato, se trata como FALLA (antes el original decia
// "ok" en silencio si no encontraba ONT — ahora nunca se declara un corte
// exitoso si en realidad no se tocó nada).
//
// ADVERTENCIA REAL PENDIENTE (ver server/src/ssh/zteCommands.ts,
// changeOntProfileCommands): la secuencia de comandos para reconfigurar el
// perfil de una ONU YA ACTIVA (distinto de darla de alta por primera vez)
// NUNCA se probó contra el equipo real. Antes de confiar en esto para un
// cliente real, probarlo manualmente (vía la API, no hay botón en el panel
// todavía) sobre una ONT de prueba de bajo riesgo — nunca en masa primero.
export const FINANCE_TECHNICAL_BLOCK = 'Suspensiones y reactivaciones no habilitadas: fase de conciliación. No se contactó ningún equipo.';
export interface StepResult { ok: boolean; error?: string }
export interface ApplyResult { ok: boolean; olt: StepResult }

export interface DebtSuspensionPlan {
  id: string;
  name: string;
  olt_tcont_profile: string | null;
  olt_traffic_profile: string | null;
}

async function getDebtSuspensionPlan(): Promise<DebtSuspensionPlan> {
  const { data, error } = await supabaseAdmin
    .from('plans')
    .select('id, name, olt_tcont_profile, olt_traffic_profile')
    .eq('is_debt_suspension_plan', true)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error('No hay ningún plan marcado como "corte por deuda" (ver sección Planes)');
  if (!data.olt_tcont_profile || !data.olt_traffic_profile) throw new Error(`El plan "${data.name}" no tiene perfiles OLT (tcont/traffic) configurados`);
  return data;
}

async function logEvent(contractId: string, eventType: 'flagged' | 'applied' | 'reactivated' | 'error', detail: string | null, invoiceId?: string | null) {
  await supabaseAdmin.from('debt_hold_events').insert({ contract_id: contractId, event_type: eventType, invoice_id: invoiceId ?? null, detail });
}

/** Unidad testable (sin Supabase adentro): aplica el cambio de perfil en la OLT real para UNA interfaz ya identificada. Reusa el mismo mutex que el resto de escrituras OLT (nunca Telnet concurrente contra el mismo equipo). */
export async function changeOntProfileOnDevice(
  device: { id: string; host: string; telnet_port: number; username: string; password: string },
  ref: ZteInterfaceRef,
  ontId: number,
  tcontProfile: string,
  trafficProfile: string,
  priority: OltLockPriority = 'interactive',
  timeoutMs?: number,
): Promise<StepResult> {
  try {
    await withOltLock(device.id, () => runTelnetCommands(telnetTargetFor(device as OltDeviceRow), changeOntProfileCommands(ref, ontId, tcontProfile, trafficProfile), { timeoutMs }), { priority });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Error al cambiar el plan en la OLT' };
  }
}

async function findContractOnt(contractId: string) {
  const { data, error } = await supabaseAdmin.from('olt_onts').select('id, olt_device_id, frame, slot, port, ont_id').eq('contract_id', contractId).is('retired_at', null);
  if (error) throw new Error(error.message);
  return data ?? [];
}

/** Nunca declara éxito si en realidad no se tocó ninguna ONT (a diferencia del diseño original). */
async function applyOltPlanToContract(contractId: string, tcontProfile: string, trafficProfile: string, planId: string | null): Promise<StepResult> {
  const onts = await findContractOnt(contractId);
  if (onts.length !== 1) return { ok: false, error: onts.length === 0 ? 'Este contrato no tiene ninguna ONT vinculada — no se puede operar sin equipo identificado.' : 'Este contrato tiene más de una ONT vinculada (ambiguo) — requiere revisión manual.' };
  const ont = onts[0]!;
  const { data: device, error: devErr } = await supabaseAdmin.from('olt_devices').select('id, host, telnet_port, username, password').eq('id', ont.olt_device_id).single();
  if (devErr || !device) return { ok: false, error: devErr?.message ?? 'OLT no encontrada' };
  const ref: ZteInterfaceRef = { shelf: ont.frame, slot: ont.slot, port: ont.port };
  const result = await changeOntProfileOnDevice(device, ref, ont.ont_id, tcontProfile, trafficProfile);
  if (!result.ok) return result;
  const { error: updErr } = await supabaseAdmin.from('olt_onts').update({ tcont_profile: tcontProfile, traffic_profile: trafficProfile, plan_id: planId }).eq('id', ont.id);
  if (updErr) return { ok: false, error: updErr.message };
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

/** Aplica el corte real: cambia el plan en la OLT (solo OLT — decisión expresa, nunca MikroTik) al de "corte por deuda". Revalida elegibilidad en vivo justo antes de escribir. */
export async function applyDebtHold(contractId: string): Promise<ApplyResult> {
  const { data: contract, error } = await supabaseAdmin.from('service_contracts').select('id, debt_hold_status').eq('id', contractId).single();
  if (error || !contract) throw new Error('Contrato no encontrado');
  if (contract.debt_hold_status === 'suspended') throw new Error('Este contrato ya tiene el corte aplicado');

  const check = await previewDebtService(contractId);
  if (!check.hasVerifiedOverdue) throw new Error(`Este contrato no es elegible para corte en este momento${check.reasons.length ? ': ' + check.reasons.join('; ') : ''}`);

  const debtPlan = await getDebtSuspensionPlan();
  const olt = await applyOltPlanToContract(contractId, debtPlan.olt_tcont_profile!, debtPlan.olt_traffic_profile!, debtPlan.id);

  if (olt.ok) {
    await supabaseAdmin.from('service_contracts').update({ debt_hold_status: 'suspended', debt_hold_applied_at: new Date().toISOString() }).eq('id', contractId);
    await logEvent(contractId, 'applied', `Plan de corte aplicado: ${debtPlan.name}`);
  } else {
    // Queda en 'pending' (nunca pasa a 'suspended' sin aplicarse de verdad); el error queda auditado para reintentar.
    await logEvent(contractId, 'error', olt.error ?? 'Error desconocido al aplicar el corte');
  }
  return { ok: olt.ok, olt };
}

/** Restaura el plan contratado original en la OLT. */
export async function reactivateContract(contractId: string): Promise<ApplyResult> {
  const { data: contract, error } = await supabaseAdmin.from('service_contracts')
    .select('id, plan_id, debt_hold_status, plans(olt_tcont_profile, olt_traffic_profile, name)').eq('id', contractId).single();
  if (error || !contract) throw new Error('Contrato no encontrado');
  if (contract.debt_hold_status !== 'suspended') throw new Error('Este contrato no está en corte por deuda');

  const plan = contract.plans as unknown as { olt_tcont_profile: string | null; olt_traffic_profile: string | null; name: string } | null;
  if (!plan?.olt_tcont_profile || !plan?.olt_traffic_profile) throw new Error('El plan contratado de este cliente no tiene perfiles OLT configurados — no se puede restaurar automáticamente');

  const olt = await applyOltPlanToContract(contractId, plan.olt_tcont_profile, plan.olt_traffic_profile, contract.plan_id);

  if (olt.ok) {
    await supabaseAdmin.from('service_contracts').update({ debt_hold_status: 'none', debt_hold_flagged_at: null, debt_hold_applied_at: null, debt_hold_invoice_id: null }).eq('id', contractId);
    await logEvent(contractId, 'reactivated', `Plan restaurado: ${plan.name}`);
  } else {
    await logEvent(contractId, 'error', olt.error ?? 'Error desconocido al reactivar');
  }
  return { ok: olt.ok, olt };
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
  const { data: candidates, error } = await supabaseAdmin
    .from('service_contracts')
    .select('id')
    .eq('status', 'active')
    .eq('debt_hold_status', 'none')
    .eq('debt_hold_auto_enabled', true);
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
