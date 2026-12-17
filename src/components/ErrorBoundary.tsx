import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { getActiveFallbackLanguage } from '../context/LanguageContext';
import { translate } from '../i18n';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    const lang = getActiveFallbackLanguage();
    return {
      hasError: true,
      errorMessage: error.message || translate(lang, 'error.generic'),
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error('Application ErrorBoundary caught:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      const lang = getActiveFallbackLanguage();
      let friendlyMsg = this.state.errorMessage;
      try {
        const parsed = JSON.parse(this.state.errorMessage) as {
          error?: string;
          operationType?: string;
          path?: string;
        };
        if (parsed?.error) {
          friendlyMsg = translate(lang, 'error.firestorePrefix', {
            op: parsed.operationType ?? '',
            path: parsed.path ?? '',
            msg: parsed.error,
          });
        }
      } catch {
        // Non-JSON error message
      }

      return (
        <div className="min-h-dvh w-full bg-slate-50 flex items-center justify-center p-6 safe-top safe-bottom">
          <div className="max-w-lg w-full rounded-xl border border-slate-200 bg-white p-6 text-right">
            <div className="flex items-center gap-3 text-rose-700 mb-3">
              <AlertTriangle className="h-6 w-6 shrink-0" />
              <h1 className="text-lg font-bold">{translate(lang, 'error.title')}</h1>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed mb-4 break-words">
              {friendlyMsg}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <RotateCcw className="h-4 w-4" />
              <span>{translate(lang, 'error.reloadPage')}</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
