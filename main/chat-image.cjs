const dns = require('node:dns');
const https = require('node:https');
const { BlockList, isIP } = require('node:net');
const { promptImages } = require('../images.cjs');

const maximumImageBytes = 5 * 1024 * 1024;
const timeoutMs = 10_000;
const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);
const addressError = 'Bilder dürfen nur von öffentlichen IP-Adressen geladen werden.';
const downloadError = 'Das Bild konnte nicht geladen werden.';

const blocked = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.31.196.0', 24], ['192.52.193.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['192.175.48.0', 24], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 3]
]) blocked.addSubnet(address, prefix, 'ipv4');

const globalIpv6 = new BlockList();
globalIpv6.addSubnet('2000::', 3, 'ipv6');
// Nur Global Unicast; Sonderbereiche und IPv4-Übergangstechniken darin ausschließen.
for (const [address, prefix] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['2620:4f:8000::', 48], ['3fff::', 20]
]) blocked.addSubnet(address, prefix, 'ipv6');

function isPublicAddress(address, family) {
  if (typeof address !== 'string' || address.includes('%') || isIP(address) !== family) return false;
  if (family === 4) return !blocked.check(address, 'ipv4');
  return family === 6 && globalIpv6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
}

function publicLookup(hostname, options, callback) {
  dns.lookup(hostname, { all: true }, (error, records) => {
    if (error) return callback(error);
    if (!records?.length || records.some(({ address, family }) => !isPublicAddress(address, family))) {
      return callback(new Error(addressError));
    }
    // Der Socket erhält nur geprüfte Adressen, ohne den Host erneut aufzulösen.
    if (options.all) return callback(null, records);
    callback(null, records[0].address, records[0].family);
  });
}

async function loadChatImage(href) {
  let url;
  try {
    if (typeof href === 'string' && href.length <= 4096) url = new URL(href);
  } catch {
    // Ungültige Eingaben unten einheitlich behandeln.
  }
  if (!url || url.protocol !== 'https:' || (url.port && url.port !== '443') || url.username || url.password) {
    throw new Error('Nur HTTPS-Bildadressen auf Port 443 ohne Zugangsdaten sind erlaubt.');
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const family = isIP(hostname);
  // Bei IP-Literalen ruft Node den Lookup nicht auf.
  if (family && !isPublicAddress(hostname, family)) throw new Error(addressError);

  return new Promise((resolve, reject) => {
    let request;
    let settled = false;
    const timer = setTimeout(() => fail('Zeitlimit beim Laden des Bildes überschritten.'), timeoutMs);

    function fail(message) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      request?.destroy();
      reject(new Error(message));
    }

    try {
      request = https.request(url, {
        agent: false,
        rejectUnauthorized: true,
        lookup: publicLookup,
        headers: { Accept: 'image/png, image/jpeg, image/webp' }
      }, response => {
        response.on('error', () => fail(downloadError));
        response.on('close', () => fail(downloadError));
        if (settled) return;
        if (response.statusCode >= 300 && response.statusCode < 400) {
          return fail('Weiterleitungen sind beim Laden von Bildern nicht erlaubt.');
        }
        if (response.statusCode !== 200) return fail(downloadError);

        const mimeType = response.headers['content-type']?.split(';', 1)[0].trim().toLowerCase();
        if (!imageTypes.has(mimeType)) return fail('Nur Bilder im Format PNG, JPEG oder WebP sind erlaubt.');
        const sizeError = 'Das Bild ist größer als 5 MiB.';
        if (Number(response.headers['content-length']) > maximumImageBytes) return fail(sizeError);

        const chunks = [];
        let size = 0;
        response.on('data', chunk => {
          if (settled) return;
          size += chunk.length;
          if (size > maximumImageBytes) return fail(sizeError);
          chunks.push(chunk);
        });
        response.on('end', () => {
          if (settled) return;
          const bytes = Buffer.concat(chunks, size);
          const signatureError = 'Die Bilddaten sind ungültig oder passen nicht zum angegebenen Format.';
          // Node maskiert beim ASCII-Dekodieren das oberste Bit der WebP-Kennungen.
          if (mimeType === 'image/webp' &&
              (bytes.subarray(0, 4).some(byte => byte > 127) || bytes.subarray(8, 12).some(byte => byte > 127))) {
            return fail(signatureError);
          }
          const data = bytes.toString('base64');
          try {
            promptImages([{ mimeType, data }]);
          } catch {
            return fail(signatureError);
          }
          settled = true;
          clearTimeout(timer);
          resolve({ mimeType, data });
        });
      });
      request.on('error', error => fail(error.message === addressError ? addressError : downloadError));
      request.end();
    } catch {
      fail(downloadError);
    }
  });
}

module.exports = { loadChatImage };
