import { Icon } from '@azizpos/ui/icons';
import { getLang, t } from '@/lib/i18n';
import { LoginForm } from './login-form';

/** Sign-in, styled like the till's login card. */
export default async function Login() {
  const d = t(await getLang());
  return (
    <div className="flex min-h-dvh items-center justify-center bg-ink-950 p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <span className="grid size-14 place-items-center rounded-2xl bg-brand-500 text-white shadow-[inset_0_-3px_0_rgb(0_0_0/0.15)]"><Icon name="store" className="size-7" /></span>
          <div>
            <h1 className="text-[22px] font-bold text-white">{d.app}</h1>
            <p className="text-[13px] text-ink-400">{d.appSub}</p>
          </div>
        </div>
        <LoginForm labels={{ login: d.login, password: d.password, signIn: d.signIn, failed: d.loginFailed }} />
      </div>
    </div>
  );
}
