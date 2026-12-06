'use client'

import { useRef, useState, type DragEvent } from 'react'
import { Loader2, UploadCloud, AlertCircle } from 'lucide-react'

export type FileDropzoneEstado = 'idle' | 'uploading' | 'error'

interface FileDropzoneProps {
  /** Extensión(es) aceptadas por el input nativo, ej. ".xlsx". */
  accept: string
  onFile: (file: File) => void
  estado: FileDropzoneEstado
  mensajeCargando?: string
  mensajeError?: string | null
  disabled?: boolean
  label?: string
  helpText?: string
}

// Dropzone genérico (drag&drop + click) para subir un solo archivo —
// extraído del patrón de selector de imagen de NuevoProductoModal (borde
// punteado, click para abrir el picker) y extendido con drag&drop real y
// los 4 estados que pide el importador de precios de China: idle,
// dragover (visual, no se expone como prop porque es puramente de UI),
// uploading y error. Pensado para reusarse en cualquier importador futuro
// de xlsx/csv, no solo este.
export default function FileDropzone({
  accept,
  onFile,
  estado,
  mensajeCargando = 'Subiendo...',
  mensajeError,
  disabled,
  label = 'Arrastra tu archivo aquí o haz clic para elegirlo',
  helpText,
}: FileDropzoneProps) {
  const [dragOver, setDragOver] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const bloqueado = disabled || estado === 'uploading'

  function manejarArchivo(file: File | null | undefined) {
    if (!file || bloqueado) return
    onFile(file)
  }

  function onDragOver(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    if (!bloqueado) setDragOver(true)
  }
  function onDragLeave(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setDragOver(false)
  }
  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setDragOver(false)
    manejarArchivo(e.dataTransfer.files?.[0])
  }

  const bordeClase = estado === 'error'
    ? 'border-danger bg-danger-bg'
    : dragOver
      ? 'border-action-primary bg-bg-accent/10'
      : 'border-border hover:border-ultramar bg-bg-subtle'

  return (
    <div>
      <div
        onClick={() => !bloqueado && inputRef.current?.click()}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        role="button"
        tabIndex={bloqueado ? -1 : 0}
        aria-disabled={bloqueado}
        className={`flex flex-col items-center justify-center gap-2 text-center rounded-xl border-2 border-dashed transition-colors px-6 py-10 ${bordeClase} ${
          bloqueado ? 'opacity-70 cursor-not-allowed' : 'cursor-pointer'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          className="hidden"
          disabled={bloqueado}
          onChange={e => manejarArchivo(e.target.files?.[0])}
        />
        {estado === 'uploading' ? (
          <>
            <Loader2 size={28} className="animate-spin text-action-primary" />
            <p className="text-sm font-medium text-text">{mensajeCargando}</p>
          </>
        ) : estado === 'error' ? (
          <>
            <AlertCircle size={28} className="text-danger" />
            <p className="text-sm font-medium text-danger">{mensajeError}</p>
            <p className="text-xs text-text-subtle">Haz clic o arrastra otro archivo para intentar de nuevo.</p>
          </>
        ) : (
          <>
            <UploadCloud size={28} className="text-text-subtle" />
            <p className="text-sm font-medium text-text">{label}</p>
            {helpText && <p className="text-xs text-text-subtle">{helpText}</p>}
          </>
        )}
      </div>
    </div>
  )
}
