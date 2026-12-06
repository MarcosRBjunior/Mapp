import type { CircleMarker as LeafletCircleMarker } from 'leaflet';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CircleMarker, Popup, Tooltip } from 'react-leaflet';
import type { CountryListItem, Metric } from '../../shared/api/types';
import { METRIC_LABELS, formatDate, formatNumber } from '../../shared/format/format';
import { LazyArea } from '../../shared/ui/lazy-area';
import { retryableLazy } from '../../shared/ui/retryable-lazy';
import { Skeleton } from '../../shared/ui/skeleton';
import { useMapColors, type MapColors } from './map-colors';
import { markerRadius, maxTotal } from './marker-scale';

const CountrySparkline = retryableLazy(() =>
  import('../charts/country-sparkline').then((module) => module.CountrySparkline),
);

type MappableCountry = CountryListItem & { lat: number; lng: number; total: number };

// Sized markers need a positive total; dots (choropleth) only need data, 0 included, so every
// painted country stays reachable by keyboard.
function isMappable(country: CountryListItem, dots: boolean): country is MappableCountry {
  if (country.lat === null || country.lng === null || country.total === null) return false;
  return dots || country.total > 0;
}

interface CountryMarkersProps {
  countries: readonly CountryListItem[];
  metric: Metric;
  referenceDate: string | undefined;
  selectedCode: string | null;
  // Changes on every selection (not on metric or period changes); '' when none was made.
  selectionKey: string;
  // In the choropleth the color carries the value: markers become fixed dots (still focusable).
  dots: boolean;
  onSelect: (code: string) => void;
}

const DOT_RADIUS = 4;
const SELECTED_DOT_RADIUS = 6;

export function CountryMarkers({
  countries,
  metric,
  referenceDate,
  selectedCode,
  selectionKey,
  dots,
  onSelect,
}: CountryMarkersProps) {
  const colors = useMapColors();
  const max = useMemo(() => maxTotal(countries), [countries]);
  // The parent's onSelect changes on every navigation; a stable wrapper keeps memo effective.
  const onSelectRef = useRef(onSelect);
  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);
  const stableOnSelect = useCallback((code: string) => onSelectRef.current(code), []);
  // Biggest first, so smaller markers are drawn on top and stay clickable.
  const visible = useMemo(
    () =>
      countries
        .filter((country): country is MappableCountry => isMappable(country, dots))
        .sort((a, b) => b.total - a.total),
    [countries, dots],
  );

  return (
    <>
      {visible.map((country) => {
        const selected = country.code === selectedCode;
        return (
          <CountryMarker
            key={country.code}
            country={country}
            metric={metric}
            colors={colors}
            dot={dots}
            radius={
              dots
                ? selected
                  ? SELECTED_DOT_RADIUS
                  : DOT_RADIUS
                : markerRadius(country.total, max)
            }
            referenceDate={referenceDate}
            selected={selected}
            // Only the selected marker uses the key; the others keep '' so memo skips them.
            selectionKey={selected ? selectionKey : ''}
            onSelect={stableOnSelect}
          />
        );
      })}
    </>
  );
}

interface CountryMarkerProps {
  country: MappableCountry;
  metric: Metric;
  colors: MapColors;
  dot: boolean;
  radius: number;
  referenceDate: string | undefined;
  selected: boolean;
  selectionKey: string;
  onSelect: (code: string) => void;
}

