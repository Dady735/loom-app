const encoder = new TextEncoder();
const decoder = new TextDecoder();
const ITERATIONS = 310000;

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
  return btoa(binary);
}

function fromBase64(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function deriveKey(passphrase, salt, iterations) {
  const material = await globalThis.crypto.subtle.importKey(
    'raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']
  );
  return globalThis.crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function validatePassphrase(passphrase) {
  if (String(passphrase || '').length < 12) {
    throw new Error('Use a security passphrase with at least 12 characters.');
  }
}

export async function encryptConnection(connection, passphrase) {
  validatePassphrase(passphrase);
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, ITERATIONS);
  const plaintext = encoder.encode(JSON.stringify(connection));
  const ciphertext = await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  return {
    version: 1,
    iterations: ITERATIONS,
    salt: toBase64(salt),
    iv: toBase64(iv),
    data: toBase64(ciphertext)
  };
}

export async function decryptConnection(payload, passphrase) {
  validatePassphrase(passphrase);
  if (!payload || payload.version !== 1 || !payload.salt || !payload.iv || !payload.data) {
    throw new Error('The saved connection format is not valid.');
  }
  let plaintext;
  try {
    const salt = fromBase64(payload.salt);
    const iv = fromBase64(payload.iv);
    const key = await deriveKey(passphrase, salt, payload.iterations || ITERATIONS);
    plaintext = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv }, key, fromBase64(payload.data)
    );
  } catch {
    throw new Error('Incorrect security passphrase or damaged saved connection. Use the exact passphrase you used when saving, or save a new connection.');
  }
  let connection;
  try {
    connection = JSON.parse(decoder.decode(plaintext));
  } catch {
    throw new Error('The saved connection data is damaged. Save the Shopify connection again.');
  }
  if (!connection.storeUrl) throw new Error('Saved connection is incomplete. Save the Shopify connection again.');
  // accessToken is optional: the Phase 2 connection stores one, while the
  // Phase 1.5 Shopify settings (Client ID/Secret, API/OAuth URLs) may not
  // have one yet. Callers already default it to '' where needed.
  if (typeof connection.accessToken !== 'string') connection.accessToken = '';
  return connection;
}
