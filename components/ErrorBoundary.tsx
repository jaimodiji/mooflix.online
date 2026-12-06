import React from 'react';
import { RotateCcw, Home, X } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  onReset?: () => void;
  fallbackTitle?: string;
  isModal?: boolean;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  declare props: Readonly<ErrorBoundaryProps>;
  declare state: ErrorBoundaryState;
  declare setState: (
    state: ErrorBoundaryState | ((prevState: Readonly<ErrorBoundaryState>, props: Readonly<ErrorBoundaryProps>) => ErrorBoundaryState | null) | null,
    callback?: () => void
  ) => void;

  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected rendering error',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.warn('UI ErrorBoundary recovered crash:', error?.message, info?.componentStack);
  }

  private handleReload = () => {
    try {
      window.location.reload();
    } catch {
      this.setState({ hasError: false, errorMessage: '' });
    }
  };

  private handleRecover = () => {
    this.setState({ hasError: false, errorMessage: '' });
    if (this.props.onReset) {
      this.props.onReset();
    }
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const { fallbackTitle = 'Something went wrong loading this view', isModal = false, onReset } = this.props;

    return (
      <div
        className={
          isModal
            ? 'fixed inset-0 z-[320] bg-black/90 backdrop-blur-md flex items-center justify-center p-4 text-white'
            : 'min-h-screen bg-[#0a0a0a] flex items-center justify-center p-6 text-white'
        }
      >
        <div className="relative w-full max-w-md rounded-2xl bg-[#121218] border border-white/15 p-6 text-center shadow-2xl space-y-4">
          {onReset && (
            <button
              type="button"
              onClick={this.handleRecover}
              aria-label="Close"
              className="absolute top-3.5 right-3.5 w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-neutral-300 hover:text-white cursor-pointer"
            >
              <X size={16} />
            </button>
          )}
          <h2 className="text-lg font-bold text-white">{fallbackTitle}</h2>
          <p className="text-xs sm:text-sm text-neutral-400">
            Please reload or go back to continue watching.
          </p>
          <div className="flex items-center justify-center gap-3 pt-1">
            {onReset && (
              <button
                type="button"
                onClick={this.handleRecover}
                className="px-4 py-2 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs sm:text-sm font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Home size={14} />
                <span>Go Back</span>
              </button>
            )}
            <button
              type="button"
              onClick={this.handleReload}
              className="px-4 py-2 rounded-full bg-[#e50914] hover:bg-[#f40612] text-white text-xs sm:text-sm font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw size={14} />
              <span>Reload</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
