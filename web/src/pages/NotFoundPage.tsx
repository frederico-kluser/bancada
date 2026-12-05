import { ButtonLink } from '../components/ui/Button';
import { PageHeader } from '../components/ui/PageHeader';
import { useI18n } from '../i18n/core';

export default function NotFoundPage() {
  const { t } = useI18n();
  return (
    <PageHeader
      title={t('notFound.title')}
      subtitle={t('notFound.text')}
      actions={
        <ButtonLink to="/" variant="primary">
          {t('notFound.home')}
        </ButtonLink>
      }
    />
  );
}
