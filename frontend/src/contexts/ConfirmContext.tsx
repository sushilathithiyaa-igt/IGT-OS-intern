'use client';
import { createContext, useContext, useState, useCallback, ReactNode } from 'react';
import { useEscapeKey } from '@/components/tasks/useEscapeKey';

interface ConfirmOptions {
  title?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

interface ConfirmState extends ConfirmOptions {
  message: string;
  resolve: (value: boolean) => void;
}

type ConfirmFn = (message: string, options?: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn>(async (message) => window.confirm(message));

export function useConfirm() {
  return useContext(ConfirmContext);
}

// App-styled replacement for window.confirm() — same call shape (await confirm(message)),
// but renders as an in-app modal instead of the browser's native dialog.
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ConfirmState | null>(null);

  const confirm = useCallback<ConfirmFn>((message, options) => {
    return new Promise<boolean>((resolve) => {
      setState({ message, resolve, ...options });
    });
  }, []);

  const handle = (result: boolean) => {
    state?.resolve(result);
    setState(null);
  };

  useEscapeKey(() => handle(false), !!state);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {state && (
        <div
          className="fixed inset-0 z-[400] flex items-center justify-center scrim p-4"
          onClick={() => handle(false)}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-label={state.title || state.message}
            className="w-full max-w-sm rounded-[var(--radius-shell)] p-6 shadow-[var(--shadow-modal)]"
            style={{ background: 'var(--c-surface)', border: '1px solid var(--c-border)' }}
            onClick={e => e.stopPropagation()}
          >
            {state.title && (
              <h3 className="mb-2 text-section font-semibold text-text">
                {state.title}
              </h3>
            )}
            <p className="text-[14px] mb-6 leading-relaxed" style={{ color: 'var(--c-text-2)' }}>{state.message}</p>
            <div className="flex justify-end gap-3">
              <button
                autoFocus
                onClick={() => handle(false)}
                className="btn-ghost"
              >
                {state.cancelLabel || 'Cancel'}
              </button>
              <button
                onClick={() => handle(true)}
                className={state.danger ? 'btn-danger' : 'btn-primary'}
              >
                {state.confirmLabel || 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}
