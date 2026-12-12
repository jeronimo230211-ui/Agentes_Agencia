# Europartners — Sistema de proformas, facturación y finanzas

**Estado:** 🟢 **Activo, en producción.** Es el proyecto más grande y de mayor antigüedad de la agencia (desde 2026-07-20, ~104 commits en `clients/europartners/`). Nunca había tenido `PROJECT.md` — este documento se escribe el 2026-12-03 reconstruyendo el estado real desde git log, migraciones, código y memoria de agentes, no desde una fuente ya existente.
**Fecha inicio:** 2026-07-20 (`ee9d125`, primer commit)
**Founder:** Jerónimo Álvarez — Nexora IA
**Cliente:** Europartners (importador/distribuidor de sanitarios, puertas PVC y productos relacionados). Contacto comercial: **Marta**. Operaciones/facturación: **Deisy**. Diseño/catálogo visual: **Laura** (rol diseñadora). Módulo de costeo desde China: **Emily**.

---

## Qué es

Sistema interno de gestión comercial para Europartners: cotización (proformas), aprobación del cliente, facturación, despachos/logística, finanzas y reportes — reemplaza un proceso que antes vivía en Excel/WhatsApp. No es un producto SaaS multi-tenant: es una app de cliente único, hecha a medida para el flujo real de Europartners.

## Stack técnico (confirmado en código)

| Capa | Tecnología |
|---|---|
| Frontend/App | Next.js 14.2.35 + TypeScript (`clients/europartners/app/`) |
| Hosting | Vercel — proyecto `europartners-global/europartners-demo` |
| DB | Supabase (PostgreSQL), 35 migraciones a hoy (`supabase/migrations/001` a `035`) |
| Dominio | `egispty.com` — agregado a Vercel, **DNS sin mover** (ver Pendientes) |
| Email | Resend (mismo mecanismo que usan los cron de backup) |
| PDF | Generación propia en React/PDF (proformas, facturas, fichas técnicas) |
| Content pipeline | Python, repo separado `clients/europartners/content-pipeline/` (fichas técnicas) |

No sigue el stack "simple" de referencia (Sheets + Apps Script) de la agencia — es un proyecto Next.js + Supabase desde el inicio, como Europartners siempre lo necesitó (múltiples roles, concurrencia, reportes).

---

## Qué está en producción hoy (módulos reales en el código)

Rutas de la app, `app/(app)/*` (requieren sesión; roles gatean qué ve cada uno):

- **`dashboard`** — gráficas, indicadores estratégicos, excepciones de facturación
- **`catalogo`** — catálogo interno de productos + ficha de detalle (`catalogo/[id]`)
- **`cotizador`** — armar proforma línea por línea (`cotizador/[id]` para editar)
- **`proformas`** — lista/gestión de proformas (anular, cambiar cliente, reenviar, exportar)
- **`proformas-china`** — módulo de Emily: cotización de costo desde China
- **`aprobacion`** — flujo de aprobación del cliente (vía token, sin login del cliente)
- **`facturador`** — vista de facturación sobre proformas aprobadas (incluye anulación)
- **`despachos`** — logística: booking, OTIF, pago de flete
- **`finanzas`** — Registro Maestro Vivo: pagos, deuda, condiciones comerciales
- **`clientes`** — alta/edición de clientes, condiciones por defecto, precios especiales
- **`solicitudes`** — solicitudes del cliente devueltas/editadas antes de convertir en proforma
- **`historial`** — trazabilidad de cambios por proforma
- **`reportes`** — tiempos por usuario y otros reportes operativos
- **`revision-atrasadas`** — pantalla nueva (2026-12-02) de avance real sobre las proformas atrasadas de 2026 (ver Pendientes)

API (`app/api/*`): además de los endpoints 1-a-1 con cada módulo de arriba, hay rutas públicas por token para flujos sin login (`aprobacion-cliente`, `aprobacion-token`, `pago/[token]`, `solicitud/[token]`, `solicitud-editar/[token]`, `emily/[token]`), un cron de backup (`api/cron/backup`), y `analyze-pi` (análisis de Purchase/Proforma Invoice, sin verificar su alcance exacto en esta sesión).

**No verificado en esta sesión:** no corrí la app ni confirmé en vivo que `egispty.com`/el deploy de Vercel responden hoy — lo documento desde código y migraciones, no desde una prueba en caliente.

---

## Línea de tiempo — hitos reales (por fecha de commit, no exhaustiva)

- **2026-07-20** — primer commit: app base + catálogo/email/alertas
- **2026-08-27** — piloto de fichas técnicas por categoría (Toilets)
- **2026-09-08** — Registro Maestro Vivo (pagos + módulo Finanzas), fases 2-3
- **2026-10-13** — fix de los 2 hallazgos bloqueantes de la primera auditoría de seguridad Supabase (inyección en `.or()` de solicitudes, fuga de costo/margen en aprobación-cliente); migración 006 de LexBarbería y Europartners auditadas el mismo día
- **2026-11-02** — **rebrand completo** al sistema de diseño de Marta + modo oscuro (`ced201a`), y una segunda ronda de **5 hallazgos de seguridad** corregidos (`93600e7`) el mismo día
- **2026-11-25** — fix de sidebar en escritorio (ajustes de UX recientes, serie de commits chicos)
- **2026-12-02** — migración 034 (instrumentación de uso interno: accesos y actor en despachos) + pantalla de avance de proformas atrasadas (migración 035, `79974ba`) — el trabajo más reciente a la fecha de este documento

## Migraciones de Supabase (35 a hoy — orden cronológico, qué resuelve cada una)

