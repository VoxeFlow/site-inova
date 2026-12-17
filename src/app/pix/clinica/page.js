import PixDetailPage from '@/components/PixDetailPage';
import { getClinicaPixState } from '@/lib/pix-clinica';
import { buildMetadata } from '@/lib/seo';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export const metadata = {
    ...buildMetadata({
        title: 'PIX Clínica | Clínica Inova',
        description: 'Página interna do PIX da Clínica Inova.',
        path: '/pix/clinica',
    }),
    robots: {
        index: true,
        follow: true,
    },
};

export default async function PixClinicaPage() {
    const state = await getClinicaPixState({ includeQr: true });

    return (
        <PixDetailPage
            title="Clínica Inova"
            keyValue={state.chaveAtiva}
            imageSrc={state.qrDataUrl}
            imageAlt={`PIX oficial da Clínica Inova (${state.label})`}
        />
    );
}
