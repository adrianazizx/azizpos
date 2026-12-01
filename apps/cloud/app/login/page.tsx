import { getLang, t } from '@/lib/i18n';
import { LoginForm } from './login-form';

export default async function Login() {
  const d = t(await getLang());
  return (
    <div className="mx-auto mt-16 max-w-sm p-4">
      <h1 className="mb-4 text-xl font-bold">{d.app}</h1>
      <LoginForm labels={{ email: d.email, password: d.password, signIn: d.signIn, failed: d.loginFailed }} />
    </div>
  );
}