| # | Resuelve |
|---|---|
| 001 | Solicitudes (base del flujo cliente → solicitud → proforma) |
| 002 | Pago ligado a despacho |
| 003 | Columnas del catálogo FINAL |
| 004 | Rol analista + usuarios por email |
| 005 | Timestamp de estado de despachos |
| 006 | Tipo de precio en proforma (mayorista/detallista) |
| 007 | Rol diseñadora |
| 008 | Solicitud devuelta (con observación del cliente) |
| 009 | Aprobación del cliente |
| 010 | Dos tokens de precio |
| 011 | Dirección del cliente |
| 012 | Precios especiales por cliente |
| 013 | Revisión opcional |
| 014 | Fichas técnicas (estructura en Supabase) |
| 015 | Insurance en PDF |
| 016 | Incoterm/Freight/Insurance libres (texto, no solo catálogo cerrado) |
| 017 | Módulo Emily (piloto proformas China) |
| 018 | Defaults de condiciones comerciales por cliente |
| 019 | Anulación de factura |
| 020 | Descartar borrador |
| 021 | Tabla de pagos |
| 022 | Booking No. en despachos |
| 023 | Fix de vistas con `security definer` (hallazgo de seguridad) |
| 024 | Pago de flete ligado a despacho |
| 025 | Payment Terms |
| 026 | Visibilidad del catálogo (apagar productos/categorías) |
| 027 | Backups incluyen Storage |
| 028 | Descripción corta (catálogo/no saturar PDF) |
| 029 | Vistas de indicadores estratégicos |
| 030 | Auditoría Fase 1 — productos y clientes |
| 031 | Componentes por variante de color |
| 032 | Loop para número de proforma sin colisión |
| 033 | Snapshot de líneas enviadas al cliente |
| 034 | Instrumentación de uso interno (accesos y actor en despachos) — base del correo de uso interno, ver Pendientes |
| 035 | Revisión de proformas atrasadas 2026 |

---

## Decisiones de negocio importantes (con fecha)

- **Modelo comercial (confirmado 2026-10-29, por Jerónimo directamente a Marta):** Europartners paga un **retainer fijo de $1.000.000 COP/mes** que cubre el trabajo/tiempo de la agencia. Los **costos de operación técnica** (Vercel Pro ~$20 USD/mes, fichas técnicas ~$0.023 USD c/u vía Claude, imágenes IA ~$0.10 USD/producto vía Gemini) se pasan a Europartners **a costo real, sin margen de la agencia** — son gastos operativos, no un proyecto cobrable. Jerónimo corrigió explícitamente un cálculo previo de `solutions-architect` que proponía cobrar ~$2.180 USD con margen por el mismo trabajo. Cualquier cotización futura sobre Europartners debe separar estos dos conceptos.
- **Dominio `egispty.com` (diagnosticado 2026-11-02, pausado por falta de acceso):** agregado correctamente al proyecto de Vercel desde el 2026-10-04, pero el DNS en GoDaddy sigue apuntando a una plantilla Wix "Coming Soon" sin terminar. Plan ya listo (2 registros A → `76.76.21.21`, sin tocar nameservers, sin riesgo de email porque no hay MX). Pausado porque Jerónimo no tenía las credenciales de GoDaddy — **confirmar si ya las obtuvo**.
- **Reportes/indicadores (aprobado 2026-12-02):** dos correos automáticos separados vía Resend:
  1. **Correo semanal de operación** (facturación semana vs. anterior, cliente top, % fichas aprobadas, clientes sin actividad 90 días, alerta más urgente) → Marta, Deisy y Jerónimo, lunes 8am Colombia.
  2. **Correo de uso interno del aplicativo** (`actividad_interna_v`: accesos por usuario, días activos, despachos gestionados) → solo Jerónimo y Marta (Deisy explícitamente excluida). **Arranca el 2027-01-15**, no antes — la captura de accesos (migración 034, corrida 2026-12-02) recién empieza a acumular datos y necesita semanas de uso real.
  - **Construidos el 2026-12-03** (`agency-developer`): `app/api/cron/reporte-semanal/route.ts` y `app/api/cron/reporte-uso-interno/route.ts`, con sus funciones de armado/envío en `lib/email.ts` (`enviarReporteSemanal`, `enviarReporteUsoInterno`) y un helper nuevo `lib/fechas.ts` (semana de negocio lunes-domingo en America/Bogota). Destinatarios por **rol** (`admin`/`analista`/`operaciones` para el semanal; `admin`/`analista` para el de uso interno), no una lista de correos hardcodeada ni un env var nuevo — mapea exactamente a Marta/Deisy/Jerónimo hoy y se mantiene solo si cambian los roles. Reutilizan el mismo `CRON_SECRET` que ya existe en Vercel para `/api/cron/backup` — **no hay ningún secreto nuevo que pegar**. `vercel.json` ya tiene las 2 entradas nuevas (`0 13 * * 1` = lunes 8am Bogotá, UTC-5 sin horario de verano). El de uso interno corre el cron igual antes del 2027-01-15 pero no envía nada (responde 200, loguea el motivo) hasta esa fecha -- no hay que acordarse de activarlo a mano. **Pendiente para Jerónimo:** hacer deploy (push normal, nada manual en Vercel aparte del redeploy) y, cuando quiera, aprobar un envío real de prueba a Marta/Deisy -- no se mandó ningún correo real en esta sesión, solo se verificaron las consultas contra datos reales (dry-run de solo lectura).
- **Meta operativa 2026 (fecha límite 2026-12-30) — 91 proformas atrasadas, confirmado:** cifra calculada dos veces de forma independiente (2026-12-02, re-verificada el mismo día justo antes de construir `revision-atrasadas`, contra producción real, 0 inconsistencias entre ambos cálculos). Desglose por año: **1 de 2024, 32 de 2025, 58 de 2026** (proformas en estado `enviada`/`aprobada` que nunca avanzaron). La meta al 2026-12-30 es **solo Nivel 1**: corregir el estado a `facturada` o `anulada` — **no incluye** cerrar despacho/documentos de transporte, eso queda como "mejor esfuerzo" sin bloquear la fecha límite (decisión explícita de Jerónimo, 2026-12-03). La pantalla `revision-atrasadas` (migración 035, commit `79974ba` del 2026-12-02) es el instrumento construido para medir avance real contra esta meta.

---

## Content pipeline de fichas técnicas (`clients/europartners/content-pipeline/`)

Repo/carpeta separada de la app — genera el contenido (ES/EN + specs + plano con cotas) de las fichas técnicas antes de que la diseñadora monte la plantilla visual final.

**Lote original (232-238 productos, 6 categorías — `data/products_master.csv`, 238 filas):**

