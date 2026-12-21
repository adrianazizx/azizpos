import { getLang, t } from '@/lib/i18n';
import { requirePerm } from '@/lib/session';
import { PageTitle } from '@/components/ui';
import { Scanner } from '@/components/scanner';

/** Price check (T79): scan a barcode or a shelf label's QR code, or type a name, code or barcode, to open the item: prices in SYP and USD, stock and, with `costs`, costs. */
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
          browse: d.browseStock,
          loading: d.loadingScanner,
        }}
      />
    </div>
  );
}
