import { useState, useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { ToastContainer } from '../components/Toast';
import {
  ToastActionsContext,
  setGlobalToastSubscriber,
  type Toast,
  type ToastType,
} from './useToast';

function generateId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random()}`;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const removeToast = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((current) => current.filter((t) => t.id !== id));
  }, []);

  const addToast = useCallback((message: string, type: ToastType) => {
    const id = generateId();
    const newToast: Toast = { id, message, type };

    setToasts((current) => [...current, newToast]);

    // Auto-dismiss based on type; tracked in ref for deterministic cleanup
    const timeout = type === 'error' ? 6000 : 4000;
    const timer = setTimeout(() => {
      timersRef.current.delete(id);
      setToasts((current) => current.filter((t) => t.id !== id));
    }, timeout);
    timersRef.current.set(id, timer);
  }, []);

  // Clear pending timers on unmount
  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  // Subscribe to module-level toast calls
  useEffect(() => {
    setGlobalToastSubscriber(addToast);
    return () => {
      setGlobalToastSubscriber(null);
    };
  }, [addToast]);

  // Actions-only context value never changes when `toasts` changes,
  // preventing full-app re-renders whenever a notification appears or dismisses.
  const actions = useMemo(() => ({ addToast, removeToast }), [addToast, removeToast]);

  return (
    <ToastActionsContext.Provider value={actions}>
      {children}
      <ToastContainer toasts={toasts} onDismiss={removeToast} />
    </ToastActionsContext.Provider>
  );
}
