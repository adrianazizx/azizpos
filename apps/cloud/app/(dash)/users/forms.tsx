'use client';

import { useActionState, useState } from 'react';
import { Icon } from '@azizpos/ui/icons';
import { addManagerAction, removeManagerAction, saveAreasAction, setPasswordAction, type LoginResult } from '../../actions';

type Area = 'stock' | 'sales' | 'costs' | 'debts';

export interface UserLabels {
  readonly username: string;
  readonly usernameHint: string;
  readonly displayName: string;
  readonly password: string;
  readonly newPassword: string;
  readonly passwordHint: string;
  readonly areas: string;
  readonly area: Record<Area, string>;
  readonly addManager: string;
  readonly save: string;
  readonly saved: string;
  readonly setPassword: string;
  readonly passwordSet: string;
  readonly remove: string;
  readonly removeConfirm: string;
  readonly cancel: string;
  readonly errors: Record<'username' | 'password' | 'taken' | 'generic', string>;
}

const AREA_ORDER: Area[] = ['stock', 'sales', 'costs', 'debts'];

function Message({ state, ok, labels }: { state: LoginResult | null; ok: string; labels: UserLabels }) {
  if (!state) return null;
  return state.ok ? (
    <p key={state.at} className="flex items-center gap-1.5 text-[13px] font-semibold text-emerald-700" role="status"><Icon name="check" />{ok}</p>
  ) : (
    <p key={state.at} className="flex items-center gap-1.5 text-[13px] font-semibold text-red-700" role="alert"><Icon name="alert" />{labels.errors[state.error]}</p>
  );
}

function AreaBoxes({ labels, value }: { labels: UserLabels; value: readonly Area[] }) {
  return (
    <fieldset>
      <legend className="label">{labels.areas}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {AREA_ORDER.map((a) => (
          <label key={a} className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border border-ink-150 bg-white px-3 text-[13.5px] font-medium text-ink-800 has-[:checked]:border-brand-300 has-[:checked]:bg-brand-50">
            <input type="checkbox" name={`area_${a}`} defaultChecked={value.includes(a)} className="size-4 accent-brand-600" />
            {labels.area[a]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function AddManagerForm({ labels }: { labels: UserLabels }) {
  const [state, action, pending] = useActionState(addManagerAction, null);
  return (
    <form action={action} className="flex flex-col gap-3" key={state?.ok ? state.at : 'form'}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          <span className="label">{labels.username}</span>
          <input name="username" required className="input input-lg num" autoCapitalize="none" autoCorrect="off" spellCheck={false} dir="ltr" autoComplete="off" maxLength={30} />
          <span className="hint">{labels.usernameHint}</span>
        </label>
        <label>
          <span className="label">{labels.displayName}</span>
          <input name="name" className="input input-lg" maxLength={80} />
        </label>
        <label className="sm:col-span-2">
          <span className="label">{labels.password}</span>
          <input name="password" type="password" required minLength={10} className="input input-lg" autoComplete="new-password" dir="ltr" />
          <span className="hint">{labels.passwordHint}</span>
        </label>
      </div>
      <AreaBoxes labels={labels} value={AREA_ORDER} />
      <div className="flex items-center gap-3">
        <button disabled={pending} className="btn btn-primary btn-lg"><Icon name="plus" />{labels.addManager}</button>
        <Message state={state} ok={labels.saved} labels={labels} />
      </div>
    </form>
  );
}

export function ManagerEditor({ id, name, areas, labels }: { id: string; name: string; areas: readonly Area[]; labels: UserLabels }) {
  const [areaState, saveAreas, savingAreas] = useActionState(saveAreasAction, null);
  const [pwState, setPassword, savingPw] = useActionState(setPasswordAction, null);
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="flex flex-col gap-4 border-t border-ink-100 bg-ink-25 px-4 py-4 sm:px-5">
      <form action={saveAreas} className="flex flex-col gap-3">
        <input type="hidden" name="id" value={id} />
        <AreaBoxes labels={labels} value={areas} />
        <div className="flex items-center gap-3">
          <button disabled={savingAreas} className="btn btn-primary">{labels.save}</button>
          <Message state={areaState} ok={labels.saved} labels={labels} />
        </div>
      </form>
      <form action={setPassword} className="flex flex-col gap-2" key={pwState?.ok ? pwState.at : 'pw'}>
        <input type="hidden" name="id" value={id} />
        <label>
          <span className="label">{labels.newPassword}</span>
          <span className="flex gap-2">
            <input name="password" type="password" required minLength={10} className="input flex-1" autoComplete="new-password" dir="ltr" />
            <button disabled={savingPw} className="btn">{labels.setPassword}</button>
          </span>
          <span className="hint">{labels.passwordHint}</span>
        </label>
        <Message state={pwState} ok={labels.passwordSet} labels={labels} />
      </form>
      <form action={removeManagerAction} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="id" value={id} />
        {confirming ? (
          <>
            <span className="text-[13px] font-semibold text-red-800">{labels.removeConfirm.replace('{name}', name)}</span>
            <button className="btn btn-danger btn-sm"><Icon name="trash" />{labels.remove}</button>
            <button type="button" onClick={() => setConfirming(false)} className="btn btn-sm">{labels.cancel}</button>
          </>
        ) : (
          <button type="button" onClick={() => setConfirming(true)} className="btn btn-sm border-red-200 text-red-700 hover:bg-red-50"><Icon name="trash" />{labels.remove}</button>
        )}
      </form>
    </div>
  );
}
