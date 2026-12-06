import { createElement, lazy, type ComponentType } from 'react';

export type Resettable = { reset: () => void };

// React.lazy keeps a rejected import forever; `reset` swaps in a fresh lazy so a retry can
// download the chunk again (offline for a moment, or a deploy removed the old hashed files).
export function retryableLazy<P extends object>(
  load: () => Promise<ComponentType<P>>,
): ComponentType<P> & Resettable {
  let failed = false;
  const attempt = async () => {
    try {
      return { default: await load() };
    } catch (error) {
      failed = true;
      throw error;
    }
  };
  let current = lazy(attempt);
  function Retryable(props: P) {
    return createElement(current, props);
  }
  Retryable.reset = () => {
    if (!failed) return;
    failed = false;
    current = lazy(attempt);
  };
  return Retryable;
}
