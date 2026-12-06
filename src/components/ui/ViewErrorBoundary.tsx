import React from 'react';
import { AlertTriangle, ArrowLeft, RefreshCw } from 'lucide-react';
import { Card } from './Card';
import { Button } from './Button';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface RetryableLazyView<T extends React.ComponentType<any>> {
  getComponent: () => T | React.LazyExoticComponent<T>;
  preload: () => Promise<void>;
  reset: () => void;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createRetryableLazyView<T extends React.ComponentType<any>>(
  loader: () => Promise<{ default: T }>
): RetryableLazyView<T> {
  let resolvedComponent: T | null = null;
  let inFlight: Promise<{ default: T }> | null = null;

  const load = (): Promise<{ default: T }> => {
    if (resolvedComponent) {
      return Promise.resolve({ default: resolvedComponent });
    }
    if (!inFlight) {
      const pending = loader()
        .then((mod) => {
          if (inFlight === pending) {
            resolvedComponent = mod.default;
          }
          return mod;
        })
        .finally(() => {
          if (inFlight === pending) {
            inFlight = null;
          }
        });
      inFlight = pending;
    }
    return inFlight;
  };

  let currentLazy = React.lazy(load);

  return {
    getComponent: () => resolvedComponent ?? currentLazy,
    preload: () =>
      load()
        .then(() => undefined)
        .catch(() => {
          // Swallow background prefetch failures (e.g. offline); navigation retries on demand
        }),
    reset: () => {
      resolvedComponent = null;
      inFlight = null;
      currentLazy = React.lazy(load);
    },
  };
}

interface ViewErrorBoundaryProps {
  resetKey: string;
  onReturnToTimer: () => void;
  onError?: (error: Error, errorInfo: React.ErrorInfo) => void;
  onRetry?: () => void;
  children: React.ReactNode;
}

interface ViewErrorBoundaryState {
  hasError: boolean;
}

export class ViewErrorBoundary extends React.Component<
  ViewErrorBoundaryProps,
  ViewErrorBoundaryState
> {
  constructor(props: ViewErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ViewErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    console.error('[ViewErrorBoundary] Failed to render secondary view:', error, errorInfo);
    this.props.onError?.(error, errorInfo);
  }

  componentDidUpdate(prevProps: ViewErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  private handleRetry = () => {
    this.setState({ hasError: false });
    this.props.onRetry?.();
  };

  private handleReload = () => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  private handleReturnToTimer = () => {
    this.setState({ hasError: false });
    this.props.onReturnToTimer();
  };

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div role="alert" className="w-full max-w-xl mx-auto py-12 px-4">
          <Card
            variant="filled"
            className="p-6 bg-md-surface-container-low border border-md-error/25 flex flex-col items-center text-center gap-4"
          >
            <div className="w-12 h-12 rounded-2xl bg-md-error/10 text-md-error flex items-center justify-center">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-lg font-bold text-md-on-surface">
                Unable to load this view
              </h2>
              <p className="text-sm text-md-on-surface-variant">
                This page could not be loaded right now. Your focus timer is still safe — you can try again, reload the app, or return to the timer.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              {this.props.onRetry && (
                <Button variant="filled" size="sm" onClick={this.handleRetry}>
                  <RefreshCw className="w-4 h-4 mr-1.5" />
                  Try Again
                </Button>
              )}
              <Button
                variant={this.props.onRetry ? 'tonal' : 'filled'}
                size="sm"
                onClick={this.handleReload}
              >
                <RefreshCw className="w-4 h-4 mr-1.5" />
                Reload App
              </Button>
              <Button variant="outlined" size="sm" onClick={this.handleReturnToTimer}>
                <ArrowLeft className="w-4 h-4 mr-1.5" />
                Return to Timer
              </Button>
            </div>
          </Card>
        </div>
      );
    }

    return this.props.children;
  }
}
