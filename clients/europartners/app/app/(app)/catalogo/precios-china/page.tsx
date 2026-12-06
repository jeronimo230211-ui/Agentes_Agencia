'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import * as XLSX from 'xlsx'
import {
  DollarSign, Download, Loader2, CheckCircle2, AlertTriangle, Ban, ListChecks,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { formatUSD } from '@/lib/precio'
import Badge, { type BadgeVariant } from '@/components/ui/Badge'
import StatCard from '@/components/ui/StatCard'
import SeccionColapsable from '@/components/ui/SeccionColapsable'
import DataTable, { type DataTableColumn } from '@/components/ui/DataTable'
import FileDropzone, { type FileDropzoneEstado } from '@/components/ui/FileDropzone'
import {
  COLUMNAS_PLANTILLA,
  filasParaAplicar,
  type EstadoFila,
  type FilaArchivo,
  type FilaPreview,
  type MotivoError,
  type MotivoInformativo,
} from '@/lib/preciosChinaImport'

// ── Tipos de respuesta del servidor ─────────────────────────────────────
interface ResumenPreview {
  total: number
  aplicables: number
  advertencias: number
  errores: number
  sin_cambio: number
}
interface RespuestaValidar { resumen: ResumenPreview; preview: FilaPreview[] }
interface ResultadoFinal { aplicados: number; aplicado_en: string }

// ── Helpers de presentación ──────────────────────────────────────────────
const ESTADO_INFO: Record<EstadoFila, { variant: BadgeVariant; label: string; filaClase: string }> = {
  aplicable: { variant: 'success', label: 'Se aplica', filaClase: '' },
  sin_cambio: { variant: 'neutral', label: 'Sin cambio', filaClase: 'bg-bg-subtle/50' },
  warning_cambio_grande: { variant: 'warning', label: 'Cambio grande', filaClase: 'bg-warning-bg/40' },
  error: { variant: 'danger', label: 'Error', filaClase: 'bg-danger-bg/40' },
}
const MOTIVO_ERROR_TEXTO: Record<MotivoError, string> = {
  codigo_no_existe: 'El código no existe en el catálogo',
  precio_no_numerico: 'El precio nuevo no es un número válido',
  precio_no_positivo: 'El precio nuevo debe ser mayor a 0',
  fila_duplicada_ambigua: 'Este código aparece repetido con valores distintos',
}
const MOTIVO_INFORMATIVO_TEXTO: Record<MotivoInformativo, string> = {
  sin_cambio_declarado: 'No se declaró un precio nuevo',
  sin_cambio_real: 'El precio nuevo es igual al actual',
}

function motivoFila(f: FilaPreview): string | null {
  if (f.motivo_error) return MOTIVO_ERROR_TEXTO[f.motivo_error]
  if (f.motivo_informativo) return MOTIVO_INFORMATIVO_TEXTO[f.motivo_informativo]
  if (f.duplicado_consistente) return 'Este código aparece 2 veces en el archivo con el mismo valor — se aplica una sola vez'
  return null
}

function formatDiff(pct: number | null): string {
  if (pct === null) return '—'
  return `${pct > 0 ? '+' : ''}${pct.toFixed(2)}%`
}

function formatFechaHora(iso: string): string {
  return new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))
}

// Pantalla bloqueante de carga a página completa -- usada tanto para
// "Validando contra el catálogo actual..." (Pantalla B) como para
// "Aplicando cambios..." (Pantalla C). Cubre TODO el viewport a propósito
// (no es un overlay semitransparente): mientras se está escribiendo el
// batch de precios no se quiere dar la impresión de que se puede seguir
// interactuando con nada de la pantalla.
function PantallaBloqueante({ texto }: { texto: string }) {
  return (
    <div className="fixed inset-0 bg-bg-surface z-[100] flex flex-col items-center justify-center gap-3 p-4 text-center">
      <Loader2 size={32} className="animate-spin text-action-primary" />
      <p className="text-text font-medium">{texto}</p>
    </div>
  )
}

