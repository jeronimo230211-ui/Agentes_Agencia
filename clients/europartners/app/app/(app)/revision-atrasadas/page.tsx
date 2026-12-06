'use client'

import { useState, useEffect, useMemo } from 'react'
import Link from 'next/link'
import * as XLSX from 'xlsx'
import {
  ListChecks, RefreshCw, CheckCircle2, Clock, Receipt, Ban, Send,
  CheckCircle, TrendingUp, CalendarClock, AlertTriangle, ChevronDown, Download,
} from 'lucide-react'
import { formatUSD } from '@/lib/precio'
import Badge, { type BadgeVariant } from '@/components/ui/Badge'
import StatCard from '@/components/ui/StatCard'

// ── Tipos (forma exacta de /api/revision-atrasadas, ver route.ts) ───────
interface PendienteItem {
  proforma_id: string
  numero: string
  fecha: string
  estado_original: string
  estado_actual: string
  total_cif_usd: number | null
  total_fob_usd: number | null
  detectada_en: string
  dias_desde_deteccion: number
}
interface GrupoCliente { cliente_nombre: string; items: PendienteItem[] }
interface ResueltaItem {
  proforma_id: string
  numero: string
  fecha: string
  cliente_nombre: string | null
  estado_original: string
  estado_actual: string
  tipo_resolucion: 'facturada' | 'anulada' | null
  total_cif_usd: number | null
  total_fob_usd: number | null
  detectada_en: string
  dias_desde_deteccion: number
}
interface Proyeccion {
  dias_necesarios: number | null
  fecha_proyectada: string | null
  en_riesgo: boolean | null
  mensaje: string
}
interface Resumen {
  total: number
  resueltas: number
  facturadas: number
  anuladas: number
  pendientes: number
  resueltas_atipicas: number
  meta_fecha: string
  hoy: string
  primera_deteccion: string
  dias_transcurridos: number
  ritmo_por_dia: number
  proyeccion: Proyeccion
  dias_habiles_restantes: number
  necesario_por_dia_habil: number | null
}
interface Respuesta {
  resumen: Resumen
  pendientes_por_cliente: GrupoCliente[]
  resueltas: ResueltaItem[]
}

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']
function fechaCorta(iso: string | null) {
  if (!iso) return '—'
  const [y, m, d] = iso.slice(0, 10).split('-')
  return `${d} ${MESES[parseInt(m) - 1]} ${y}`
}

// Mismo criterio que /api/proformas/export (totalPf): cada proforma solo
// trae lleno el total del incoterm con el que se cotizó (CIF o FOB), nunca
// ambos a la vez -- se muestra el que exista.
function valorUsd(item: { total_cif_usd: number | null; total_fob_usd: number | null }) {
  return item.total_cif_usd ?? item.total_fob_usd ?? null
}

const ENC_EXCEL = [
  'Proforma', 'Cliente', 'Fecha', 'Valor (USD)', 'Estado original',
  'Estado actual', 'Resuelta', 'Tipo de resolución', 'Días desde que se detectó',
]

// Exporta exactamente lo que ya trajo /api/revision-atrasadas (pendientes +
// resueltas, las 91 -- no solo el tab activo en pantalla) sin recalcular
// nada: toda la lógica de ritmo/proyección sigue viviendo solo en la API.
function construirFilasExcel(datos: Respuesta): (string | number)[][] {
  const filas: (string | number)[][] = []

  for (const grupo of datos.pendientes_por_cliente) {
    for (const item of grupo.items) {
      filas.push([
        item.numero,
        grupo.cliente_nombre,
        fechaCorta(item.fecha),
        valorUsd(item) ?? '',
        item.estado_original,
        item.estado_actual,
        'No',
        '-',
        item.dias_desde_deteccion,
      ])
    }
  }

  for (const item of datos.resueltas) {
    filas.push([
      item.numero,
      item.cliente_nombre ?? '(sin cliente)',
      fechaCorta(item.fecha),
      valorUsd(item) ?? '',
      item.estado_original,
      item.estado_actual,
      'Sí',
      item.tipo_resolucion === 'facturada' ? 'Facturada' : item.tipo_resolucion === 'anulada' ? 'Anulada' : '-',
      item.dias_desde_deteccion,
    ])
  }

  return filas
}

