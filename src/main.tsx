import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message =
      error instanceof Error
        ? error.message
        : typeof error === 'string'
          ? error
          : 'Unexpected application error';
    return { hasError: true, message };
  }

  componentDidCatch(error: unknown) {
    console.error('[WebStack Courier ErrorBoundary]', error);
  }

  handleReload = () => {
    try {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker
          .getRegistrations()
          .then((regs) => Promise.all(regs.map((r) => r.unregister())))
          .finally(() => window.location.reload());
        return;
      }
    } catch {
      // Ignore SW cleanup failure
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <main
          dir="rtl"
          className="min-h-dvh w-full bg-surface text-on-surface flex items-center justify-center p-5"
        >
          <div className="w-full max-w-md rounded-3xl bg-surface-container-low border border-error/40 p-6 shadow-2xl space-y-4 text-center">
            <div className="w-12 h-12 mx-auto rounded-full bg-error-container/30 border border-error/40 text-error flex items-center justify-center font-display text-xl font-bold">
              !
            </div>
            <h1 className="font-display text-lg font-bold text-on-surface">
              تعذر عرض واجهة التطبيق مؤقتاً
            </h1>
            <p className="text-xs text-on-surface-variant leading-relaxed">
              حدث خطأ غير متوقع أثناء تشغيل التطبيق. اضغط على زر إعادة التحميل بالأسفل للمتابعة.
            </p>
            {!import.meta.env.PROD && this.state.message && (
              <pre
                dir="ltr"
                className="text-left text-[11px] bg-surface-container-lowest border border-outline-variant/30 rounded-xl p-3 text-error overflow-x-auto max-h-36 whitespace-pre-wrap break-words"
              >
                {this.state.message}
              </pre>
            )}
            <button
              type="button"
              onClick={this.handleReload}
              className="w-full min-h-[48px] rounded-full bg-primary text-on-primary font-display text-sm font-bold cursor-pointer active:scale-[0.98] transition"
            >
              إعادة تحميل التطبيق
            </button>
          </div>
        </main>
      );
    }

    return this.props.children;
  }
}

if (
  import.meta.env.PROD &&
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  window.location.protocol.startsWith('http')
) {
  window.addEventListener('load', () => {
    try {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // Ignore SW registration failure in restricted WebViews
      });
    } catch {
      // Ignore
    }
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </React.StrictMode>
);
