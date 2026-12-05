import { Ban, CircleCheck, CircleDashed, CircleExclamationPoint, CircleSlash, Clock, LoaderCircle } from 'lucide-react';
import type { ReactNode } from 'react';

import type { RunStatus, TaskResult } from '../../api/types';
import { useI18n } from '../../i18n/core';
import { Chip, type ChipTone } from '../ui/primitives';

type AnyStatus = RunStatus | TaskResult['status'] | 'loading';

const ICON_SIZE = 14;

const META: Record<AnyStatus, { tone: ChipTone; icon: ReactNode }> = {
  queued: { tone: 'neutral', icon: <Clock size={ICON_SIZE} aria-hidden="true" /> },
  pending: { tone: 'neutral', icon: <CircleDashed size={ICON_SIZE} aria-hidden="true" /> },
  loading: { tone: 'accent', icon: <LoaderCircle size={ICON_SIZE} aria-hidden="true" className="spin" /> },
  running: { tone: 'accent', icon: <LoaderCircle size={ICON_SIZE} aria-hidden="true" className="spin" /> },
  completed: { tone: 'good', icon: <CircleCheck size={ICON_SIZE} aria-hidden="true" /> },
  done: { tone: 'good', icon: <CircleCheck size={ICON_SIZE} aria-hidden="true" /> },
  failed: { tone: 'danger', icon: <CircleExclamationPoint size={ICON_SIZE} aria-hidden="true" /> },
  canceled: { tone: 'neutral', icon: <Ban size={ICON_SIZE} aria-hidden="true" /> },
  skipped: { tone: 'neutral', icon: <CircleSlash size={ICON_SIZE} aria-hidden="true" /> },
};

/** Status chip: icon + label (never color alone). */
export function StatusChip({ status }: { status: AnyStatus }) {
  const { t } = useI18n();
  const meta = META[status];
  return (
    <Chip tone={meta.tone} icon={meta.icon}>
      {t(`status.${status}`)}
    </Chip>
  );
}

export function StatusIcon({ status }: { status: AnyStatus }) {
  return <span className={`status-icon status-icon--${META[status].tone}`}>{META[status].icon}</span>;
}
