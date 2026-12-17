import { getLang, t } from '@/lib/i18n';
import { requirePerm } from '@/lib/session';
import { PageTitle } from '@/components/ui';
import { Scanner } from '@/components/scanner';

/** Scan a barcode (or type it) to open the item: stock, prices and, with `costs`, costs. */
export default async function Scan() {
  await requirePerm('stock');
  const d = t(await getLang());
  return (
    <div className="mx-auto max-w-xl">
      <PageTitle title={d.scan} />
      <Scanner
        labels={{
          hint: d.scanHint,
          start: d.startCamera,
          stop: d.stopCamera,
          torch: d.torch,
          denied: d.cameraDenied,
          unavailable: d.cameraUnavailable,
          typeCode: d.typeCode,
          find: d.find,
          notFound: d.codeNotFound,
          searchByName: d.searchByName,
          loading: d.loadingScanner,
        }}
      />
    </div>
  );
}
