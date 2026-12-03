'use client'

import { useEffect, useLayoutEffect, useState } from 'react'
import Sidebar from '@/components/Sidebar'
import Topbar from '@/components/Topbar'
import { supabase } from '@/lib/supabase'

const SIDEBAR_STORAGE_KEY = 'ep_sidebar_visible'

// Fuera del componente a propósito: este layout se queda montado mientras el
// usuario navega entre rutas hijas de (app) (Next.js no lo remonta en cada
// cambio de página dentro del mismo grupo), así que un useEffect normal ya
// corre "una vez por sesión" y no en cada navegación. Esta bandera de módulo
// es un cinturón extra para que, en dev, el doble efecto de StrictMode no
// dispare dos requests -- en prod da igual porque `unique(usuario_id, dia)`
// en la tabla deduplica de todos modos.
let accesoYaRegistrado = false

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const [sidebarVisible, setSidebarVisible] = useState(true)
  const [loaded, setLoaded] = useState(false)

  // useLayoutEffect (no useEffect) -- corre antes del primer paint, para que
  // en mobile no se llegue a ver ni un frame del drawer + backdrop abiertos
  // antes de cerrarse solo.
  useLayoutEffect(() => {
    try {
      const raw = localStorage.getItem(SIDEBAR_STORAGE_KEY)
      if (raw !== null) {
        setSidebarVisible(raw === '1')
      } else if (window.innerWidth < 768) {
        // Primera visita, sin preferencia guardada: en mobile el drawer
        // arranca cerrado (BUG-003) -- si no, el primer load siempre tapa
        // la pantalla con el menú en vez de mostrar el contenido.
        setSidebarVisible(false)
      }
    } catch {}
    setLoaded(true)
  }, [])

  useEffect(() => {
    if (!loaded) return
    try {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, sidebarVisible ? '1' : '0')
    } catch {}
  }, [sidebarVisible, loaded])

  // BUG-A: si la sesión ya está abierta y alguien reduce el viewport (o gira
  // una tablet/convertible) sin recargar, el sidebar se queda fijo tapando
  // la pantalla en mobile. matchMedia + su evento 'change' solo dispara al
  // cruzar el breakpoint, no en cada pixel de resize.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const mql = window.matchMedia('(max-width: 767px)')
    const handleBreakpointCross = (e: MediaQueryListEvent) => {
      if (e.matches) setSidebarVisible(false)
    }
    mql.addEventListener('change', handleBreakpointCross)
    return () => mql.removeEventListener('change', handleBreakpointCross)
  }, [])

  // Instrumentación de uso interno (migración 034, pendiente de correr en
  // producción -- Jero mide si el equipo entra a diario). Un evento por
  // usuario por día en `accesos_usuario`; `dia` tiene default en la propia
  // tabla, no hace falta mandarlo. Si la tabla todavía no existe (o
  // cualquier otro error), esto SIEMPRE falla en silencio: medir uso nunca
  // puede tumbar el acceso real de nadie a la app.
  useEffect(() => {
    if (accesoYaRegistrado) return
    accesoYaRegistrado = true
    ;(async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession()
        if (!session) return
        // supabase-js no lanza por un error de PostgREST (ej. "relation
        // accesos_usuario does not exist" si la 034 no ha corrido) -- resuelve
        // con { error } en vez de rechazar. Por eso se revisa `error` aquí
        // también, no solo el catch: así queda en consola para diagnosticar,
        // sin que nada de esto llegue a romper la carga de la app.
        const { error } = await supabase
          .from('accesos_usuario')
          .upsert({ usuario_id: session.user.id }, { onConflict: 'usuario_id,dia', ignoreDuplicates: true })
        if (error) console.warn('accesos_usuario: no se pudo registrar el acceso (¿falta correr la migración 034?)', error.message)
      } catch {
        // error de red u otro imprevisto -- silencioso a propósito, nunca debe afectar la UI.
      }
    })()
  }, [])

  return (
    <div className="flex min-h-screen">
      {sidebarVisible && <Sidebar onClose={() => setSidebarVisible(false)} />}
      <div className="flex-1 flex flex-col overflow-auto min-w-0">
        <Topbar
          sidebarVisible={sidebarVisible}
          onToggleSidebar={() => setSidebarVisible(v => !v)}
        />
        <main className="flex-1">
          {children}
        </main>
      </div>
    </div>
  )
}
