import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call } from '../api';
import { useApp } from '../state';
import { Callout, useAction } from '../components/ui';
import { Icon } from '../components/icons';

export function Recovery() {
  const { t } = useTranslation();
  const { info, refresh } = useApp();
  const act = useAction();
  const [file, setFile] = useState<string | null>(null);
  const damaged = info?.db.kind === 'damaged';
  return (
    <div className="grid h-full place-items-center p-6">
      <div className="card w-full max-w-lg p-7">
        <span className="mb-4 grid size-12 place-items-center rounded-2xl bg-amber-50 text-amber-600"><Icon name="alert" className="size-6" /></span>
        <h1 className="mb-2 text-[20px] font-bold">{t('recovery.title')}</h1>
        <p className="mb-5 text-[14px] leading-relaxed text-ink-600">{damaged ? t('recovery.damaged') : t('recovery.newer')}</p>
        {damaged && (
          <>
            <div className="flex gap-2">
              <button className="btn" onClick={() => void call<string | null>('backup.pickFile').then(setFile)}><Icon name="database" />{t('recovery.choose')}</button>
              <button className="btn btn-primary" disabled={!file} onClick={() => void act(async () => { await call('backup.restore', { file }); await refresh(); })}><Icon name="refresh" />{t('recovery.restore')}</button>
            </div>
            {file && <div className="mt-3"><Callout tone="blue" icon="file"><span className="break-all text-xs">{file}</span></Callout></div>}
          </>
        )}
      </div>
    </div>
  );
}
