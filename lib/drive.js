import { CONNECTION_FILE_NAME, DRIVE_FOLDER_NAME, WORKSPACE_FILE_NAME } from './features';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_NAME = DRIVE_FOLDER_NAME;
const FILE_NAME = CONNECTION_FILE_NAME;
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const FILE_FIELDS = 'id,name,mimeType,modifiedTime,createdTime,size,webViewLink';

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
  if (response.status === 401 || response.status === 403) {
    message = 'Google Drive session expired or was revoked. Please reconnect Google Drive.';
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

function escapeQueryValue(value) {
  return String(value).replace(/'/g, "\\'");
}

async function findFolder(token) {
  const query = `name='${escapeQueryValue(FOLDER_NAME)}' and mimeType='${FOLDER_MIME}' and trashed=false`;
  const response = await request(
    token,
    `files?q=${encodeURIComponent(query)}&fields=files(${FILE_FIELDS})&pageSize=1`
  );
  const data = await response.json();
  return data.files?.[0] || null;
}

export async function ensureDriveFolderInfo(token) {
  const existing = await findFolder(token);
  if (existing) {
    return {
      id: existing.id,
      name: existing.name || FOLDER_NAME,
      webViewLink: existing.webViewLink || `https://drive.google.com/drive/folders/${existing.id}`
    };
  }
  const response = await request(token, 'files', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: FOLDER_NAME, mimeType: FOLDER_MIME })
  });
  const folder = await response.json();
  return {
    id: folder.id,
    name: folder.name || FOLDER_NAME,
    webViewLink: folder.webViewLink || `https://drive.google.com/drive/folders/${folder.id}`
  };
}

export async function ensureDriveFolder(token) {
  const folder = await ensureDriveFolderInfo(token);
  return folder.id;
}

async function findFileInFolder(token, folderId, fileName) {
  const query = `name='${escapeQueryValue(fileName)}' and '${folderId}' in parents and trashed=false`;
  const response = await request(
    token,
    `files?q=${encodeURIComponent(query)}&fields=files(${FILE_FIELDS})&pageSize=1`
  );
  const data = await response.json();
  return data.files?.[0] || null;
}

function fileMeta(file) {
  if (!file) return null;
  return {
    id: file.id,
    name: file.name,
    mimeType: file.mimeType || null,
    modifiedTime: file.modifiedTime || null,
    createdTime: file.createdTime || null,
    size: file.size ? Number(file.size) : null,
    webViewLink: file.webViewLink || null
  };
}

async function readFileContentJson(token, fileId) {
  const response = await request(token, `files/${encodeURIComponent(fileId)}?alt=media`);
  const text = await response.text();
  if (!text.trim()) return null;
  try {
    const parsed = JSON.parse(text);
    // Some Drive clients return a JSON-encoded string instead of an object.
    if (typeof parsed === 'string') {
      try { return JSON.parse(parsed); } catch { return parsed; }
    }
    return parsed;
  } catch {
    throw new Error('A Drive data file could not be read as JSON. Reconnect Drive or save it again.');
  }
}

// Load any JSON file from the user's ShipmentFlow folder.
// Returns { value, file } where value/file are null when the file is absent.
export async function loadDriveJsonFile(token, fileName) {
  const folder = await ensureDriveFolderInfo(token);
  const file = await findFileInFolder(token, folder.id, fileName);
  if (!file) return { value: null, file: null, folder };
  const value = await readFileContentJson(token, file.id);
  return { value, file: fileMeta(file), folder };
}

// Create or overwrite any JSON file in the user's ShipmentFlow folder.
export async function saveDriveJsonFile(token, fileName, value) {
  const folder = await ensureDriveFolderInfo(token);
  let file = await findFileInFolder(token, folder.id, fileName);
  if (!file) {
    const response = await request(token, 'files', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: fileName, parents: [folder.id], mimeType: 'application/json' })
    });
    file = await response.json();
  }
  const uploadResponse = await fetch(
    `${DRIVE_UPLOAD_API}/files/${encodeURIComponent(file.id)}?uploadType=media&fields=${encodeURIComponent(FILE_FIELDS)}`,
    {
      method: 'PATCH',
      headers: { ...authorization(token), 'Content-Type': 'application/json' },
      body: JSON.stringify(value),
      cache: 'no-store',
      signal: AbortSignal.timeout(20000)
    }
  );
  if (!uploadResponse.ok) throw await driveError(uploadResponse);
  const saved = await uploadResponse.json().catch(() => ({}));
  return {
    folder,
    file: fileMeta({ ...file, ...saved, name: fileName })
  };
}

export async function listDriveFolderFiles(token) {
  const folder = await ensureDriveFolderInfo(token);
  const query = `'${folder.id}' in parents and trashed=false`;
  const response = await request(
    token,
    `files?q=${encodeURIComponent(query)}&fields=${encodeURIComponent(`files(${FILE_FIELDS}),nextPageToken`)}&pageSize=100&orderBy=name`
  );
  const data = await response.json();
  return {
    folder,
    files: (data.files || []).map(fileMeta)
  };
}

// ---------------------------------------------------------------------------
// Backward-compatible helpers used by the held Phase 2 connection code.
// They keep reading/writing the encrypted shopify-connection.json file.
// ---------------------------------------------------------------------------

export async function saveDriveJson(token, value) {
  const result = await saveDriveJsonFile(token, FILE_NAME, value);
  return { folderId: result.folder.id, fileId: result.file.id };
}

export async function readDriveJson(token) {
  const { value } = await loadDriveJsonFile(token, FILE_NAME);
  return value;
}

export { WORKSPACE_FILE_NAME };
