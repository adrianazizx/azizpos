import { useTranslation } from 'react-i18next';
import { AppProvider, useApp } from './state';
import { ApprovalProvider, ToastProvider } from './components/ui';
import { Setup } from './screens/Setup';
import { Login } from './screens/Login';
import { Shell } from './screens/Shell';
import { Recovery } from './screens/Recovery';

function Router() {
  const { t } = useTranslation();
  const { info, session } = useApp();
  if (!info) return <div className="flex h-full items-center justify-center text-slate-500">{t('app.loading')}</div>;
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
          <Router />
        </ApprovalProvider>
      </AppProvider>
    </ToastProvider>
  );
}
