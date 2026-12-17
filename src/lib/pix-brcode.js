import QRCode from 'qrcode';

function stripAccentsAndControlChars(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^\x20-\x7E]/g, '')
        .trim();
}

function formatEmvField(id, value) {
    const str = String(value);
    const len = String(str.length).padStart(2, '0');
    return `${id}${len}${str}`;
}

export function crc16Ccitt(payload) {
    let crc = 0xffff;
    for (let i = 0; i < payload.length; i++) {
        crc ^= payload.charCodeAt(i) << 8;
        for (let j = 0; j < 8; j++) {
            if ((crc & 0x8000) !== 0) {
                crc = ((crc << 1) ^ 0x1021) & 0xffff;
            } else {
                crc = (crc << 1) & 0xffff;
            }
        }
    }
    return crc.toString(16).toUpperCase().padStart(4, '0');
}

/**
 * Generates a static BACEN EMVCo Pix BR Code payload for the given key, recipient name, and city.
 */
export function buildPixBrCode({ key, merchantName, merchantCity, txid = '***' }) {
    const cleanKey = String(key || '').trim();
    if (!cleanKey) {
        throw new Error('Pix key is required to generate BR Code');
    }

    const cleanName = stripAccentsAndControlChars(merchantName).slice(0, 25);
    const cleanCity = stripAccentsAndControlChars(merchantCity).slice(0, 15);
    const cleanTxid = stripAccentsAndControlChars(txid).slice(0, 25) || '***';

    if (!cleanName || !cleanCity) {
        throw new Error('Merchant name and city are required to generate BR Code');
    }

    const gui = formatEmvField('00', 'br.gov.bcb.pix');
    const pixKeyField = formatEmvField('01', cleanKey);
    const merchantAccountInfo = formatEmvField('26', `${gui}${pixKeyField}`);
    const additionalData = formatEmvField('62', formatEmvField('05', cleanTxid));

    const payloadWithoutCrc = [
        formatEmvField('00', '01'),
        merchantAccountInfo,
        formatEmvField('52', '0000'),
        formatEmvField('53', '986'),
        formatEmvField('58', 'BR'),
        formatEmvField('59', cleanName),
        formatEmvField('60', cleanCity),
        additionalData,
        '6304',
    ].join('');

    return `${payloadWithoutCrc}${crc16Ccitt(payloadWithoutCrc)}`;
}

/**
 * Renders a Pix BR Code string into a PNG Data URL for immediate server/client display.
 */
export async function generatePixQrDataUrl(brCode) {
    return QRCode.toDataURL(brCode, {
        errorCorrectionLevel: 'M',
        margin: 2,
        width: 640,
        color: {
            dark: '#111111',
            light: '#FFFFFF',
        },
    });
}