function FilaCard({ f }: { f: FilaPreview }) {
  const info = ESTADO_INFO[f.estado]
  const motivo = motivoFila(f)
  return (
    <div className={`p-3 rounded-lg border border-border ${info.filaClase}`}>
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <div className="min-w-0">
          <p className="font-mono text-xs text-text-subtle">{f.codigo || '—'}</p>
          <p className="text-sm font-medium text-text truncate">{f.nombre ?? '—'}</p>
        </div>
        <Badge variant={info.variant} className="flex-shrink-0">{info.label}</Badge>
      </div>
      <div className="flex items-center gap-2 text-sm text-text">
        <span>{f.precio_actual != null ? formatUSD(f.precio_actual) : '—'}</span>
        <span className="text-text-subtle">→</span>
        <span className="font-semibold">{f.precio_nuevo != null ? formatUSD(f.precio_nuevo) : '—'}</span>
        {f.diff_pct != null && <span className="text-xs text-text-subtle">({formatDiff(f.diff_pct)})</span>}
      </div>
      {motivo && <p className="text-xs text-text-subtle mt-1">{motivo}</p>}
    </div>
  )
}

function GrupoMobile({ titulo, filas, defaultAbierto }: { titulo: string; filas: FilaPreview[]; defaultAbierto: boolean }) {
  return (
    <SeccionColapsable titulo={`${titulo} (${filas.length})`} defaultAbierto={defaultAbierto}>
      {filas.length === 0 ? (
        <p className="text-sm text-text-subtle">Ninguna.</p>
      ) : (
        <div className="space-y-2">{filas.map(f => <FilaCard key={f.fila} f={f} />)}</div>
      )}
    </SeccionColapsable>
  )
}

// Modal de confirmación extra cuando el lote incluye cambios de 30% o más
// -- mismo patrón visual que FijarPrecioEspecialModal (fixed inset-0
// bg-black/40 + tarjeta bg-bg-surface), checkbox obligatorio antes de
// habilitar el botón de aplicar.
function ModalConfirmarAdvertencias({
  filas, totalAplicar, onCancel, onConfirm,
}: { filas: FilaPreview[]; totalAplicar: number; onCancel: () => void; onConfirm: () => void }) {
  const [marcado, setMarcado] = useState(false)
  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-[110] p-4">
      <div className="bg-bg-surface rounded-2xl shadow-xl w-full max-w-sm p-5">
        <h3 className="font-bold font-display text-text-heading mb-3">
          {filas.length} producto{filas.length !== 1 ? 's' : ''} cambia{filas.length === 1 ? '' : 'n'} 30% o más respecto a su precio actual:
        </h3>
        <ul className="max-h-40 overflow-y-auto text-sm text-text mb-4 space-y-1 border border-border rounded-lg p-2">
          {filas.map(f => (
            <li key={f.fila} className="flex justify-between gap-3">
              <span className="font-mono text-xs">{f.codigo}</span>
              <span className="text-warning font-medium">{formatDiff(f.diff_pct)}</span>
            </li>
          ))}
        </ul>
        <label className="flex items-start gap-2 text-sm text-text mb-4 cursor-pointer">
          <input type="checkbox" checked={marcado} onChange={e => setMarcado(e.target.checked)} className="mt-0.5 accent-action-primary" />
          Entiendo que estos cambios son grandes y quiero aplicarlos de todas formas.
        </label>
        <div className="flex gap-2">
          <button onClick={onCancel} className="flex-1 py-2 rounded-lg border border-border text-sm text-text-muted hover:bg-bg-subtle min-h-[44px]">
            Cancelar
          </button>
          <button
            onClick={onConfirm}
            disabled={!marcado}
            className="flex-1 py-2 rounded-lg bg-action-primary text-on-action-primary text-sm font-semibold disabled:opacity-50 min-h-[44px]"
          >
            Aplicar {totalAplicar} cambios
          </button>
        </div>
      </div>
    </div>
  )
}

