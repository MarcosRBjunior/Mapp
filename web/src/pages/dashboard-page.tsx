import { useCallback, useEffect } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router';
import { CountryCard } from '../features/stats/country-card';
import { RankingTable } from '../features/ranking/ranking-table';
import { PeriodCard } from '../features/stats/period-card';
import { GlobalCard } from '../features/stats/global-card';
import { WorldMap } from '../features/map/world-map';
import { isApiError } from '../shared/api/client';
import { useCountries, useCountry } from '../shared/api/queries';
import { dashboardSearch } from '../shared/url/dashboard-search';
import { useMapView } from '../shared/url/use-map-view';
import { useMetric } from '../shared/url/use-metric';
import { selectionKeyOf, selectionState } from '../shared/url/selection';
import { usePeriod } from '../shared/url/use-period';
import { LazyArea } from '../shared/ui/lazy-area';
import { retryableLazy } from '../shared/ui/retryable-lazy';
import { Skeleton } from '../shared/ui/skeleton';

// Recharts is the heaviest dependency: the map and the cards do not wait for it.
const CumulativeChart = retryableLazy(() =>
  import('../features/charts/cumulative-chart').then((module) => module.CumulativeChart),
);
const DailyNewChart = retryableLazy(() =>
  import('../features/charts/daily-new-chart').then((module) => module.DailyNewChart),
);

const chartFallback = <Skeleton label="Carregando o gráfico" height="24rem" />;
const chartError = 'Não foi possível carregar o gráfico.';

const CODE_PATTERN = /^[A-Za-z]{3}$/;

// The map keeps the previous metric's list while the new one loads (placeholder): it is drawn with
// the metric that produced it, under the loading overlay. A failed refetch keeps the cached list.
function countriesStatus(query: {
  isLoadingError: boolean;
  isPending: boolean;
  isPlaceholderData: boolean;
}): 'pending' | 'error' | 'success' {
  if (query.isLoadingError) return 'error';
  return query.isPending || query.isPlaceholderData ? 'pending' : 'success';
}

export function DashboardPage() {
  const { code: rawCode } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [metric] = useMetric();
  const [period] = usePeriod();
  const [mapView, setMapView] = useMapView();

  const validCode =
    rawCode !== undefined && CODE_PATTERN.test(rawCode) ? rawCode.toUpperCase() : null;
  const countries = useCountries(metric);
  const country = useCountry(validCode);
  const notFound =
    rawCode !== undefined && (validCode === null || isApiError(country.error, 'COUNTRY_NOT_FOUND'));
  const selectedCode = notFound ? null : validCode;
  const countryName = selectedCode !== null ? country.data?.country.name : undefined;

  useEffect(() => {
    document.title = countryName ? `${countryName} — Mapp` : 'Mapp — COVID-19';
  }, [countryName]);

  const onSelect = useCallback(
    (code: string) => {
      void navigate(
        { pathname: `/paises/${code}`, search: location.search },
        { state: selectionState() },
      );
    },
    [navigate, location.search],
  );

  // The map has seen the selection key by now (child effects run first): drop it from the entry,
  // so Back/Forward never carries a pending popup reopen.
  // Wait for the countries: without markers the map has not consumed the key yet.
  const hasSelectionState = selectionKeyOf(location.state) !== '';
  const markersReady = countries.data !== undefined;
  useEffect(() => {
    if (!hasSelectionState || !markersReady) return;
    void navigate(
      { pathname: location.pathname, search: location.search },
      { replace: true, state: null },
    );
  }, [hasSelectionState, markersReady, location.key, location.pathname, location.search, navigate]);

  if (rawCode !== undefined && validCode !== null && rawCode !== validCode) {
    return <Navigate to={{ pathname: `/paises/${validCode}`, search: location.search }} replace />;
  }

  return (
    <div className="@container/main flex flex-1 flex-col gap-4 py-4 md:gap-6 md:py-6">
      {notFound && (
        <div className="px-4 lg:px-6">
          <div
            className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm"
            role="alert"
          >
            <p>{`País não encontrado: ${rawCode}`}</p>
            <Link
              className="font-medium underline underline-offset-4"
              to={{ pathname: '/', search: dashboardSearch(location.search) }}
            >
              Voltar à visão mundial
            </Link>
          </div>
        </div>
      )}
      <div className="px-4 lg:px-6">
        <WorldMap
          metric={countries.data?.metric ?? metric}
          countries={countries.data?.countries}
          countriesStatus={countriesStatus(countries)}
          onRetry={() => void countries.refetch()}
          referenceDate={countries.data?.date}
          selectedCode={selectedCode}
          selectionKey={selectionKeyOf(location.state)}
          onSelect={onSelect}
          view={mapView}
          onViewChange={setMapView}
        />
      </div>
      <div className="grid grid-cols-1 gap-4 px-4 *:data-[slot=card]:shadow-xs lg:px-6 @xl/main:grid-cols-2 @5xl/main:grid-cols-3">
        <GlobalCard />
        <CountryCard code={selectedCode} metric={metric} />
        <PeriodCard code={selectedCode} metric={metric} period={period} />
      </div>
      <div className="grid grid-cols-1 gap-4 px-4 *:data-[slot=card]:shadow-xs lg:px-6 @5xl/main:grid-cols-2">
        <LazyArea fallback={chartFallback} lazies={[CumulativeChart]} message={chartError}>
          <CumulativeChart code={selectedCode} metric={metric} period={period} />
        </LazyArea>
        <LazyArea fallback={chartFallback} lazies={[DailyNewChart]} message={chartError}>
          <DailyNewChart code={selectedCode} metric={metric} period={period} />
        </LazyArea>
      </div>
      <div className="px-4 lg:px-6">
        <RankingTable metric={metric} selectedCode={selectedCode} />
      </div>
    </div>
  );
}
