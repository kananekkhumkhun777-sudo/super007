import QRCode from 'qrcode';

export function createQrDataUrl(value) {
  return QRCode.toDataURL(value, { width: 360, margin: 2, errorCorrectionLevel: 'M' });
}