function descargarExcel(datos: Respuesta) {
  const filas = construirFilasExcel(datos)
  const ws = XLSX.utils.aoa_to_sheet([ENC_EXCEL, ...filas])
  ws['!cols'] = [
    { wch: 11 }, { wch: 24 }, { wch: 12 }, { wch: 13 }, { wch: 14 },
    { wch: 14 }, { wch: 9 }, { wch: 16 }, { wch: 14 },
  ]
  ws['!freeze'] = { xSplit: 0, ySplit: 1 }
  for (let c = 0; c < ENC_EXCEL.length; c++) {
    const addr = XLSX.utils.encode_cell({ r: 0, c })
    if (ws[addr]) {
      ws[addr].s = {
        font: { bold: true, color: { rgb: 'FFFFFF' }, sz: 10 },
        fill: { fgColor: { rgb: '1E3A5F' } },
        alignment: { horizontal: 'center' },
      }
    }
  }
  filas.forEach((_, i) => {
    const addr = XLSX.utils.encode_cell({ r: i + 1, c: 3 })
    if (typeof ws[addr]?.v === 'number') ws[addr].z = '#,##0.00'
  })

  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Proformas atrasadas')
  // Fecha de negocio (America/Bogota) ya calculada por la API -- no usar la
  // fecha local del navegador (regla de zona horaria de la agencia).
  XLSX.writeFile(wb, `revision-proformas-atrasadas-${datos.resumen.hoy}.xlsx`)
}

const ESTADO_STYLE: Record<string, { variant: BadgeVariant; icon: React.ReactNode }> = {
  enviada: { variant: 'info', icon: <Send size={12} /> },
  aprobada: { variant: 'success', icon: <CheckCircle size={12} /> },
  facturada: { variant: 'info', icon: <Receipt size={12} /> },
  anulada: { variant: 'danger', icon: <Ban size={12} /> },
}
function EstadoBadge({ estado }: { estado: string }) {
  const s = ESTADO_STYLE[estado] ?? { variant: 'neutral' as BadgeVariant, icon: null }
  return <Badge variant={s.variant} icon={s.icon}>{estado}</Badge>
}

