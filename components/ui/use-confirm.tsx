'use client'

import { useCallback, useMemo, useRef, useSyncExternalStore } from 'react'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

interface ConfirmOptions {
  title: string
  description: string
  confirmLabel?: string
  destructive?: boolean
}

interface ConfirmState {
  open: boolean
  options: ConfirmOptions | null
  pending: boolean
}

/** Tiny store so the dialog component can stay the same across parent re-renders. */
function createConfirmStore() {
  let state: ConfirmState = { open: false, options: null, pending: false }
  const listeners = new Set<() => void>()
  return {
    get: () => state,
    set(next: Partial<ConfirmState>) {
      state = { ...state, ...next }
      listeners.forEach((l) => l())
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/**
 * In-app replacement for window.confirm(). Renders as part of the ERP's own
 * UI instead of a browser-chrome popup — call `confirm(options)` (awaits a
 * boolean) and mount the returned `<ConfirmDialog />` once in the component.
 *
 * `ConfirmDialog` keeps the same identity for the life of the component.
 * (It used to be redefined on every render, so pages that refresh themselves
 * — e.g. Leads on realtime updates and its 15s poll — tore the open dialog
 * down and rebuilt it, which could swallow a click on Confirm.)
 */
export function useConfirm() {
  const storeRef = useRef<ReturnType<typeof createConfirmStore> | null>(null)
  if (!storeRef.current) storeRef.current = createConfirmStore()
  const store = storeRef.current
  const resolver = useRef<((value: boolean) => void) | null>(null)

  const confirm = useCallback(
    (opts: ConfirmOptions) => {
      // A confirm left open (e.g. the page navigated away) resolves as cancelled.
      resolver.current?.(false)
      store.set({ open: true, options: opts, pending: false })
      return new Promise<boolean>((resolve) => {
        resolver.current = resolve
      })
    },
    [store],
  )

  const ConfirmDialog = useMemo(() => {
    function settle(result: boolean) {
      store.set({ open: false })
      resolver.current?.(result)
      resolver.current = null
    }

    return function ConfirmDialog() {
      const { open, options, pending } = useSyncExternalStore(store.subscribe, store.get, store.get)
      return (
        <Dialog open={open} onOpenChange={(next) => !next && settle(false)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                {options?.destructive && <AlertTriangle className="size-4 text-destructive" />}
                {options?.title}
              </DialogTitle>
              <DialogDescription>{options?.description}</DialogDescription>
            </DialogHeader>
            <div className="mt-1 flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => settle(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                variant={options?.destructive ? 'destructive' : 'default'}
                disabled={pending}
                onClick={() => {
                  store.set({ pending: true })
                  settle(true)
                }}
              >
                {pending && <Loader2 className="animate-spin" data-icon="inline-start" />}
                {options?.confirmLabel ?? 'Confirm'}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )
    }
  }, [store])

  return { confirm, ConfirmDialog }
}
