import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'An unexpected error occurred.',
    };
  }

  public componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Unhandled UI error:', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.assign('/');
  };

  public render() {
    if (this.state.hasError) {
      return (
        <main className="min-h-screen bg-slate-50 px-6 py-20 text-slate-900">
          <div className="mx-auto max-w-xl border border-slate-200 bg-white p-8">
            <h1 className="font-display text-xl font-semibold tracking-tight text-slate-900">
              Something went wrong
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-slate-600">
              The interface caught an unexpected runtime error. You can return to the landing page and try again.
            </p>
            <pre className="mt-4 overflow-x-auto border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-700">
              {this.state.message}
            </pre>
            <button
              type="button"
              onClick={this.handleReload}
              className="mt-6 inline-flex items-center justify-center rounded-md bg-teal-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Return to overview
            </button>
          </div>
        </main>
      );
    }

    return this.props.children;
  }
}
