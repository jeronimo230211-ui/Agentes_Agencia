// Lógica de validación/parseo del importador masivo de precios de China
// (pantalla /catalogo/precios-china, Parte 2 del pipeline de actualización
// de costo de fábrica pedido por Jerónimo 2026-12-03).
//
// Puerto fiel de scripts/migrate-excel/reference-validacion-importador-precios-china.js
// (contrato de referencia entregado por data-pipeline-engineer) — mismos
// umbrales y mismas reglas de error/warning/informativo, solo tipado y
// extendido con `categoria_nombre` (para la columna Categoría del preview,
// que el script de referencia no necesitaba) y `duplicado_consistente`
// (nota informativa pedida en la especificación de ui-ux-designer: un
// código repetido con el MISMO valor se aplica una sola vez, pero se avisa
// en el preview para que el conteo cuadre con lo que ve el usuario).

export const UMBRAL_CAMBIO_GRANDE_PCT = 30

// Encabezados exactos de la plantilla (ver GET /api/catalogo/precios-china/plantilla).
export const COLUMNAS_PLANTILLA = ['CODIGO', 'NOMBRE', 'CATEGORIA', 'PRECIO_CHINA_ACTUAL', 'PRECIO_CHINA_NUEVO'] as const

// Mismo criterio de acceso que /revision-atrasadas (ver ROLES_REVISION_ATRASADAS
// en app/api/revision-atrasadas/route.ts): Deisy (operaciones) y Emily
// (analista) también necesitan poder subir la lista de precios de fábrica,
// no solo Marta/Jero (admin). Diseñadora queda afuera -- no le toca este
// flujo. Centralizado aquí (no `as const`, a propósito: Usuario['rol'] es un
// tipo más amplio -- 'diseñadora' incluido -- y Array<string>.includes()
// acepta ese tipo más ancho sin error de TS; una tupla de literales con
// `as const` lo rechazaría en tiempo de compilación) para no repetir el
// array en cada una de las 3 rutas + la página + el botón de /catalogo.
export const ROLES_PRECIOS_CHINA = ['admin', 'analista', 'operaciones']

export type MotivoError = 'codigo_no_existe' | 'precio_no_numerico' | 'precio_no_positivo' | 'fila_duplicada_ambigua'
export type MotivoInformativo = 'sin_cambio_declarado' | 'sin_cambio_real'
export type EstadoFila = 'aplicable' | 'sin_cambio' | 'warning_cambio_grande' | 'error'

export interface FilaArchivo {
  codigo: unknown
  nombre?: unknown
  precio_nuevo: unknown
}

export interface ProductoCatalogo {
  id: string
  codigo: string
  nombre: string
  precio_fob_usd: number | null
  categoria_nombre: string | null
  // Necesario para la regla "código descontinuado/pendiente también es
  // error" (ver reference-validacion-importador-precios-china.js: "activo o
  // no -- si es un código descontinuado también es error, no se reactiva
  // solo"). El snapshot que pasa /validar SÍ incluye productos no-activos
  // (para poder dar el error correcto en vez de "no existe" a secas), pero
  // esta función nunca debe dejar pasar un match contra algo que no esté
  // `activo` -- este bulk import no es el flujo para reactivar productos.
  estado: string
}

export interface FilaPreview {
  fila: number
  codigo: string
  nombre: string | null
  categoria_nombre: string | null
  producto_id: string | null
  precio_actual: number | null
  precio_nuevo: number | null
  diff_pct: number | null
  estado: EstadoFila
  motivo_error: MotivoError | null
  motivo_informativo: MotivoInformativo | null
  duplicado_consistente: boolean
}

function norm(s: unknown): string {
  return String(s ?? '').replace(/\s+/g, ' ').trim().toUpperCase()
}

function base(
  fila: number,
  filaArchivo: FilaArchivo,
  producto: ProductoCatalogo | null,
  estado: EstadoFila,
  motivoError: MotivoError | null,
  motivoInformativo: MotivoInformativo | null = null
): FilaPreview {
  return {
    fila,
    codigo: norm(filaArchivo.codigo) ? String(filaArchivo.codigo).trim() : '',
    nombre: producto ? producto.nombre : (filaArchivo.nombre != null ? String(filaArchivo.nombre).trim() : null),
    categoria_nombre: producto ? producto.categoria_nombre : null,
    producto_id: producto ? producto.id : null,
    precio_actual: producto ? producto.precio_fob_usd : null,
    precio_nuevo: null,
    diff_pct: null,
    estado,
    motivo_error: motivoError,
    motivo_informativo: motivoInformativo,
    duplicado_consistente: false,
  }
}

