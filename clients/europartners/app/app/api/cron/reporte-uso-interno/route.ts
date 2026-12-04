import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-server'
import { enviarReporteUsoInterno, type ActividadInternaRow } from '@/lib/email'
import { fechaBogota } from '@/lib/fechas'

// GET /api/cron/reporte-uso-interno -- reporte semanal de uso interno del
// aplicativo (quién de verdad lo usa) para Marta y Jerónimo. Lo dispara el
// cron de Vercel definido en vercel.json, mismo día/hora que
// /api/cron/reporte-semanal (lunes 8:00am Bogotá). Encargo de Jero,
// 2026-12-03.
//
// SOLO Marta (admin) y Jerónimo (analista) -- Deisy (operaciones) va en el
// reporte semanal de negocio pero NO en este, a propósito (pedido explícito
// de Jero: este reporte habla de quién usa el sistema, incluida ella misma,
// así que no tiene sentido que sea tanto sujeto como destinatario).
//
// Fuente: vista `actividad_interna_v` (migración 034) -- ver su cabecera
// para el detalle completo de qué mide cada columna y por qué (p. ej. por
// qué "proformas_creadas" excluye las importadas del histórico de Excel).
//
// Arranque diferido: antes del 15-ene-2027 `accesos_usuario` no tiene
// suficiente historia acumulada para que "días activos (30d)" signifique
// algo real (la tabla nace vacía con esta migración, recién en producción
// desde dic-2026) -- antes de esa fecha el cron corre igual (responde 200,
// loguea por qué no mandó nada) pero no envía ningún correo real, así no
// hay que acordarse de activarlo a mano más adelante.
export const maxDuration = 30

const ROLES_DESTINATARIOS = ['admin', 'analista']
const FECHA_ARRANQUE = '2027-01-15'

export async function GET(req: NextRequest) {
  const auth = req.headers.get('authorization')
  if (auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  }

  const hoyISO = fechaBogota()
  if (hoyISO < FECHA_ARRANQUE) {
    console.log(`[cron/reporte-uso-interno] aún no es la fecha de arranque (${FECHA_ARRANQUE}) -- no se envía nada todavía. Hoy (Bogotá): ${hoyISO}`)
    return NextResponse.json({ ok: true, enviado: false, motivo: 'aun_no_es_fecha_de_arranque', fecha_arranque: FECHA_ARRANQUE, hoy: hoyISO })
  }

  const admin = createAdminClient()

  const { data: usuarios, error: errorUsuarios } = await admin
    .from('usuarios')
    .select('email')
    .in('rol', ROLES_DESTINATARIOS)
    .eq('activo', true)
    .not('email', 'is', null)
  if (errorUsuarios) {
    console.error('[cron/reporte-uso-interno] error consultando usuarios:', errorUsuarios.message)
    return NextResponse.json({ error: errorUsuarios.message }, { status: 500 })
  }
  const destinatarios = (usuarios || []).map(u => u.email as string).filter(Boolean)
  if (destinatarios.length === 0) {
    console.error('[cron/reporte-uso-interno] no hay destinatarios activos con email configurado -- no se envía nada')
    return NextResponse.json({ ok: false, error: 'Sin destinatarios con email' }, { status: 500 })
  }

  const { data: actividad, error: errorActividad } = await admin
    .from('actividad_interna_v')
    .select('*')
  if (errorActividad) {
    console.error('[cron/reporte-uso-interno] error consultando actividad_interna_v:', errorActividad.message)
    return NextResponse.json({ error: errorActividad.message }, { status: 500 })
  }

  const filas = (actividad || []) as ActividadInternaRow[]

  try {
    await enviarReporteUsoInterno(destinatarios, filas)
  } catch (e) {
    console.error('[cron/reporte-uso-interno] error enviando el correo:', e)
    return NextResponse.json({ error: 'No se pudo enviar el correo' }, { status: 500 })
  }

  return NextResponse.json({ ok: true, enviado: true, destinatarios: destinatarios.length, usuarios: filas.length })
}