// Memoized: a selection re-renders only the markers whose props changed, not all of them.
const CountryMarker = memo(function CountryMarker({
  country,
  metric,
  colors,
  dot,
  radius,
  referenceDate,
  selected,
  selectionKey,
  onSelect,
}: CountryMarkerProps) {
  const [popupOpen, setPopupOpen] = useState(false);
  const markerRef = useRef<LeafletCircleMarker>(null);
  const onSelectRef = useRef(onSelect);
  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  const code = country.code;
  const label = `${country.name}: ${formatNumber(country.total)} ${METRIC_LABELS[metric].noun}`;

  // Leaflet draws an SVG path; make it reachable and usable from the keyboard.
  useEffect(() => {
    const marker = markerRef.current;
    const element = marker?.getElement() as SVGElement | undefined;
    if (!marker || !element) return;
    element.setAttribute('tabindex', '0');
    element.setAttribute('role', 'button');
    element.setAttribute('aria-label', label);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onSelectRef.current(code);
        // Already selected: the selection effect will not run again, so open it here.
        marker.openPopup();
      } else if (event.key === 'Escape') {
        marker.closePopup();
      }
    };
    const onFocus = () => marker.openTooltip();
    const onBlur = () => marker.closeTooltip();
    element.addEventListener('keydown', onKeyDown);
    element.addEventListener('focus', onFocus);
    element.addEventListener('blur', onBlur);
    return () => {
      element.removeEventListener('keydown', onKeyDown);
      element.removeEventListener('focus', onFocus);
      element.removeEventListener('blur', onBlur);
    };
  }, [code, label]);

  // Esc inside the popup closes it; when the focus was inside, it goes back to the marker.
  useEffect(() => {
    const marker = markerRef.current;
    const element = marker?.getElement() as SVGElement | undefined;
    if (!marker || !element) return;
    let focusInside = false;
    const onPopupKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') marker.closePopup();
    };
    const onFocusIn = (event: FocusEvent) => {
      // Only keyboard focus returns to the marker: a mouse close must not open its tooltip.
      if ((event.target as Element).matches(':focus-visible')) focusInside = true;
    };
    // Focus moving to another element outside the popup (e.g. the search) is not "inside" anymore.
    // A null relatedTarget (popup removed while focused) keeps the flag.
    const onFocusOut = (event: FocusEvent) => {
      const next = event.relatedTarget;
      const popup = marker.getPopup()?.getElement();
      if (next instanceof Node && popup && !popup.contains(next)) focusInside = false;
    };
    const onOpen = () => {
      setPopupOpen(true);
      focusInside = false;
      const popup = marker.getPopup()?.getElement();
      popup?.querySelector('.leaflet-popup-close-button')?.setAttribute('aria-label', 'Fechar');
      popup?.addEventListener('focusout', onFocusOut);
      popup?.addEventListener('keydown', onPopupKeyDown);
      popup?.addEventListener('focusin', onFocusIn);
    };
    const onClose = () => {
      setPopupOpen(false);
      const popup = marker.getPopup()?.getElement();
      popup?.removeEventListener('keydown', onPopupKeyDown);
      popup?.removeEventListener('focusin', onFocusIn);
      popup?.removeEventListener('focusout', onFocusOut);
      if (focusInside) element.focus();
    };
    marker.on('popupopen', onOpen);
    marker.on('popupclose', onClose);
    return () => {
      marker.off('popupopen', onOpen);
      marker.off('popupclose', onClose);
    };
  }, []);

  useEffect(() => {
    const marker = markerRef.current;
    if (!marker) return;
    if (selected) marker.openPopup();
    else marker.closePopup();
  }, [selected]);

  // Selecting the open country again (new key) reopens a popup that was closed.
  useEffect(() => {
    if (selected && selectionKey !== '') markerRef.current?.openPopup();
  }, [selected, selectionKey]);

  const relayoutPopup = useCallback(() => markerRef.current?.getPopup()?.update(), []);

  const eventHandlers = useMemo(() => ({ click: () => onSelectRef.current(code) }), [code]);
  const pathOptions = useMemo(
    () => ({
      color: selected ? colors.markerOutlineSelected : colors.markerOutline,
      weight: selected ? 2 : 1,
      fillColor: dot ? colors.dot : colors.metric[metric],
      fillOpacity: dot ? 1 : selected ? 0.9 : 0.6,
    }),
    [selected, metric, colors, dot],
  );

  return (
    <CircleMarker
      ref={markerRef}
      center={[country.lat, country.lng]}
      radius={radius}
      pathOptions={pathOptions}
      bubblingMouseEvents={false}
      eventHandlers={eventHandlers}
    >
      <Tooltip>{label}</Tooltip>
      <Popup>
        <div className="flex flex-col gap-2">
          <p className="m-0">
            <strong>{country.name}</strong>
            <br />
            {`${METRIC_LABELS[metric].title}: ${formatNumber(country.total)}`}
            <br />
            {`Novos no dia: ${formatNumber(country.new)}`}
            {referenceDate && (
              <>
                <br />
                {`Data: ${formatDate(referenceDate)}`}
              </>
            )}
          </p>
          {popupOpen && (
            <LazyArea
              message="Não foi possível carregar a série do país."
              lazies={[CountrySparkline]}
              fallback={
                <div className="w-56">
                  <Skeleton label="Carregando a série do país" height="4rem" />
                </div>
              }
            >
              <CountrySparkline
                code={code}
                name={country.name}
                metric={metric}
                onLayoutChange={relayoutPopup}
              />
            </LazyArea>
          )}
        </div>
      </Popup>
    </CircleMarker>
  );
});