| Categoría | Total | Aprobados IA | No aprobados (`campos_sospechosos`) | Excluidos |
|---|---|---|---|---|
| PVC Doors | 174 | 171 | 0 | 3 |
| Toilets | 35 (+6 agregados después = 41 en el CSV) | 13 | **19** | 3 |
| Wash Down Toilets | 6 | 6 | 0 | 0 |
| Bathroom Sinks | 8 | 0 | 8 | 0 |
| Pedestal Washbasins | 8 | 2 | 6 | 0 |
| Urinals | 1 | 1 | 0 | 0 |

- **Los 19 Toilets no aprobados** (no 18 — verificado contra `output/lote-completo/fichas-toilets-pendientes-revision-manual.json`) quedan en borrador porque la IA no puede confirmar "confort/comfort height" cuando la fuente de fábrica solo dice "ADA height" (o viceversa) para ese código específico — regla dura del pipeline: no se infiere, se marca sospechoso. Afecta códigos como `HJB-3430H-BONE`, `HK802`, `M-101`, `M8004`, `TZ-0425HD`, `TZ-0429HS`, `TZ-1034`, `TZ-3430`, `TZ-4006S`, `TZ-4008S`, `TZ0420S-BONE`, `HK0426`, entre otros. **Requiere que alguien de fábrica/Marta/Deisy confirme altura real por código** — no es algo que el pipeline pueda resolver solo.
- **Conflicto `M8848` (sin resolver):** dos fuentes de fábrica distintas para el mismo código — el Excel dice "CUPC... COMFORT HEIGHT... 4.8L, 680x370x790mm" y `TECHNICAL SHEET - M8848.docx` dice "ONE PIECE ELONGATED ADA SIDE FLUSH TOILET, 720x420x740mm". No es diferencia de redondeo: son dos productos descritos de forma distinta. El pipeline, correctamente, no elige ninguna versión en silencio (regla documentada en `config/prompt-generacion.md`). Queda bloqueado hasta que fábrica/Marta confirme cuál ficha es la vigente.
- **Productos sin fuente de fábrica confiable: 6, confirmado** (re-verificado directamente contra `products_master.csv`, columna `fuente_recomendada`, 2026-12-03): **3** con `fuente_recomendada = NINGUNA` (`HK2347`, `HK2347BLACK`, `HK3430` — Toilets) + **3** con `fuente_recomendada = pdf_catalogo` sin specs estructuradas, solo foto/diseño genérico (`BARN-DOOR`, `MDF-PVC-FRAME`, `WPC-FRAME` — PVC Doors, `pdf_confianza` media/media_genérico). Los otros 4 que marqué inicialmente como "sin fuente" (`M-801`, `TZ-3430H 18 INCH`, `TZ-3430H 18 INCH BONE`, `TZ-3430RH`, todos con `fuente_recomendada = descripcion_producto_app`) **sí tienen fuente** — es la descripción que ya existía en Supabase, solo que no es docx/Excel/PDF de fábrica. No deberían contarse como "sin fuente". Error mío corregido.
- **Planos con cotas:** solo Toilets y Pedestal Washbasins (~49 productos, ~21% del catálogo) tienen plano técnico extraíble; el otro 79% (dominado por 174 puertas PVC) siempre muestra las medidas como texto. 18 planos confirmados buenos, 2 confirmados sin plano en ningún lado (`TZ-0420HS` y su BONE), 37 pendientes de revisión manual a la fecha de la última nota de memoria (2026-09-28 — **puede estar desactualizado, no reverificado en esta sesión**).

**Lote "Fase A" (categorías nuevas, posteriores al lote original — `data/_fase_a_candidatos.json`):** Countertop bathroom vanities (25 productos, todos con match en Excel), Mirrors (22), y además Bathtubs, Shower Enclosures, Sintered Stone Sinks, Smart Locks, Voltage Protectors (conteos no confirmados en esta sesión — el archivo es de ~2800 líneas y no se leyó completo). Hay 20 "fichas patrón" ya generadas en `output/patron-fase-a/`.

- **Las 4 decisiones de Fase A pendientes de confirmar por Jerónimo** (contenido exacto, no un misterio — solo falta su confirmación):
  1. **Smart Locks** — ¿se aprueba tratar "Medida de caja de empaque" como campo separado de "Dimensiones del producto" (que queda omitido para esta categoría)? Ya se le mostró un mockup visual.
  2. **Sintered Stone Sinks** — ¿campo único de texto libre, o dos campos fijos "nivel superior/inferior" para distinguir la serie `WD112xx` (muebles de dos niveles) de `SSINK-*` (una sola pieza)?
  3. **Countertop bathroom vanities** — ¿se confirma que cuando la celda de dimensiones del Excel no trae unidad explícita, se asume mm?
  4. **Voltage Protectors** — ¿está bien que `X1-19`/`X1-20` (accesorios sin specs de voltaje en la fuente) queden con la mayoría de sus campos marcados "no especificado"?
- **Mensaje a Marta sobre Cabinets:** sí está redactado y ya se le mostró a Jerónimo (2026-12-03). Lo pendiente es solo que él lo copie y lo envíe por WhatsApp — no falta redactarlo.
- **Actualización de precios de China (2026-12-03) — dry-run listo, pendiente de aprobación para escribir:** el archivo real es `UPDATED PRICE LIST FOR ALL RRODUCTS(2026.11.26).xlsx` (nombre con el typo "RRODUCTS" tal cual llegó de fábrica; las notas anteriores de esta sesión lo escribieron "PRODUCTS" por error). Hoja única "INODOROS", 57 filas de datos. `data-pipeline-engineer` extrajo, matcheó contra `productos.codigo` (campo real confirmado en `supabase/schema_v2.sql`, es el mismo `precio_fob_usd` que ya usan `backfill-costo-china-catalogo.js`/`_auditoria-costo-china-readonly.js`) y corrió el dry-run:
  - **55 de 57 filas aplicables** (34 productos base con código propio + 14 variantes BONE, matcheadas por el sufijo `-BONE` que el catálogo YA usa consistentemente — verificado en los 14 casos antes de asumirlo, no es una suposición nueva — + 9 repuestos `PART-001..009`, estos últimos sin ningún cambio real de precio).
  - **0 cambios ≥30%.** Los dos cambios más grandes: `173A` +16.97% (24.75→28.95) y `HK2219H` +12.99% (38.5→43.5). El resto está entre 0% y ~6%.
  - **2 casos para decisión humana, no tocados:** fila 16 código fuente `HJB-0426` no existe en Supabase — hay dos candidatos parecidos por descripción (ADA 4.8L BONE) pero con código distinto, `HK0426` ($34.8 actual) y `HK0426 BONE` ($40.5 actual) — ninguno es igual al código de la fuente, así que no se asumió cuál es. Fila 49 (`TT-1506-BONE`) sí matchea pero la fuente trae el precio vacío, no se actualiza.
  - Script: `scripts/migrate-excel/fix-precio-fob-pricelist-2026-11-26.js` (dry-run por defecto, `--write` pendiente de aprobación de Jerónimo).
  - **Parte 2 (importador masivo reusable) diseñada y entregada** a Jerónimo: formato de plantilla xlsx, reglas de validación y flujo completo, lista para pasar a `ui-ux-designer` → `agency-developer`. Referencia de validación: `scripts/migrate-excel/reference-validacion-importador-precios-china.js`.

