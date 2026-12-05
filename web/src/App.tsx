import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { lazy, Suspense } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router';

import { ApiClientError } from './api/errors';
import { AppShell } from './app/AppShell';
import { LiveBridge } from './app/LiveBridge';
import { ToastProvider } from './app/ToastProvider';
import { PageFallback } from './components/ui/PageFallback';
import { I18nProvider } from './i18n/I18nProvider';

const OverviewPage = lazy(() => import('./pages/OverviewPage'));
const ModelsPage = lazy(() => import('./pages/ModelsPage'));
const RunPage = lazy(() => import('./pages/RunPage'));
const RunDetailPage = lazy(() => import('./pages/RunDetailPage'));
const ResultsPage = lazy(() => import('./pages/ResultsPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      refetchOnWindowFocus: true,
      retry: (failureCount, error) => {
        if (error instanceof ApiClientError && (error.status === 404 || error.status === 400)) return false;
        return failureCount < 2;
      },
    },
  },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <MotionConfig reducedMotion="user">
          <BrowserRouter>
            <ToastProvider>
              <LiveBridge />
              <AppShell>
                <Suspense fallback={<PageFallback />}>
                  <Routes>
                    <Route path="/" element={<OverviewPage />} />
                    <Route path="/models" element={<ModelsPage />} />
                    <Route path="/run" element={<RunPage />} />
                    <Route path="/runs/:id" element={<RunDetailPage />} />
                    <Route path="/results" element={<ResultsPage />} />
                    <Route path="/settings" element={<SettingsPage />} />
                    <Route path="*" element={<NotFoundPage />} />
                  </Routes>
                </Suspense>
              </AppShell>
            </ToastProvider>
          </BrowserRouter>
        </MotionConfig>
      </I18nProvider>
    </QueryClientProvider>
  );
}