export default function RevisionAtrasadasPage() {
  const [datos, setDatos] = useState<Respuesta | null>(null)
  const [cargando, setCargando] = useState(true)
  const [sinAcceso, setSinAcceso] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<'pendientes' | 'resueltas'>('pendientes')
  const [clienteColapsado, setClienteColapsado] = useState<Record<string, boolean>>({})

  function cargar() {
    setCargando(true)
    setError(null)
    setSinAcceso(false)
    fetch('/api/revision-atrasadas')
      .then(async r => {
        if (r.status === 401 || r.status === 403) { setSinAcceso(true); return null }
        if (!r.ok) { throw new Error('Error del servidor') }
        return r.json()
      })
      .then(json => { if (json) setDatos(json) })
      .catch(() => setError('No se pudo cargar la revisión de proformas atrasadas. Intenta de nuevo.'))
      .finally(() => setCargando(false))
  }

  useEffect(() => { cargar() }, [])

  const porcentajeAvance = useMemo(() => {
    if (!datos || datos.resumen.total === 0) return 0
    return Math.round((datos.resumen.resueltas / datos.resumen.total) * 100)
  }, [datos])

  function toggleCliente(nombre: string) {
    setClienteColapsado(prev => ({ ...prev, [nombre]: !prev[nombre] }))
  }

  if (sinAcceso) {
    return (
      <div className="p-4 sm:p-8">
        <div className="bg-bg-surface rounded-xl border border-border p-8 text-center text-text-subtle">
          No tienes acceso a este módulo.
        </div>
      </div>
    )
  }

  return (
    <div className="p-4 sm:p-8">
      <div className="mb-6 flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-text-heading flex items-center gap-2">
            <ListChecks size={22} className="text-text-heading" />
            Revisión de proformas atrasadas
          </h1>
          <p className="text-text-muted text-sm mt-0.5 max-w-2xl">
            Proformas en estado &quot;enviada&quot; o &quot;aprobada&quot; (2024-2026) que Marta y Deisy están revisando contra sus
            propios registros. El avance de esta pantalla se calcula en vivo del estado real de cada proforma —
            nadie lo anota a mano acá. Para resolver una, corrígela desde el flujo normal de la app (facturador,
            anular, etc.).
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {datos && datos.resumen.total > 0 && (
            <button
              onClick={() => descargarExcel(datos)}
              className="flex items-center gap-2 text-sm text-text-muted hover:text-text px-3 py-2.5 rounded-lg border border-border bg-bg-surface min-h-[44px]"
            >
              <Download size={16} />
              Descargar Excel
            </button>
          )}
          <button
            onClick={cargar}
            disabled={cargando}
            className="flex items-center gap-2 text-sm text-text-muted hover:text-text px-3 py-2.5 rounded-lg border border-border bg-bg-surface disabled:opacity-50 min-h-[44px]"
          >
            <RefreshCw size={16} className={cargando ? 'animate-spin' : ''} />
            Actualizar
          </button>
        </div>
      </div>

      {cargando && !datos ? (
        <div className="flex items-center justify-center py-20 text-text-subtle">
          <RefreshCw size={20} className="animate-spin mr-3" />
          Cargando...
        </div>
      ) : error ? (
        <div className="bg-danger-bg text-danger rounded-xl p-6 text-center text-sm">
          {error}
        </div>
      ) : !datos || datos.resumen.total === 0 ? (
        <div className="text-center py-20 text-text-subtle">
          <p>No hay proformas candidatas en el baseline. Si esperabas ver las 91, confirma con Jero si la migración 034 ya se corrió en Supabase.</p>
        </div>
      ) : (
        <>
          {/* ── Resumen ── */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-5">
            <StatCard label="Resueltas" value={`${datos.resumen.resueltas} de ${datos.resumen.total}`} icon={CheckCircle2} iconClassName="bg-success-bg text-success" />
            <StatCard label="Pendientes" value={datos.resumen.pendientes} icon={Clock} iconClassName="bg-warning-bg text-warning" />
            <StatCard label="Facturadas" value={datos.resumen.facturadas} icon={Receipt} iconClassName="bg-info-bg text-info" />
            <StatCard label="Anuladas" value={datos.resumen.anuladas} icon={Ban} iconClassName="bg-danger-bg text-danger" />
          </div>

          {datos.resumen.resueltas_atipicas > 0 && (
            <div className="bg-warning-bg text-warning rounded-lg p-3 text-sm mb-5 flex items-start gap-2">
              <AlertTriangle size={16} className="flex-shrink-0 mt-0.5" />
              <span>{datos.resumen.resueltas_atipicas} proforma(s) salieron de enviada/aprobada hacia un estado que no es facturada ni anulada — revísalas a mano, no entran en el conteo de facturadas/anuladas de arriba.</span>
            </div>
          )}

          {/* ── Barra de progreso ── */}
          <div className="bg-bg-surface rounded-xl border border-border p-5 mb-5">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-medium text-text">Avance general</span>
              <span className="text-sm font-bold text-text-heading">{porcentajeAvance}%</span>
            </div>
            <div className="w-full h-3 bg-bg-subtle rounded-full overflow-hidden">
              <div
                className="h-full bg-success rounded-full transition-all"
                style={{ width: `${porcentajeAvance}%` }}
              />
            </div>
            <p className="text-xs text-text-subtle mt-2">
              {datos.resumen.resueltas} resueltas · {datos.resumen.pendientes} pendientes · detectadas el {fechaCorta(datos.resumen.primera_deteccion)}
            </p>
          </div>

          {/* ── Ritmo y proyección ── */}
          <div className="bg-bg-surface rounded-xl border border-border p-5 mb-6">
            <div className="flex items-center gap-2 mb-3">
              <TrendingUp size={18} className="text-text-heading" />
              <span className="text-sm font-semibold text-text-heading">Ritmo y proyección</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
              <div>
                <p className="text-text-subtle text-xs">Ritmo actual</p>
                <p className="font-bold text-text-heading">{datos.resumen.ritmo_por_dia.toFixed(2)} / día</p>
                <p className="text-text-subtle text-xs">en {datos.resumen.dias_transcurridos} día{datos.resumen.dias_transcurridos !== 1 ? 's' : ''} desde que arrancó</p>
              </div>
              <div>
                <p className="text-text-subtle text-xs">A este paso, terminarían el</p>
                {datos.resumen.proyeccion.fecha_proyectada ? (
                  <>
                    <p className={`font-bold ${datos.resumen.proyeccion.en_riesgo ? 'text-danger' : 'text-success'}`}>
                      {fechaCorta(datos.resumen.proyeccion.fecha_proyectada)}
                    </p>
                    <p className="text-text-subtle text-xs">meta: {fechaCorta(datos.resumen.meta_fecha)}</p>
                  </>
                ) : (
                  <p className="text-text-muted text-sm">{datos.resumen.proyeccion.mensaje}</p>
                )}
              </div>
              <div className="flex items-center gap-2">
                {datos.resumen.proyeccion.en_riesgo === true && (
                  <Badge variant="danger" icon={<AlertTriangle size={12} />}>Fuera de tiempo al ritmo actual</Badge>
                )}
                {datos.resumen.proyeccion.en_riesgo === false && (
                  <Badge variant="success" icon={<CheckCircle size={12} />}>A tiempo al ritmo actual</Badge>
                )}
              </div>
            </div>
            <div className="border-t border-border mt-4 pt-3 flex items-center gap-2 text-sm text-text-muted">
              <CalendarClock size={16} className="flex-shrink-0" />
              {datos.resumen.dias_habiles_restantes > 0 ? (
                <span>
                  Quedan <strong className="text-text">{datos.resumen.dias_habiles_restantes}</strong> días hábiles hasta el {fechaCorta(datos.resumen.meta_fecha)}
                  {' '}con <strong className="text-text">{datos.resumen.pendientes}</strong> pendientes → hay que resolver{' '}
                  <strong className="text-text">{datos.resumen.necesario_por_dia_habil}</strong> por día hábil para llegar a tiempo.
                </span>
              ) : (
                <span>La fecha límite ({fechaCorta(datos.resumen.meta_fecha)}) ya pasó o es hoy.</span>
              )}
            </div>
            <p className="text-xs text-text-subtle mt-2">No descuenta festivos colombianos, solo fines de semana.</p>
          </div>

          {/* ── Tabs ── */}
          <div className="flex gap-2 mb-4 border-b border-border">
            <button
              onClick={() => setTab('pendientes')}
              className={`px-4 py-2.5 text-sm font-medium border-b-2 min-h-[44px] ${tab === 'pendientes' ? 'border-action-primary text-action-primary' : 'border-transparent text-text-muted hover:text-text'}`}
            >
              Pendientes ({datos.resumen.pendientes})
            </button>
            <button
              onClick={() => setTab('resueltas')}
              className={`px-4 py-2.5 text-sm font-medium border-b-2 min-h-[44px] ${tab === 'resueltas' ? 'border-action-primary text-action-primary' : 'border-transparent text-text-muted hover:text-text'}`}
            >
              Resueltas ({datos.resumen.resueltas})
            </button>
          </div>

          {tab === 'pendientes' ? (
            datos.pendientes_por_cliente.length === 0 ? (
              <div className="text-center py-16 text-text-subtle">
                <CheckCircle2 size={32} className="mx-auto mb-2 text-success" />
                <p>Todas las proformas candidatas ya están resueltas.</p>
              </div>
            ) : (
              <div className="space-y-4">
                {datos.pendientes_por_cliente.map(grupo => {
                  const colapsado = !!clienteColapsado[grupo.cliente_nombre]
                  return (
                    <div key={grupo.cliente_nombre} className="bg-bg-surface rounded-xl border border-border overflow-hidden">
                      <button
                        onClick={() => toggleCliente(grupo.cliente_nombre)}
                        className="w-full flex items-center justify-between px-4 py-3.5 bg-bg-subtle min-h-[44px]"
                      >
                        <span className="font-medium text-text text-sm">{grupo.cliente_nombre}</span>
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-text-subtle">{grupo.items.length} pendiente{grupo.items.length !== 1 ? 's' : ''}</span>
                          <ChevronDown size={16} className={`text-text-subtle transition-transform ${colapsado ? '' : 'rotate-180'}`} />
                        </div>
                      </button>
                      {!colapsado && (
                        <div className="divide-y divide-border">
                          {grupo.items.map(item => (
                            <div key={item.proforma_id} className="p-4 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                              <div className="flex-1 min-w-0">
                                <Link href={`/cotizador/${item.proforma_id}`} className="inline-flex items-center font-mono text-action-primary hover:bg-action-primary/10 px-2.5 py-1.5 -mx-2.5 rounded-lg">
                                  {item.numero}
                                </Link>
                                <p className="text-xs text-text-subtle mt-0.5">Fecha de la proforma: {fechaCorta(item.fecha)}</p>
                              </div>
                              <div className="flex items-center gap-2 flex-wrap">
                                <EstadoBadge estado={item.estado_original} />
                                <span className="text-text-subtle text-xs">→</span>
                                <EstadoBadge estado={item.estado_actual} />
                              </div>
                              <div className="text-right sm:w-28 flex-shrink-0">
                                <p className="font-medium text-text whitespace-nowrap">{item.total_cif_usd != null ? formatUSD(item.total_cif_usd) : '—'}</p>
                                <p className="text-xs text-text-subtle whitespace-nowrap">{item.dias_desde_deteccion} día{item.dias_desde_deteccion !== 1 ? 's' : ''} desde que se detectó</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )
          ) : (
            datos.resueltas.length === 0 ? (
              <div className="text-center py-16 text-text-subtle">
                <p>Todavía no se ha resuelto ninguna. Cuando Marta o Deisy facturen o anulen una proforma de la lista, aparecerá acá.</p>
              </div>
            ) : (
              <div className="bg-bg-surface rounded-xl border border-border overflow-hidden">
                <div className="divide-y divide-border">
                  {datos.resueltas.map(item => (
                    <div key={item.proforma_id} className="p-4 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                      <div className="flex-1 min-w-0">
                        <Link href={`/cotizador/${item.proforma_id}`} className="inline-flex items-center font-mono text-action-primary hover:bg-action-primary/10 px-2.5 py-1.5 -mx-2.5 rounded-lg">
                          {item.numero}
                        </Link>
                        <p className="text-xs text-text-subtle mt-0.5 truncate">{item.cliente_nombre ?? '—'} · {fechaCorta(item.fecha)}</p>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <EstadoBadge estado={item.estado_original} />
                        <span className="text-text-subtle text-xs">→</span>
                        <EstadoBadge estado={item.estado_actual} />
                      </div>
                      <div className="text-right sm:w-28 flex-shrink-0">
                        <p className="font-medium text-text whitespace-nowrap">{item.total_cif_usd != null ? formatUSD(item.total_cif_usd) : '—'}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )
          )}
        </>
      )}
    </div>
  )
}