export default function PreciosChinaPage() {
  const [paso, setPaso] = useState<'A' | 'B' | 'C'>('A')
  const [sinAcceso, setSinAcceso] = useState(false)
  const [nombreUsuario, setNombreUsuario] = useState<string | null>(null)

  // ── Pantalla A ──
  const [cargandoConteo, setCargandoConteo] = useState(true)
  const [totalActivos, setTotalActivos] = useState<number | null>(null)
  const [errorPantallaA, setErrorPantallaA] = useState<string | null>(null)
  const [descargandoPlantilla, setDescargandoPlantilla] = useState(false)
  const [dropzoneEstado, setDropzoneEstado] = useState<FileDropzoneEstado>('idle')
  const [dropzoneError, setDropzoneError] = useState<string | null>(null)

  // ── Pantalla B ──
  // Filas ya parseadas en el navegador -- se guardan para poder
  // "Reintentar" tras un error de red sin pedir resubir el archivo.
  const [filasParseadas, setFilasParseadas] = useState<FilaArchivo[] | null>(null)
  const [validando, setValidando] = useState(false)
  const [errorValidacion, setErrorValidacion] = useState<string | null>(null)
  const [resultadoValidacion, setResultadoValidacion] = useState<RespuestaValidar | null>(null)
  const [mostrarModalAdvertencias, setMostrarModalAdvertencias] = useState(false)
  const [errorAplicar, setErrorAplicar] = useState<string | null>(null)

  // ── Pantalla C ──
  const [aplicando, setAplicando] = useState(false)
  const [resultadoFinal, setResultadoFinal] = useState<ResultadoFinal | null>(null)

  useEffect(() => {
    verificarAccesoYConteo()
    cargarNombreUsuario()
  }, [])

  async function cargarNombreUsuario() {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) return
    const { data } = await supabase.from('usuarios').select('nombre').eq('id', session.user.id).single()
    if (data) setNombreUsuario(data.nombre)
  }

  async function verificarAccesoYConteo() {
    setCargandoConteo(true)
    try {
      const res = await fetch('/api/catalogo/precios-china/plantilla?solo_conteo=1')
      if (res.status === 401 || res.status === 403) { setSinAcceso(true); return }
      if (!res.ok) { setErrorPantallaA('No se pudo cargar esta pantalla. Intenta de nuevo.'); return }
      const json = await res.json()
      setTotalActivos(json.total ?? 0)
    } catch {
      setErrorPantallaA('No se pudo cargar esta pantalla. Intenta de nuevo.')
    } finally {
      setCargandoConteo(false)
    }
  }

  async function descargarPlantilla() {
    setDescargandoPlantilla(true)
    setErrorPantallaA(null)
    try {
      const res = await fetch('/api/catalogo/precios-china/plantilla')
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        throw new Error(j.error || 'No se pudo generar la plantilla')
      }
      const blob = await res.blob()
      const disposition = res.headers.get('Content-Disposition') || ''
      const nombreArchivo = disposition.match(/filename="(.+)"/)?.[1] || 'precios-china-plantilla.xlsx'
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = nombreArchivo
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (e) {
      setErrorPantallaA(e instanceof Error ? e.message : 'No se pudo generar la plantilla')
    } finally {
      setDescargandoPlantilla(false)
    }
  }

  // Lee y valida la ESTRUCTURA del archivo en el navegador (extensión,
  // corrupto, columnas, hoja vacía) -- las 4 validaciones de la Pantalla A.
  // Solo si pasa las 4 se manda al servidor a validar contra el catálogo
  // real (Pantalla B). Evita un viaje al backend por un archivo obviamente
  // malo, y deja las filas ya parseadas en memoria para poder reintentar.
  async function manejarArchivoSubido(file: File) {
    setDropzoneError(null)
    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      setDropzoneEstado('error')
      setDropzoneError('Ese archivo no es un .xlsx. Sube el mismo que descargaste en el Paso 1.')
      return
    }

    setDropzoneEstado('uploading')

    let filasCrudas: unknown[][]
    try {
      const buffer = await file.arrayBuffer()
      const wb = XLSX.read(buffer, { type: 'array' })
      const hoja = wb.Sheets[wb.SheetNames[0]]
      filasCrudas = XLSX.utils.sheet_to_json(hoja, { header: 1, defval: null }) as unknown[][]
    } catch {
      setDropzoneEstado('error')
      setDropzoneError('No pudimos abrir el archivo. ¿Seguro que no se dañó al guardarlo?')
      return
    }

    const encabezado = (filasCrudas[0] || []).map(h => String(h ?? '').trim().toUpperCase())
    const encabezadoValido = COLUMNAS_PLANTILLA.every((col, i) => col === encabezado[i])
    if (!encabezadoValido) {
      setDropzoneEstado('error')
      setDropzoneError('El archivo no tiene las columnas esperadas (CODIGO, NOMBRE, CATEGORIA, PRECIO_CHINA_ACTUAL, PRECIO_CHINA_NUEVO). Descarga la plantilla de nuevo y no cambies los encabezados.')
      return
    }

    const filasDatos = filasCrudas.slice(1).filter(fila => Array.isArray(fila) && fila.some(v => v !== null && v !== undefined && String(v).trim() !== ''))
    if (filasDatos.length === 0) {
      setDropzoneEstado('error')
      setDropzoneError('El archivo no tiene productos para revisar.')
      return
    }

    const filas: FilaArchivo[] = filasDatos.map(fila => ({
      codigo: fila[0] ?? null,
      nombre: fila[1] ?? null,
      precio_nuevo: fila[4] ?? null,
    }))

    setDropzoneEstado('idle')
    setFilasParseadas(filas)
    setPaso('B')
    validarEnServidor(filas)
  }

  async function validarEnServidor(filas: FilaArchivo[]) {
    setValidando(true)
    setErrorValidacion(null)
    try {
      const res = await fetch('/api/catalogo/precios-china/validar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filas }),
      })
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        throw new Error(j.error || 'No pudimos validar el archivo. Intenta de nuevo.')
      }
      const json = await res.json()
      setResultadoValidacion(json)
    } catch {
      // Copy fija del Paso B (no el mensaje real del servidor): el error de
      // red/servidor no necesita más detalle para quien sube el archivo.
      setErrorValidacion('No pudimos validar el archivo. Intenta de nuevo.')
    } finally {
      setValidando(false)
    }
  }

  function reintentarValidacion() {
    if (filasParseadas) validarEnServidor(filasParseadas)
  }

  function cancelarYVolver() {
    setPaso('A')
    setFilasParseadas(null)
    setResultadoValidacion(null)
    setErrorValidacion(null)
    setErrorAplicar(null)
    setDropzoneEstado('idle')
    setDropzoneError(null)
  }

  function alHacerClicAplicar() {
    if (!resultadoValidacion) return
    if (resultadoValidacion.resumen.advertencias > 0) {
      setMostrarModalAdvertencias(true)
    } else {
      ejecutarAplicar(false)
    }
  }

  async function ejecutarAplicar(incluirAdvertencias: boolean) {
    if (!resultadoValidacion) return
    setMostrarModalAdvertencias(false)
    const cambios = filasParaAplicar(resultadoValidacion.preview, incluirAdvertencias)
    setErrorAplicar(null)
    setAplicando(true)
    setPaso('C')
    try {
      const res = await fetch('/api/catalogo/precios-china/aplicar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cambios }),
      })
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        throw new Error(j.error || 'No se pudo aplicar el lote de cambios')
      }
      const json = await res.json()
      setResultadoFinal(json)
    } catch (e) {
      // La RPC es transaccional (todo o nada, ver migración 036) -- si
      // falló, no se aplicó NADA. Se vuelve a la Pantalla B con el error
      // en vez de una Pantalla C de "error parcial" que no existe en este
      // flujo.
      setErrorAplicar(e instanceof Error ? e.message : 'No se pudo aplicar el lote de cambios')
      setPaso('B')
    } finally {
      setAplicando(false)
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  // Render
  // ═══════════════════════════════════════════════════════════════════

  if (sinAcceso) {
    return (
      <div className="p-4 sm:p-8">
        <div className="bg-bg-surface rounded-xl border border-border p-8 text-center text-text-subtle">
          No tienes acceso a este módulo.
        </div>
      </div>
    )
  }

  // ── Pantalla C (bloqueante mientras aplica) ──
  if (paso === 'C' && (aplicando || !resultadoFinal)) {
    return <PantallaBloqueante texto="Aplicando cambios... No cierres esta ventana." />
  }

  // ── Pantalla C (éxito) ──
  if (paso === 'C' && resultadoFinal) {
    const resumen = resultadoValidacion?.resumen
    const noAplicadas = resumen ? resumen.errores + resumen.sin_cambio : 0
    return (
      <div className="p-4 sm:p-8 max-w-xl mx-auto text-center">
        <div className="bg-bg-surface rounded-xl border border-border p-8">
          <CheckCircle2 size={40} className="text-success mx-auto mb-3" />
          <h1 className="text-xl font-bold text-text-heading mb-1">Precios actualizados</h1>
          <p className="text-text text-sm mb-1">
            Se actualizaron {resultadoFinal.aplicados} precio{resultadoFinal.aplicados !== 1 ? 's' : ''} de costo de China.
          </p>
          <p className="text-text-subtle text-xs mb-4">
            Aplicado por {nombreUsuario ?? '—'} · {formatFechaHora(resultadoFinal.aplicado_en)}
          </p>

          {noAplicadas > 0 && resumen && (
            <SeccionColapsable
              variante="link"
              titulo={`${noAplicadas} fila${noAplicadas !== 1 ? 's' : ''} no se aplicaron (${resumen.errores} con error, ${resumen.sin_cambio} sin cambio)`}
              className="text-left mb-4"
            >
              <p className="text-xs text-text-subtle">
                Las filas con error no se tocaron -- corrígelas en el archivo y vuelve a subirlo si quieres incluirlas.
                Las filas &quot;sin cambio&quot; no tenían un precio nuevo distinto del actual, así que no había nada que escribir.
              </p>
            </SeccionColapsable>
          )}

          <div className="flex items-center justify-center gap-4 flex-wrap mt-2">
            <Link href="/historial" className="text-sm text-action-primary hover:underline min-h-[44px] flex items-center">
              Ver historial de precios
            </Link>
            <Link
              href="/catalogo"
              className="text-sm font-semibold bg-action-primary text-on-action-primary px-4 py-2.5 rounded-lg min-h-[44px] flex items-center"
            >
              Volver al catálogo
            </Link>
          </div>
        </div>
      </div>
    )
  }

  // ── Pantalla B: validando (spinner de pantalla completa) ──
  if (paso === 'B' && validando) {
    return <PantallaBloqueante texto="Validando contra el catálogo actual..." />
  }

  // ── Pantalla B: error de validación (fetch falló) ──
  if (paso === 'B' && errorValidacion) {
    return (
      <div className="p-4 sm:p-8 max-w-md mx-auto text-center">
        <div className="bg-danger-bg text-danger rounded-xl p-6 text-sm mb-4">{errorValidacion}</div>
        <div className="flex gap-3 justify-center">
          <button onClick={cancelarYVolver} className="px-4 py-2.5 rounded-lg border border-border text-sm text-text-muted hover:bg-bg-subtle min-h-[44px]">
            Cancelar
          </button>
          <button onClick={reintentarValidacion} className="px-4 py-2.5 rounded-lg bg-action-primary text-on-action-primary text-sm font-semibold min-h-[44px]">
            Reintentar
          </button>
        </div>
      </div>
    )
  }

  // ── Pantalla B: vacío (defensivo -- en la práctica la Pantalla A ya
  // atrapa un archivo sin filas de datos antes de llegar aquí) ──
  if (paso === 'B' && resultadoValidacion && resultadoValidacion.preview.length === 0) {
    return (
      <div className="p-4 sm:p-8 max-w-md mx-auto text-center">
        <div className="bg-bg-surface rounded-xl border border-border p-8 text-text-subtle text-sm">
          El archivo no tiene productos para revisar.
        </div>
        <button onClick={cancelarYVolver} className="mt-4 px-4 py-2.5 rounded-lg border border-border text-sm text-text-muted hover:bg-bg-subtle min-h-[44px]">
          Volver
        </button>
      </div>
    )
  }

  // ── Pantalla B: preview ──
  if (paso === 'B' && resultadoValidacion) {
    const { resumen, preview } = resultadoValidacion
    const erroresArr = preview.filter(f => f.estado === 'error')
    const advertenciasArr = preview.filter(f => f.estado === 'warning_cambio_grande')
    const aplicablesArr = preview.filter(f => f.estado === 'aplicable')
    const sinCambioArr = preview.filter(f => f.estado === 'sin_cambio')
    const totalAplicar = resumen.aplicables + resumen.advertencias

    const columnas: DataTableColumn<FilaPreview>[] = [
      { key: 'codigo', header: 'Código', render: f => <span className="font-mono text-xs">{f.codigo || '—'}</span> },
      { key: 'nombre', header: 'Nombre', render: f => <span className="block max-w-[220px] truncate">{f.nombre ?? '—'}</span> },
      { key: 'categoria', header: 'Categoría', render: f => f.categoria_nombre ?? '—' },
      { key: 'actual', header: 'Actual', align: 'right', render: f => f.precio_actual != null ? formatUSD(f.precio_actual) : '—' },
      { key: 'nuevo', header: 'Nuevo', align: 'right', render: f => f.precio_nuevo != null ? formatUSD(f.precio_nuevo) : '—' },
      {
        key: 'diff', header: 'Diff %', align: 'right',
        render: f => (
          <span className={f.estado === 'warning_cambio_grande' ? 'text-warning font-semibold' : ''}>
            {formatDiff(f.diff_pct)}
          </span>
        ),
      },
      {
        key: 'estado', header: 'Estado',
        render: f => (
          <div className="flex flex-col gap-0.5">
            <Badge variant={ESTADO_INFO[f.estado].variant}>{ESTADO_INFO[f.estado].label}</Badge>
            {motivoFila(f) && <span className="text-[11px] text-text-subtle">{motivoFila(f)}</span>}
          </div>
        ),
      },
    ]

    return (
      <div className="p-4 sm:p-8 pb-28">
        {mostrarModalAdvertencias && (
          <ModalConfirmarAdvertencias
            filas={advertenciasArr}
            totalAplicar={totalAplicar}
            onCancel={() => setMostrarModalAdvertencias(false)}
            onConfirm={() => ejecutarAplicar(true)}
          />
        )}

        <div className="mb-5">
          <h1 className="text-2xl font-bold text-text-heading flex items-center gap-2">
            <DollarSign size={22} />
            Revisar cambios de precio
          </h1>
          <p className="text-text-muted text-sm mt-0.5">Confirma antes de aplicar -- esto cambia el precio de costo de China en el catálogo.</p>
        </div>

        {errorAplicar && (
          <div className="bg-danger-bg text-danger rounded-lg p-3 text-sm mb-5">{errorAplicar}</div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-5">
          <StatCard label="Total filas" value={resumen.total} icon={ListChecks} iconClassName="bg-info-bg text-info" />
          <StatCard label="Se aplican" value={resumen.aplicables} icon={CheckCircle2} iconClassName="bg-success-bg text-success" />
          <StatCard label="Con advertencia" value={resumen.advertencias} icon={AlertTriangle} iconClassName="bg-warning-bg text-warning" />
          <StatCard label="Con error" value={resumen.errores} icon={Ban} iconClassName="bg-danger-bg text-danger" />
        </div>

        {resumen.errores > 0 && (
          <div className="bg-danger-bg text-danger rounded-lg p-3 text-sm mb-5 flex items-start gap-2">
            <AlertTriangle size={16} className="flex-shrink-0 mt-0.5" />
            <span>
              {resumen.errores} fila{resumen.errores !== 1 ? 's' : ''} con error no se aplicará{resumen.errores !== 1 ? 'n' : ''}.
              Corrígelas en el archivo y vuelve a subirlo si quieres incluirlas.
            </span>
          </div>
        )}

        {/* Desktop */}
        <div className="hidden md:block">
          <DataTable
            columns={columnas}
            rows={preview}
            rowKey={f => String(f.fila)}
            rowClassName={f => ESTADO_INFO[f.estado].filaClase}
          />
        </div>

        {/* Mobile */}
        <div className="md:hidden space-y-3">
          <GrupoMobile titulo="Errores" filas={erroresArr} defaultAbierto />
          <GrupoMobile titulo="Advertencias ≥30%" filas={advertenciasArr} defaultAbierto />
          <GrupoMobile titulo="Se aplicarán" filas={aplicablesArr} defaultAbierto />
          <GrupoMobile titulo="Sin cambio" filas={sinCambioArr} defaultAbierto={false} />
        </div>

        {/* Barra de acción fija (mobile: respeta el safe-area del notch/home-bar) */}
        <div
          className="fixed bottom-0 inset-x-0 bg-bg-surface border-t border-border px-4 py-3 flex gap-3 z-50"
          style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
        >
          <button onClick={cancelarYVolver} className="flex-1 min-h-[44px] rounded-lg border border-border text-text-muted hover:bg-bg-subtle text-sm font-medium">
            Cancelar
          </button>
          <button
            onClick={alHacerClicAplicar}
            disabled={totalAplicar === 0}
            className="flex-1 min-h-[44px] rounded-lg bg-action-primary text-on-action-primary disabled:opacity-50 text-sm font-semibold px-2"
          >
            {totalAplicar === 0
              ? 'No hay ningún cambio válido para aplicar.'
              : resumen.advertencias > 0
                ? `Aplicar ${totalAplicar} cambios (incluye advertencias)`
                : `Aplicar ${totalAplicar} cambio${totalAplicar !== 1 ? 's' : ''}`}
          </button>
        </div>
      </div>
    )
  }

  // ── Pantalla A (punto de entrada) ──
  return (
    <div className="p-4 sm:p-8 max-w-2xl mx-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-text-heading flex items-center gap-2">
          <DollarSign size={22} />
          Actualizar precios de costo (China)
        </h1>
        <p className="text-text-muted text-sm mt-1">
          Sube el nuevo precio de fábrica para los productos que cambiaron. Descarga la plantilla con el catálogo
          activo, llena solo la columna PRECIO_CHINA_NUEVO en las filas que cambiaron y vuelve a subirla.
        </p>
      </div>

      <div className="bg-bg-surface rounded-xl border border-border p-5 mb-5">
        <p className="text-sm font-semibold text-text mb-1">Paso 1 — Descargar plantilla</p>
        <p className="text-xs text-text-subtle mb-3">
          {cargandoConteo
            ? 'Cargando catálogo...'
            : `${totalActivos ?? 0} producto${totalActivos !== 1 ? 's' : ''} activo${totalActivos !== 1 ? 's' : ''}.`}
        </p>
        {errorPantallaA && <p className="text-xs text-danger mb-2">{errorPantallaA}</p>}
        <button
          onClick={descargarPlantilla}
          disabled={cargandoConteo || !totalActivos || descargandoPlantilla}
          className="flex items-center gap-2 text-sm font-medium bg-action-primary text-on-action-primary px-4 py-2.5 rounded-lg disabled:opacity-50 min-h-[44px]"
        >
          {descargandoPlantilla ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
          Descargar plantilla
        </button>
        {!cargandoConteo && !totalActivos && (
          <p className="text-xs text-text-subtle mt-2">No hay productos activos en el catálogo todavía.</p>
        )}
      </div>

      <div className="bg-bg-surface rounded-xl border border-border p-5">
        <p className="text-sm font-semibold text-text mb-1">Paso 2 — Subir el archivo lleno</p>
        <p className="text-xs text-text-subtle mb-3">Solo cambia la columna PRECIO_CHINA_NUEVO. No edites los encabezados.</p>
        <FileDropzone
          accept=".xlsx"
          estado={dropzoneEstado}
          mensajeCargando="Leyendo archivo..."
          mensajeError={dropzoneError}
          onFile={manejarArchivoSubido}
          helpText="Solo archivos .xlsx"
        />
      </div>
    </div>
  )
}
