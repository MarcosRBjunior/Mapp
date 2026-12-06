import { Component, Suspense, type ErrorInfo, type ReactNode } from 'react';
import { ErrorState } from './error-state';
import type { Resettable } from './retryable-lazy';

interface BoundaryProps {
  message: string;
  onReset?: () => void;
  // A new value clears the error, e.g. the route the area belongs to.
  resetKey?: unknown;
  children: ReactNode;
}

interface BoundaryState {
  error: boolean;
}

export class AreaErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { error: false };

  static getDerivedStateFromError(): BoundaryState {
    return { error: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(error, info.componentStack);
  }

  override componentDidUpdate(previous: BoundaryProps) {
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.retry();
  }

  retry = () => {
    this.props.onReset?.();
    this.setState({ error: false });
  };

  override render() {
    if (this.state.error) return <ErrorState message={this.props.message} onRetry={this.retry} />;
    return this.props.children;
  }
}

interface LazyAreaProps extends Omit<BoundaryProps, 'onReset'> {
  fallback: ReactNode;
  // The lazy components inside, reset on retry.
  lazies: readonly Resettable[];
}

// A failed chunk or a render error stays inside its area: the rest of the page keeps working.
export function LazyArea({ fallback, lazies, children, ...boundary }: LazyAreaProps) {
  return (
    <AreaErrorBoundary {...boundary} onReset={() => lazies.forEach((item) => item.reset())}>
      <Suspense fallback={fallback}>{children}</Suspense>
    </AreaErrorBoundary>
  );
}
