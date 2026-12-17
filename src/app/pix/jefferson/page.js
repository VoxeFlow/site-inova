import PixDetailPage from '@/components/PixDetailPage';
import { buildPixBrCode, generatePixQrDataUrl } from '@/lib/pix-brcode';
import { getPixEntry } from '@/lib/pix-data';
import { buildMetadata } from '@/lib/seo';

export const dynamic = 'force-static';

const entry = getPixEntry('jefferson');

export const metadata = {
    ...buildMetadata({
        title: 'PIX Jefferson | Clínica Inova',
        description: 'Página interna do PIX do Dr. Jefferson Souza Reis.',
        path: '/pix/jefferson',
    }),
    robots: {
        index: true,
        follow: true,
    },
};

export default async function PixJeffersonPage() {
    const brCode = buildPixBrCode({
        key: entry.key,
        merchantName: entry.merchantName,
        merchantCity: entry.merchantCity,
    });
    const qrDataUrl = await generatePixQrDataUrl(brCode);

    return (
        <PixDetailPage
            title={entry.personLabel}
            keyValue={entry.key}
            imageSrc={qrDataUrl}
            imageAlt={entry.imageAlt}
            noticeTitle="Insira 100% do valor do tratamento"
            noticeDescription="O pagamento integral do tratamento do Dr. Jefferson deve ser feito nesta página (Jefferson Souza Reis · Betim)."
        />
    );
}
