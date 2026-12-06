import { type ReactNode } from 'react';
import { Route, Routes, useLocation } from 'react-router';
import { NotFoundPage } from '../pages/not-found-page';
import { LazyArea } from '../shared/ui/lazy-area';
import { retryableLazy } from '../shared/ui/retryable-lazy';
import { Skeleton } from '../shared/ui/skeleton';
import { Layout } from './layout';

// Leaflet and Recharts only download on the pages that use them.
const DashboardPage = retryableLazy(() =>
  import('../pages/dashboard-page').then((module) => module.DashboardPage),
);
const AboutPage = retryableLazy(() =>
  import('../pages/about-page').then((module) => module.AboutPage),
);

// The sidebar, header and footer (source attribution, RN-10) stay if the page fails.
function Page({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return (
    <LazyArea
      message="Não foi possível carregar a página."
      lazies={[DashboardPage, AboutPage]}
      resetKey={pathname}
      fallback={
        <div className="p-4 lg:p-6">
          <Skeleton label="Carregando a página" height="60vh" />
        </div>
      }
    >
      {children}
    </LazyArea>
  );
}

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route
          index
          element={
            <Page>
              <DashboardPage />
            </Page>
          }
        />
        <Route
          path="paises/:code"
          element={
            <Page>
              <DashboardPage />
            </Page>
          }
        />
        <Route
          path="sobre"
          element={
            <Page>
              <AboutPage />
            </Page>
          }
        />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
