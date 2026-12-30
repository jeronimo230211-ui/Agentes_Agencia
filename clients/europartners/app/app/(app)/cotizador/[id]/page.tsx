'use client'
import { useState, useEffect, useCallback, Fragment } from 'react'
import { useRouter } from 'next/navigation'
import {
  Plus, Trash2, Send, Eye, Loader2,
  CheckCircle, XCircle, AlertCircle, ArrowLeft,
  Search, X, Package, FileText, Ban,
  TrendingUp, TrendingDown, Minus, History, Users, Tag,
  Wallet, ChevronDown, ChevronUp, UserCog, RotateCcw,
  SplitSquareHorizontal,
} from 'lucide-react'
import Link from 'next/link'
import { useRol } from '@/lib/useRol'
import { formatUSD, formatPct, calcMargen, precioPorTipo } from '@/lib/precio'
import type { Proforma, ProformaLinea, TipoPrecio, TipoPago, PaymentTermsOpcion, ProductoVariante, ProductoComponente } from '@/types/europartners'
import { INCOTERM_SUGERENCIAS, INSURANCE_SUGERENCIAS, INCOTERM_FREIGHT_INSURANCE_DEFAULTS, type Incoterm } from '@/types/europartners'
import NuevoProductoModal, { type ProductoCreado } from '@/components/NuevoProductoModal'
import AgregarPrecioReferenciaModal from '@/components/AgregarPrecioReferenciaModal'
import FijarPrecioEspecialModal from '@/components/FijarPrecioEspecialModal'
import SeleccionarClienteModal, { type ClienteOpcion } from '@/components/SeleccionarClienteModal'
import HistorialPagos from '@/components/HistorialPagos'
import ComparacionFacturacion from '@/components/ComparacionFacturacion'
import Badge from '@/components/ui/Badge'
import ScrollFadeRight from '@/components/ui/ScrollFadeRight'

interface OtroClienteReferencia {
  cliente_nombre: string
  tipo: TipoPrecio
  precio_cliente_usd: number
  fecha_proforma: string | null
  proforma_numero: string | null
}
interface PrecioEspecialResumen {
  id: string
  precio_usd: number
  motivo: string | null
}
interface ComparacionPrecio {
  codigo: string
  tiene_historial: boolean
  ultimo_precio_cliente: number | null
  ultima_fecha: string | null
  ultimo_proforma_numero: string | null
  precio_catalogo_actual: number | null
  diferencia_pct: number | null
  tendencia: 'subio' | 'bajo' | 'igual' | 'sin_datos'
  otros_clientes: OtroClienteReferencia[]
  precio_especial: PrecioEspecialResumen | null
}

function fechaCorta(iso: string) {
  const d = new Date(iso)
  return d.toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' })
}

interface Categoria { id: string; nombre: string; orden: number }

interface ProductoOpcion {
  id: string
  codigo: string
  nombre: string
  descripcion: string
  imagen_url?: string | null
  precio_fob_usd: number
  precio_mayorista?: number
  precio_detallista?: number
  categoria: { nombre: string }
  // /api/productos ya los incluye (variantes:producto_variantes(*),
  // componentes:producto_componentes(*)) -- solo faltaba usarlos aquí.
  variantes?: ProductoVariante[]
  componentes?: ProductoComponente[]
}

function textoProducto(nombre: string, descripcion?: string | null) {
  return descripcion ? `${nombre} — ${descripcion}` : nombre
}

// "SEAT COVER" -> "Seat Cover", "WHITE" -> "White" -- solo para texto
// legible al cliente (descripcion_pdf). codigo_pdf se queda en mayúsculas
// tal cual aparece hoy en el PDF (ej. "HK0426 TANK WHITE").
function capitalizar(s: string) {
  if (!s) return s
  return s.toLowerCase().replace(/\b\w/g, c => c.toUpperCase())
}

// Gate de "dividir en partes" (Bowl/Tank/Seat Cover) -- solo tiene sentido si
// el PRODUCTO tiene al menos una variante de color con componentes cargados
// colgando de ella (migración 031, hoy solo HK0426). Único gate de la
// función: disponible para cualquier cliente de la proforma, nunca depende
// de modo_pricing (ajuste de Jero, nov-2026 -- antes esto era exclusivo de
// Hardware & Lumber).
function productoEsDivisible(p: ProductoOpcion): boolean {
  return !!p.variantes?.some(v => p.componentes?.some(c => c.variante_id === v.id))
}

// Componentes de una variante específica, en el orden en que deben
// agregarse como líneas (orden ya viene de producto_componentes.orden).
function componentesDeVariante(p: ProductoOpcion, varianteId: string): ProductoComponente[] {
  return (p.componentes || [])
    .filter(c => c.variante_id === varianteId)
    .sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0))
}

interface LineaEditable extends Partial<ProformaLinea> {
  _key: string
  _cantidadStr: string
  _precioMayorista?: number
  _precioDetallista?: number
  // Producto dividido en partes (HL) -- identifica qué líneas nacieron
  // juntas del mismo "Agregar N líneas" (ver agregarLineasDivididas). Más
  // robusto que inferir por producto_id+variante_id compartidos: si el
  // usuario divide el mismo HK0426 WHITE dos veces en la misma proforma,
  // esto sigue distinguiendo cada grupo. Nunca se manda al backend --
  // guardar() solo lee los campos de ProformaLinea.
  _grupoId?: string
  // Texto fijo para el encabezado del grupo (ej. "HK0426 — WHITE"), armado
  // una sola vez al crear las líneas -- evita tener que re-derivarlo del
  // codigo_pdf (frágil si alguien lo edita a mano después).
  _grupoLabel?: string
}

const labelTipo = (t: TipoPrecio) => (t === 'mayorista' ? 'Mayorista' : 'Detallista')

// ─── Paso "elige el color" (dividir en partes) ─────────────────────────────
// Mismo estilo de tarjetas apiladas que ModalCambioTipoPrecio (ver abajo) --
// vive DENTRO del selector de producto, como un paso más, no como un modal
// aparte (ajuste de Jero sobre el diseño original de ui-ux-designer: acceso
// directo desde el ícono de la fila, sin pantalla intermedia de "¿completo o
// dividir?").
function PasoDividirProducto({
  producto,
  onVolver,
  onAgregar,
}: {
  producto: ProductoOpcion
  onVolver: () => void
  onAgregar: (variante: ProductoVariante, componentes: ProductoComponente[], cantidad: number) => void
}) {
  const [varianteId, setVarianteId] = useState<string | null>(null)
  const [cantidadStr, setCantidadStr] = useState('1')

  const variantes = producto.variantes || []
  const varianteSeleccionada = variantes.find(v => v.id === varianteId) || null
  const componentesSeleccionados = varianteSeleccionada ? componentesDeVariante(producto, varianteSeleccionada.id) : []
  const cantidad = Math.max(1, parseInt(cantidadStr) || 1)

  return (
    <>
      <div className="overflow-y-auto flex-1 p-4 space-y-2">
        <p className="text-sm text-text-muted mb-1">
          {producto.codigo} — elige el color para dividir en partes:
        </p>
        {variantes.map(v => {
          const partes = componentesDeVariante(producto, v.id)
          const activa = varianteId === v.id
          return (
            <button
              key={v.id}
              type="button"
              onClick={() => setVarianteId(v.id)}
              className={`w-full text-left px-4 py-3 rounded-lg border transition-colors ${
                activa ? 'border-action-primary bg-info-bg' : 'border-border hover:border-action-primary hover:bg-info-bg'
              }`}
            >
              <p className="font-medium text-text text-sm">{v.variante}</p>
              <p className="text-xs text-text-muted mt-0.5">
                {partes.length > 0
                  ? partes.map(c => `${c.componente} ${formatUSD(c.precio_fob_usd || 0)}`).join(' · ')
                  : 'Esta variante aún no tiene las partes cargadas'}
              </p>
            </button>
          )
        })}
      </div>
      <div className="p-4 border-t border-border flex flex-col gap-3 flex-none">
        <div className="flex items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-text-muted">
            Cantidad (se aplica a las {componentesSeleccionados.length || '—'} partes)
            <input
              type="text"
              inputMode="numeric"
              value={cantidadStr}
              onChange={e => setCantidadStr(e.target.value.replace(/\D/g, ''))}
              onBlur={() => setCantidadStr(String(cantidad))}
              className="bg-bg-surface w-16 border border-border rounded-lg px-2 py-1.5 text-sm text-center focus:outline-none focus:ring-1 focus:ring-focus-ring"
            />
          </label>
          <button
            type="button"
            disabled={!varianteSeleccionada || componentesSeleccionados.length === 0}
            onClick={() => varianteSeleccionada && onAgregar(varianteSeleccionada, componentesSeleccionados, cantidad)}
            className="px-4 py-2 rounded-lg text-sm bg-action-primary text-on-action-primary hover:bg-action-primary-hover font-medium disabled:opacity-40 whitespace-nowrap"
          >
            {componentesSeleccionados.length > 0
              ? `Agregar ${componentesSeleccionados.length} línea${componentesSeleccionados.length === 1 ? '' : 's'}`
              : 'Agregar líneas'}
          </button>
        </div>
        <button onClick={onVolver} className="text-sm text-text-muted hover:text-text self-start">
          ← Volver
        </button>
      </div>
    </>
  )
}

