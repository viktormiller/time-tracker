import { createContext, useContext, useMemo } from 'react';

export type ToastType = 'success' | 'error' | 'warning';

export interface Toast {
  id: string;
  message: string;
  type: ToastType;
}

export interface ToastActionsContextValue {
  addToast: (message: string, type: ToastType) => void;
  removeToast: (id: string) => void;
}

export const ToastActionsContext = createContext<ToastActionsContextValue | undefined>(undefined);

// Module-level toast subscriber for non-component usage
type ToastSubscriber = (message: string, type: ToastType) => void;
let globalSubscriber: ToastSubscriber | null = null;

export function setGlobalToastSubscriber(subscriber: ToastSubscriber | null) {
  globalSubscriber = subscriber;
}

export function useToast() {
  const context = useContext(ToastActionsContext);
  if (!context) {
    throw new Error('useToast must be used within a ToastProvider');
  }

  const { addToast } = context;

  // Stable object reference so consumers never re-render when toasts appear/dismiss
  return useMemo(
    () => ({
      toast: {
        success: (message: string) => addToast(message, 'success'),
        error: (message: string) => addToast(message, 'error'),
        warning: (message: string) => addToast(message, 'warning'),
      },
    }),
    [addToast]
  );
}

// Module-level toast function for non-component code
export const toast = {
  success: (message: string) => {
    if (globalSubscriber) {
      globalSubscriber(message, 'success');
    } else {
      console.warn('Toast called before ToastProvider mounted:', message);
    }
  },
  error: (message: string) => {
    if (globalSubscriber) {
      globalSubscriber(message, 'error');
    } else {
      console.warn('Toast called before ToastProvider mounted:', message);
    }
  },
  warning: (message: string) => {
    if (globalSubscriber) {
      globalSubscriber(message, 'warning');
    } else {
      console.warn('Toast called before ToastProvider mounted:', message);
    }
  },
};
