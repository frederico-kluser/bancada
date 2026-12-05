import { createContext, useContext } from 'react';

export type ToastTone = 'success' | 'error' | 'info';

export interface ToastAction {
  label: string;
  /** In-app path to navigate to. */
  to?: string;
  onClick?: () => void;
}

export interface ToastInput {
  tone?: ToastTone;
  title: string;
  text?: string;
  action?: ToastAction;
  durationMs?: number;
}

export interface ToastItem {
  id: string;
  tone: ToastTone;
  title: string;
  text?: string;
  action?: ToastAction;
  durationMs: number;
}

export interface ToastApi {
  show: (toast: ToastInput) => string;
  dismiss: (id: string) => void;
}

export const ToastContext = createContext<ToastApi>({
  show: () => '',
  dismiss: () => undefined,
});

export function useToast(): ToastApi {
  return useContext(ToastContext);
}

export const MAX_TOASTS = 4;

export function toastDuration(tone: ToastTone): number {
  return tone === 'error' ? 9000 : 5000;
}