// ─── Selector de Producto ─────────────────────────────────────────────────────
function SelectorProductoModal({
  tipoPrecio,
  onSelect,
  onAgregarDividido,
  onClose,
  onNuevoProducto,
}: {
  tipoPrecio: TipoPrecio
  onSelect: (p: ProductoOpcion) => void
  onAgregarDividido: (producto: ProductoOpcion, variante: ProductoVariante, componentes: ProductoComponente[], cantidad: number) => void
  onClose: () => void
  onNuevoProducto: () => void
}) {
  const [categorias, setCategorias] = useState<Categoria[]>([])
  const [categoriaId, setCategoriaId] = useState('')
  const [busqueda, setBusqueda] = useState('')
  const [productos, setProductos] = useState<ProductoOpcion[]>([])
  const [cargando, setCargando] = useState(false)
  // Paso interno "elige el color" -- no es un modal nuevo, es otro paso del
  // mismo selector (ver PasoDividirProducto arriba).
  const [productoDividiendo, setProductoDividiendo] = useState<ProductoOpcion | null>(null)
  // Columna "dividir en partes" -- ya no depende del cliente de la proforma
  // (ajuste de Jero, nov-2026): se muestra para CUALQUIER cliente mientras
  // algún producto de la lista actual tenga la estructura cargada (ver
  // productoEsDivisible). Se recalcula con cada búsqueda/filtro porque la
  // lista de productos visibles cambia.
  const hayDivisibles = productos.some(productoEsDivisible)

  useEffect(() => {
    fetch('/api/categorias').then(r => r.json()).then(({ data }) => setCategorias(data || []))
  }, [])

  useEffect(() => {
    setCargando(true)
    const params = new URLSearchParams({ limit: '50' })
    if (categoriaId) params.set('categoria_id', categoriaId)
    if (busqueda) params.set('q', busqueda)
    fetch(`/api/productos?${params}`)
      .then(r => r.json())
      .then(({ data }) => { setProductos(data || []); setCargando(false) })
  }, [categoriaId, busqueda])

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-bg-surface rounded-2xl shadow-xl w-full max-w-2xl flex flex-col" style={{ maxHeight: '80vh' }}>
        {/* Header */}
        <div className="p-4 border-b border-border flex items-center justify-between flex-none">
          <h3 className="font-bold text-text-heading">
            {productoDividiendo ? `${productoDividiendo.codigo} — Elige el color` : 'Seleccionar Producto'}
          </h3>
          <div className="flex items-center gap-3">
            {!productoDividiendo && (
              <button
                onClick={onNuevoProducto}
                className="flex items-center gap-1 text-sm font-medium text-action-primary hover:underline"
              >
                <Plus size={14} /> Nuevo producto
              </button>
            )}
            <button onClick={onClose} className="p-1 hover:bg-bg-subtle rounded-lg">
              <X size={18} className="text-text-muted" />
            </button>
          </div>
        </div>

        {productoDividiendo ? (
          <PasoDividirProducto
            producto={productoDividiendo}
            onVolver={() => setProductoDividiendo(null)}
            onAgregar={(variante, componentes, cantidad) => {
              onAgregarDividido(productoDividiendo, variante, componentes, cantidad)
              setProductoDividiendo(null)
            }}
          />
        ) : (
          <>
            {/* Filtros */}
            <div className="p-4 border-b border-border flex gap-3 flex-none">
              <select
                value={categoriaId}
                onChange={e => setCategoriaId(e.target.value)}
                className="bg-bg-surface border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-focus-ring w-44"
              >
                <option value="">Todas las categorías</option>
                {categorias.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
              <div className="relative flex-1">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-subtle" />
                <input
                  autoFocus
                  type="text"
                  value={busqueda}
                  onChange={e => setBusqueda(e.target.value)}
                  placeholder="Código o descripción..."
                  className="bg-bg-surface w-full border border-border rounded-lg pl-8 pr-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-focus-ring"
                />
              </div>
            </div>

            {/* Lista */}
            <div className="overflow-y-auto flex-1">
              {cargando ? (
                <div className="p-10 text-center">
                  <Loader2 size={24} className="animate-spin mx-auto text-text-subtle" />
                </div>
              ) : productos.length === 0 ? (
                <div className="p-10 text-center">
                  <Package size={36} className="mx-auto text-text-subtle mb-3" />
                  <p className="text-text-muted text-sm font-medium">Sin productos que coincidan</p>
                  <button
                    onClick={onNuevoProducto}
                    className="mt-4 inline-flex items-center gap-1 text-sm text-action-primary underline"
                  >
                    <Plus size={14} /> Crear un producto nuevo
                  </button>
                </div>
              ) : (
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-bg-subtle">
                    <tr>
                      <th className="p-3 w-12"></th>
                      <th className="text-left p-3 font-medium text-text-muted">Código</th>
                      <th className="text-left p-3 font-medium text-text-muted">Descripción</th>
                      <th className="text-right p-3 font-medium text-text-muted">FOB China</th>
                      <th className="text-right p-3 font-medium text-text-muted">
                        P. Cliente ({labelTipo(tipoPrecio)})
                      </th>
                      {hayDivisibles && <th className="p-3 w-10"></th>}
                    </tr>
                  </thead>
                  <tbody>
                    {productos.map(p => {
                      const precioSugerido = precioPorTipo(p.precio_mayorista, p.precio_detallista, tipoPrecio)
                      const divisible = productoEsDivisible(p)
                      return (
                        <tr
                          key={p.id}
                          onClick={() => onSelect(p)}
                          className="border-b border-border hover:bg-info-bg cursor-pointer transition-colors"
                        >
                          <td className="p-2 pl-3">
                            <div className="w-9 h-9 rounded-md bg-bg-subtle flex items-center justify-center overflow-hidden flex-shrink-0">
                              {p.imagen_url ? (
                                <img src={p.imagen_url} alt="" loading="lazy" className="w-full h-full object-contain" />
                              ) : (
                                <Package size={14} className="text-text-subtle" />
                              )}
                            </div>
                          </td>
                          <td className="p-3 font-mono text-xs text-text-muted">
                            {p.codigo || '—'}
                          </td>
                          <td className="p-3">{textoProducto(p.nombre, p.descripcion)}</td>
                          <td className="p-3 text-right text-text-muted">{formatUSD(p.precio_fob_usd || 0)}</td>
                          <td className="p-3 text-right font-medium text-text-heading">
                            {precioSugerido !== undefined ? formatUSD(precioSugerido) : '—'}
                          </td>
                          {hayDivisibles && (
                            <td className="p-2 text-center">
                              {divisible && (
                                <button
                                  type="button"
                                  title="Dividir en partes"
                                  onClick={e => { e.stopPropagation(); setProductoDividiendo(p) }}
                                  className="p-1.5 rounded-lg text-text-subtle hover:text-action-primary hover:bg-bg-subtle"
                                >
                                  <SplitSquareHorizontal size={15} />
                                </button>
                              )}
                            </td>
                          )}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// ─── Modal cambio de tipo de precio ────────────────────────────────────────────
function ModalCambioTipoPrecio({
  actual,
  nuevo,
  lineas,
  onCancel,
  onConfirmar,
}: {
  actual: TipoPrecio
  nuevo: TipoPrecio
  lineas: LineaEditable[]
  onCancel: () => void
  onConfirmar: (alcance: 'todas' | string[]) => void
}) {
  const [paso, setPaso] = useState<'alcance' | 'seleccion'>('alcance')
  const [seleccionadas, setSeleccionadas] = useState<Set<string>>(new Set())

  const lineasConProducto = lineas.filter(l => l.producto_id)
  const lineasSinProducto = lineas.length - lineasConProducto.length

  function toggle(key: string) {
    setSeleccionadas(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-bg-surface rounded-2xl shadow-xl w-full max-w-lg flex flex-col" style={{ maxHeight: '80vh' }}>
        <div className="p-4 border-b border-border flex-none">
          <h3 className="font-bold text-text-heading">Cambiar tipo de precio</h3>
          <p className="text-sm text-text-muted mt-1">
            Estás a punto de cambiar de <strong>{labelTipo(actual)}</strong> a <strong>{labelTipo(nuevo)}</strong>.
            {paso === 'alcance'
              ? ' ¿Vas a cambiar toda la proforma o deseas cambiar productos específicos?'
              : ' Marca los productos que quieres actualizar al nuevo precio.'}
          </p>
        </div>

        {paso === 'alcance' ? (
          <>
            <div className="p-4 flex flex-col gap-2">
              <button
                onClick={() => onConfirmar('todas')}
                className="w-full text-left px-4 py-3 rounded-lg border border-border hover:border-action-primary hover:bg-info-bg transition-colors"
              >
                <p className="font-medium text-text text-sm">Cambiar toda la proforma</p>
                <p className="text-xs text-text-muted mt-0.5">
                  Recalcula el precio de todas las líneas con producto vinculado
                  {lineasSinProducto > 0 ? ` (${lineasSinProducto} sin producto no se tocan)` : ''}.
                </p>
              </button>
              <button
                onClick={() => setPaso('seleccion')}
                className="w-full text-left px-4 py-3 rounded-lg border border-border hover:border-action-primary hover:bg-info-bg transition-colors"
              >
                <p className="font-medium text-text text-sm">Seleccionar productos específicos</p>
                <p className="text-xs text-text-muted mt-0.5">Elige uno a uno cuáles líneas actualizar.</p>
              </button>
            </div>
            <div className="p-4 border-t border-border flex justify-end flex-none">
              <button onClick={onCancel} className="text-sm text-text-muted hover:text-text">
                Cancelar
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="overflow-y-auto flex-1 p-2">
              {lineasConProducto.length === 0 ? (
                <p className="text-sm text-text-subtle text-center p-6">
                  Ninguna línea tiene un producto del catálogo vinculado.
                </p>
              ) : (
                lineasConProducto.map(l => (
                  <label
                    key={l._key}
                    className="flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-bg-subtle cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={seleccionadas.has(l._key)}
                      onChange={() => toggle(l._key)}
                      className="flex-none"
                    />
                    <span className="font-mono text-xs text-text-muted w-20 flex-none">{l.codigo_pdf || '—'}</span>
                    <span className="text-sm text-text flex-1 truncate">{l.descripcion_pdf}</span>
                    <span className="text-sm font-medium text-text-muted flex-none">
                      {formatUSD(l.precio_cliente_usd || 0)}
                    </span>
                  </label>
                ))
              )}
              {lineasSinProducto > 0 && (
                <p className="text-xs text-text-subtle px-3 pt-2">
                  {lineasSinProducto} línea{lineasSinProducto > 1 ? 's' : ''} sin producto vinculado — edítalas a mano si aplica.
                </p>
              )}
            </div>
            <div className="p-4 border-t border-border flex justify-between flex-none">
              <div className="flex gap-4">
                <button onClick={() => setPaso('alcance')} className="text-sm text-text-muted hover:text-text">
                  Atrás
                </button>
                <button onClick={onCancel} className="text-sm text-text-muted hover:text-text">
                  Cancelar
                </button>
              </div>
              <button
                onClick={() => onConfirmar(Array.from(seleccionadas))}
                disabled={seleccionadas.size === 0}
                className="px-4 py-2 rounded-lg text-sm bg-action-primary text-on-action-primary hover:bg-action-primary-hover font-medium disabled:opacity-40"
              >
                Aplicar a seleccionados ({seleccionadas.size})
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// ─── Modal registrar pago ───────────────────────────────────────────────────
function RegistrarPagoModal({
  proformaId,
  onClose,
  onGuardado,
}: {
  proformaId: string
  onClose: () => void
  onGuardado: () => void
}) {
  const [tipo, setTipo] = useState<TipoPago>('cliente')
  const [monto, setMonto] = useState('')
  const [comision, setComision] = useState('')
  const [referencia, setReferencia] = useState('')
  const [fecha, setFecha] = useState(new Date().toISOString().split('T')[0])
  const [nota, setNota] = useState('')
  const [archivo, setArchivo] = useState<File | null>(null)
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState('')

  async function guardar() {
    if (!monto || Number(monto) <= 0) {
      setError('Ingresa un monto válido')
      return
    }
    setGuardando(true)
    setError('')

    const formData = new FormData()
    formData.append('tipo', tipo)
    formData.append('monto', monto)
    if (comision) formData.append('comision_bancaria', comision)
    if (referencia.trim()) formData.append('referencia', referencia.trim())
    formData.append('fecha', fecha)
    if (nota.trim()) formData.append('nota', nota.trim())
    if (archivo) formData.append('comprobante', archivo)

    const res = await fetch(`/api/proformas/${proformaId}/pagos`, { method: 'POST', body: formData })
    if (res.ok) {
      onGuardado()
    } else {
      const j = await res.json()
      setError(j.error || 'Error al registrar el pago')
    }
    setGuardando(false)
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-bg-surface rounded-2xl shadow-xl w-full max-w-md flex flex-col" style={{ maxHeight: '90vh' }}>
        <div className="p-4 border-b border-border flex items-center justify-between flex-none">
          <h3 className="font-bold text-text-heading">Registrar pago</h3>
          <button onClick={onClose} className="p-1 hover:bg-bg-subtle rounded-lg">
            <X size={18} className="text-text-muted" />
          </button>
        </div>

        <div className="overflow-y-auto flex-1 p-4 space-y-3">
          <div>
            <label className="text-xs font-medium text-text-muted">Tipo de pago</label>
            <div className="flex rounded-lg border border-border overflow-hidden text-sm mt-1">
              {(['cliente', 'china'] as TipoPago[]).map(t => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTipo(t)}
                  className={`flex-1 py-2 transition-colors ${tipo === t ? 'bg-bg-accent text-text-on-accent' : 'bg-bg-surface text-text-muted hover:bg-bg-subtle'}`}
                >
                  {t === 'cliente' ? 'Cobro al cliente' : 'Pago a China'}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-text-muted">Monto (USD)</label>
              <input
                type="number"
                step="0.01"
                value={monto}
                onChange={e => setMonto(e.target.value)}
                placeholder="0.00"
                className="bg-bg-surface w-full mt-1 border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-focus-ring"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted">Comisión bancaria</label>
              <input
                type="number"
                step="0.01"
                value={comision}
                onChange={e => setComision(e.target.value)}
                placeholder="0.00"
                className="bg-bg-surface w-full mt-1 border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-focus-ring"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-medium text-text-muted">Referencia</label>
            <input
              type="text"
              value={referencia}
              onChange={e => setReferencia(e.target.value)}
              placeholder="No. de transferencia, wire, etc."
              className="bg-bg-surface w-full mt-1 border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-focus-ring"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-text-muted">Fecha</label>
            <input
              type="date"
              value={fecha}
              onChange={e => setFecha(e.target.value)}
              className="bg-bg-surface w-full mt-1 border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-focus-ring"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-text-muted">Nota</label>
            <textarea
              value={nota}
              onChange={e => setNota(e.target.value)}
              placeholder="Observaciones (opcional)"
              className="bg-bg-surface w-full mt-1 border border-border rounded-lg px-3 py-2 text-sm h-16 resize-none focus:outline-none focus:ring-1 focus:ring-focus-ring"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-text-muted">Comprobante (opcional)</label>
            <input
              type="file"
              accept="image/*,.pdf"
              onChange={e => setArchivo(e.target.files?.[0] || null)}
              className="w-full mt-1 text-sm text-text-muted"
            />
          </div>

          {error && (
            <div className="bg-danger-bg border border-danger text-danger rounded-lg p-2.5 text-xs">
              {error}
            </div>
          )}
        </div>

        <div className="p-4 border-t border-border flex justify-end gap-3 flex-none">
          <button onClick={onClose} className="text-sm text-text-muted hover:text-text">
            Cancelar
          </button>
          <button
            onClick={guardar}
            disabled={guardando}
            className="px-4 py-2 rounded-lg text-sm bg-action-primary text-on-action-primary hover:bg-action-primary-hover font-medium disabled:opacity-50"
          >
            {guardando ? 'Guardando...' : 'Registrar pago'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ─── Modal "+ agregar" opción de Payment Terms ─────────────────────────────────
// Gestión inline pedida — sin pantalla de administración aparte (migración
// 025_payment_terms.sql). Inserta una fila en payment_terms_opciones y avisa
// al padre para refrescar el <select> sin recargar la página.
function ModalNuevoPaymentTerm({
  onClose,
  onCreado,
}: {
  onClose: () => void
  onCreado: (opcion: PaymentTermsOpcion) => void
}) {
  const [valor, setValor] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState('')

  async function guardar() {
    if (!valor.trim()) return
    setGuardando(true)
    setError('')
    const res = await fetch('/api/payment-terms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ valor: valor.trim() }),
    })
    const j = await res.json()
    if (!res.ok) {
      setError(j.error || 'Error al guardar')
      setGuardando(false)
      return
    }
    onCreado(j.data)
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-bg-surface rounded-2xl shadow-xl w-full max-w-md flex flex-col">
        <div className="p-4 border-b border-border flex items-center justify-between flex-none">
          <h3 className="font-bold text-text-heading">Nueva opción de Payment Terms</h3>
          <button onClick={onClose} className="p-1 hover:bg-bg-subtle rounded-lg">
            <X size={18} className="text-text-muted" />
          </button>
        </div>
        <div className="p-4 space-y-2">
          <label className="text-xs font-medium text-text-muted">Texto de la opción</label>
          <input
            autoFocus
            type="text"
            value={valor}
            onChange={e => setValor(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') guardar() }}
            placeholder="Ej. 50% in advance, 50% before shipment"
            className="bg-bg-surface w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-focus-ring"
          />
          {error && <p className="text-xs text-danger">{error}</p>}
        </div>
        <div className="p-4 border-t border-border flex justify-end gap-3 flex-none">
          <button onClick={onClose} className="text-sm text-text-muted hover:text-text">
            Cancelar
          </button>
          <button
            onClick={guardar}
            disabled={guardando || !valor.trim()}
            className="px-4 py-2 rounded-lg text-sm bg-action-primary text-on-action-primary hover:bg-action-primary-hover font-medium disabled:opacity-50"
          >
            {guardando ? 'Guardando...' : 'Guardar'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ─── Editor Principal ─────────────────────────────────────────────────────────
export default function ProformaEditorPage({ params }: { params: { id: string } }) {
  const router = useRouter()
  const [proforma, setProforma] = useState<Proforma | null>(null)
  const [lineas, setLineas] = useState<LineaEditable[]>([])
  const [tipoPrecio, setTipoPrecio] = useState<TipoPrecio>('mayorista')
  const [cambioTipoPendiente, setCambioTipoPendiente] = useState<TipoPrecio | null>(null)
  const [loading, setLoading] = useState(true)
  const [guardando, setGuardando] = useState(false)
  const [guardadoOk, setGuardadoOk] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState('')
  const [selectorAbierto, setSelectorAbierto] = useState(false)
  const [mostrarNuevoProducto, setMostrarNuevoProducto] = useState(false)
  const [lineaParaSelector, setLineaParaSelector] = useState<string | null>(null)
  const [pagosRefreshKey, setPagosRefreshKey] = useState(0)
  const [mostrarModalPago, setMostrarModalPago] = useState(false)
  const [comparacion, setComparacion] = useState<Record<string, ComparacionPrecio>>({})
  const [agregandoPrecioCodigo, setAgregandoPrecioCodigo] = useState<string | null>(null)
  const [fijandoPrecioCodigo, setFijandoPrecioCodigo] = useState<string | null>(null)
  const [fijandoPrecioProductoId, setFijandoPrecioProductoId] = useState<string | null>(null)
  const [especialesPorProducto, setEspecialesPorProducto] = useState<Map<string, PrecioEspecialResumen>>(new Map())
  const [aprobando, setAprobando] = useState(false)
  const [paymentTermsOpciones, setPaymentTermsOpciones] = useState<PaymentTermsOpcion[]>([])
  const [mostrarNuevoPaymentTerm, setMostrarNuevoPaymentTerm] = useState(false)
  const { puedeEditar: rolPuedeEditar } = useRol()

  // Cambiar el cliente de una proforma ya creada (ver cambiar-cliente/route.ts
  // — solo permitido en borrador/en_revision, antes de que el cliente final
  // haya visto nada). avisoCambioCliente queda fijo (no se auto-oculta como
  // guardadoOk) porque es una advertencia que el usuario debe leer y actuar,
  // no una confirmación pasajera.
  const [modalCambiarClienteAbierto, setModalCambiarClienteAbierto] = useState(false)
  const [cambiandoCliente, setCambiandoCliente] = useState(false)
  const [avisoCambioCliente, setAvisoCambioCliente] = useState<string | null>(null)

  // Anular desde cualquier estado -- mismo criterio rol+estado que en
  // /proformas (ver app/(app)/proformas/page.tsx): 'facturada' se anula
  // desde /facturador (admin-only) y 'anulada' ya no tiene acción posible.
  const [modalAnularAbierto, setModalAnularAbierto] = useState(false)
  // Reactivar ("desanular") una proforma anulada por error, para reutilizar
  // su número -- ver POST /api/proformas/[id]/desanular. Vuelve a 'borrador';
  // de ahí en adelante usa los flujos normales que ya existen.
  const [modalDesanularAbierto, setModalDesanularAbierto] = useState(false)

  // Corrección de datos -- habilita editar líneas de una proforma ya
  // 'enviada' (ej. migradas de Excel con datos incompletos, como la 3-0051),
  // que el flujo normal no deja tocar (ver ESTADOS_EDITABLES en
  // app/api/proformas/[id]/route.ts). Mismos roles que pueden editar en
  // general (operaciones + admin, ver useRol/ROLES_EDICION) -- antes era
  // exclusiva de admin, Jerónimo pidió habilitarla también para Deisy
  // (operaciones) el 2026-11-23. A diferencia de
  // ModalAnularProforma, confirmar este modal NO llama a la API directamente
  // -- solo guarda el motivo y activa el gate de edición (puedeEditar más
  // abajo); el motivo se manda al backend en cada guardado mientras el modo
  // esté activo, que es quien valida rol+estado otra vez y deja el evento en
  // proforma_eventos.
  const [modalCorreccionAbierto, setModalCorreccionAbierto] = useState(false)
  const [modoCorreccionActivo, setModoCorreccionActivo] = useState(false)
  const [motivoCorreccion, setMotivoCorreccion] = useState('')

  // Datos financieros adicionales (Registro Maestro Vivo — ver
  // CAMPOS_FINANCIEROS_ADICIONALES en app/api/proformas/[id]/route.ts).
  // Sección aparte, colapsada por defecto, con su propio guardado: a
  // diferencia del resto de la proforma se puede cargar en cualquier estado
  // (típicamente después de facturada/enviada, cuando llega la factura real
  // del proveedor chino), así que NO usa el mismo botón "Guardar" ni el
  // gate de estado (puedeEditar) del resto del formulario.
  const [mostrarFinancieros, setMostrarFinancieros] = useState(false)
  const [guardandoFinancieros, setGuardandoFinancieros] = useState(false)
  const [financierosGuardadoOk, setFinancierosGuardadoOk] = useState(false)
  const [errorFinancieros, setErrorFinancieros] = useState('')

  const cargar = useCallback(async () => {
    const res = await fetch(`/api/proformas/${params.id}`)
    const { data } = await res.json()
    if (data) {
      setProforma({ ...data, requiere_revision: data.requiere_revision ?? false })
      setTipoPrecio(data.tipo_precio || data.cliente?.tipo || 'mayorista')

      // BUG-H1 -- _grupoId/_grupoLabel (encabezado de grupo, borde, aviso de
      // "Cantidades distintas" y "Deshacer división" de un producto dividido
      // en partes, ver agregarLineasDivididas) solo existen en memoria y
      // nunca se persisten en proforma_lineas, así que se perdían apenas se
      // guardaba una vez (guardar() llama a este cargar()). Se reconstruyen
      // aquí agrupando las líneas CONSECUTIVAS que comparten producto_id +
      // variante_id no nulo -- variante_id solo se llena desde
      // agregarLineasDivididas, nunca desde seleccionarProducto/agregarLinea,
      // así que ninguna línea "normal" cae en un grupo por error. Dos
      // divisiones del mismo producto+variante que queden NO consecutivas en
      // la misma proforma se tratan como grupos distintos -- caso borde
      // aceptado, no hace falta un id estable entre cargas.
      let claveGrupoAnterior: string | null = null
      let grupoIdActual: string | undefined
      const lineasConGrupo = (data.lineas || []).map((l: ProformaLinea) => {
        const claveGrupo = l.producto_id && l.variante_id ? `${l.producto_id}::${l.variante_id}` : null
        if (claveGrupo !== claveGrupoAnterior) {
          grupoIdActual = claveGrupo ? crypto.randomUUID() : undefined
          claveGrupoAnterior = claveGrupo
        }
        return {
          ...l,
          _key: l.id,
          _cantidadStr: String(l.cantidad ?? 1),
          _precioMayorista: l.producto?.precio_mayorista,
          _precioDetallista: l.producto?.precio_detallista,
          _grupoId: claveGrupo ? grupoIdActual : undefined,
          // Mismo formato que agregarLineasDivididas (ej. "HK0426 — white").
          _grupoLabel: claveGrupo ? `${l.producto?.codigo || ''} — ${l.variante?.variante || ''}` : undefined,
        }
      })
      setLineas(lineasConGrupo)
    }
    setLoading(false)
  }, [params.id])

  useEffect(() => { cargar() }, [cargar])

  const cargarPaymentTerms = useCallback(() => {
    fetch('/api/payment-terms')
      .then(r => r.json())
      .then(({ data }) => setPaymentTermsOpciones(data || []))
      .catch(() => setPaymentTermsOpciones([]))
  }, [])

  useEffect(() => { cargarPaymentTerms() }, [cargarPaymentTerms])

  const codigosLineas = lineas.map(l => l.codigo_pdf).filter(Boolean).join(',')

  const cargarComparacion = useCallback(() => {
    const clienteId = proforma?.cliente_id
    if (!clienteId || !codigosLineas) { setComparacion({}); return }
    fetch(`/api/clientes/${clienteId}/comparacion-historica?codigos=${encodeURIComponent(codigosLineas)}`)
      .then(r => r.json())
      .then(({ data }) => {
        const porCodigo: Record<string, ComparacionPrecio> = {}
        for (const c of (data?.comparaciones || []) as ComparacionPrecio[]) porCodigo[c.codigo] = c
        setComparacion(porCodigo)
      })
      .catch(() => setComparacion({}))
  }, [proforma?.cliente_id, codigosLineas])

  useEffect(() => { cargarComparacion() }, [cargarComparacion])

  const cargarEspeciales = useCallback(() => {
    const clienteId = proforma?.cliente_id
    if (!clienteId) { setEspecialesPorProducto(new Map()); return }
    fetch(`/api/clientes/${clienteId}/precios-especiales`)
      .then(r => r.json())
      .then(({ data }) => {
        const mapa = new Map<string, PrecioEspecialResumen>()
        for (const e of (data || []) as { id: string; producto_id: string; precio_usd: number; motivo: string | null }[]) {
          mapa.set(e.producto_id, { id: e.id, precio_usd: e.precio_usd, motivo: e.motivo })
        }
        setEspecialesPorProducto(mapa)
      })
      .catch(() => setEspecialesPorProducto(new Map()))
  }, [proforma?.cliente_id])

  useEffect(() => { cargarEspeciales() }, [cargarEspeciales])


  async function quitarPrecioEspecial(overrideId: string) {
    const clienteId = proforma?.cliente_id
    if (!clienteId) return
    await fetch(`/api/clientes/${clienteId}/precios-especiales/${overrideId}`, { method: 'PATCH' })
    // Vuelve el precio de la(s) línea(s) con ese override al de catálogo
    setLineas(prev => prev.map(l => {
      const especial = l.producto_id ? especialesPorProducto.get(l.producto_id) : undefined
      if (!especial || especial.id !== overrideId) return l
      const precioCatalogo = precioPorTipo(l._precioMayorista, l._precioDetallista, tipoPrecio)
      if (precioCatalogo === undefined) return l
      return {
        ...l,
        precio_cliente_usd: precioCatalogo,
        margen_pct: l.precio_costo_usd ? calcMargen(l.precio_costo_usd, precioCatalogo) : l.margen_pct,
      }
    }))
    cargarComparacion()
    cargarEspeciales()
  }

  function agregarLinea() {
    const key = `new-${Date.now()}`
    setLineas(prev => [...prev, {
      _key: key,
      _cantidadStr: '1',
      descripcion_pdf: '',
      codigo_pdf: '',
      cantidad: 1,
      precio_costo_usd: undefined,
      precio_cliente_usd: undefined,
      margen_pct: undefined,
    }])
  }

  function actualizarLinea(key: string, campo: string, valor: unknown) {
    setLineas(prev => prev.map(l => {
      if (l._key !== key) return l
      const updated = { ...l, [campo]: valor }

      if (campo === 'precio_cliente_usd' && l.precio_costo_usd && typeof valor === 'number' && !isNaN(valor)) {
        updated.margen_pct = calcMargen(l.precio_costo_usd, valor)
      }
      if (campo === 'margen_pct' && l.precio_costo_usd && typeof valor === 'number' && !isNaN(valor)) {
        updated.precio_cliente_usd = Number(l.precio_costo_usd) * (1 + valor)
      }
      // Si se edita el costo y ya hay precio de venta cargado, el margen quedaba desincronizado
      // (bug real en prod: Marta corrigió costos de HK0427/HK0426 y el margen guardado no cambió)
      if (campo === 'precio_costo_usd' && l.precio_cliente_usd && typeof valor === 'number' && !isNaN(valor)) {
        updated.margen_pct = calcMargen(valor, l.precio_cliente_usd)
      }

      return updated
    }))
  }

  function actualizarCantidadStr(key: string, raw: string) {
    setLineas(prev => prev.map(l => {
      if (l._key !== key) return l
      const n = parseInt(raw)
      return {
        ...l,
        _cantidadStr: raw,
        cantidad: isNaN(n) || n < 1 ? l.cantidad : n,
      }
    }))
  }

  function fijarCantidad(key: string) {
    setLineas(prev => prev.map(l => {
      if (l._key !== key) return l
      const n = parseInt(l._cantidadStr)
      const cantidad = isNaN(n) || n < 1 ? 1 : n
      return { ...l, cantidad, _cantidadStr: String(cantidad) }
    }))
  }

  function eliminarLinea(key: string) {
    setLineas(prev => prev.filter(l => l._key !== key))
  }

  function abrirSelector(key: string) {
    setLineaParaSelector(key)
    setSelectorAbierto(true)
  }

  function seleccionarProducto(producto: ProductoOpcion) {
    if (!lineaParaSelector) return
    const precioCosto = producto.precio_fob_usd || 0
    const especial = especialesPorProducto.get(producto.id)
    const precioCliente = especial?.precio_usd ?? precioPorTipo(producto.precio_mayorista, producto.precio_detallista, tipoPrecio)

    setLineas(prev => prev.map(l => {
      if (l._key !== lineaParaSelector) return l
      return {
        ...l,
        producto_id: producto.id,
        codigo_pdf: producto.codigo || '',
        // Solo el nombre corto — antes se pegaba nombre + ficha técnica
        // completa (textoProducto) y la proforma quedaba ilegible (pedido
        // de Jero/diseñadora 2026-10-05: DESCRIPTION corta como
        // "Shower Enclosure E15A-4", la especificación completa queda en
        // el catálogo, no en cada proforma). textoProducto() sigue
        // usándose tal cual en la tabla del selector de arriba, donde sí
        // ayuda ver la descripción completa para elegir el producto correcto.
        descripcion_pdf: producto.nombre,
        precio_costo_usd: precioCosto,
        precio_cliente_usd: precioCliente,
        margen_pct: precioCliente !== undefined ? calcMargen(precioCosto, precioCliente) : undefined,
        _precioMayorista: producto.precio_mayorista,
        _precioDetallista: producto.precio_detallista,
      }
    }))

    setSelectorAbierto(false)
    setLineaParaSelector(null)
  }

  // Dividir un producto en partes (ver gate en productoEsDivisible) --
  // en vez de reemplazar la línea que abrió el selector con UN producto,
  // la reemplaza con la PRIMERA parte y agrega el resto justo después, para
  // que las N líneas queden donde el usuario estaba trabajando (mismo lugar
  // que ocuparía la línea única de seleccionarProducto) y no sueltas al
  // final de la tabla ni con una fila en blanco sobrante.
  function agregarLineasDivididas(
    producto: ProductoOpcion,
    variante: ProductoVariante,
    componentes: ProductoComponente[],
    cantidad: number,
  ) {
    if (!lineaParaSelector || componentes.length === 0) return
    const codigo = producto.codigo || ''
    const grupoId = crypto.randomUUID()
    const grupoLabel = `${codigo} — ${variante.variante}`

    const nuevasLineas: LineaEditable[] = componentes.map(comp => {
      const precioCosto = comp.precio_fob_usd || 0
      return {
        _key: crypto.randomUUID(),
        _cantidadStr: String(cantidad),
        _grupoId: grupoId,
        _grupoLabel: grupoLabel,
        producto_id: producto.id,
        variante_id: variante.id,
        componente_id: comp.id,
        // Tal cual aparece en el PDF al cliente -- ej. "HK0426 TANK WHITE".
        codigo_pdf: `${codigo} ${comp.componente.toUpperCase()} ${variante.variante.toUpperCase()}`.trim(),
        descripcion_pdf: `${codigo} — ${capitalizar(comp.componente)} (${capitalizar(variante.variante)})`,
        cantidad,
        precio_costo_usd: precioCosto,
        // En blanco -- igual que una línea agregada a mano (agregarLinea).
        // No se inventa un precio de venta por parte: lo pone operaciones.
        precio_cliente_usd: undefined,
        margen_pct: undefined,
      }
    })

    setLineas(prev => {
      const idx = prev.findIndex(l => l._key === lineaParaSelector)
      if (idx === -1) return [...prev, ...nuevasLineas]
      return [...prev.slice(0, idx), ...nuevasLineas, ...prev.slice(idx + 1)]
    })

    setSelectorAbierto(false)
    setLineaParaSelector(null)
  }

  // "Deshacer división" del encabezado de grupo -- mismo efecto que borrar
  // las 3 líneas una por una con eliminarLinea.
  function deshacerDivision(grupoId: string) {
    setLineas(prev => prev.filter(l => l._grupoId !== grupoId))
  }

  function productoCreado(producto: ProductoCreado) {
    setMostrarNuevoProducto(false)
    seleccionarProducto({
      id: producto.id,
      codigo: producto.codigo,
      nombre: producto.nombre,
      descripcion: producto.descripcion || '',
      imagen_url: producto.imagen_url,
      precio_fob_usd: producto.precio_fob_usd || 0,
      precio_mayorista: producto.precio_mayorista ?? undefined,
      precio_detallista: producto.precio_detallista ?? undefined,
      categoria: { nombre: producto.categoria?.nombre || '' },
    })
  }

  function solicitarCambioTipoPrecio(nuevo: TipoPrecio) {
    if (!puedeEditar || nuevo === tipoPrecio) return
    if (lineas.length === 0) {
      setTipoPrecio(nuevo)
      return
    }
    setCambioTipoPendiente(nuevo)
  }

  function aplicarCambioTipo(nuevo: TipoPrecio, alcance: 'todas' | string[]) {
    const keys = alcance === 'todas' ? null : new Set(alcance)
    setLineas(prev => prev.map(l => {
      if (!l.producto_id) return l
      if (keys && !keys.has(l._key)) return l
      const precioNuevo = precioPorTipo(l._precioMayorista, l._precioDetallista, nuevo)
      if (precioNuevo === undefined) return l
      return {
        ...l,
        precio_cliente_usd: precioNuevo,
        margen_pct: l.precio_costo_usd ? calcMargen(l.precio_costo_usd, precioNuevo) : l.margen_pct,
      }
    }))
    setTipoPrecio(nuevo)
    setCambioTipoPendiente(null)
  }

  async function guardar() {
    if (!proforma) return
    setGuardando(true)
    setError('')

    const lineasData = lineas.map((l, i) => ({
      id: l.id,
      producto_id: l.producto_id,
      variante_id: l.variante_id,
      componente_id: l.componente_id,
      descripcion_pdf: l.descripcion_pdf || '',
      codigo_pdf: l.codigo_pdf || '',
      cantidad: l.cantidad || 1,
      precio_costo_usd: l.precio_costo_usd,
      precio_cliente_usd: l.precio_cliente_usd,
      margen_pct: l.margen_pct,
      subtotal_costo_usd: (l.precio_costo_usd || 0) * (l.cantidad || 1),
      subtotal_cliente_usd: (l.precio_cliente_usd || 0) * (l.cantidad || 1),
      orden: i,
    }))

    const res = await fetch(`/api/proformas/${proforma.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lineas: lineasData,
        // Control de concurrencia optimista (ver app/api/proformas/[id]/route.ts)
        // — si otra pestaña/sesión guardó después de que esta cargó, el
        // backend rechaza el guardado en vez de pisarlo en silencio.
        actualizado_en_cliente: proforma.updated_at,
        tipo_precio: tipoPrecio,
        notas_internas: proforma.notas_internas,
        requiere_revision: proforma.requiere_revision,
        numero_cliente: proforma.numero_cliente,
        incoterm: proforma.incoterm,
        freight: proforma.freight,
        insurance: proforma.insurance,
        payment_terms: proforma.payment_terms,
        // Flete real del embarque (editable en el campo junto al total) --
        // null significa "sin definir", recalcularTotales() cae al estándar
        // de parametros_precio; un número (incluso 0) se respeta tal cual.
        total_flete_usd: proforma.total_flete_usd ?? null,
        // Solo se manda mientras el modo "Corrección de datos" está
        // activo -- es lo que le dice al backend que acepte el guardado
        // sobre una proforma 'enviada' y deje el evento de auditoría.
        ...(modoCorreccionActivo ? { motivo_correccion: motivoCorreccion } : {}),
      }),
    })

    if (!res.ok) {
      const j = await res.json()
      setError(j.error || 'Error al guardar')
    } else {
      await cargar()
      setGuardadoOk(true)
      setTimeout(() => setGuardadoOk(false), 3000)
    }
    setGuardando(false)
  }

  async function guardarFinancieros() {
    if (!proforma) return
    setGuardandoFinancieros(true)
    setErrorFinancieros('')

    const res = await fetch(`/api/proformas/${proforma.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        total_china_usd: proforma.total_china_usd ?? null,
        acuerdo_pago: proforma.acuerdo_pago ?? null,
        perdida_usd: proforma.perdida_usd ?? null,
        motivo_perdida: proforma.motivo_perdida ?? null,
        nota_credito_usd: proforma.nota_credito_usd ?? null,
        motivo_nota_credito: proforma.motivo_nota_credito ?? null,
      }),
    })

    if (!res.ok) {
      const j = await res.json()
      setErrorFinancieros(j.error || 'Error al guardar')
    } else {
      await cargar()
      setFinancierosGuardadoOk(true)
      setTimeout(() => setFinancierosGuardadoOk(false), 3000)
    }
    setGuardandoFinancieros(false)
  }

  async function enviarRevision() {
    await guardar()
    setEnviando(true)
    const res = await fetch(`/api/proformas/${proforma!.id}/enviar-revision`, { method: 'POST' })
    if (res.ok) {
      router.push('/cotizador')
    } else {
      const j = await res.json()
      setError(j.error || 'Error al enviar')
    }
    setEnviando(false)
  }

  async function aprobarDirecto() {
    await guardar()
    setAprobando(true)
    const res = await fetch(`/api/proformas/${proforma!.id}/aprobar-directo`, { method: 'POST' })
    if (res.ok) {
      await cargar()
    } else {
      const j = await res.json()
      setError(j.error || 'Error al aprobar')
    }
    setAprobando(false)
  }

  async function enviarCliente() {
    setEnviando(true)
    const res = await fetch(`/api/proformas/${proforma!.id}/enviar-cliente`, { method: 'POST' })
    if (res.ok) {
      router.push('/cotizador')
    } else {
      const j = await res.json()
      setError(j.error || 'Error al enviar al cliente')
    }
    setEnviando(false)
  }

  async function cambiarCliente(nuevoCliente: ClienteOpcion) {
    setCambiandoCliente(true)
    setModalCambiarClienteAbierto(false)
    const res = await fetch(`/api/proformas/${proforma!.id}/cambiar-cliente`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cliente_id: nuevoCliente.id }),
    })
    if (res.ok) {
      const json = await res.json()
      // Las líneas ya tienen precio_cliente_usd fijado contra el cliente
      // anterior (manual o vía precio especial) — cambiar el cliente NO
      // los recalcula solo porque no hay forma de saber de forma segura
      // qué precio corresponde al nuevo cliente. Es más seguro avisar y que
      // operaciones revise, que asumir y aplicar el precio equivocado.
      // Si además la proforma volvió a 'en_revision' (venía de 'aprobada'),
      // el aviso lo menciona explícitamente -- ya se advirtió antes de
      // confirmar (SeleccionarClienteModal), pero esto confirma que sí pasó.
      const volvioARevision = json.estado === 'en_revision' && proforma?.estado === 'aprobada'
      const partes = [`Cliente cambiado a ${nuevoCliente.nombre}.`]
      if (volvioARevision) partes.push('La proforma volvió a "en revisión" — Marta debe aprobarla de nuevo.')
      if (lineas.length > 0) partes.push('Revisa los precios de las líneas — pueden no aplicar al nuevo cliente (ej. precios especiales del cliente anterior).')
      if (partes.length > 1) setAvisoCambioCliente(partes.join(' '))
      await cargar()
    } else {
      const j = await res.json()
      setError(j.error || 'Error al cambiar el cliente')
    }
    setCambiandoCliente(false)
  }

  const totalFob = lineas.reduce((sum, l) => sum + ((l.precio_cliente_usd || 0) * (l.cantidad || 1)), 0)
  // Mismo criterio que recalcularTotales() en app/api/proformas/[id]/route.ts:
  // FOB no suma flete; CFR/CIF usan el flete guardado si es un número válido
  // (incluido 0 explícito), si no caen al flete estándar de parametros_precio.
  const esFob = (proforma?.incoterm || '').trim().toUpperCase() === 'FOB'
  const fleteGuardado = proforma?.total_flete_usd
  const totalFlete = esFob
    ? 0
    : (fleteGuardado !== null && fleteGuardado !== undefined && Number.isFinite(Number(fleteGuardado)) && Number(fleteGuardado) >= 0)
      ? Number(fleteGuardado)
      : (proforma?.parametros_precio?.flete_usd || 0)
  const totalGeneral = totalFob + totalFlete
  // Estados "de transición" (previos a una aprobación) habilitan además los
  // botones de enviar a revisión / aprobar directo. 'aprobada' se puede
  // editar (para corregir datos ya aprobados sin reiniciar el flujo), pero
  // no vuelve a mostrar esos botones — ver mismo permiso en el PUT de
  // app/api/proformas/[id]/route.ts.
  const enTransicion = proforma?.estado === 'borrador' || proforma?.estado === 'rechazada' || proforma?.estado === 'cambios_solicitados'
  // Corrección de datos: habilita el mismo gate de edición
  // (puedeEditar) para una proforma 'enviada' solo mientras alguien con
  // permiso de edición (operaciones o admin, mismo rolPuedeEditar de abajo)
  // activó el modo explícitamente con un motivo (modoCorreccionActivo) -- ver
  // ModalCorreccionDatos más abajo y motivo_correccion en guardar().
  const puedeCorregirDatos = proforma?.estado === 'enviada' && rolPuedeEditar
  const puedeEditar = (enTransicion || proforma?.estado === 'aprobada' || modoCorreccionActivo) && rolPuedeEditar
  const puedeEnviarRevision = enTransicion && puedeEditar && lineas.length > 0 && !!proforma?.requiere_revision
  const puedeAprobarDirecto = enTransicion && puedeEditar && lineas.length > 0 && !proforma?.requiere_revision
  const puedeEnviarCliente = proforma?.estado === 'aprobada' && rolPuedeEditar
  // borrador/en_revision/aprobada -- ver ESTADOS_PERMITE_CAMBIO_CLIENTE en
  // cambiar-cliente/route.ts. Desde 'aprobada' el cambio de cliente devuelve
  // la proforma a 'en_revision' (ver aviso antes de confirmar, más abajo).
  const puedeCambiarCliente = (proforma?.estado === 'borrador' || proforma?.estado === 'en_revision' || proforma?.estado === 'aprobada') && rolPuedeEditar
  const puedeAnular = proforma?.estado !== 'facturada' && proforma?.estado !== 'anulada' && rolPuedeEditar

  if (loading) {
    return (
      <div className="p-8 flex items-center justify-center h-full">
        <Loader2 size={32} className="animate-spin text-text-heading" />
      </div>
    )
  }

  if (!proforma) {
    return <div className="p-8 text-danger">Proforma no encontrada</div>
  }

  return (
    <div className="p-6 max-w-6xl">
      {/* Modal Selector */}
      {selectorAbierto && (
        <SelectorProductoModal
          tipoPrecio={tipoPrecio}
          onSelect={seleccionarProducto}
          onAgregarDividido={agregarLineasDivididas}
          onClose={() => setSelectorAbierto(false)}
          onNuevoProducto={() => setMostrarNuevoProducto(true)}
        />
      )}

      {mostrarNuevoProducto && (
        <NuevoProductoModal
          onClose={() => setMostrarNuevoProducto(false)}
          onSaved={productoCreado}
        />
      )}

      {mostrarNuevoPaymentTerm && (
        <ModalNuevoPaymentTerm
          onClose={() => setMostrarNuevoPaymentTerm(false)}
          onCreado={opcion => {
            setPaymentTermsOpciones(prev => [...prev, opcion])
            setProforma(prev => prev ? { ...prev, payment_terms: opcion.valor } : prev)
            setMostrarNuevoPaymentTerm(false)
          }}
        />
      )}

      {/* Modal agregar precio de referencia */}
      {agregandoPrecioCodigo && proforma?.cliente_id && (
        <AgregarPrecioReferenciaModal
          clienteId={proforma.cliente_id}
          codigo={agregandoPrecioCodigo}
          onClose={() => setAgregandoPrecioCodigo(null)}
          onGuardado={() => { setAgregandoPrecioCodigo(null); cargarComparacion() }}
        />
      )}

      {/* Modal fijar precio especial */}
      {fijandoPrecioCodigo && proforma?.cliente_id && (
        <FijarPrecioEspecialModal
          clienteId={proforma.cliente_id}
          codigo={fijandoPrecioCodigo}
          productoId={fijandoPrecioProductoId ?? undefined}
          precioSugerido={lineas.find(l => l.codigo_pdf === fijandoPrecioCodigo)?.precio_cliente_usd}
          onClose={() => { setFijandoPrecioCodigo(null); setFijandoPrecioProductoId(null) }}
          onGuardado={(precioUsd) => {
            const codigo = fijandoPrecioCodigo
            setLineas(prev => prev.map(l => {
              if (l.codigo_pdf !== codigo) return l
              return {
                ...l,
                precio_cliente_usd: precioUsd,
                margen_pct: l.precio_costo_usd ? calcMargen(l.precio_costo_usd, precioUsd) : l.margen_pct,
              }
            }))
            setFijandoPrecioCodigo(null)
            setFijandoPrecioProductoId(null)
            cargarComparacion()
            cargarEspeciales()
          }}
        />
      )}

      {/* Modal anular proforma -- mismo patrón que ModalAnularProforma en
          app/(app)/proformas/page.tsx (motivo obligatorio, POST a
          /api/proformas/[id]/anular, que valida rol+estado otra vez en el
          servidor). Se duplica en vez de importarse porque vive en una ruta
          distinta y no hay un components/ compartido para este modal. */}
      {modalAnularAbierto && proforma && (
        <ModalAnularProforma
          numero={proforma.numero}
          clienteNombre={proforma.cliente?.nombre}
          proformaId={proforma.id}
          onClose={() => setModalAnularAbierto(false)}
          onAnulada={() => { setModalAnularAbierto(false); cargar() }}
        />
      )}

      {/* Modal reactivar proforma anulada -- mismo patrón que ModalAnularProforma
          (motivo obligatorio, POST al servidor que valida rol+estado otra vez). */}
      {modalDesanularAbierto && proforma && (
        <ModalDesanularProforma
          numero={proforma.numero}
          clienteNombre={proforma.cliente?.nombre}
          proformaId={proforma.id}
          onClose={() => setModalDesanularAbierto(false)}
          onReactivada={() => { setModalDesanularAbierto(false); cargar() }}
        />
      )}

      {/* Modal cambiar cliente */}
      {modalCambiarClienteAbierto && (
        <SeleccionarClienteModal
          titulo="Cambiar cliente de esta proforma"
          aviso={proforma?.estado === 'aprobada'
            ? 'Esta proforma está aprobada. Cambiar el cliente la devolverá a "en revisión" y Marta deberá aprobarla de nuevo.'
            : undefined}
          onSeleccionar={cambiarCliente}
          onClose={() => setModalCambiarClienteAbierto(false)}
        />
      )}

      {/* Modal corrección de datos (admin) -- ver estado modoCorreccionActivo
          más arriba; a diferencia de los modales de anular/desanular, este
          no llama a la API al confirmar, solo activa el modo de edición. */}
      {modalCorreccionAbierto && proforma && (
        <ModalCorreccionDatos
          numero={proforma.numero}
          clienteNombre={proforma.cliente?.nombre}
          onClose={() => setModalCorreccionAbierto(false)}
          onConfirmar={(motivo) => {
            setMotivoCorreccion(motivo)
            setModoCorreccionActivo(true)
            setModalCorreccionAbierto(false)
          }}
        />
      )}

      {/* Modal cambio de tipo de precio */}
      {cambioTipoPendiente && (
        <ModalCambioTipoPrecio
          actual={tipoPrecio}
          nuevo={cambioTipoPendiente}
          lineas={lineas}
          onCancel={() => setCambioTipoPendiente(null)}
          onConfirmar={(alcance) => aplicarCambioTipo(cambioTipoPendiente, alcance)}
        />
      )}

      {/* Header */}
      <div className="flex items-start justify-between mb-6">
        <div className="flex items-center gap-3">
          <Link href="/cotizador" className="p-2 hover:bg-bg-subtle rounded-lg">
            <ArrowLeft size={18} className="text-text-muted" />
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-text-heading">
              {proforma.numero || 'Nueva Proforma'}
            </h1>
            <p className="text-sm text-text-muted mt-0.5 flex items-center gap-1.5 flex-wrap">
              {proforma.cliente?.nombre} · {proforma.incoterm} ·{' '}
              <span className={`font-medium ${
                proforma.estado === 'aprobada'    ? 'text-success' :
                proforma.estado === 'rechazada'  ? 'text-danger' :
                proforma.estado === 'en_revision'? 'text-warning' : 'text-text-muted'
              }`}>
                {proforma.estado.replace('_', ' ')}
              </span>
              {puedeCambiarCliente && (
                <button
                  onClick={() => setModalCambiarClienteAbierto(true)}
                  disabled={cambiandoCliente}
                  className="flex items-center gap-1 text-xs font-medium text-action-primary hover:underline disabled:opacity-50"
                >
                  {cambiandoCliente ? <Loader2 size={12} className="animate-spin" /> : <UserCog size={12} />}
                  Cambiar cliente
                </button>
              )}
            </p>
          </div>
        </div>

        <ScrollFadeRight
          wrapperClassName="min-w-0 shrink"
          className="flex gap-2 items-center overflow-x-auto max-w-full"
        >
          {/* Toast guardado */}
          {guardadoOk && (
            <span className="flex items-center gap-1.5 text-success bg-success-bg border border-success rounded-lg px-3 py-1.5 text-sm font-medium">
              <CheckCircle size={14} />
              Guardado
            </span>
          )}

          {proforma && (
            <a
              href={`/api/proformas/${proforma.id}/pdf`}
              target="_blank"
              className="flex items-center gap-2 px-4 py-2 border border-border rounded-lg text-sm text-text hover:bg-bg-subtle"
            >
              <Eye size={16} />
              Ver PDF
            </a>
          )}

          {puedeEditar && (
            <>
              <button
                onClick={guardar}
                disabled={guardando}
                className="px-4 py-2 border border-border rounded-lg text-sm text-text hover:bg-bg-subtle disabled:opacity-50"
              >
                {modoCorreccionActivo
                  ? (guardando ? 'Guardando corrección...' : 'Guardar corrección')
                  : (guardando ? 'Guardando...' : 'Guardar')}
              </button>
              {/* Enviar a Marta / Aprobar son parte del flujo normal
                  (borrador/aprobada) -- no deben aparecer durante la
                  corrección de datos de una proforma ya 'enviada'. */}
              {!modoCorreccionActivo && (
                proforma.requiere_revision ? (
                  <button
                    onClick={enviarRevision}
                    disabled={!puedeEnviarRevision || enviando}
                    className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm bg-action-primary text-on-action-primary hover:bg-action-primary-hover font-medium disabled:opacity-50"
                  >
                    <Send size={16} />
                    {enviando ? 'Enviando...' : 'Enviar a Marta'}
                  </button>
                ) : (
                  <button
                    onClick={aprobarDirecto}
                    disabled={!puedeAprobarDirecto || aprobando}
                    className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm bg-action-primary text-on-action-primary hover:bg-action-primary-hover font-medium disabled:opacity-50"
                  >
                    <CheckCircle size={16} />
                    {aprobando ? 'Aprobando...' : 'Aprobar'}
                  </button>
                )
              )}
            </>
          )}

          {puedeCorregirDatos && !modoCorreccionActivo && (
            <button
              onClick={() => setModalCorreccionAbierto(true)}
              className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium text-danger border border-danger hover:bg-danger-bg"
            >
              <AlertCircle size={16} />
              Corrección de datos
            </button>
          )}

          {puedeEnviarCliente && (
            <button
              onClick={enviarCliente}
              disabled={enviando}
              className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm text-on-action-primary font-medium bg-action-primary hover:bg-action-primary-hover disabled:opacity-50"
            >
              <Send size={16} />
              {enviando ? 'Enviando...' : 'Enviar al Cliente'}
            </button>
          )}

          {/* No se puede anular una proforma real mientras se están
              corrigiendo sus datos (modoCorreccionActivo) -- mismo criterio
              que "Enviar a Marta"/"Aprobar" arriba: unmount real, no solo disabled. */}
          {puedeAnular && !modoCorreccionActivo && (
            <button
              onClick={() => setModalAnularAbierto(true)}
              className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium text-danger border border-danger hover:bg-danger-bg"
            >
              <Ban size={16} />
              Anular
            </button>
          )}

          {proforma.estado === 'anulada' && rolPuedeEditar && (
            <button
              onClick={() => setModalDesanularAbierto(true)}
              className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium text-action-primary border border-action-primary hover:bg-bg-subtle"
            >
              <RotateCcw size={16} />
              Reactivar proforma
            </button>
          )}
        </ScrollFadeRight>
      </div>

      {/* Tipo de precio */}
      <div className="flex items-center gap-2 mb-4">
        <span className="text-xs text-text-subtle font-medium">Tipo de precio:</span>
        <div className="flex rounded-lg border border-border overflow-hidden text-xs font-medium">
          {(['mayorista', 'detallista'] as TipoPrecio[]).map(t => (
            <button
              key={t}
              type="button"
              disabled={!puedeEditar}
              onClick={() => solicitarCambioTipoPrecio(t)}
              className={`px-3 py-1.5 transition-colors ${
                tipoPrecio === t ? 'bg-bg-accent text-text-on-accent' : 'bg-bg-surface text-text-muted hover:bg-bg-subtle'
              } ${!puedeEditar ? 'opacity-60 cursor-not-allowed' : ''}`}
            >
              {labelTipo(t)}
            </button>
          ))}
        </div>
      </div>

      {/* Datos de envío para el PDF */}
      <div className="flex items-center flex-wrap gap-x-6 gap-y-2 mb-4">
        <div className="flex items-center gap-2">
          <span className="text-xs text-text-subtle font-medium">Order No:</span>
          {puedeEditar ? (
            <input
              type="text"
              value={proforma.numero_cliente || ''}
              onChange={e => setProforma(prev => prev ? { ...prev, numero_cliente: e.target.value } : prev)}
              placeholder="Ej. EMAIL 12/08/2026"
              className="bg-bg-surface border border-border rounded-lg px-3 py-1.5 text-sm w-48 focus:outline-none focus:ring-1 focus:ring-focus-ring"
            />
          ) : (
            <span className="text-sm text-text">{proforma.numero_cliente || '—'}</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-text-subtle font-medium">Incoterm:</span>
          {puedeEditar ? (
            <>
              <input
                type="text"
                list="incoterm-opciones"
                value={proforma.incoterm || ''}
                onChange={e => {
                  const valor = e.target.value
                  const defaults = INCOTERM_FREIGHT_INSURANCE_DEFAULTS[valor.trim().toUpperCase() as Incoterm]
                  setProforma(prev => prev ? {
                    ...prev,
                    incoterm: valor,
                    ...(defaults ? { freight: defaults.freight, insurance: defaults.insurance } : {}),
                  } : prev)
                }}
                placeholder="Ej. FOB"
                title="Al elegir FOB/CFR/CIF, Freight e Insurance se autocompletan según la regla de Marta (editable después)"
                className="bg-bg-surface border border-border rounded-lg px-3 py-1.5 text-sm w-24 focus:outline-none focus:ring-1 focus:ring-focus-ring"
              />
              <datalist id="incoterm-opciones">
                {INCOTERM_SUGERENCIAS.map(op => <option key={op} value={op} />)}
              </datalist>
            </>
          ) : (
            <span className="text-sm text-text">{proforma.incoterm || '—'}</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-text-subtle font-medium">Freight:</span>
          {puedeEditar ? (
            <>
              <input
                type="text"
                list="freight-opciones"
                value={proforma.freight ?? ''}
                onChange={e => setProforma(prev => prev ? { ...prev, freight: e.target.value } : prev)}
                placeholder="Ej. COLLECT"
                className="bg-bg-surface border border-border rounded-lg px-3 py-1.5 text-sm w-24 focus:outline-none focus:ring-1 focus:ring-focus-ring"
              />
              <datalist id="freight-opciones">
                {INSURANCE_SUGERENCIAS.map(op => <option key={op} value={op} />)}
              </datalist>
            </>
          ) : (
            <span className="text-sm text-text">{proforma.freight || '—'}</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-text-subtle font-medium">Insurance:</span>
          {puedeEditar ? (
            <>
              <input
                type="text"
                list="insurance-opciones"
                value={proforma.insurance || ''}
                onChange={e => setProforma(prev => prev ? { ...prev, insurance: e.target.value } : prev)}
                placeholder="Ej. COLLECT"
                className="bg-bg-surface border border-border rounded-lg px-3 py-1.5 text-sm w-32 focus:outline-none focus:ring-1 focus:ring-focus-ring"
              />
              <datalist id="insurance-opciones">
                {INSURANCE_SUGERENCIAS.map(op => <option key={op} value={op} />)}
              </datalist>
            </>
          ) : (
            <span className="text-sm text-text">{proforma.insurance || 'COLLECT'}</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-text-subtle font-medium">Payment Terms:</span>
          {puedeEditar ? (
            <>
              <select
                value={proforma.payment_terms || ''}
                onChange={e => setProforma(prev => prev ? { ...prev, payment_terms: e.target.value || null } : prev)}
                className="bg-bg-surface border border-border rounded-lg px-3 py-1.5 text-sm max-w-xs focus:outline-none focus:ring-1 focus:ring-focus-ring"
              >
                <option value="">—</option>
                {paymentTermsOpciones.map(op => (
                  <option key={op.id} value={op.valor}>{op.valor}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setMostrarNuevoPaymentTerm(true)}
                className="text-xs font-medium text-action-primary hover:underline whitespace-nowrap"
              >
                + agregar
              </button>
            </>
          ) : (
            <span className="text-sm text-text">{proforma.payment_terms || '—'}</span>
          )}
        </div>
      </div>

      {/* Alertas de estado */}
      {modoCorreccionActivo && (
        <div className="bg-danger-bg border-2 border-danger rounded-xl p-4 mb-4 flex gap-3 items-start">
          <AlertCircle size={18} className="text-danger flex-shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-medium text-danger text-sm">Modo corrección de datos (admin) activo</p>
            <p className="text-danger text-sm mt-0.5">
              Estás editando una proforma ya enviada al cliente. Motivo: &quot;{motivoCorreccion}&quot;.
              No se envía nada nuevo al cliente ni cambia el estado -- solo guarda las correcciones.
            </p>
          </div>
          <button
            onClick={() => { setModoCorreccionActivo(false); setMotivoCorreccion('') }}
            className="text-danger hover:opacity-70 flex-shrink-0 text-xs font-medium underline whitespace-nowrap"
          >
            Salir del modo
          </button>
        </div>
      )}
      {proforma.estado === 'rechazada' && proforma.motivo_rechazo && (
        <div className="bg-danger-bg border border-danger rounded-xl p-4 mb-4 flex gap-3">
          <XCircle size={18} className="text-danger flex-shrink-0 mt-0.5" />
          <div>
            <p className="font-medium text-danger text-sm">Proforma rechazada</p>
            <p className="text-danger text-sm mt-0.5">{proforma.motivo_rechazo}</p>
          </div>
        </div>
      )}
      {proforma.estado === 'en_revision' && (
        <div className="bg-warning-bg border border-warning rounded-xl p-4 mb-4 flex gap-3">
          <AlertCircle size={18} className="text-warning flex-shrink-0 mt-0.5" />
          <p className="text-warning text-sm">Esta proforma está esperando aprobación de Marta.</p>
        </div>
      )}
      {proforma.estado === 'aprobada' && (
        <div className="bg-success-bg border border-success rounded-xl p-4 mb-4 flex gap-3">
          <CheckCircle size={18} className="text-success flex-shrink-0 mt-0.5" />
          <p className="text-success text-sm">Proforma aprobada. Puedes enviarla al cliente.</p>
        </div>
      )}
      {proforma.estado === 'cambios_solicitados' && proforma.comentario_cliente && (
        <div className="bg-warning-bg border border-warning rounded-xl p-4 mb-4 flex gap-3">
          <AlertCircle size={18} className="text-warning flex-shrink-0 mt-0.5" />
          <div>
            <p className="font-medium text-warning text-sm">El cliente pidió cambios en esta proforma</p>
            <p className="text-warning text-sm mt-0.5">{proforma.comentario_cliente}</p>
            <p className="text-warning text-xs mt-1">Ajusta las líneas y vuelve a enviarla al cliente.</p>
          </div>
        </div>
      )}
      {avisoCambioCliente && (
        <div className="bg-warning-bg border border-warning rounded-xl p-4 mb-4 flex gap-3">
          <AlertCircle size={18} className="text-warning flex-shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="text-warning text-sm">{avisoCambioCliente}</p>
          </div>
          <button onClick={() => setAvisoCambioCliente(null)} className="text-warning hover:opacity-70 flex-shrink-0">
            <X size={16} />
          </button>
        </div>
      )}

      {/* Comprobante de pago subido por el cliente */}
      {proforma.comprobante_url && (
        <div className="bg-bg-surface border border-border rounded-xl p-4 mb-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <p className="font-medium text-text text-sm">Comprobante de pago</p>
                <Badge variant={proforma.estado_pago === 'pagado' ? 'success' : 'info'}>
                  {proforma.estado_pago === 'pagado' ? 'Pagado' : 'Abonado — pendiente de confirmar'}
                </Badge>
              </div>
              <p className="text-text-muted text-sm">
                Monto abonado:{' '}
                <span className="font-semibold text-text">
                  {proforma.monto_abono_recibido != null ? formatUSD(proforma.monto_abono_recibido) : 'No especificado por el cliente'}
                </span>
              </p>
              {proforma.fecha_abono && (
                <p className="text-text-subtle text-xs mt-0.5">Subido el {proforma.fecha_abono}</p>
              )}
            </div>
            <a
              href={proforma.comprobante_url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-shrink-0 flex flex-col items-center gap-1 group"
            >
              {proforma.comprobante_url.toLowerCase().endsWith('.pdf') ? (
                <div className="w-20 h-20 rounded-lg border border-border bg-bg-subtle flex items-center justify-center group-hover:bg-bg-subtle">
                  <FileText size={26} className="text-text-subtle" />
                </div>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={proforma.comprobante_url}
                  alt="Comprobante de pago"
                  className="w-20 h-20 object-cover rounded-lg border border-border group-hover:opacity-80"
                />
              )}
              <span className="text-xs text-info underline">Ver comprobante</span>
            </a>
          </div>
        </div>
      )}

      {/* Pagos (Registro Maestro Vivo) — reemplaza el botón viejo "Confirmar
          pago recibido": estado_pago ahora se recalcula solo desde `pagos`. */}
      {mostrarModalPago && proforma && (
        <RegistrarPagoModal
          proformaId={proforma.id}
          onClose={() => setMostrarModalPago(false)}
          onGuardado={() => { setMostrarModalPago(false); setPagosRefreshKey(k => k + 1); cargar() }}
        />
      )}

      <div className="bg-bg-surface border border-border rounded-xl p-4 mb-4">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Wallet size={16} className="text-text-subtle" />
            <h3 className="font-medium text-text text-sm">Pagos</h3>
            {proforma.estado_pago && (
              <Badge variant={proforma.estado_pago === 'pagado' ? 'success' : proforma.estado_pago === 'parcial' ? 'info' : 'neutral'}>
                {proforma.estado_pago === 'pagado' ? 'Pagado' : proforma.estado_pago === 'parcial' ? 'Parcial' : 'Pendiente'}
              </Badge>
            )}
          </div>
          {rolPuedeEditar && (
            <button
              onClick={() => setMostrarModalPago(true)}
              className="flex items-center gap-1.5 text-sm text-action-primary font-medium hover:bg-info-bg px-3 py-1.5 rounded-lg"
            >
              <Plus size={16} />
              Registrar pago
            </button>
          )}
        </div>

        <HistorialPagos proformaId={proforma.id} refreshKey={pagosRefreshKey} />
      </div>

      {/* Cotizado vs. facturado (migración 033) -- solo tiene sentido si la
          proforma pasó por 'enviada' alguna vez. Solo 'enviada' y
          'facturada' llegan a ese punto (ver marcar-facturada/route.ts, que
          exige estado='enviada' para pasar a 'facturada'), así que basta con
          chequear el estado actual -- no hace falta mirar el historial de
          eventos. El componente mismo gatea además por tiene_snapshot
          (proformas facturadas antes de esta migración, sin snapshot real). */}
      {(proforma.estado === 'enviada' || proforma.estado === 'facturada') && (
        <ComparacionFacturacion proformaId={proforma.id} />
      )}

      {error && (
        <div className="bg-danger-bg border border-danger text-danger rounded-xl p-3 mb-4 text-sm flex items-center gap-2">
          <XCircle size={16} className="flex-none" />
          {error}
        </div>
      )}

      {/* Tabla de líneas */}
      <div className="bg-bg-surface rounded-xl shadow-sm border border-border mb-4">
        <div className="p-4 border-b border-border flex items-center justify-between">
          <div>
            <h2 className="font-bold text-text">Líneas de la proforma</h2>
            {puedeEditar && (
              <p className="text-xs text-text-subtle mt-0.5">
                Haz clic en <Package size={11} className="inline" /> para buscar del catálogo, o escribe directamente
              </p>
            )}
          </div>
          {puedeEditar && (
            <button
              onClick={agregarLinea}
              className="flex items-center gap-1.5 text-sm text-action-primary font-medium hover:bg-info-bg px-3 py-1.5 rounded-lg"
            >
              <Plus size={16} />
              Agregar línea
            </button>
          )}
        </div>

        <ScrollFadeRight wrapperClassName="rounded-b-xl overflow-hidden" className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-bg-subtle border-b border-border">
                <th className="text-left p-3 font-medium text-text-muted w-8">#</th>
                <th className="text-left p-3 font-medium text-text-muted w-28">Código</th>
                <th className="text-left p-3 font-medium text-text-muted">Descripción</th>
                <th className="text-center p-3 font-medium text-text-muted w-20">Qty</th>
                <th className="text-right p-3 font-medium text-text-muted w-28">Costo China</th>
                <th className="text-right p-3 font-medium text-text-muted w-28">P. Cliente</th>
                <th className="text-right p-3 font-medium text-text-muted w-20">Margen</th>
                <th className="text-right p-3 font-medium text-text-muted w-28">Total</th>
                {puedeEditar && <th className="w-10" />}
              </tr>
            </thead>
            <tbody>
              {lineas.length === 0 && (
                <tr>
                  <td colSpan={9} className="text-center p-8 text-text-subtle">
                    {puedeEditar ? 'Agrega productos con el botón de arriba.' : 'Sin líneas.'}
                  </td>
                </tr>
              )}
              {lineas.map((linea, i) => {
                // Encabezado de grupo (producto dividido en partes, ver
                // agregarLineasDivididas) -- se repite SOLO cuando empieza
                // un grupo nuevo, aunque la línea no tenga _grupoId (en cuyo
                // caso esInicioGrupo es false y no se muestra nada).
                const esInicioGrupo = !!linea._grupoId && (i === 0 || lineas[i - 1]._grupoId !== linea._grupoId)
                const miembrosGrupo = esInicioGrupo ? lineas.filter(l => l._grupoId === linea._grupoId) : []
                const cantidadesGrupo = miembrosGrupo.map(m => m.cantidad ?? 1)
                const cantidadesDistintas = new Set(cantidadesGrupo).size > 1

                return (
                <Fragment key={linea._key}>
                  {esInicioGrupo && (
                    <tr className="border-b border-border bg-bg-subtle">
                      {/* La fila de encabezado NO es sticky y scrollea igual
                          que cualquier otra fila -- no romper BUG-003
                          (ScrollFadeRight / overflow-x-auto en móvil). */}
                      <td colSpan={9} className="p-2 px-3">
                        <div className="flex items-center justify-between gap-3 flex-wrap">
                          <span className="flex items-center gap-1.5 text-xs font-medium text-text-muted">
                            <SplitSquareHorizontal size={12} className="text-warning flex-none" />
                            {linea._grupoLabel || 'Producto dividido'} · dividido en {miembrosGrupo.length} partes
                            {cantidadesDistintas && (
                              <span className="text-warning font-semibold">
                                · Cantidades distintas ({cantidadesGrupo.join(' / ')})
                              </span>
                            )}
                          </span>
                          {puedeEditar && (
                            <button
                              type="button"
                              onClick={() => deshacerDivision(linea._grupoId!)}
                              className="text-xs text-danger hover:underline font-medium flex-none"
                            >
                              Deshacer división
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                <tr className={`border-b border-border ${i % 2 === 0 ? '' : 'bg-bg-subtle'} ${linea._grupoId ? 'border-l-4 border-l-warning' : ''}`}>
                  <td className="p-3 text-text-subtle text-xs">{i + 1}</td>

                  {/* Código */}
                  <td className="p-3">
                    {puedeEditar ? (
                      <div className="flex items-center gap-1">
                        <button
                          title="Buscar en catálogo"
                          onClick={() => abrirSelector(linea._key)}
                          className="p-1 rounded hover:bg-info-bg text-text-subtle hover:text-action-primary flex-none"
                        >
                          <Package size={14} />
                        </button>
                        <input
                          type="text"
                          value={linea.codigo_pdf || ''}
                          onChange={e => actualizarLinea(linea._key, 'codigo_pdf', e.target.value)}
                          className="bg-bg-surface w-full border border-border rounded px-2 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-focus-ring"
                          placeholder="TZ-3430"
                        />
                      </div>
                    ) : (
                      <span className="font-mono text-xs text-text-muted">{linea.codigo_pdf}</span>
                    )}
                  </td>

                  {/* Descripción */}
                  <td className="p-3">
                    {puedeEditar ? (
                      <input
                        type="text"
                        value={linea.descripcion_pdf || ''}
                        onChange={e => actualizarLinea(linea._key, 'descripcion_pdf', e.target.value)}
                        className="bg-bg-surface w-full border border-border rounded px-2 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-focus-ring"
                        placeholder="Descripción del producto"
                      />
                    ) : (
                      <span>{linea.descripcion_pdf}</span>
                    )}
                    {linea.codigo_pdf && comparacion[linea.codigo_pdf] && (() => {
                      const comp = comparacion[linea.codigo_pdf!]
                      return (
                        <>
                          {comp.tiene_historial ? (
                            <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 mt-1 text-[11px]">
                              <span className="flex items-center gap-1 text-text-subtle">
                                <History size={10} />
                                Antes {formatUSD(comp.ultimo_precio_cliente!)}
                                {comp.ultima_fecha && ` · ${fechaCorta(comp.ultima_fecha)}`}
                                {comp.ultimo_proforma_numero && ` · #${comp.ultimo_proforma_numero}`}
                              </span>
                              {comp.precio_catalogo_actual != null && comp.diferencia_pct != null && (
                                <span className={`flex items-center gap-0.5 font-semibold ${
                                  comp.tendencia === 'subio' ? 'text-success' : comp.tendencia === 'bajo' ? 'text-danger' : 'text-text-subtle'
                                }`}>
                                  {comp.tendencia === 'subio' && <TrendingUp size={10} />}
                                  {comp.tendencia === 'bajo' && <TrendingDown size={10} />}
                                  {comp.tendencia === 'igual' && <Minus size={10} />}
                                  Hoy {formatUSD(comp.precio_catalogo_actual)} ({comp.diferencia_pct >= 0 ? '+' : ''}{formatPct(comp.diferencia_pct)})
                                </span>
                              )}
                            </div>
                          ) : (
                            <div className="mt-1 space-y-0.5">
                              <div className="flex items-center gap-2 flex-wrap">
                                <p className="text-[11px] text-text-subtle">Sin historial de precio con este cliente</p>
                                <button
                                  type="button"
                                  onClick={() => setAgregandoPrecioCodigo(linea.codigo_pdf!)}
                                  className="text-[11px] text-action-primary hover:underline font-medium"
                                >
                                  + Agregar precio de referencia
                                </button>
                              </div>
                              {comp.otros_clientes.length > 0 && (
                                <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-text-subtle">
                                  <Users size={10} className="flex-shrink-0" />
                                  {comp.otros_clientes.map((oc, i) => (
                                    <span key={i}>
                                      {oc.cliente_nombre}: <strong className="text-text-muted">{formatUSD(oc.precio_cliente_usd)}</strong>
                                      {oc.fecha_proforma && ` (${fechaCorta(oc.fecha_proforma)})`}
                                      {i < comp.otros_clientes.length - 1 && ' ·'}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                          <div className="mt-1">
                            {comp.precio_especial ? (() => {
                              // El precio especial es un dato de referencia del cliente
                              // (producto_precios_especiales) que nunca se sincronizó solo
                              // con precio_cliente_usd de la línea -- son independientes
                              // desde que se creó esta función. "aplicado" implicaba que ya
                              // estaba puesto en la línea, lo cual era falso en cuanto
                              // alguien tocaba el precio de la línea a mano después.
                              const hayDiferencia = comp.precio_especial!.precio_usd !== linea.precio_cliente_usd
                              return (
                                <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                                  <Tag size={10} className="text-warning flex-shrink-0" />
                                  <span className="text-warning font-semibold">
                                    {hayDiferencia ? 'Precio especial configurado' : 'Precio especial aplicado'}: {formatUSD(comp.precio_especial!.precio_usd)}
                                  </span>
                                  {comp.precio_especial!.motivo && (
                                    <span className="text-text-subtle">— {comp.precio_especial!.motivo}</span>
                                  )}
                                  {hayDiferencia && puedeEditar && (
                                    <button
                                      type="button"
                                      onClick={() => actualizarLinea(linea._key, 'precio_cliente_usd', comp.precio_especial!.precio_usd)}
                                      className="text-action-primary hover:underline font-medium"
                                    >
                                      Aplicar a esta línea
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => quitarPrecioEspecial(comp.precio_especial!.id)}
                                    className="text-text-subtle hover:text-danger hover:underline"
                                  >
                                    Quitar
                                  </button>
                                </div>
                              )
                            })() : (
                              <button
                                type="button"
                                onClick={() => { setFijandoPrecioCodigo(linea.codigo_pdf!); setFijandoPrecioProductoId(linea.producto_id ?? null) }}
                                className="text-[11px] text-warning hover:underline font-medium"
                              >
                                + Fijar precio especial para este cliente
                              </button>
                            )}
                          </div>
                        </>
                      )
                    })()}
                  </td>

                  {/* Cantidad */}
                  <td className="p-3">
                    {puedeEditar ? (
                      <input
                        type="text"
                        inputMode="numeric"
                        value={linea._cantidadStr}
                        onChange={e => actualizarCantidadStr(linea._key, e.target.value.replace(/\D/g, ''))}
                        onBlur={() => fijarCantidad(linea._key)}
                        className="bg-bg-surface w-full border border-border rounded px-2 py-1 text-sm text-center focus:outline-none focus:ring-1 focus:ring-focus-ring"
                      />
                    ) : (
                      <span className="text-center block">{linea.cantidad}</span>
                    )}
                  </td>

                  {/* Costo */}
                  <td className="p-3">
                    {puedeEditar ? (
                      <input
                        type="number"
                        value={linea.precio_costo_usd ?? ''}
                        onChange={e => {
                          const raw = e.target.value
                          const parsed = parseFloat(raw)
                          actualizarLinea(linea._key, 'precio_costo_usd', raw === '' || isNaN(parsed) ? undefined : parsed)
                        }}
                        step="0.01"
                        placeholder="0.00"
                        className="bg-bg-surface w-full border border-border rounded px-2 py-1 text-sm text-right focus:outline-none focus:ring-1 focus:ring-focus-ring"
                      />
                    ) : (
                      <span className="text-right block text-text-muted">{formatUSD(linea.precio_costo_usd || 0)}</span>
                    )}
                  </td>

                  {/* Precio cliente */}
                  <td className="p-3">
                    {puedeEditar ? (
                      <input
                        type="number"
                        value={linea.precio_cliente_usd ?? ''}
                        onChange={e => {
                          const raw = e.target.value
                          const parsed = parseFloat(raw)
                          actualizarLinea(linea._key, 'precio_cliente_usd', raw === '' || isNaN(parsed) ? undefined : parsed)
                        }}
                        step="0.01"
                        placeholder="0.00"
                        className="bg-bg-surface w-full border border-border rounded px-2 py-1 text-sm text-right font-medium focus:outline-none focus:ring-1 focus:ring-focus-ring"
                      />
                    ) : (
                      <span className="text-right block font-medium">{formatUSD(linea.precio_cliente_usd || 0)}</span>
                    )}
                  </td>

                  {/* Margen */}
                  <td className="p-3">
                    {puedeEditar ? (
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          value={linea.margen_pct !== undefined ? Math.round((linea.margen_pct) * 100) : ''}
                          onChange={e => actualizarLinea(linea._key, 'margen_pct', (parseFloat(e.target.value) || 0) / 100)}
                          step="1"
                          placeholder="15"
                          className="bg-bg-surface w-12 border border-border rounded px-1 py-1 text-sm text-right focus:outline-none focus:ring-1 focus:ring-focus-ring"
                        />
                        <span className="text-text-subtle text-xs">%</span>
                      </div>
                    ) : (
                      <span className={`text-right block text-xs font-medium ${
                        (linea.margen_pct || 0) < 0.10 ? 'text-danger' : 'text-success'
                      }`}>
                        {formatPct(linea.margen_pct || 0)}
                      </span>
                    )}
                  </td>

                  {/* Total */}
                  <td className="p-3 text-right font-medium text-text-heading">
                    {formatUSD((linea.precio_cliente_usd || 0) * (linea.cantidad || 1))}
                  </td>

                  {puedeEditar && (
                    <td className="p-3">
                      <button
                        onClick={() => eliminarLinea(linea._key)}
                        className="p-1 text-text-subtle hover:text-danger transition-colors"
                      >
                        <Trash2 size={16} />
                      </button>
                    </td>
                  )}
                </tr>
                </Fragment>
                )
              })}
            </tbody>
          </table>
        </ScrollFadeRight>

        {lineas.length > 0 && (
          <div className="p-4 border-t border-border">
            {!esFob && (
              <div className="flex justify-end items-center gap-2 mb-2">
                <label htmlFor="flete-real-usd" className="text-xs text-text-subtle font-medium">Flete real (USD):</label>
                {puedeEditar ? (
                  <input
                    id="flete-real-usd"
                    type="number"
                    step="0.01"
                    min="0"
                    value={proforma.total_flete_usd ?? ''}
                    onChange={e => setProforma(prev => prev ? {
                      ...prev,
                      total_flete_usd: e.target.value === '' ? undefined : parseFloat(e.target.value),
                    } : prev)}
                    placeholder={`estándar ${formatUSD(proforma.parametros_precio?.flete_usd || 0)}`}
                    className="bg-bg-surface w-36 border border-border rounded-lg px-2 py-1 text-sm text-right focus:outline-none focus:ring-1 focus:ring-focus-ring"
                  />
                ) : (
                  <span className="text-sm text-text">{formatUSD(totalFlete)}</span>
                )}
              </div>
            )}
            <div className="flex justify-end">
              <div className="text-right">
                <p className="text-sm text-text-muted">TOTAL {proforma.incoterm || 'FOB'}</p>
                <p className="text-2xl font-bold text-text-heading">{formatUSD(totalGeneral)}</p>
                {totalFlete > 0 && (
                  <p className="text-xs text-text-subtle">(FOB {formatUSD(totalFob)} + flete {formatUSD(totalFlete)})</p>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Notas internas + requiere revisión */}
      {puedeEditar && (
        <div className="bg-bg-surface rounded-xl shadow-sm border border-border p-4">
          <h3 className="font-medium text-text mb-2 text-sm">Notas internas (no aparecen en el PDF)</h3>
          <textarea
            value={proforma.notas_internas || ''}
            onChange={e => setProforma(prev => prev ? { ...prev, notas_internas: e.target.value } : prev)}
            placeholder="Comentarios para Marta..."
            className="bg-bg-surface w-full border border-border rounded-lg px-3 py-2 text-sm h-20 resize-none focus:outline-none focus:ring-1 focus:ring-focus-ring"
          />
          <label className="flex items-center gap-2 mt-3 text-sm text-text-muted cursor-pointer">
            <input
              type="checkbox"
              checked={!!proforma.requiere_revision}
              onChange={e => setProforma(prev => prev ? { ...prev, requiere_revision: e.target.checked } : prev)}
            />
            Requiere revisión de Marta antes de aprobar y enviar al cliente
          </label>
        </div>
      )}

      {/* Datos financieros adicionales (Registro Maestro Vivo) — colapsada por
          defecto para no saturar la pantalla principal: son 4 campos de uso
          puntual (total_china_usd es el que más se carga, cada vez que llega
          la factura de China; los otros 3 son casos excepcionales). */}
      <div className="bg-bg-surface rounded-xl shadow-sm border border-border mt-4">
        <button
          type="button"
          onClick={() => setMostrarFinancieros(v => !v)}
          className="w-full flex items-center justify-between px-4 py-3 hover:bg-bg-subtle transition-colors rounded-xl"
        >
          <div className="flex items-center gap-2">
            <Wallet size={16} className="text-text-subtle" />
            <h3 className="font-medium text-text text-sm">Datos financieros adicionales</h3>
            {proforma.total_china_usd != null && (
              <span className="text-xs text-text-subtle">
                · Total China {formatUSD(proforma.total_china_usd)}
              </span>
            )}
          </div>
          {mostrarFinancieros ? (
            <ChevronUp size={16} className="text-text-subtle" />
          ) : (
            <ChevronDown size={16} className="text-text-subtle" />
          )}
        </button>

        {mostrarFinancieros && (
          <div className="border-t border-border p-4 space-y-4">
            <div>
              <label className="text-xs font-medium text-text-muted">Total China (USD)</label>
              <p className="text-[11px] text-text-subtle mt-0.5 mb-1">
                Total facturado por el proveedor chino para este embarque. Sin este dato la
                deuda con China (módulo Finanzas) siempre queda en &quot;—&quot;.
              </p>
              {rolPuedeEditar ? (
                <input
                  type="number"
                  step="0.01"
                  value={proforma.total_china_usd ?? ''}
                  onChange={e => {
                    const raw = e.target.value
                    const parsed = parseFloat(raw)
                    setProforma(prev => prev ? { ...prev, total_china_usd: raw === '' || isNaN(parsed) ? null : parsed } : prev)
                  }}
                  placeholder="0.00"
                  className="bg-bg-surface w-full max-w-xs border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-focus-ring"
                />
              ) : (
                <p className="text-sm text-text">
                  {proforma.total_china_usd != null ? formatUSD(proforma.total_china_usd) : '—'}
                </p>
              )}
            </div>

            <div>
              <label className="text-xs font-medium text-text-muted">Acuerdo de pago</label>
              {rolPuedeEditar ? (
                <textarea
                  value={proforma.acuerdo_pago || ''}
                  onChange={e => setProforma(prev => prev ? { ...prev, acuerdo_pago: e.target.value } : prev)}
                  placeholder="Ej. 50% anticipo, 50% contra BL..."
                  className="bg-bg-surface w-full mt-1 border border-border rounded-lg px-3 py-2 text-sm h-16 resize-none focus:outline-none focus:ring-1 focus:ring-focus-ring"
                />
              ) : (
                <p className="text-sm text-text mt-1">{proforma.acuerdo_pago || '—'}</p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-medium text-text-muted">Pérdida (USD)</label>
                {rolPuedeEditar ? (
                  <input
                    type="number"
                    step="0.01"
                    value={proforma.perdida_usd ?? ''}
                    onChange={e => {
                      const raw = e.target.value
                      const parsed = parseFloat(raw)
                      setProforma(prev => prev ? { ...prev, perdida_usd: raw === '' || isNaN(parsed) ? null : parsed } : prev)
                    }}
                    placeholder="0.00"
                    className="bg-bg-surface w-full mt-1 border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-focus-ring"
                  />
                ) : (
                  <p className="text-sm text-text mt-1">
                    {proforma.perdida_usd != null ? formatUSD(proforma.perdida_usd) : '—'}
                  </p>
                )}
              </div>
              <div>
                <label className="text-xs font-medium text-text-muted">Motivo de la pérdida</label>
                {rolPuedeEditar ? (
                  <input
                    type="text"
                    value={proforma.motivo_perdida || ''}
                    onChange={e => setProforma(prev => prev ? { ...prev, motivo_perdida: e.target.value } : prev)}
                    placeholder="Ej. producto dañado en tránsito"
                    className="bg-bg-surface w-full mt-1 border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-focus-ring"
                  />
                ) : (
                  <p className="text-sm text-text mt-1">{proforma.motivo_perdida || '—'}</p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-medium text-text-muted">Nota crédito (USD)</label>
                {rolPuedeEditar ? (
                  <input
                    type="number"
                    step="0.01"
                    value={proforma.nota_credito_usd ?? ''}
                    onChange={e => {
                      const raw = e.target.value
                      const parsed = parseFloat(raw)
                      setProforma(prev => prev ? { ...prev, nota_credito_usd: raw === '' || isNaN(parsed) ? null : parsed } : prev)
                    }}
                    placeholder="0.00"
                    className="bg-bg-surface w-full mt-1 border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-focus-ring"
                  />
                ) : (
                  <p className="text-sm text-text mt-1">
                    {proforma.nota_credito_usd != null ? formatUSD(proforma.nota_credito_usd) : '—'}
                  </p>
                )}
              </div>
              <div>
                <label className="text-xs font-medium text-text-muted">Motivo nota crédito</label>
                {rolPuedeEditar ? (
                  <input
                    type="text"
                    value={proforma.motivo_nota_credito || ''}
                    onChange={e => setProforma(prev => prev ? { ...prev, motivo_nota_credito: e.target.value } : prev)}
                    placeholder="Ej. descuento comercial acordado"
                    className="bg-bg-surface w-full mt-1 border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-focus-ring"
                  />
                ) : (
                  <p className="text-sm text-text mt-1">{proforma.motivo_nota_credito || '—'}</p>
                )}
              </div>
            </div>

            {rolPuedeEditar && (
              <div className="flex items-center gap-3 pt-2 border-t border-border">
                <button
                  onClick={guardarFinancieros}
                  disabled={guardandoFinancieros}
                  className="px-4 py-2 rounded-lg text-sm bg-action-primary text-on-action-primary hover:bg-action-primary-hover font-medium disabled:opacity-50"
                >
                  {guardandoFinancieros ? 'Guardando...' : 'Guardar datos financieros'}
                </button>
                {financierosGuardadoOk && (
                  <span className="flex items-center gap-1.5 text-success bg-success-bg border border-success rounded-lg px-3 py-1.5 text-sm font-medium">
                    <CheckCircle size={14} />
                    Guardado
                  </span>
                )}
                {errorFinancieros && (
                  <span className="text-danger text-sm">{errorFinancieros}</span>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

// Mismo patrón que ModalAnularProforma de app/(app)/proformas/page.tsx
// (motivo obligatorio, POST a /api/proformas/[id]/anular) -- se duplica en
// vez de extraerse a components/ porque hoy es el único otro lugar que la
// necesita; si aparece un tercer lugar vale la pena moverla.
function ModalAnularProforma({
  numero, clienteNombre, proformaId, onClose, onAnulada,
}: {
  numero: string
  clienteNombre?: string
  proformaId: string
  onClose: () => void
  onAnulada: () => void
}) {
  const [motivo, setMotivo] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState('')

  async function confirmar() {
    if (!motivo.trim()) { setError('El motivo es obligatorio'); return }
    setEnviando(true)
    setError('')
    const res = await fetch(`/api/proformas/${proformaId}/anular`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ motivo }),
    })
    const json = await res.json()
    setEnviando(false)
    if (!res.ok) { setError(json.error || 'Error al anular'); return }
    onAnulada()
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-bg-surface rounded-2xl shadow-xl w-full max-w-md">
        <div className="flex items-center justify-between p-5 border-b border-border">
          <div>
            <h2 className="text-lg font-bold text-text">Anular proforma</h2>
            <p className="text-xs text-text-subtle">{numero} · {clienteNombre}</p>
          </div>
          <button onClick={onClose} className="text-text-subtle hover:text-text-muted"><X size={20} /></button>
        </div>
        <div className="p-5 space-y-3">
          <p className="text-sm text-text-muted">
            Una proforma anulada no se puede editar ni avanzar en el flujo normal —
            si fue un error o ya no aplica, se puede reactivar después desde esta misma pantalla.
            Explica el motivo para dejarlo registrado.
          </p>
          <textarea
            autoFocus
            value={motivo}
            onChange={e => setMotivo(e.target.value)}
            placeholder="Ej.: cliente canceló el pedido, error en los datos..."
            className="bg-bg-surface w-full border border-border rounded-lg p-3 text-sm h-24 resize-none focus:outline-none focus:ring-2 focus:ring-danger"
          />
          {error && <p className="text-xs text-danger">{error}</p>}
        </div>
        <div className="flex gap-3 p-5 pt-0">
          <button
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl font-semibold text-sm border border-border text-text-muted hover:bg-bg-subtle"
          >
            Cancelar
          </button>
          <button
            onClick={confirmar}
            disabled={enviando}
            className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl font-bold text-sm text-on-danger bg-danger hover:opacity-90 disabled:opacity-50"
          >
            {enviando && <Loader2 size={14} className="animate-spin" />}
            Anular proforma
          </button>
        </div>
      </div>
    </div>
  )
}

// Reactiva una proforma anulada (vuelve a 'borrador') para reutilizar su
// número -- mismo patrón que ModalAnularProforma (motivo obligatorio, POST
// al servidor que valida rol+estado otra vez). Vive en este mismo archivo
// por el mismo criterio que ya se usa acá: solo un lugar la necesita, no
// amerita un components/ compartido.
function ModalDesanularProforma({
  numero, clienteNombre, proformaId, onClose, onReactivada,
}: {
  numero: string
  clienteNombre?: string
  proformaId: string
  onClose: () => void
  onReactivada: () => void
}) {
  const [comentario, setComentario] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState('')

  async function confirmar() {
    if (!comentario.trim()) { setError('El motivo es obligatorio'); return }
    setEnviando(true)
    setError('')
    const res = await fetch(`/api/proformas/${proformaId}/desanular`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ comentario }),
    })
    const json = await res.json()
    setEnviando(false)
    if (!res.ok) { setError(json.error || 'Error al reactivar'); return }
    onReactivada()
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-bg-surface rounded-2xl shadow-xl w-full max-w-md">
        <div className="flex items-center justify-between p-5 border-b border-border">
          <div>
            <h2 className="text-lg font-bold text-text">Reactivar proforma</h2>
            <p className="text-xs text-text-subtle">{numero} · {clienteNombre}</p>
          </div>
          <button onClick={onClose} className="text-text-subtle hover:text-text-muted"><X size={20} /></button>
        </div>
        <div className="p-5 space-y-3">
          <p className="text-sm text-text-muted">
            La proforma vuelve a &quot;borrador&quot; y se puede editar normalmente (cambiar cliente,
            líneas, etc.). Explica el motivo de la reactivación para dejarlo registrado.
          </p>
          <textarea
            autoFocus
            value={comentario}
            onChange={e => setComentario(e.target.value)}
            placeholder="Ej.: se anuló por error, se reutiliza para otro pedido..."
            className="bg-bg-surface w-full border border-border rounded-lg p-3 text-sm h-24 resize-none focus:outline-none focus:ring-2 focus:ring-focus-ring"
          />
          {error && <p className="text-xs text-danger">{error}</p>}
        </div>
        <div className="flex gap-3 p-5 pt-0">
          <button
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl font-semibold text-sm border border-border text-text-muted hover:bg-bg-subtle"
          >
            Cancelar
          </button>
          <button
            onClick={confirmar}
            disabled={enviando}
            className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl font-bold text-sm text-on-action-primary bg-action-primary hover:bg-action-primary-hover disabled:opacity-50"
          >
            {enviando && <Loader2 size={14} className="animate-spin" />}
            Reactivar proforma
          </button>
        </div>
      </div>
    </div>
  )
}

// Activa el modo de edición especial para proformas 'enviada' (ver
// puedeCorregirDatos / modoCorreccionActivo en ProformaEditorPage). A
// diferencia de ModalAnularProforma/ModalDesanularProforma, este modal NO
// llama a la API al confirmar -- solo recoge el motivo obligatorio y se lo
// devuelve al padre, que activa el mismo gate de edición (puedeEditar) que
// ya existe para 'borrador'/'aprobada'. El motivo real se manda al backend
// recién en el siguiente guardado (ver motivo_correccion en guardar()),
// que es quien valida rol+estado otra vez y deja el evento de auditoría.
function ModalCorreccionDatos({
  numero, clienteNombre, onClose, onConfirmar,
}: {
  numero: string
  clienteNombre?: string
  onClose: () => void
  onConfirmar: (motivo: string) => void
}) {
  const [motivo, setMotivo] = useState('')
  const [error, setError] = useState('')

  function confirmar() {
    if (!motivo.trim()) { setError('El motivo es obligatorio'); return }
    onConfirmar(motivo.trim())
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-bg-surface rounded-2xl shadow-xl w-full max-w-md">
        <div className="flex items-center justify-between p-5 border-b border-border">
          <div>
            <h2 className="text-lg font-bold text-text">Corrección de datos</h2>
            <p className="text-xs text-text-subtle">{numero} · {clienteNombre}</p>
          </div>
          <button onClick={onClose} className="text-text-subtle hover:text-text-muted"><X size={20} /></button>
        </div>
        <div className="p-5 space-y-3">
          <p className="text-sm text-text-muted">
            Esta proforma ya fue enviada al cliente y normalmente no se puede editar.
            Esta opción habilita la edición de sus líneas y campos solo para corregir
            datos incompletos o incorrectos (ej. proformas migradas de Excel) -- no
            reinicia el flujo de aprobación ni cambia su estado. Explica el motivo
            para dejarlo registrado.
          </p>
          <textarea
            autoFocus
            value={motivo}
            onChange={e => setMotivo(e.target.value)}
            placeholder="Ej.: datos incompletos de la migración desde Excel..."
            className="bg-bg-surface w-full border border-border rounded-lg p-3 text-sm h-24 resize-none focus:outline-none focus:ring-2 focus:ring-danger"
          />
          {error && <p className="text-xs text-danger">{error}</p>}
        </div>
        <div className="flex gap-3 p-5 pt-0">
          <button
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl font-semibold text-sm border border-border text-text-muted hover:bg-bg-subtle"
          >
            Cancelar
          </button>
          <button
            onClick={confirmar}
            className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl font-bold text-sm text-on-danger bg-danger hover:opacity-90"
          >
            Habilitar edición
          </button>
        </div>
      </div>
    </div>
  )
}
