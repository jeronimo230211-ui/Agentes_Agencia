import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient, fetchAllRows } from '@/lib/supabase-server'
import { enviarReporteSemanal } from '@/lib/email'
import { fechaBogota, semanaCerradaAntesDe, sumarDias } from '@/lib/fechas'

// GET /api/cron/reporte-semanal -- reporte semanal de operación para
// Marta/Deisy/Jerónimo. Lo dispara el cron de Vercel definido en
// vercel.json, todos los lunes 8:00am hora Colombia (13:00 UTC, Bogotá no
// tiene horario de verano). Encargo de Jero, 2026-12-03.
//
// Contenido: facturación de la semana que acaba de cerrar vs. la anterior,
// cliente top, % de catálogo con ficha técnica aprobada, clientes activos
// sin actividad en 90 días, y la alerta más urgente del momento (si hay
// alguna -- excepciones de facturación o proformas atrasadas pendientes).
//
// Destinatarios: por ROL (admin + analista + operaciones, activos, con
// email), no una lista de correos hardcodeada ni un env var nuevo -- es el
// mismo patrón que ya usa todo este repo (ROLES_ESTRATEGICO, ROLES_EXCEPCIONES,
// notificarFalloSiAplica en /api/cron/backup) y hoy mapea exactamente a
// Marta (admin), Deisy (operaciones) y Jerónimo (analista) sin tener que
// mantener esa lista a mano -- si algún día se contrata a alguien más con
// uno de esos 3 roles, entra solo.
export const maxDuration = 60

const ROLES_DESTINATARIOS = ['admin', 'analista', 'operaciones']
// Mismo criterio de "facturación real" que /api/dashboard/stats: una
// proforma cuenta una vez que salió al cliente (enviada) o ya se facturó.
const ESTADOS_FACTURACION = ['enviada', 'facturada']

interface ProformaRow {
  id: string
  estado: string
  fecha: string | null
  cliente_id: string | null
  total_cif_usd: number | null
  total_fob_usd: number | null
}