// `filasArchivo` ya filtradas de filas completamente vacías (eso lo hace
// quien lee el xlsx, antes de llamar esta función — ver app/api/catalogo/
// precios-china/validar/route.ts). `catalogo` debe ser un snapshot FRESCO
// de `productos` (activos o no — un código descontinuado también es error,
// no se reactiva solo, ver referencia) leído justo antes de validar: el
// precio mostrado como "actual" tiene que ser el de HOY, no el que trae la
// plantilla descargada (puede estar desactualizada si alguien más cambió
// el precio entre que se descargó y se subió).
export function validarImportacionPrecios(filasArchivo: FilaArchivo[], catalogo: ProductoCatalogo[]): FilaPreview[] {
  const porCodigo = new Map(catalogo.map(p => [norm(p.codigo), p]))
  const vistosEnArchivo = new Map<string, number[]>() // codigo normalizado -> [precio_nuevo, ...]

  const preview: FilaPreview[] = filasArchivo.map((fila, i) => {
    const numeroFila = i + 2 // +1 por encabezado, +1 por índice base 0
    const codigoNorm = norm(fila.codigo)
    const encontrado = porCodigo.get(codigoNorm) ?? null
    // Un código que matchea pero está descontinuado/pendiente se trata
    // igual que "no existe" -- este import de precios no es el flujo para
    // reactivar un producto (ver comentario de ProductoCatalogo.estado).
    const producto = encontrado && encontrado.estado === 'activo' ? encontrado : null

    if (!producto) {
      return base(numeroFila, fila, null, 'error', 'codigo_no_existe')
    }

    const nuevoRaw = fila.precio_nuevo
    const nuevoVacio = nuevoRaw === null || nuevoRaw === undefined || nuevoRaw === ''
    if (nuevoVacio) {
      return base(numeroFila, fila, producto, 'sin_cambio', null, 'sin_cambio_declarado')
    }

    const nuevo = typeof nuevoRaw === 'number' ? nuevoRaw : Number(String(nuevoRaw).replace(',', '.'))
    if (!Number.isFinite(nuevo)) {
      return base(numeroFila, fila, producto, 'error', 'precio_no_numerico')
    }
    if (nuevo <= 0) {
      return base(numeroFila, fila, producto, 'error', 'precio_no_positivo')
    }

    // Duplicados: se registran para el segundo paso de abajo. Solo se
    // registran valores que ya pasaron las validaciones básicas (numérico,
    // positivo) — igual que el script de referencia.
    if (!vistosEnArchivo.has(codigoNorm)) vistosEnArchivo.set(codigoNorm, [])
    vistosEnArchivo.get(codigoNorm)!.push(nuevo)

    const actual = producto.precio_fob_usd
    const diffPct = actual ? Math.round(((nuevo - actual) / actual) * 10000) / 100 : null

    if (actual !== null && actual !== undefined && nuevo === actual) {
      return { ...base(numeroFila, fila, producto, 'sin_cambio', null, 'sin_cambio_real'), precio_nuevo: nuevo, diff_pct: 0 }
    }

    const esCambioGrande = diffPct !== null && Math.abs(diffPct) >= UMBRAL_CAMBIO_GRANDE_PCT
    return {
      ...base(numeroFila, fila, producto, esCambioGrande ? 'warning_cambio_grande' : 'aplicable', null),
      precio_nuevo: nuevo,
      diff_pct: diffPct,
    }
  })

  // Segundo paso: duplicados por código (ya filtrados a filas con precio
  // numérico/positivo arriba). `.forEach` en vez de `for...of` sobre el Map
  // -- el tsconfig de este proyecto no tiene `target`/`downlevelIteration`
  // configurado, así que iterar un Map directo con `for...of` no compila.
  vistosEnArchivo.forEach((valores, codigoNorm) => {
    const distintos = new Set(valores)
    if (distintos.size > 1) {
      // Valores DISTINTOS -> ambiguo, ninguna de las filas se aplica.
      for (const r of preview) {
        if (norm(r.codigo) === codigoNorm && r.estado !== 'error') {
          r.estado = 'error'
          r.motivo_error = 'fila_duplicada_ambigua'
        }
      }
    } else if (valores.length > 1) {
      // Mismo valor repetido -> se aplica una sola vez, solo se informa.
      for (const r of preview) {
        if (norm(r.codigo) === codigoNorm) r.duplicado_consistente = true
      }
    }
  })

  return preview
}

// Filas que de verdad se escriben en el UPDATE: 'aplicable' siempre, más
// 'warning_cambio_grande' solo si el usuario confirmó el cambio grande.
// Deduplica por producto_id (duplicado consistente -> una sola fila real).
export function filasParaAplicar(preview: FilaPreview[], incluirAdvertencias: boolean): { producto_id: string; precio_nuevo: number }[] {
  const estadosIncluidos: EstadoFila[] = incluirAdvertencias ? ['aplicable', 'warning_cambio_grande'] : ['aplicable']
  const vistos = new Set<string>()
  const resultado: { producto_id: string; precio_nuevo: number }[] = []
  for (const r of preview) {
    if (!estadosIncluidos.includes(r.estado)) continue
    if (!r.producto_id || r.precio_nuevo === null) continue
    if (vistos.has(r.producto_id)) continue
    vistos.add(r.producto_id)
    resultado.push({ producto_id: r.producto_id, precio_nuevo: r.precio_nuevo })
  }
  return resultado
}
