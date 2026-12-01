import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call } from '../api';
import { useApp } from '../state';
import { useAction } from '../components/ui';

export function Recovery() {
  const { t } = useTranslation();
  const { info, refresh } = useApp();
  const act = useAction();
  const [file, setFile] = useState<string | null>(null);
  const damaged = info?.db.kind === 'damaged';
  return (
    <div className="mx-auto mt-20 max-w-lg card">
      <h1 className="mb-3 text-xl font-bold">{t('recovery.title')}</h1>
      <p className="mb-4 text-sm">{damaged ? t('recovery.damaged') : t('recovery.newer')}</p>
      {damaged && (
        <>
          <div className="flex gap-2">
            <button className="btn" onClick={() => void call<string | null>('backup.pickFile').then(setFile)}>{t('recovery.choose')}</button>
            <button className="btn btn-primary" disabled={!file} onClick={() => void act(async () => { await call('backup.restore', { file }); await refresh(); })}>{t('recovery.restore')}</button>
          </div>
          {file && <p className="mt-2 break-all text-xs text-slate-500">{file}</p>}
        </>
      )}
    </div>
  );
}
