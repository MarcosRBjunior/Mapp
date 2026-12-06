import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LazyArea } from './lazy-area';
import { retryableLazy } from './retryable-lazy';

function Chart({ label }: { label: string }) {
  return <p>{label}</p>;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('LazyArea', () => {
  it('keeps a failed chunk inside its area and downloads it again on retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const load = vi
      .fn<() => Promise<typeof Chart>>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'))
      .mockResolvedValue(Chart);
    const LazyChart = retryableLazy(load);

    render(
      <>
        <p>Geral</p>
        <LazyArea fallback={<p>Carregando</p>} lazies={[LazyChart]} message="Falhou o gráfico.">
          <LazyChart label="Gráfico" />
        </LazyArea>
      </>,
    );

    expect(await screen.findByRole('alert')).toHaveTextContent('Falhou o gráfico.');
    expect(screen.getByText('Geral')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));

    expect(await screen.findByText('Gráfico')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('clears the error when the reset key changes', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const load = vi
      .fn<() => Promise<typeof Chart>>()
      .mockRejectedValueOnce(new Error('chunk'))
      .mockResolvedValue(Chart);
    const LazyChart = retryableLazy(load);
    const area = (key: string) => (
      <LazyArea fallback={null} lazies={[LazyChart]} message="Falhou." resetKey={key}>
        <LazyChart label="Página" />
      </LazyArea>
    );

    const { rerender } = render(area('/'));
    expect(await screen.findByRole('alert')).toBeInTheDocument();

    rerender(area('/sobre'));

    expect(await screen.findByText('Página')).toBeInTheDocument();
  });

  it('never imports again a chunk that loaded', async () => {
    const load = vi.fn<() => Promise<typeof Chart>>().mockResolvedValue(Chart);
    const LazyChart = retryableLazy(load);
    const { unmount } = render(<LazyChart label="Uma vez" />);
    expect(await screen.findByText('Uma vez')).toBeInTheDocument();
    LazyChart.reset();
    unmount();

    render(<LazyChart label="Outra vez" />);

    expect(await screen.findByText('Outra vez')).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(1);
  });
});
