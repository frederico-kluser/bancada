import { useI18n } from '../../i18n/core';
import { Skeleton, SkeletonCard } from './primitives';

/** Shown while a lazily loaded page's code arrives. */
export function PageFallback() {
  const { t } = useI18n();
  return (
    <div className="stack" role="status" aria-label={t('common.loading')}>
      <div className="stack stack--sm" aria-hidden="true">
        <Skeleton width={220} height={34} />
        <Skeleton width={360} height={16} />
      </div>
      <div className="grid grid--2">
        <SkeletonCard lines={4} />
        <SkeletonCard lines={4} />
      </div>
    </div>
  );
}
