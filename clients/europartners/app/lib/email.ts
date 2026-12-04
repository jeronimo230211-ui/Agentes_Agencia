import { Resend } from 'resend'
import type { Proforma } from '@/types/europartners'
import { formatUSD } from './precio'
import { formatFechaEs } from './fechas'

// Auditoría de seguridad oct-2026: estos emails se construyen con strings HTML
// a mano (no JSX/React, que escapa solo) e interpolan texto que en varios
// casos viene de un formulario público sin login (comentario del cliente al
// rechazar una proforma vía /aprobacion-cliente, notas de solicitud, etc.).
// Sin esto, alguien podría meter <img>/<a>/estilos en ese texto y el correo
// interno de Marta/Deisy los renderizaría tal cual. No cambia nada visible
// para texto normal — solo neutraliza caracteres HTML especiales.
function escapeHtml(valor: string): string {
  return valor
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
const FROM = process.env.EMAIL_FROM || 'Europartners <onboarding@resend.dev>'

const resend = new Resend(process.env.RESEND_API_KEY)

async function enviarEmail(
  to: string,
  subject: string,
  html: string,
  attachments?: { filename: string; content: string }[]
): Promise<void> {
  const { error } = await resend.emails.send({ from: FROM, to, subject, html, attachments })
  if (error) throw new Error(error.message)
}

export async function enviarNotificacionAprobacion(
  proforma: Proforma,
  token: string,
  destinatarioEmail: string,
  comentarioCliente?: string
): Promise<void> {
  const total = proforma.total_cif_usd || proforma.total_fob_usd || 0
  const clienteNombreRaw = proforma.cliente?.nombre || 'Cliente'
  const clienteNombre = escapeHtml(clienteNombreRaw) // solo para el HTML -- el asunto (texto plano) usa el nombre crudo
  const lineas = proforma.lineas || []
  const approveUrl = `${APP_URL}/aprobacion-token/${token}`

  const tablaLineas = lineas.slice(0, 8).map(l =>
    `<tr>
      <td style="padding:4px 8px;border-bottom:1px solid #eee">${escapeHtml(l.codigo_pdf || '')}</td>
      <td style="padding:4px 8px;border-bottom:1px solid #eee">${escapeHtml(l.descripcion_pdf || '')}</td>
      <td style="padding:4px 8px;border-bottom:1px solid #eee;text-align:center">${l.cantidad}</td>
      <td style="padding:4px 8px;border-bottom:1px solid #eee;text-align:right">${formatUSD(l.precio_cliente_usd || 0)}</td>
      <td style="padding:4px 8px;border-bottom:1px solid #eee;text-align:right;color:${(l.margen_pct || 0) < 0.10 ? '#dc2626' : '#16a34a'}">${((l.margen_pct || 0) * 100).toFixed(1)}%</td>
    </tr>`
  ).join('')

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
      <div style="background:#162373;padding:20px;text-align:center">
        <h1 style="color:#ffffff;margin:0;font-size:20px">Europartners</h1>
        <p style="color:white;margin:4px 0 0;font-size:13px">Sistema de Operaciones</p>
      </div>
      <div style="padding:24px;background:#f9fafb">
        <h2 style="color:#162373;margin:0 0 8px">Proforma lista para revisión</h2>
        <p style="color:#6b7280;margin:0 0 20px">
          Deisy preparó la proforma <strong>${escapeHtml(proforma.numero)}</strong> para
          <strong>${clienteNombre}</strong>.
        </p>
        ${comentarioCliente ? `
        <div style="background:#fffbeb;border-left:4px solid #162373;border-radius:4px;padding:14px 16px;margin-bottom:20px">
          <p style="color:#92400e;margin:0 0 4px;font-size:12px;font-weight:bold;text-transform:uppercase">El cliente pidió este cambio</p>
          <p style="color:#162373;margin:0;font-size:14px">${escapeHtml(comentarioCliente)}</p>
        </div>` : ''}
        <div style="background:white;border-radius:8px;overflow:hidden;border:1px solid #e5e7eb;margin-bottom:20px">
          <table style="width:100%;border-collapse:collapse;font-size:13px">
            <thead>
              <tr style="background:#162373;color:white">
                <th style="padding:8px;text-align:left">Código</th>
                <th style="padding:8px;text-align:left">Descripción</th>
                <th style="padding:8px;text-align:center">Qty</th>
                <th style="padding:8px;text-align:right">Precio</th>
                <th style="padding:8px;text-align:right">Margen</th>
              </tr>
            </thead>
            <tbody>${tablaLineas}</tbody>
            <tfoot>
              <tr style="background:#f9fafb;font-weight:bold">
                <td colspan="3" style="padding:8px">TOTAL ${proforma.incoterm}</td>
                <td colspan="2" style="padding:8px;text-align:right;color:#162373">${formatUSD(total)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <div style="text-align:center;margin:24px 0">
          <a href="${approveUrl}"
             style="background:#16a34a;color:white;padding:14px 32px;border-radius:8px;text-decoration:none;font-weight:bold;font-size:16px;display:inline-block">
            ✓ APROBAR PROFORMA
          </a>
        </div>
        <div style="text-align:center">
          <a href="${APP_URL}/aprobacion" style="color:#6b7280;font-size:13px;text-decoration:underline">Ver en el sistema</a>
          &nbsp;·&nbsp;
          <a href="${approveUrl}?accion=rechazar" style="color:#dc2626;font-size:13px;text-decoration:underline">Rechazar</a>
        </div>
        <p style="color:#9ca3af;font-size:11px;text-align:center;margin-top:24px">Este enlace expira en 7 días.</p>
      </div>
    </div>
  `

  await enviarEmail(destinatarioEmail, `[REVISAR] Proforma ${proforma.numero} · ${clienteNombreRaw} · ${formatUSD(total)}`, html)
}

export async function enviarNotificacionComprobante(
  numeroProforma: string,
  clienteNombre: string,
  monto: number | null,
  proformaId: string,
  destinatarioEmail: string,
  // 'factura' (default, sin cambios de comportamiento para las llamadas
  // existentes) vs 'flete' — migración 024_pago_flete_despacho.sql, cuando el
  // cliente sube el comprobante del pago de flete de su despacho desde el
  // mismo link público /pago/[token]. Solo cambia el texto del email, no la
  // lógica de envío ni el destinatario.
  concepto: 'factura' | 'flete' = 'factura'
): Promise<void> {
  const verUrl = `${APP_URL}/cotizador/${proformaId}`
  const textoConcepto = concepto === 'flete' ? 'el comprobante de pago de FLETE de la proforma' : 'el comprobante de pago de la proforma'
  const asuntoConcepto = concepto === 'flete' ? 'Comprobante de pago de flete' : 'Comprobante de pago'

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
      <div style="background:#162373;padding:20px;text-align:center">
        <h1 style="color:#ffffff;margin:0;font-size:20px">Europartners</h1>
        <p style="color:white;margin:4px 0 0;font-size:13px">Sistema de Operaciones</p>
      </div>
      <div style="padding:24px;background:#f9fafb">
        <h2 style="color:#162373;margin:0 0 8px">Comprobante de pago recibido</h2>
        <p style="color:#6b7280;margin:0 0 12px">
          <strong>${clienteNombre}</strong> subió ${textoConcepto}
          <strong>${numeroProforma}</strong>.
        </p>
        <p style="color:#6b7280;margin:0 0 20px">
          Monto declarado: <strong style="color:#162373">${monto != null ? formatUSD(monto) : 'No especificado por el cliente'}</strong>
        </p>
        <div style="text-align:center;margin:24px 0">
          <a href="${verUrl}"
             style="background:#5a57d8;color:white;padding:14px 32px;border-radius:8px;text-decoration:none;font-weight:bold;font-size:15px;display:inline-block">
            Revisar y confirmar pago
          </a>
        </div>
      </div>
    </div>
  `

  await enviarEmail(destinatarioEmail, `${asuntoConcepto} — Proforma ${numeroProforma}`, html)
}

export async function enviarNotificacionSolicitudNueva(
  clienteNombre: string,
  numLineas: number,
  destinatarioEmail: string
): Promise<void> {
  const solicitudesUrl = `${APP_URL}/solicitudes`

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
      <div style="background:#162373;padding:20px;text-align:center">
        <h1 style="color:#ffffff;margin:0;font-size:20px">Europartners</h1>
        <p style="color:white;margin:4px 0 0;font-size:13px">Sistema de Operaciones</p>
      </div>
      <div style="padding:24px;background:#f9fafb">
        <h2 style="color:#162373;margin:0 0 8px">Nueva solicitud de pedido</h2>
        <p style="color:#6b7280;margin:0 0 20px">
          <strong>${clienteNombre}</strong> envió una solicitud nueva con
          ${numLineas} línea${numLineas !== 1 ? 's' : ''}.
        </p>
        <div style="text-align:center;margin:24px 0">
          <a href="${solicitudesUrl}"
             style="background:#5a57d8;color:white;padding:14px 32px;border-radius:8px;text-decoration:none;font-weight:bold;font-size:15px;display:inline-block">
            Ver solicitud
          </a>
        </div>
      </div>
    </div>
  `

  await enviarEmail(destinatarioEmail, `Nueva solicitud de ${clienteNombre}`, html)
}

export async function enviarNotificacionProformaChina(
  numLineas: number,
  destinatarioEmail: string
): Promise<void> {
  const url = `${APP_URL}/proformas-china`

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
      <div style="background:#162373;padding:20px;text-align:center">
        <h1 style="color:#ffffff;margin:0;font-size:20px">Europartners</h1>
        <p style="color:white;margin:4px 0 0;font-size:13px">Sistema de Operaciones</p>
      </div>
      <div style="padding:24px;background:#f9fafb">
        <h2 style="color:#162373;margin:0 0 8px">Nueva proforma de Emily (China)</h2>
        <p style="color:#6b7280;margin:0 0 20px">
          Emily envió una propuesta de costo con ${numLineas} línea${numLineas !== 1 ? 's' : ''},
          pendiente de tu revisión.
        </p>
        <div style="text-align:center;margin:24px 0">
          <a href="${url}"
             style="background:#5a57d8;color:white;padding:14px 32px;border-radius:8px;text-decoration:none;font-weight:bold;font-size:15px;display:inline-block">
            Revisar
          </a>
        </div>
      </div>
    </div>
  `

  await enviarEmail(destinatarioEmail, `Nueva proforma de Emily (${numLineas} línea${numLineas !== 1 ? 's' : ''})`, html)
}

interface ProformaResumen {
  numero: string
  // Supabase infiere el join como objeto o arreglo según cómo se escriba el
  // select() — se acepta cualquiera de los dos y se normaliza abajo.
  cliente?: { nombre?: string } | { nombre?: string }[] | null
}

export async function enviarNotificacionResultado(
  proforma: ProformaResumen,
  resultado: 'aprobada' | 'rechazada' | 'anulada',
  destinatarioEmail: string,
  motivo?: string,
  // Quién ejecutó la acción -- antes 'aprobada'/'rechazada' eran siempre
  // admin-only así que "por Marta" era correcto a secas. Ahora 'anulada'
  // también puede venir de operaciones (Deisy), así que ese caller pasa el
  // nombre real; los demás no pasan nada y se mantiene el texto de siempre.
  actorNombre?: string
): Promise<void> {
  const clienteObj = Array.isArray(proforma.cliente) ? proforma.cliente[0] : proforma.cliente
  const clienteNombre = clienteObj?.nombre || 'Cliente'
  const COLORES: Record<typeof resultado, string> = { aprobada: '#16a34a', rechazada: '#dc2626', anulada: '#dc2626' }
  const ETIQUETAS: Record<typeof resultado, string> = { aprobada: 'APROBADA', rechazada: 'RECHAZADA', anulada: 'ANULADA' }
  const color = COLORES[resultado]
  const etiqueta = ETIQUETAS[resultado]

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
      <div style="background:#162373;padding:20px;text-align:center">
        <h1 style="color:#ffffff;margin:0;font-size:20px">Europartners</h1>
      </div>
      <div style="padding:24px;background:#f9fafb">
        <h2 style="color:${color};margin:0 0 8px">Proforma ${etiqueta}</h2>
        <p style="color:#6b7280;margin:0 0 12px">
          La proforma <strong>${proforma.numero}</strong> para <strong>${clienteNombre}</strong>
          fue ${resultado} por ${actorNombre || 'Marta'}.
        </p>
        ${motivo ? `<p style="color:#6b7280"><strong>Motivo:</strong> ${motivo}</p>` : ''}
        <div style="text-align:center;margin:20px 0">
          <a href="${APP_URL}/proformas" style="color:#3f41b6;font-size:13px;text-decoration:underline">Ver en el sistema</a>
        </div>
      </div>
    </div>
  `

  await enviarEmail(destinatarioEmail, `[${etiqueta}] Proforma ${proforma.numero} · ${clienteNombre}`, html)
}

// Alerta interna cuando el cron diario de backup (/api/cron/backup) falla --
// hasta ahora nadie se enteraba salvo que alguien entrara a mano a los logs
// de Vercel. Solo se llama cuando SÍ hubo error (tablas o Storage); una
// corrida exitosa no manda nada, para no generar ruido diario.
export async function enviarAlertaBackupFallido(
  destinatarioEmail: string,
  detalle: {
    fecha: string
    errorGeneral?: string
    erroresTablas?: Record<string, string>
    erroresStorage?: Record<string, string>
  }
): Promise<void> {
  const filasTablas = Object.entries(detalle.erroresTablas ?? {}).map(([tabla, msg]) =>
    `<tr><td style="padding:4px 8px;border-bottom:1px solid #eee">tabla: ${escapeHtml(tabla)}</td><td style="padding:4px 8px;border-bottom:1px solid #eee;color:#dc2626">${escapeHtml(msg)}</td></tr>`
  )
  const filasStorage = Object.entries(detalle.erroresStorage ?? {}).map(([objeto, msg]) =>
    `<tr><td style="padding:4px 8px;border-bottom:1px solid #eee">storage: ${escapeHtml(objeto)}</td><td style="padding:4px 8px;border-bottom:1px solid #eee;color:#dc2626">${escapeHtml(msg)}</td></tr>`
  )
  const filas = [...filasTablas, ...filasStorage].join('')

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
      <div style="background:#dc2626;padding:20px;text-align:center">
        <h1 style="color:#ffffff;margin:0;font-size:18px">Europartners — Backup diario con errores</h1>
      </div>
      <div style="padding:24px;background:#f9fafb">
        <p style="color:#6b7280;margin:0 0 12px">
          El backup automático del <strong>${escapeHtml(detalle.fecha)}</strong> no terminó limpio.
          Revisa los logs de Vercel de <code>/api/cron/backup</code> si necesitas más contexto.
        </p>
        ${detalle.errorGeneral ? `<p style="color:#dc2626;margin:0 0 12px"><strong>Error general:</strong> ${escapeHtml(detalle.errorGeneral)}</p>` : ''}
        ${filas ? `<table style="width:100%;border-collapse:collapse;font-size:13px">${filas}</table>` : ''}
      </div>
    </div>
  `

  await enviarEmail(destinatarioEmail, `[ALERTA] Backup diario con errores — ${detalle.fecha}`, html)
}

export async function enviarSolicitudDevuelta(
  clienteEmail: string,
  clienteNombre: string,
  motivo: string,
  tokenEdicion: string
): Promise<void> {
  const editarUrl = `${APP_URL}/solicitud-editar/${tokenEdicion}`

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
      <div style="background:#162373;padding:20px;text-align:center">
        <h1 style="color:#ffffff;margin:0;font-size:20px">Europartners</h1>
      </div>
      <div style="padding:24px;background:#f9fafb">
        <h2 style="color:#162373;margin:0 0 8px">We need to confirm something about your order</h2>
        <p style="color:#6b7280;margin:0 0 16px">Hello ${clienteNombre},</p>
        <p style="color:#6b7280;margin:0 0 16px">
          Before preparing your proforma, we reviewed your order and need you to confirm or adjust the following:
        </p>
        <div style="background:white;border-left:4px solid #162373;border-radius:4px;padding:14px 16px;margin-bottom:20px">
          <p style="color:#162373;margin:0;font-size:14px">${motivo}</p>
        </div>
        <p style="color:#6b7280;margin:0 0 20px">
          You can review and edit your order directly from the link below:
        </p>
        <div style="text-align:center;margin:24px 0">
          <a href="${editarUrl}"
             style="background:#d2cff7;color:#162373;padding:14px 32px;border-radius:8px;text-decoration:none;font-weight:bold;font-size:15px;display:inline-block">
            Review my order
          </a>
        </div>
        <p style="color:#9ca3af;font-size:12px;text-align:center">This link can only be used once.</p>
      </div>
    </div>
  `

  await enviarEmail(clienteEmail, `Europartners needs to confirm your order`, html)
}

export async function enviarProformaParaAprobacion(
  proforma: Proforma,
  pdfBuffer: Buffer,
  tokenAprobacion: string
): Promise<void> {
  const clienteEmail = proforma.cliente?.contacto_email
  if (!clienteEmail) throw new Error('Cliente sin email de contacto')

  const clienteNombre = proforma.cliente?.contacto_nombre || proforma.cliente?.nombre || 'Customer'
  const total = proforma.total_cif_usd || proforma.total_fob_usd || 0
  const aprobacionUrl = `${APP_URL}/aprobacion-cliente/${tokenAprobacion}`

  const { error } = await resend.emails.send({
    from: FROM,
    to: clienteEmail,
    subject: `Proforma ${proforma.numero} — Please Review — Europartners International`,
    html: `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
        <div style="background:#162373;padding:20px">
          <h1 style="color:#ffffff;margin:0;font-size:20px">Europartners International</h1>
        </div>
        <div style="padding:24px">
          <p>Dear ${clienteNombre},</p>
          <p>Please find attached our proforma invoice <strong>${proforma.numero}</strong> for your review.</p>
          <p><strong>Total ${proforma.incoterm}: ${formatUSD(total)}</strong></p>
          <p>Please review it and let us know if you approve it or need any changes before we issue the final invoice.</p>
          <div style="text-align:center;margin:24px 0">
            <a href="${aprobacionUrl}"
               style="background:#d2cff7;color:#162373;padding:14px 32px;border-radius:8px;text-decoration:none;font-weight:bold;font-size:15px;display:inline-block">
              Review &amp; Approve Proforma
            </a>
          </div>
          <p>This proforma is valid for 15 days from the date of issue.</p>
          <p>Best regards,<br><strong>Deisy</strong><br>Europartners International<br>Panama City, Panama</p>
        </div>
      </div>
    `,
    attachments: [{
      filename: `Proforma-${proforma.numero}.pdf`,
      content: pdfBuffer.toString('base64'),
    }],
  })

  if (error) throw new Error(error.message)
}

// Item de un envío en lote — ver POST /api/proformas/enviar-multiples.
// `tokenAprobacion` es opcional porque, si en algún caso puntual no se pudo
// generar el link de aprobación para una proforma del lote, el endpoint la
// descarta del correo en vez de bloquear el envío de las demás (ver
// comentario de "errores parciales" en ese endpoint) — nunca se llama a esta
// función con un array vacío.
interface ProformaLote {
  proforma: Proforma
  pdfBuffer: Buffer
  tokenAprobacion: string
}

// Envío de VARIAS proformas del MISMO cliente en un solo correo con Resend —
// un adjunto por proforma (no un PDF combinado, decisión de Jero 2026-09-22).
// Reutiliza texto/formato de enviarProformaParaAprobacion (que es la función
// que realmente usa el flujo "Enviar a cliente" de una sola proforma, ver
// app/api/proformas/[id]/enviar-cliente/route.ts) adaptado a plural: se
// listan todas las proformas incluidas, cada una con su propio link de
// aprobación por token (mismo mecanismo — tokens_aprobacion_cliente — que el
// endpoint individual, uno por proforma).
export async function enviarProformasCliente(items: ProformaLote[]): Promise<void> {
  if (items.length === 0) throw new Error('No hay proformas para enviar')

  const clienteEmail = items[0].proforma.cliente?.contacto_email
  if (!clienteEmail) throw new Error('Cliente sin email de contacto')

  const clienteNombre = items[0].proforma.cliente?.contacto_nombre || items[0].proforma.cliente?.nombre || 'Customer'
  const totalGeneral = items.reduce((sum, it) => sum + (it.proforma.total_cif_usd || it.proforma.total_fob_usd || 0), 0)
  const numeros = items.map(it => it.proforma.numero)

  const filas = items.map(it => {
    const total = it.proforma.total_cif_usd || it.proforma.total_fob_usd || 0
    const approveUrl = `${APP_URL}/aprobacion-cliente/${it.tokenAprobacion}`
    return `
      <tr>
        <td style="padding:8px;border-bottom:1px solid #e5e7eb">${it.proforma.numero}</td>
        <td style="padding:8px;border-bottom:1px solid #e5e7eb;text-align:right">${formatUSD(total)}</td>
        <td style="padding:8px;border-bottom:1px solid #e5e7eb;text-align:center">
          <a href="${approveUrl}" style="color:#3f41b6;font-weight:bold;text-decoration:underline">Review &amp; Approve</a>
        </td>
      </tr>`
  }).join('')

  const attachments = items.map(it => ({
    filename: `Proforma-${it.proforma.numero}.pdf`,
    content: it.pdfBuffer.toString('base64'),
  }))

  const { error } = await resend.emails.send({
    from: FROM,
    to: clienteEmail,
    subject: `Proformas ${numeros.join(', ')} — Please Review — Europartners International`,
    html: `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
        <div style="background:#162373;padding:20px">
          <h1 style="color:#ffffff;margin:0;font-size:20px">Europartners International</h1>
        </div>
        <div style="padding:24px">
          <p>Dear ${clienteNombre},</p>
          <p>Please find attached ${items.length} proforma invoice${items.length !== 1 ? 's' : ''} for your review: <strong>${numeros.join(', ')}</strong>.</p>
          <table style="width:100%;border-collapse:collapse;font-size:13px;margin:16px 0">
            <thead>
              <tr style="background:#f9fafb">
                <th style="padding:8px;text-align:left">Proforma</th>
                <th style="padding:8px;text-align:right">Total</th>
                <th style="padding:8px;text-align:center">Action</th>
              </tr>
            </thead>
            <tbody>${filas}</tbody>
          </table>
          <p><strong>Grand total: ${formatUSD(totalGeneral)}</strong></p>
          <p>Please review each one and let us know if you approve it or need any changes before we issue the final invoice.</p>
          <p>Each proforma is valid for 15 days from the date of issue.</p>
          <p>Best regards,<br><strong>Deisy</strong><br>Europartners International<br>Panama City, Panama</p>
        </div>
      </div>
    `,
    attachments,
  })

  if (error) throw new Error(error.message)
}

// ── Correo semanal de operación (lunes 8am Bogotá, ver /api/cron/reporte-semanal) ──
// Destinatarios van TODOS en "to" (un solo envío, un solo Resend call) -- es
// un reporte interno de equipo, no hay motivo para ocultarse entre sí quién
// más lo recibe (a diferencia de los correos a cliente, que sí van 1 a 1).
export interface ReporteSemanalDatos {
  semana: { inicio: string; fin: string }
  semanaAnterior: { inicio: string; fin: string }
  facturacionSemanaUsd: number
  facturacionSemanaAnteriorUsd: number
  clienteTop: { nombre: string; montoUsd: number } | null
  pctFichasAprobadas: number
  fichasAprobadasN: number
  fichasTotalN: number
  clientesSinActividad: { nombre: string; ultimaFecha: string | null }[]
  alertaUrgente: { mensaje: string } | null
}

export async function enviarReporteSemanal(destinatarios: string[], datos: ReporteSemanalDatos): Promise<void> {
  const {
    semana, semanaAnterior, facturacionSemanaUsd, facturacionSemanaAnteriorUsd,
    clienteTop, pctFichasAprobadas, fichasAprobadasN, fichasTotalN, clientesSinActividad, alertaUrgente,
  } = datos

  const variacionUsd = facturacionSemanaUsd - facturacionSemanaAnteriorUsd
  const variacionPct = facturacionSemanaAnteriorUsd > 0
    ? Math.round((variacionUsd / facturacionSemanaAnteriorUsd) * 1000) / 10
    : null
  const subeOBaja = variacionUsd >= 0 ? '▲' : '▼'
  const colorVariacion = variacionUsd >= 0 ? '#16a34a' : '#dc2626'

  const filasClientesSinActividad = clientesSinActividad.slice(0, 15).map(c => `
    <tr>
      <td style="padding:4px 8px;border-bottom:1px solid #eee">${escapeHtml(c.nombre)}</td>
      <td style="padding:4px 8px;border-bottom:1px solid #eee;color:#6b7280">${c.ultimaFecha ? `Última proforma: ${escapeHtml(formatFechaEs(c.ultimaFecha))}` : 'Nunca ha tenido una proforma'}</td>
    </tr>`).join('')

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
      <div style="background:#162373;padding:20px;text-align:center">
        <h1 style="color:#ffffff;margin:0;font-size:20px">Europartners</h1>
        <p style="color:white;margin:4px 0 0;font-size:13px">Reporte semanal de operación</p>
      </div>
      <div style="padding:24px;background:#f9fafb">
        <p style="color:#6b7280;margin:0 0 20px;font-size:13px">
          Semana del ${escapeHtml(formatFechaEs(semana.inicio))} al ${escapeHtml(formatFechaEs(semana.fin))}
        </p>

        ${alertaUrgente ? `
        <div style="background:#fef2f2;border-left:4px solid #dc2626;border-radius:4px;padding:14px 16px;margin-bottom:20px">
          <p style="color:#991b1b;margin:0 0 4px;font-size:12px;font-weight:bold;text-transform:uppercase">Alerta</p>
          <p style="color:#162373;margin:0;font-size:14px">${escapeHtml(alertaUrgente.mensaje)}</p>
        </div>` : ''}

        <div style="background:white;border:1px solid #e5e7eb;border-radius:8px;padding:18px;margin-bottom:16px">
          <p style="color:#6b7280;margin:0 0 4px;font-size:12px;text-transform:uppercase">Facturación de la semana</p>
          <p style="color:#162373;margin:0 0 6px;font-size:26px;font-weight:bold">${formatUSD(facturacionSemanaUsd)}</p>
          <p style="margin:0;font-size:13px;color:${colorVariacion}">
            ${subeOBaja} ${variacionPct != null ? `${Math.abs(variacionPct)}%` : formatUSD(Math.abs(variacionUsd))}
            vs. semana anterior (${formatUSD(facturacionSemanaAnteriorUsd)}, ${escapeHtml(formatFechaEs(semanaAnterior.inicio))}–${escapeHtml(formatFechaEs(semanaAnterior.fin))})
          </p>
        </div>

        <div style="background:white;border:1px solid #e5e7eb;border-radius:8px;padding:18px;margin-bottom:16px">
          <p style="color:#6b7280;margin:0 0 4px;font-size:12px;text-transform:uppercase">Cliente top de la semana</p>
          ${clienteTop
            ? `<p style="color:#162373;margin:0;font-size:16px;font-weight:bold">${escapeHtml(clienteTop.nombre)} — ${formatUSD(clienteTop.montoUsd)}</p>`
            : `<p style="color:#9ca3af;margin:0;font-size:14px">Ninguna proforma enviada o facturada esta semana.</p>`}
        </div>

        <div style="background:white;border:1px solid #e5e7eb;border-radius:8px;padding:18px;margin-bottom:16px">
          <p style="color:#6b7280;margin:0 0 4px;font-size:12px;text-transform:uppercase">Catálogo con ficha técnica aprobada</p>
          <p style="color:#162373;margin:0;font-size:16px;font-weight:bold">${pctFichasAprobadas}% <span style="color:#6b7280;font-weight:normal;font-size:13px">(${fichasAprobadasN} de ${fichasTotalN} productos activos)</span></p>
        </div>

        <div style="background:white;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden">
          <p style="color:#6b7280;margin:0;padding:18px 18px 8px;font-size:12px;text-transform:uppercase">Clientes sin actividad en 90 días ${clientesSinActividad.length > 0 ? `(${clientesSinActividad.length})` : ''}</p>
          ${clientesSinActividad.length > 0
            ? `<table style="width:100%;border-collapse:collapse;font-size:13px"><tbody>${filasClientesSinActividad}</tbody></table>
               ${clientesSinActividad.length > 15 ? `<p style="color:#9ca3af;font-size:12px;padding:8px 18px;margin:0">+${clientesSinActividad.length - 15} más — ver en el sistema.</p>` : ''}`
            : `<p style="color:#9ca3af;margin:0;padding:0 18px 18px;font-size:14px">Ninguno — todos los clientes activos tuvieron movimiento en los últimos 90 días.</p>`}
        </div>
      </div>
    </div>
  `

  const { error } = await resend.emails.send({
    from: FROM,
    to: destinatarios,
    subject: `Reporte semanal Europartners — ${formatFechaEs(semana.inicio)} al ${formatFechaEs(semana.fin)}`,
    html,
  })
  if (error) throw new Error(error.message)
}

// ── Correo semanal de uso interno del aplicativo (ver /api/cron/reporte-uso-interno) ──
// Fuente: vista `actividad_interna_v` (migración 034) -- una fila por usuario.
export interface ActividadInternaRow {
  usuario_id: string
  nombre: string
  rol: string
  activo: boolean
  ultimo_acceso: string | null
  dias_activos_30d: number
  proformas_creadas_total: number
  proformas_creadas_30d: number
  transiciones_proforma_total: number
  transiciones_proforma_30d: number
  cambios_despachos_total: number
}

export async function enviarReporteUsoInterno(destinatarios: string[], filas: ActividadInternaRow[]): Promise<void> {
  // "Fantasma" = tiene cuenta activa pero nunca ha accedido NI dejado ningún
  // rastro de actividad -- distinto de "entró pero no hizo nada", que sí
  // cuenta como uso real (aunque sea solo consulta).
  const esFantasma = (f: ActividadInternaRow) =>
    f.activo && !f.ultimo_acceso && f.proformas_creadas_total === 0 && f.transiciones_proforma_total === 0 && f.cambios_despachos_total === 0

  const filasOrdenadas = [...filas]
    .filter(f => f.activo)
    .sort((a, b) => (b.dias_activos_30d - a.dias_activos_30d))

  const filasHtml = filasOrdenadas.map(f => {
    const fantasma = esFantasma(f)
    return `
      <tr style="${fantasma ? 'background:#fef2f2' : ''}">
        <td style="padding:8px;border-bottom:1px solid #eee">${escapeHtml(f.nombre)}${fantasma ? ' <span style="color:#dc2626;font-size:11px;font-weight:bold">● SIN ACTIVIDAD</span>' : ''}</td>
        <td style="padding:8px;border-bottom:1px solid #eee;color:#6b7280;text-transform:capitalize">${escapeHtml(f.rol)}</td>
        <td style="padding:8px;border-bottom:1px solid #eee;text-align:center">${f.ultimo_acceso ? escapeHtml(formatFechaEs(f.ultimo_acceso)) : '—'}</td>
        <td style="padding:8px;border-bottom:1px solid #eee;text-align:center">${f.dias_activos_30d}</td>
        <td style="padding:8px;border-bottom:1px solid #eee;text-align:center">${f.proformas_creadas_30d}</td>
        <td style="padding:8px;border-bottom:1px solid #eee;text-align:center">${f.transiciones_proforma_30d}</td>
        <td style="padding:8px;border-bottom:1px solid #eee;text-align:center">${f.cambios_despachos_total}</td>
      </tr>`
  }).join('')

  const nFantasmas = filasOrdenadas.filter(esFantasma).length
  const hoyEs = formatFechaEs(new Date().toISOString().slice(0, 10))

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:680px;margin:0 auto">
      <div style="background:#162373;padding:20px;text-align:center">
        <h1 style="color:#ffffff;margin:0;font-size:20px">Europartners</h1>
        <p style="color:white;margin:4px 0 0;font-size:13px">Uso interno del aplicativo</p>
      </div>
      <div style="padding:24px;background:#f9fafb">
        <p style="color:#6b7280;margin:0 0 16px;font-size:13px">Corte al ${escapeHtml(hoyEs)}</p>

        ${nFantasmas > 0 ? `
        <div style="background:#fef2f2;border-left:4px solid #dc2626;border-radius:4px;padding:14px 16px;margin-bottom:20px">
          <p style="color:#991b1b;margin:0;font-size:14px">
            ${nFantasmas} usuario${nFantasmas !== 1 ? 's' : ''} activo${nFantasmas !== 1 ? 's' : ''} con acceso al sistema pero sin ningún rastro de uso (marcado${nFantasmas !== 1 ? 's' : ''} abajo).
          </p>
        </div>` : ''}

        <div style="background:white;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden">
          <table style="width:100%;border-collapse:collapse;font-size:13px">
            <thead>
              <tr style="background:#162373;color:white">
                <th style="padding:8px;text-align:left">Usuario</th>
                <th style="padding:8px;text-align:left">Rol</th>
                <th style="padding:8px;text-align:center">Último acceso</th>
                <th style="padding:8px;text-align:center">Días activos (30d)</th>
                <th style="padding:8px;text-align:center">Proformas creadas (30d)</th>
                <th style="padding:8px;text-align:center">Transiciones (30d)</th>
                <th style="padding:8px;text-align:center">Despachos tocados</th>
              </tr>
            </thead>
            <tbody>${filasHtml}</tbody>
          </table>
        </div>
        <p style="color:#9ca3af;font-size:11px;margin-top:16px">
          "Proformas creadas" excluye las importadas del histórico de Excel (no pasaron por la app).
          "Transiciones" cuenta aprobar/rechazar/enviar/anular/etc. que el usuario ejecutó sobre una proforma.
        </p>
      </div>
    </div>
  `

  const { error } = await resend.emails.send({
    from: FROM,
    to: destinatarios,
    subject: `Uso interno del aplicativo — ${hoyEs}`,
    html,
  })
  if (error) throw new Error(error.message)
}

export async function enviarProformaCliente(
  proforma: Proforma,
  pdfBuffer: Buffer,
  pagoToken?: string,
  esInvoice?: boolean
): Promise<void> {
  const clienteEmail = proforma.cliente?.contacto_email
  if (!clienteEmail) throw new Error('Cliente sin email de contacto')

  const clienteNombre = proforma.cliente?.contacto_nombre || proforma.cliente?.nombre || 'Customer'
  const total = proforma.total_cif_usd || proforma.total_fob_usd || 0
  const pagoUrl = pagoToken ? `${APP_URL}/pago/${pagoToken}` : null
  const label = esInvoice ? 'Invoice' : 'Proforma Invoice'

  const { error } = await resend.emails.send({
    from: FROM,
    to: clienteEmail,
    subject: `${label} ${proforma.numero} — Europartners International`,
    html: `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
        <div style="background:#162373;padding:20px">
          <h1 style="color:#ffffff;margin:0;font-size:20px">Europartners International</h1>
        </div>
        <div style="padding:24px">
          <p>Dear ${clienteNombre},</p>
          ${esInvoice
            ? `<p>Thank you for approving proforma <strong>${proforma.numero}</strong>. Please find attached your final invoice.</p>`
            : `<p>Please find attached our proforma invoice <strong>${proforma.numero}</strong> for your review.</p>`
          }
          <p><strong>Total ${proforma.incoterm}: ${formatUSD(total)}</strong></p>
          ${esInvoice ? '' : '<p>This proforma is valid for 15 days from the date of issue.</p>'}
          ${pagoUrl ? `
          <div style="text-align:center;margin:24px 0">
            <a href="${pagoUrl}"
               style="background:#d2cff7;color:#162373;padding:14px 32px;border-radius:8px;text-decoration:none;font-weight:bold;font-size:15px;display:inline-block">
              Upload payment proof
            </a>
          </div>` : ''}
          <p>Best regards,<br><strong>Deisy</strong><br>Europartners International<br>Panama City, Panama</p>
        </div>
      </div>
    `,
    attachments: [{
      filename: `${label.replace(' ', '-')}-${proforma.numero}.pdf`,
      // Resend espera el adjunto en base64 (nodemailer aceptaba el Buffer crudo)
      content: pdfBuffer.toString('base64'),
    }],
  })

  if (error) throw new Error(error.message)
}
