import {Component, type ErrorInfo, type ReactNode} from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {error: null};

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {error};
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('ChronoAtlas render error:', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    const message = this.state.error.message || 'An unexpected error occurred.';
    return (
      <div className="min-h-screen w-full bg-[#F7F6F2] text-[#1B1E23] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-[#D8D4C9] rounded-xl shadow-lg p-6 space-y-4">
          <div className="space-y-1">
            <h1 className="font-display text-xl font-semibold text-[#1B1E23]">
              Something went wrong
            </h1>
            <p className="text-xs text-[#5C616B] leading-relaxed">
              The view hit an unexpected error and stopped rendering. Reloading usually restores everything safely.
            </p>
          </div>
          <div className="px-3 py-2 rounded-md bg-[#FDF2F2] border border-[#E8B8B8] text-[11.5px] font-mono-nums text-[#8C3B3B] break-words">
            {message}
          </div>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="h-8 px-3.5 rounded-md bg-[#1E3A5F] hover:bg-[#162C49] text-white text-xs font-medium cursor-pointer"
            >
              Reload page
            </button>
            <button
              type="button"
              onClick={() => this.setState({error: null})}
              className="h-8 px-3 rounded-md border border-[#D8D4C9] bg-white hover:bg-[#FAF9F5] text-[#1B1E23] text-xs font-medium cursor-pointer"
            >
              Try again
            </button>
          </div>
        </div>
      </div>
    );
  }
}
