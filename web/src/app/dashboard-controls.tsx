import { CountrySearch } from '../features/search/country-search';
import { useCountries } from '../shared/api/queries';
import { MetricToggle } from '../shared/ui/metric-toggle';
import { PeriodToggle } from '../shared/ui/period-toggle';
import { useMetric } from '../shared/url/use-metric';
import { usePeriod } from '../shared/url/use-period';
import { useSelectCountry } from '../shared/url/use-select-country';

export function DashboardControls() {
  const [metric, setMetric] = useMetric();
  const [period, setPeriod] = usePeriod();
  const countries = useCountries(metric);

  const onSelect = useSelectCountry();

  return (
    <div className="ml-auto flex flex-wrap items-center gap-2 lg:gap-3">
      <CountrySearch
        countries={countries.data?.countries}
        isError={countries.isLoadingError}
        onSelect={onSelect}
      />
      <MetricToggle metric={metric} onChange={setMetric} />
      <PeriodToggle period={period} onChange={setPeriod} />
    </div>
  );
}
