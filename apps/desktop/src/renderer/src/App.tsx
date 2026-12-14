import { useTranslation } from 'react-i18next';
import { AppProvider, useApp } from './state';
import { ApprovalProvider, ConfirmProvider, ToastProvider } from './components/ui';
import { Setup } from './screens/Setup';
import { Login } from './screens/Login';
import { Shell } from './screens/Shell';
import { Recovery } from './screens/Recovery';

function Router() {
  const { t } = useTranslation();
  const { info, session } = useApp();
  if (!info) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-ink-500">
        <span className="size-8 animate-spin rounded-full border-[3px] border-ink-200 border-t-brand-600" />
        {t('app.loading')}
      </div>
    );
  }
  if (info.db.kind !== 'ok') return <Recovery />;
  if (!info.setUp || info.needsJoin) return <Setup />;
  if (!session) return <Login />;
  return <Shell />;
}

export function App() {
  return (
    <ToastProvider>
      <AppProvider>
        <ApprovalProvider>
          <ConfirmProvider>
            <Router />
          </ConfirmProvider>
        </ApprovalProvider>
      </AppProvider>
    </ToastProvider>
  );
}