export async function GET(req: NextRequest) {
  const auth = req.headers.get('authorization')
  if (auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  }

  const admin = createAdminClient()
  const hoyISO = fechaBogota()
  const semana = semanaCerradaAntesDe(hoyISO)
  const semanaAnterior = semanaCerradaAntesDe(semana.inicio)

  // ── Destinatarios ──────────────────────────────────────────────────
  const { data: usuarios, error: errorUsuarios } = await admin
    .from('usuarios')
    .select('email')
    .in('rol', ROLES_DESTINATARIOS)
    .eq('activo', true)
    .not('email', 'is', null)
  if (errorUsuarios) {
    console.error('[cron/reporte-semanal] error consultando usuarios:', errorUsuarios.message)
    return NextResponse.json({ error: errorUsuarios.message }, { status: 500 })
  }
  const destinatarios = (usuarios || []).map(u => u.email as string).filter(Boolean)
  if (destinatarios.length === 0) {
    console.error('[cron/reporte-semanal] no hay destinatarios activos con email configurado -- no se envía nada')
    return NextResponse.json({ ok: false, error: 'Sin destinatarios con email' }, { status: 500 })
  }

  // ── Proformas: facturación semana actual/anterior + cliente top ────
  let proformas: ProformaRow[]
  try {
    proformas = await fetchAllRows<ProformaRow>((desde, hasta) =>
      admin.from('proformas').select('id, estado, fecha, cliente_id, total_cif_usd, total_fob_usd').range(desde, hasta)
    )
  } catch (e) {
    console.error('[cron/reporte-semanal] error consultando proformas:', e)
    return NextResponse.json({ error: 'No se pudieron leer las proformas' }, { status: 500 })
  }

  function facturacionEnRango(inicio: string, fin: string) {
    const porCliente = new Map<string, number>()
    let total = 0
    for (const p of proformas) {
      if (!p.fecha || p.fecha < inicio || p.fecha > fin) continue
      if (!ESTADOS_FACTURACION.includes(p.estado)) continue
      const monto = p.total_cif_usd ?? p.total_fob_usd ?? 0
      total += monto
      if (p.cliente_id) porCliente.set(p.cliente_id, (porCliente.get(p.cliente_id) ?? 0) + monto)
    }
    return { total, porCliente }
  }

  const facturacionActual = facturacionEnRango(semana.inicio, semana.fin)
  const facturacionAnterior = facturacionEnRango(semanaAnterior.inicio, semanaAnterior.fin)

  let clienteTopId: string | null = null
  let clienteTopMonto = 0
  for (const [clienteId, monto] of Array.from(facturacionActual.porCliente.entries())) {
    if (clienteTopId === null || monto > clienteTopMonto) {
      clienteTopId = clienteId
      clienteTopMonto = monto
    }
  }

  const { data: clientes, error: errorClientes } = await admin.from('clientes').select('id, nombre, activo')
  if (errorClientes) {
    console.error('[cron/reporte-semanal] error consultando clientes:', errorClientes.message)
    return NextResponse.json({ error: errorClientes.message }, { status: 500 })
  }
  const nombrePorClienteId = new Map((clientes || []).map(c => [c.id as string, c.nombre as string]))

  // ── % de catálogo con ficha técnica aprobada (solo productos activos --
  // mismo universo que el catálogo público real, ver lib/catalogoPublico.ts) ──
  let productosActivos: { ficha_tecnica_estado: string | null }[]
  try {
    productosActivos = await fetchAllRows<{ ficha_tecnica_estado: string | null }>((desde, hasta) =>
      admin.from('productos').select('ficha_tecnica_estado').eq('estado', 'activo').range(desde, hasta)
    )
  } catch (e) {
    console.error('[cron/reporte-semanal] error consultando productos:', e)
    return NextResponse.json({ error: 'No se pudieron leer los productos' }, { status: 500 })
  }
  const fichasTotalN = productosActivos.length
  const fichasAprobadasN = productosActivos.filter(p => p.ficha_tecnica_estado === 'aprobada').length
  const pctFichasAprobadas = fichasTotalN > 0 ? Math.round((fichasAprobadasN / fichasTotalN) * 1000) / 10 : 0

  // ── Clientes activos sin actividad (ninguna proforma) en 90 días ────
  const hace90 = sumarDias(hoyISO, -90)
  const ultimaFechaPorClienteId = new Map<string, string>()
  for (const p of proformas) {
    if (!p.fecha || !p.cliente_id) continue
    const actual = ultimaFechaPorClienteId.get(p.cliente_id)
    if (!actual || p.fecha > actual) ultimaFechaPorClienteId.set(p.cliente_id, p.fecha)
  }
  const clientesSinActividad = (clientes || [])
    .filter(c => c.activo)
    .filter(c => {
      const ultima = ultimaFechaPorClienteId.get(c.id as string)
      return !ultima || ultima < hace90
    })
    .map(c => ({ nombre: c.nombre as string, ultimaFecha: ultimaFechaPorClienteId.get(c.id as string) ?? null }))
    // Más antiguo (o nunca) primero -- lo más urgente de revisar arriba.
    .sort((a, b) => (a.ultimaFecha ?? '').localeCompare(b.ultimaFecha ?? ''))

  // ── Alerta más urgente del momento ──────────────────────────────────
  // Prioridad: 1) excepciones de facturación (dinero ya facturado distinto
  // de lo cotizado -- riesgo contable inmediato) 2) proformas atrasadas sin
  // resolver (meta 30-dic-2026, ver migración 035). Si no hay ninguna de
  // las dos, no se muestra ninguna alerta (pedido explícito de Jero).
  let alertaUrgente: { mensaje: string } | null = null

  const { data: excepciones, error: errorExcepciones } = await admin
    .from('proforma_totales_comparacion_v')
    .select('total_actual_cliente_usd, total_snapshot_cliente_usd')
    .eq('estado', 'facturada')
    .eq('tiene_snapshot', true)
  if (errorExcepciones) {
    console.error('[cron/reporte-semanal] error consultando proforma_totales_comparacion_v:', errorExcepciones.message)
    return NextResponse.json({ error: errorExcepciones.message }, { status: 500 })
  }
  const nExcepciones = (excepciones || []).filter(e => {
    const diferenciaCentavos = Math.round(((e.total_actual_cliente_usd ?? 0) - (e.total_snapshot_cliente_usd ?? 0)) * 100)
    return diferenciaCentavos !== 0
  }).length
  if (nExcepciones > 0) {
    alertaUrgente = {
      mensaje: `${nExcepciones} proforma${nExcepciones !== 1 ? 's' : ''} facturada${nExcepciones !== 1 ? 's' : ''} con un total distinto al que se cotizó y envió al cliente -- revisa "Excepciones de facturación" en el Dashboard.`,
    }
  } else {
    const { data: atrasadas, error: errorAtrasadas } = await admin
      .from('revision_proformas_atrasadas_2026_v')
      .select('resuelta')
    if (errorAtrasadas) {
      console.error('[cron/reporte-semanal] error consultando revision_proformas_atrasadas_2026_v:', errorAtrasadas.message)
      return NextResponse.json({ error: errorAtrasadas.message }, { status: 500 })
    }
    const pendientes = (atrasadas || []).filter(a => !a.resuelta).length
    if (pendientes > 0) {
      alertaUrgente = {
        mensaje: `${pendientes} proforma${pendientes !== 1 ? 's' : ''} atrasada${pendientes !== 1 ? 's' : ''} todavía sin resolver (meta: 30 de diciembre de 2026) -- ver pantalla "Revisión de atrasadas".`,
      }
    }
  }

  const clienteTop = clienteTopId
    ? { nombre: nombrePorClienteId.get(clienteTopId) ?? '—', montoUsd: clienteTopMonto }
    : null

  try {
    await enviarReporteSemanal(destinatarios, {
      semana,
      semanaAnterior,
      facturacionSemanaUsd: facturacionActual.total,
      facturacionSemanaAnteriorUsd: facturacionAnterior.total,
      clienteTop,
      pctFichasAprobadas,
      fichasAprobadasN,
      fichasTotalN,
      clientesSinActividad,
      alertaUrgente,
    })
  } catch (e) {
    console.error('[cron/reporte-semanal] error enviando el correo:', e)
    return NextResponse.json({ error: 'No se pudo enviar el correo' }, { status: 500 })
  }

  return NextResponse.json({
    ok: true,
    destinatarios: destinatarios.length,
    semana,
    facturacion_semana_usd: facturacionActual.total,
    facturacion_semana_anterior_usd: facturacionAnterior.total,
    cliente_top: clienteTop,
    pct_fichas_aprobadas: pctFichasAprobadas,
    clientes_sin_actividad: clientesSinActividad.length,
    alerta_urgente: alertaUrgente?.mensaje ?? null,
  })
}
