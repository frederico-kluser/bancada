import { CircleCheck, CircleExclamationPoint, Info, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';

import { Button } from '../components/ui/Button';
import { useI18n } from '../i18n/core';
import { MAX_TOASTS, ToastContext, toastDuration, type ToastApi, type ToastInput, type ToastItem } from './toast';

const ICONS = {
  success: <CircleCheck size={20} aria-hidden="true" />,
  error: <CircleExclamationPoint size={20} aria-hidden="true" />,
  info: <Info size={20} aria-hidden="true" />,
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const counter = useRef(0);

  const dismiss = useCallback((id: string) => {
    setToasts((list) => list.filter((toast) => toast.id !== id));
  }, []);

  const show = useCallback((input: ToastInput) => {
    counter.current += 1;
    const tone = input.tone ?? 'info';
    const item: ToastItem = {
      id: `toast-${counter.current}`,
      tone,
      title: input.title,
      text: input.text,
      action: input.action,
      durationMs: input.durationMs ?? toastDuration(tone),
    };
    setToasts((list) =>
      [...list.filter((toast) => !(toast.title === item.title && toast.text === item.text)), item].slice(-MAX_TOASTS),
    );
    return item.id;
  }, []);

  const api = useMemo<ToastApi>(() => ({ show, dismiss }), [show, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <ToastViewport toasts={toasts} onDismiss={dismiss} />
    </ToastContext.Provider>
  );
}

function ToastViewport({ toasts, onDismiss }: { toasts: ToastItem[]; onDismiss: (id: string) => void }) {
  const { t } = useI18n();
  return (
    <section className="toasts" aria-label={t('common.notifications')} aria-live="polite" aria-relevant="additions">
      <AnimatePresence initial={false}>
        {toasts.map((toast) => (
          <ToastView key={toast.id} toast={toast} onDismiss={onDismiss} />
        ))}
      </AnimatePresence>
    </section>
  );
}

function ToastView({ toast, onDismiss }: { toast: ToastItem; onDismiss: (id: string) => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;
    const timer = setTimeout(() => onDismiss(toast.id), toast.durationMs);
    return () => clearTimeout(timer);
  }, [paused, toast.id, toast.durationMs, onDismiss]);

  const runAction = () => {
    const action = toast.action;
    if (!action) return;
    action.onClick?.();
    if (action.to) void navigate(action.to);
    onDismiss(toast.id);
  };

  return (
    <motion.div
      layout
      className={`toast toast--${toast.tone}`}
      role={toast.tone === 'error' ? 'alert' : undefined}
      initial={{ opacity: 0, y: 16, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.15 } }}
      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      {ICONS[toast.tone]}
      <div className="toast__body">
        <p className="toast__title">{toast.title}</p>
        {toast.text ? <p className="toast__text">{toast.text}</p> : null}
        {toast.action ? (
          <div>
            <Button size="sm" className="toast__action" onClick={runAction}>
              {toast.action.label}
            </Button>
          </div>
        ) : null}
      </div>
      <Button variant="ghost" iconOnly size="sm" className="toast__close" aria-label={t('common.dismiss')} onClick={() => onDismiss(toast.id)}>
        <X size={16} aria-hidden="true" />
      </Button>
    </motion.div>
  );
}
