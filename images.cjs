const maximumImageBytes = 5 * 1024 * 1024;
function validSignature(bytes, mime) {
  if (mime === 'image/png') return bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  if (mime === 'image/jpeg') return bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'));
  return mime === 'image/webp' && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
}
function promptImages(images) {
  if (images === undefined) return [];
  if (!Array.isArray(images) || images.length > 4) throw new Error('Maximal vier Screenshots pro Nachricht.');
  return images.map(image => {
    const { mimeType, data } = image || {};
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(mimeType) || typeof data !== 'string' ||
        data.length > Math.ceil(maximumImageBytes / 3) * 4 || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
      throw new Error('Nur PNG, JPEG oder WebP bis 5 MB sind erlaubt.');
    }
    const bytes = Buffer.from(data, 'base64');
    if (bytes.length > maximumImageBytes || !validSignature(bytes, mimeType)) throw new Error('Ungültiger Screenshot oder größer als 5 MB.');
    return { type: 'image', data, mimeType };
  });
}
module.exports = { promptImages };
