import { type ReactNode, useEffect, useRef } from 'react'

interface ModalProps {
  label: string
  role?: 'dialog' | 'alertdialog'
  onClose(): void
  children: ReactNode
  className?: string
}

/** A modal `<dialog>`. The first control inside it receives the focus. */
export function Modal({ label, role = 'dialog', onClose, children, className = '' }: ModalProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      role={role}
      aria-label={label}
      className={`modal popover ${className}`}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      // Only a press on the backdrop has the dialog itself as its target.
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      {children}
    </dialog>
  )
}