---

## Pendientes reales abiertos (a 2026-12-03, lo que pude confirmar + lo que no)

**Confirmado en código/git/memoria:**
1. **Dominio `egispty.com`** — DNS sin mover, pausado por falta de acceso a GoDaddy (ver Decisiones arriba).
2. **19 Toilets** (no 18) con fichas en borrador por ambigüedad confort/ADA — requieren confirmación de fábrica/Marta por código.
3. **Conflicto `M8848`** sin resolver — dos fichas de fábrica contradictorias.
4. **Discrepancia de seguridad sin resolver:** el `CLAUDE.md` global de la agencia (prioridad #1 actual) dice que falta "desplegar el fix de seguridad (oct-2026)" de Europartners, pero la memoria del 2026-10-13 dice que el fix **ya se desplegó** (commit `4f17673`, confirmado el mismo día) y que solo quedaba "probar una aprobación real de punta a punta". **Esta sesión no resuelve esa contradicción** — alguien debe confirmar si el `CLAUDE.md` global está desactualizado o si hubo una regresión.
5. **Pendiente de la auditoría del 13-oct, nunca marcado como cerrado:** revisar si "Allow new users to sign up" está apagado en Supabase Auth (migración 028 de `es_staff()` propuesta, sin confirmar si se aplicó — el 028 real que existe en el repo es "Descripción corta", número distinto al que menciona esa nota vieja de memoria, así que **esa recomendación específica puede estar desalineada con el estado real de las migraciones** — revisar a mano).
7. **~37 productos del lote original** pendientes de revisión manual de plano técnico, según la última nota de memoria (2026-09-28, sin reverificar).

**Resueltos el 2026-12-03 (contexto directo de la sesión de trabajo de ese día, confirmados — ya no están "sin verificar"):**
8. Las 4 decisiones de Fase A — contenido exacto documentado arriba (Smart Locks, Sintered Stone Sinks, Countertop vanities, Voltage Protectors). **Siguen pendientes de que Jerónimo las confirme**, pero el contenido ya no es un misterio.
9. El mensaje a Marta sobre Cabinets — ya redactado y mostrado a Jerónimo. Pendiente es solo que él lo envíe por WhatsApp.
10. La cifra de 91 proformas atrasadas — confirmada con desglose por año y con el alcance exacto de la meta (Nivel 1 solamente). Ver "Decisiones de negocio" arriba.
11. "6 productos sin fuente" — **6 es la cifra correcta**, re-verificada contra el CSV el 2026-12-03: `HK2347`, `HK2347BLACK`, `HK3430` (fuente `NINGUNA`) + `BARN-DOOR`, `MDF-PVC-FRAME`, `WPC-FRAME` (fuente `pdf_catalogo` sin specs estructuradas). Mi conteo inicial de "7" fue un error: incluía 4 Toilets (`M-801`, `TZ-3430H 18 INCH`, `TZ-3430H 18 INCH BONE`, `TZ-3430RH`) que sí tienen fuente (`descripcion_producto_app`, la descripción ya existente en Supabase) — no cuentan como "sin fuente".
12. "Actualización de precios de China" — **dry-run completo y entregado** (2026-12-03): 55/57 filas aplicables, 0 cambios ≥30%, 2 casos sin tocar para decisión humana (`HJB-0426` sin match, `TT-1506-BONE` con precio vacío en la fuente). Falta la aprobación de Jerónimo para corres `--write`. Propuesta del importador masivo para Deisy/Marta ya diseñada, pendiente de pasar a `ui-ux-designer`.
13. **Correo de uso interno + correo semanal de operación — CONSTRUIDOS** (2026-12-03, `agency-developer`): ver detalle completo en "Decisiones de negocio" arriba. Falta solo deploy + que Jerónimo apruebe un primer envío real de prueba.

**Resuelto el 2026-12-03 (noche, `agency-developer`):**
16. **Importador masivo de precios de China — construido completo** (Parte 2 del pipeline de precios, diseño ya aprobado por Jero el mismo día, ver "Decisiones de negocio"). Entrada: botón **"Actualizar precios"** en `/catalogo` (junto a "+ Nuevo producto", borde no relleno; visible para `admin`/`analista`/`operaciones`, oculto para `diseñadora` — mismo criterio que `/revision-atrasadas`), lleva a `/catalogo/precios-china` (hereda el gate de `middleware.ts` por el prefijo `/catalogo` ya existente, no se tocó `PROTECTED_PATHS`). 3 pantallas en un solo componente (`app/(app)/catalogo/precios-china/page.tsx`) con los 4 estados cada una, mobile-first (tarjetas + `SeccionColapsable` en 375px, `DataTable` en desktop), barra de acción fija, modal de confirmación para cambios ≥30%.
    - **Archivos nuevos:** `app/api/catalogo/precios-china/{plantilla,validar,aplicar}/route.ts`, `app/(app)/catalogo/precios-china/page.tsx`. Reusados tal cual (ya existían de un intento anterior sin terminar, retomados): `components/ui/FileDropzone.tsx`, `lib/preciosChinaImport.ts` (lógica de validación), `supabase/migrations/036_rpc_aplicar_precios_china.sql` (RPC transaccional todo-o-nada).
    - **Fix de correctitud encontrado en el dry-run:** `lib/preciosChinaImport.ts` ya traía el comentario correcto ("un código descontinuado también es error, no se reactiva solo") pero el código no lo implementaba — un código que matcheaba un producto `descontinuado`/`pendiente` se dejaba pasar como editable. Corregido: ahora un match contra un producto que no está `estado='activo'` se trata igual que "código no existe" (mismo motivo `codigo_no_existe`). Este bulk import nunca debe tocar el precio de un producto no-activo ni reactivarlo implícitamente. Se agregó `estado` a `ProductoCatalogo` y al `select` de `/validar`.
    - **Decisión de diseño no explícita en la spec, documentada en el código:** la validación ESTRUCTURAL del archivo (extensión/.xlsx, corrupto, columnas, hoja vacía — los 4 errores de la Pantalla A) se hace en el navegador con la misma librería `xlsx` ya usada en `/revision-atrasadas`, ANTES de llamar al servidor. Solo si pasa esas 4 validaciones se manda `{ filas }` ya parseadas (JSON, no el archivo binario) a `POST /validar`, que hace la validación de NEGOCIO contra un snapshot fresco de `productos`. Esto evita un viaje al servidor por un archivo obviamente malo y permite que "Reintentar" en el error de red de la Pantalla B no pida resubir el archivo (las filas ya parseadas quedan en memoria del navegador).
    - **Pantalla C nunca tiene un estado de error propio:** la RPC `aplicar_precios_china` es transaccional todo-o-nada (si falla, Postgres revierte TODO), así que un fallo en `/aplicar` siempre significa "0 cambios aplicados" — el error se muestra de vuelta en la Pantalla B (con el lote de cambios intacto para reintentar), nunca en una Pantalla C a medias.
    - Extensión aditiva a `components/ui/DataTable.tsx`: prop opcional `rowClassName` (fondo sutil por fila según estado) — no rompe ningún uso existente del componente.
    - **Verificado:** `tsc --noEmit` y `eslint` sobre todo el proyecto, limpios (los únicos warnings/errores restantes son preexistentes, en archivos no tocados por esta tarea — confirmado por `git status`). No se corrió `npm run build` completo: había **3 procesos `next dev` corriendo en paralelo** sobre esta misma carpeta local (mismo hallazgo ya registrado más abajo, siguen sueltos). Dry-run de solo lectura contra Supabase real (`_check-precios-china-import-readonly.mjs`, borrado después de usarlo): 538 productos activos (plantilla genera bien, categorías resuelven, solo 4 productos activos sin categoría), 553 productos en total, validación probada contra un archivo sintético con 6 casos (sin cambio, cambio ≥30%, código inexistente, duplicado ambiguo, código descontinuado) — los 5 casos esperados dieron el resultado correcto. La RPC `aplicar_precios_china` todavía NO existe en Supabase (confirmado al llamarla con un batch vacío, que no escribe nada): falta correr la migración 036.
    - **No se probó en el navegador con sesión real** (subir un archivo de verdad por el dropzone, ver las 3 pantallas en pantalla, 375px real) — los 3 `next dev` activos hacían riesgoso tocarlos sin permiso, y la sesión de Playwright compartida de esta sesión solo tiene sesión contra producción (que todavía no tiene este código). **Pendiente real:** QA de punta a punta con sesión real antes de que Deisy/Marta/Emily dependan de este flujo para el próximo lote de precios de fábrica.
    - **Pendiente para Jerónimo:** correr la migración 036 a mano en el SQL Editor de Supabase (instrucciones de verificación paso a paso dentro del archivo) — sin esto, el botón "Aplicar N cambios" de la Pantalla B falla con un 500 claro ("No se aplicó ningún cambio: ..."), nunca un error silencioso. Después de correrla, probar con un archivo real pequeño antes de usarlo para el lote completo de 55 filas pendiente (ver "Actualización de precios de China" en Decisiones de negocio).
    - **Commiteado y desplegado (2026-12-06, `agency-developer`):** commit `88744d7` (`feat(europartners): importador masivo de precios de China en catalogo`), pusheado a `master`. Deploy a producción vía `npx vercel --prod --yes` (no hay integración Git-Vercel, el deploy siempre es manual) — `dpl_3ZZXTNHsAyJ4NVRbQcQZQ7MUDTj4`, `READY`, build limpio (27s), confirmado en caliente contra `https://europartners-demo.vercel.app`: `GET/POST /api/catalogo/precios-china/{plantilla,validar}` devuelven 401 sin sesión (no 500, no abiertos). `tsc --noEmit` y `eslint` limpios sobre el working tree completo justo antes del commit (0 errores; los 2 únicos warnings son preexistentes en `catalogo/page.tsx`, fuera de las líneas tocadas). No se corrió `npm run build` local — seguían los mismos 3 `next dev` activos en 3000/3001/3002; Vercel construye en contenedor limpio y no se ve afectado. **Pendiente real sigue siendo el mismo:** QA de punta a punta con sesión real (usuario QA, ver punto 18 abajo) antes de que el equipo dependa de este flujo.

**Resuelto el 2026-12-03 (tarde, `agency-developer`):**
15. **Export a Excel de `/revision-atrasadas`** — Jerónimo pidió poder descargar en Excel el mismo avance que muestra la pantalla. Implementado **client-side** (no se creó un endpoint nuevo): `app/(app)/revision-atrasadas/page.tsx` genera el `.xlsx` en el navegador con la librería `xlsx` (ya era dependencia del proyecto, reusada — no se duplicó) a partir de los mismos datos que ya trajo `/api/revision-atrasadas`, sin recalcular nada (ritmo/proyección sigue viviendo solo en la API). Exporta SIEMPRE las 91 (pendientes + resueltas), no solo el tab activo en pantalla. Columnas: Proforma, Cliente, Fecha, Valor (USD) (mismo criterio que `/api/proformas/export`: `total_cif_usd ?? total_fob_usd`, cada proforma solo trae lleno el de su incoterm), Estado original, Estado actual, Resuelta (Sí/No), Tipo de resolución (Facturada/Anulada/-), Días desde que se detectó. Nombre de archivo con la fecha de negocio de la API (`datos.resumen.hoy`, zona Bogotá), no la fecha local del navegador: `revision-proformas-atrasadas-<fecha>.xlsx`.
    - Único cambio en `app/api/revision-atrasadas/route.ts`: se agregaron 3 campos puramente informativos al array `resueltas` que la API ya devuelve (`total_fob_usd`, `detectada_en`, `dias_desde_deteccion`) — antes solo venían en `pendientes_por_cliente`. Necesarios para que el Excel tenga valor FOB y antigüedad también de las proformas ya resueltas. **No se tocó ningún cálculo de ritmo/proyección/meta existente.**
    - Verificado con un script de solo lectura (borrado después de usarlo) contra Supabase real: 91 filas en la vista, 91 pendientes, 0 resueltas (consistente con el estado documentado arriba), 91 filas construidas para el Excel, 0 filas sin valor USD, 0 días-desde-detección inválidos. `tsc --noEmit` y `eslint` sobre los 2 archivos tocados: limpios. **No se corrió `npm run build`** — había 3 procesos `next dev` corriendo en paralelo sobre esta misma carpeta (puertos 3000/3001/3002, confirmados Europartners) y una build completa los corrompe (ver advertencia ya registrada arriba); no se probó el botón en vivo en el navegador por esto (la sesión de Playwright compartida solo tenía sesión en producción, que no tiene este código todavía). **Pendiente real:** QA visual del botón con sesión real (clic real, confirmar que el navegador descarga el archivo, abrirlo en Excel) antes de que Marta/Deisy dependan de él.
    - **Commiteado y desplegado (2026-12-06, `agency-developer`):** Jerónimo aprobó explícitamente el commit/push/deploy de esta feature (bloqueantes de permisos de las RPC ya resueltos, ver punto 17). Commit `375223e` (`feat(europartners): exportar a Excel el avance de proformas atrasadas`), pusheado a `master` junto con el importador de precios de China (commit `88744d7`, ver arriba). Deploy a producción vía `npx vercel --prod --yes` — `dpl_3ZZXTNHsAyJ4NVRbQcQZQ7MUDTj4`, `READY`, build limpio, verificado en caliente que `https://europartners-demo.vercel.app/revision-atrasadas` y `/api/revision-atrasadas` responden (200 y 401-sin-sesión respectivamente, no 500). **El bug BUG-001 de la ronda de QA anterior (`/revision-atrasadas` fuera de `PROTECTED_PATHS`) sigue sin corregir** — no era parte del alcance de esta tarea, confirmado que persiste en producción tras este deploy. **Pendiente real sigue siendo el mismo:** QA visual con sesión real antes de que Marta/Deisy dependan del botón para la meta de 91 proformas atrasadas.

**14. [RESUELTO 2026-12-12]** QA de punta a punta sobre el importador de precios de China recién desplegado — encontró BUG-002 (ver arriba, corregido y desplegado el mismo día) y confirmó que BUG-001 ya está cerrado en producción.

**Hallazgo operativo (2026-12-03, `agency-developer`):** al momento de construir los correos de reportes había **3 procesos `next dev` corriendo en paralelo** sobre esta misma carpeta local (no es un problema de producción/Vercel, solo del equipo local de Jerónimo). Correr `npm run build` con eso activo corrompió `.next` dos veces (coincide con la advertencia ya registrada en memoria del agente). No se mataron esos procesos sin permiso. Se verificó el código nuevo con `tsc --noEmit` + `eslint` (ambos limpios) y se confirmó en caliente contra uno de los `next dev` ya corriendo que las 2 rutas nuevas cargan bien y devuelven 401 sin `CRON_SECRET` — pero **no se corrió el `npm run build` completo**. Esto no bloquea el deploy real (Vercel construye en un contenedor limpio, no se ve afectado por esto), pero sí vale la pena cerrar esos `next dev` sueltos en algún momento para evitar perder trabajo en otra sesión.

**17. [RESUELTO 2026-12-06] Migración 036 verificada (`supabase-architect`) — SÍ está corrida; el bug de permisos encontrado en el proceso quedó cerrado con la migración 037, que Jerónimo confirmó haber corrido en producción. `agency-developer` hizo commit/push/deploy de ambas features sobre esa base (ver detalle en "Commiteado y desplegado" dentro de cada feature arriba). Detalle original del hallazgo, para referencia:**
- La función `aplicar_precios_china` existe en producción, firma correcta (`jsonb, uuid, date`), sin error de sintaxis — confirmado con una invocación de solo lectura (`p_cambios: []`, que la propia función trata como no-op garantizado, devuelve 0 sin tocar nada) usando la clave de servicio.
- **Hallazgo de seguridad (BLOQUEANTE):** la misma prueba con la clave pública (anon/publishable) del proyecto **también** devolvió 200/0, sin error de permiso — el `revoke execute ... from public` de la migración 036 NO bloquea a `anon`/`authenticated`, porque Supabase otorga EXECUTE sobre funciones de `public` directo a esos dos roles (no a través de PUBLIC) — `revoke ... from public` no los toca. Se confirmó que **no es exclusivo de la 036**: la misma prueba contra `snapshot_lineas_proforma_enviada` (migración 033, mismo patrón de bloqueo) dio el mismo resultado. Impacto real hoy contenido (no explotado): ninguna de las dos funciones es `security definer`, así que lo que de verdad decide si pueden escribir es el RLS de `productos`/`proforma_lineas_snapshot` (solo `read_auth`+`service_all`, sin policy de escritura para `anon`) — una llamada real de `anon` con datos reales fallaría igual (0 filas afectadas → `raise exception`). Pero es un control de seguridad roto en el diseño, no solo una curiosidad: si algún día se agrega una policy de escritura más permisiva a esas tablas, el hueco se vuelve explotable de inmediato sin que nadie lo note.
- **Fix ya escrito, pendiente de correr:** `supabase/migrations/037_fix_grants_funciones_rpc_anon.sql` — revoca EXECUTE explícitamente de `public, anon, authenticated` (no solo `public`) en ambas funciones y confirma el grant a `service_role`. Instrucciones de verificación paso a paso dentro del archivo.
- **Para toda función RPC nueva de este repo de aquí en adelante:** el patrón correcto es `revoke execute on function X from public, anon, authenticated; grant execute on function X to service_role;` — no alcanza con `from public` solo.

**18. [RESUELTO 2026-12-06, confirmado por Jerónimo] Usuario de prueba para QA.** `supabase/seed-usuario-qa-test.sql` (`supabase-architect`) — crea `qa-test@europartners.local`, rol `operaciones` (el único rol existente que da acceso a `/revision-atrasadas` sin darlo también a `/finanzas` — ver razonamiento completo en la cabecera del archivo; trade-off conocido: también hereda `/facturador` y `/proformas-china`), `usuarios.email` deliberadamente `NULL` para quedar excluido de los correos automáticos por rol (reporte semanal, uso interno, alertas de backup) sin importar el rol. Jerónimo confirmó haber creado el usuario en Authentication → Users y corrido el seed. **Nota de esta sesión (2026-12-06, `agency-developer`):** el archivo del seed sigue sin commitear — quedó fuera del alcance de esta tarea (que era específicamente las 2 features de export/importador), no se commiteó junto con ellas. Si se quiere en el repo como registro histórico (igual que las migraciones 036/037), falta un commit aparte — no tiene secretos (UUID es placeholder, sin contraseña).

---

## Roadmap / próximos pasos sugeridos

- [ ] Jerónimo: confirmar las 4 decisiones de Fase A (Smart Locks, Sintered Stone Sinks, Countertop vanities, Voltage Protectors — contenido exacto arriba) y enviar el mensaje ya redactado a Marta sobre Cabinets.
- [ ] Resolver la contradicción del punto "fix de seguridad: ¿desplegado o no?" antes de tratarlo como prioridad #1 vigente del `CLAUDE.md` global.
- [x] (2026-12-12, `qa-tester-agencia`) Pasada de QA sobre `revision-atrasadas` y el flujo de login — BUG-001 confirmado cerrado en producción. Ver "QA" abajo.
- [ ] Resolver M8848 y los 19 Toilets ambiguos con fábrica/Marta antes de aprobar sus fichas.
- [ ] Retomar `egispty.com` en cuanto Jerónimo tenga acceso a GoDaddy.
- [x] (2026-12-03) Correo semanal de operación + correo de uso interno — construidos, ver detalle en "Decisiones de negocio". Falta deploy y un primer envío real de prueba aprobado por Jerónimo.
- [ ] Jerónimo: revisar el dry-run de precios de China (55/57 aplicables, 0 cambios ≥30%) y aprobar `node fix-precio-fob-pricelist-2026-11-26.js --write` en `scripts/migrate-excel/`. Decidir qué hacer con `HJB-0426` (sin match) y `TT-1506-BONE` (precio vacío en la fuente) — probablemente preguntarle a fábrica/Marta.
- [x] (2026-12-03, `ui-ux-designer` + `agency-developer`; **commiteado/desplegado 2026-12-06**; **QA de punta a punta 2026-12-12**) Importador masivo de precios de China — diseñado, construido, probado con dry-run real y en producción (commit `88744d7`). QA lo probó de punta a punta y encontró BUG-002 (categoría siempre vacía), **corregido y desplegado el mismo día** — ver detalle arriba.
- [x] (2026-12-12, `agency-developer`) **BUG-003 corregido y desplegado** — mismo patrón roto que BUG-002 (`categoriaJoin?.[0]` sobre un embed `categoria:categorias_producto(nombre)` que en runtime PostgREST devuelve como objeto, no array) en `app/api/productos/[id]/ficha-pdf/route.ts` y `app/api/productos/[id]/ficha-pdf-publica/route.ts`. Causaba que el PDF de ficha técnica (interno y público) siempre mostrara la categoría vacía. Fix: cast directo al shape real (`{ nombre: string } | null`, sin `[0]`), igual que `precios-china/plantilla` y `validar`. Verificado contra Supabase real (producto `337A`, categoría "Countertop bathroom vanities"): el embed llega como objeto y el PDF generado con `generarPDFFichaTecnica` ya trae la categoría poblada en el texto extraído — confirmado antes y después del fix. `tsc --noEmit` y `eslint` limpios. Commit `6df317d`, pusheado a `master`. Deploy a producción vía `npx vercel --prod --yes` — `dpl_BrstUUYXRFJv2QWf7LrnX5oDXckz`, `READY`, build limpio (30s), confirmado en caliente: `GET /api/productos/[id]/ficha-pdf` y `ficha-pdf-publica` devuelven 401 sin sesión/token (no 500) contra `https://europartners-demo.vercel.app`.
- [ ] Avanzar Nivel 1 de las 91 proformas atrasadas (1 de 2024, 32 de 2025, 58 de 2026) hacia `facturada`/`anulada` antes del 2026-12-30.
- [x] (2026-12-03, `agency-developer`; **commiteado/desplegado 2026-12-06**) Botón "Descargar Excel" en `/revision-atrasadas` — ver detalle abajo. Falta QA visual con sesión real.
- [ ] `qa-tester-agencia`: QA de punta a punta con el usuario `qa-test@europartners.local` (rol `operaciones`, ya creado y confirmado por Jerónimo) sobre las 2 features recién desplegadas — export a Excel de `/revision-atrasadas` y el importador de `/catalogo/precios-china` — antes de que Deisy/Marta/Emily dependan de ellas.

---

## QA — 2026-12-03 (revisión de `revision-atrasadas` + login + despachos, antes de que Marta/Deisy dependan de los números)

`qa-tester-agencia` revisó el código (estático) y el estado real de producción (consultas de solo lectura a Supabase con `SUPABASE_SERVICE_KEY`, y Playwright contra `https://europartners-demo.vercel.app`, el deploy real de Vercel para este proyecto — no se encontró evidencia de que `egispty.com` ya resuelva ahí). No se usaron credenciales de Marta/Deisy/Jerónimo ni se creó ningún usuario de prueba — ver bloqueo abajo.

**Confirmado, cierra preguntas abiertas en este documento:**
- Migraciones 034 y 035 **sí corrieron en producción** (`accesos_usuario`, `actividad_interna_v`, `revision_proformas_atrasadas_2026`, su vista `_v`, y `actualizado_por` en `despachos`/`usuarios` existen y responden).
- La cifra de **91 proformas atrasadas queda confirmada** contra el baseline real (`revision_proformas_atrasadas_2026` tiene exactamente 91 filas) — cierra el punto 10 de "Pendientes reales abiertos".
- La captura de accesos **ya está funcionando de verdad**: hay filas reales de Deisy, Marta y Jerónimo en `accesos_usuario` del 2 y 3 de dic (no hubo que simular nada, el equipo ya la generó solo con uso normal).
- A hoy: 0 de las 91 resueltas todavía (apenas arrancó la medición) — coherente con que se desplegó el 2026-12-02.

**BUG-001 [CERRADO en producción, confirmado 2026-12-12 por QA]:** la ruta `/revision-atrasadas` (y `/clientes`, preexistente) quedó fuera de `PROTECTED_PATHS` en `middleware.ts`. QA confirmó en esta misma pasada de 2026-12-12 que ambas rutas ya redirigen a `/login` sin sesión en producción — cerrado, no requirió trabajo adicional de esta sesión (el fix ya se había desplegado en una entrega anterior, sin un commit explícito registrado aquí con ese título; si se necesita el commit exacto, buscar en `git log -- clients/europartners/app/middleware.ts`).

**BUG-002 [CORREGIDO Y DESPLEGADO 2026-12-12, `agency-developer`]:** la columna "Categoría" salía siempre vacía en la plantilla descargable y en la pantalla de validación del importador de precios de China (`/catalogo/precios-china`). Causa raíz confirmada contra Supabase real (lectura directa, no solo inferencia): PostgREST devuelve el embed many-to-one `categoria:categorias_producto(nombre)` como un **objeto**, no un array (ej. `{"categoria": {"nombre": "Shower Enclosures"}}`), igual que en `/api/productos` y el frontend del catálogo (`p.categoria?.nombre`). El código de estas 2 rutas lo desempaquetaba con `p.categoria?.[0]?.nombre`, que sobre un objeto da `undefined` siempre.
  - **Fix:** `app/api/catalogo/precios-china/plantilla/route.ts` y `app/api/catalogo/precios-china/validar/route.ts` — el tipo `categoria` se mantiene como array únicamente porque así lo infiere `tsc` sobre el cliente de Supabase sin tipos generados (si se tipa como objeto, `fetchAllRows<T>` no compila contra lo que la consulta real devuelve según tsc). Al **consumir** el valor se castea explícitamente al shape real (`as unknown as { nombre: string } | null`) y ya no se desempaqueta con `[0]`. El comentario que justificaba el `[0]` (afirmando el comportamiento contrario al real) se corrigió para no volver a confundir a otro desarrollador/agente.
  - **Verificado:** `tsc --noEmit` y `eslint` limpios sobre los 2 archivos (y sobre el proyecto completo). Prueba de lectura directa contra Supabase real con la misma lógica del fix: categoría poblada correctamente (`"Shower Enclosures"`) en 5 productos de prueba.
  - **Hallazgo relacionado, fuera de alcance de este fix — queda abierto como BUG-003:** el mismo patrón roto (`categoriaJoin?.[0] ?? null` sobre un embed que en runtime es objeto, no array) existe también en `app/api/productos/[id]/ficha-pdf/route.ts` y `app/api/productos/[id]/ficha-pdf-publica/route.ts` — el PDF de ficha técnica (interno y público) probablemente muestra siempre la categoría vacía por la misma causa raíz. No se tocó: no estaba en el alcance pedido. **Recomendado:** aplicar el mismo fix (cast al shape real, sin `[0]`) en esos 2 archivos.
  - **Commiteado y desplegado (2026-12-12, `agency-developer`):** commit `f9c54db` (`fix(europartners): categoria vacia en importador de precios de China`), pusheado a `master`. Deploy a producción vía `npx vercel --prod --yes` — `dpl_5RoXrCVR6wfr48qZAipzR6h3yrB9`, `READY`, build limpio (44s), confirmado en caliente contra `https://europartners-demo.vercel.app`: `GET /api/catalogo/precios-china/plantilla` y `POST /api/catalogo/precios-china/validar` devuelven 401 sin sesión (no 500, deploy vivo).

**Bloqueo real para cerrar el QA al 100%:** no hay ningún usuario de prueba en `usuarios` (solo existen Deisy, Marta, Jerónimo, Laura — las 4 cuentas reales). Sin credenciales de prueba no se pudo: (a) ver la pantalla `/revision-atrasadas` autenticada con datos reales en 375px/escritorio, (b) crear/editar un despacho de prueba para confirmar `actualizado_por` desde la UI (el código y su fallback sí se revisaron y están correctos), (c) confirmar visualmente los 4 estados con sesión real. **Pendiente para Jerónimo:** aprobar un usuario de prueba (rol `operaciones` o `analista`, activo solo durante el QA) o dar una ventana para probar él mismo con logs en vivo.

**Revisado y correcto (código + datos reales), sin bugs:** roles de acceso de `/api/revision-atrasadas` y del ítem de sidebar coinciden (`admin`, `analista`, `operaciones`; excluye `diseñadora`); los 4 estados (vacío/cargando/error/éxito) están implementados y la API nunca devuelve 200 con datos falsos si la vista falla (500 real); manejo de timezone Bogotá cuidadoso y comentado; `despachos` POST/PATCH escriben `actualizado_por` con reintento sin esa columna si la migración no ha corrido (ver `lib/migracionPendiente.ts`); link a `/cotizador/[id]` apunta a una ruta protegida real (confirmado con un `proforma_id` real del baseline).

Siguiente QA: repetir con sesión real apenas haya credenciales de prueba, enfocado en 375px + los 4 estados con datos reales + guardado de despacho de prueba.

---

## Cómo actualizar este documento

Este `PROJECT.md` se construyó una sola vez (2026-12-03) reconstruyendo meses de trabajo sin registro — no vuelva a pasar. Cada sesión de trabajo sobre Europartners debe:
1. Leer este archivo antes de empezar.
2. Anotar aquí, con fecha, cualquier decisión de negocio, pendiente cerrado o nuevo hallazgo — en el momento, no al final del proyecto.
