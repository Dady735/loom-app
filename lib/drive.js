const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_NAME = 'ShipmentFlow';
const FILE_NAME = 'shopify-connection.json';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

function authorization(token) {
  return { Authorization: `Bearer ${token}` };
}

async function driveError(response) {
  let message = `Google Drive request failed (${response.status}).`;
  try {
    const body = await response.json();
    if (body.error?.message) message = body.error.message;
  } catch {
    // Keep the error generic; never log or return response bodies.
  }
  return new Error(message);
}

async function request(token, path, options = {}) {
  const response = await fetch(`${DRIVE_API}/${path}`, {
    ...options,
    headers: { ...authorization(token), ...(options.headers || {}) },
    cache: 'no-store',
    signal: options.signal || AbortSignal.timeout(20000)
  });
  if (!response.ok) throw await driveError(response);
  return response;
}

async function findFolder(token) {
  const query = `name='${FOLDER_NAME}' and mimeType='${FOLDER_MIME}' and trashed=false`;
  const response = await request(token, `files?q=${encodeURIComponent(query)}&fields=files(id,name)&pageSize=1`);
  const data = await response.json();
  return data.files?.[0] || null;
}

export async function ensureDriveFolder(token) {
  const existing = await findFolder(token);
  if (existing) return existing.id;
  const response = await request(token, 'files', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: FOLDER_NAME, mimeType: FOLDER_MIME })
  });
  const folder = await response.json();
  return folder.id;
}

async function findConnectionFile(token, folderId) {
  const query = `name='${FILE_NAME}' and '${folderId}' in parents and trashed=false`;
  const response = await request(token, `files?q=${encodeURIComponent(query)}&fields=files(id,name)&pageSize=1`);
  const data = await response.json();
  return data.files?.[0] || null;
}

async function uploadJson(token, fileId, value) {
  const response = await fetch(`${DRIVE_UPLOAD_API}/files/${encodeURIComponent(fileId)}?uploadType=media&fields=id,name`, {
    method: 'PATCH',
    headers: { ...authorization(token), 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
    cache: 'no-store',
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw await driveError(response);
  return response.json();
}

export async function saveDriveJson(token, value) {
  const folderId = await ensureDriveFolder(token);
  let file = await findConnectionFile(token, folderId);
  if (!file) {
    const response = await request(token, 'files', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: FILE_NAME, parents: [folderId] })
    });
    file = await response.json();
  }
  await uploadJson(token, file.id, value);
  return { folderId, fileId: file.id };
}

export async function readDriveJson(token) {
  const folderId = await ensureDriveFolder(token);
  const file = await findConnectionFile(token, folderId);
  if (!file) return null;
  const response = await request(token, `files/${encodeURIComponent(file.id)}?alt=media`);
  try {
    const payload = await response.json();
    // Some Drive clients return a JSON-encoded string instead of an object.
    if (typeof payload === 'string') {
      try { return JSON.parse(payload); } catch { return payload; }
    }
    return payload;
  } catch {
    throw new Error('The saved connection could not be read from Drive. Reconnect Drive or save it again.');
  }
}
