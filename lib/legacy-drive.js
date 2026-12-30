import { randomUUID } from 'node:crypto';
import { ensureDriveFolder } from './drive.js';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';

export const LEGACY_FILES = {
  complaints: 'complaints_db.json',
  settings: 'complaints_settings.json',
  cache: 'dashboard_cache.json',
  logo: 'dashboard_logo.json',
  failed: 'failed_deliveries_state.json',
  radar: 'failed_delivery_radar_state.json',
  sync: 'delivery_sync_state.json'
};

const DEFAULTS = {
  [LEGACY_FILES.complaints]: {},
  [LEGACY_FILES.settings]: { city_limits: {}, default_limit: 5 },
  [LEGACY_FILES.cache]: { cachedAt: '', rows: null },
  [LEGACY_FILES.logo]: {},
  [LEGACY_FILES.failed]: { state: {}, hidden: [], emails: '', schedule: '00:00' },
  [LEGACY_FILES.radar]: { state: {}, log: [], emails: '', enabled: false, lastCheck: null },
  [LEGACY_FILES.sync]: { reviews: {} }
};

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function defaultValue(name) {
  return clone(DEFAULTS[name] === undefined ? {} : DEFAULTS[name]);
}

async function driveError(response) {
  let message = `Google Drive request failed (${response.status}).`;
  try {
    const body = await response.json();
    if (body.error?.message) message = body.error.message;
  } catch {
    // Do not expose response bodies or credentials in errors.
  }
  return new Error(message);
}

async function request(token, path, options = {}) {
  const response = await fetch(`${DRIVE_API}/${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.headers || {})
    },
    cache: 'no-store',
    signal: options.signal || AbortSignal.timeout(20000)
  });
  if (!response.ok) throw await driveError(response);
  return response;
}

async function upload(token, fileId, value) {
  const response = await fetch(`${DRIVE_UPLOAD_API}/files/${encodeURIComponent(fileId)}?uploadType=media&fields=id,name`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(value),
    cache: 'no-store',
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw await driveError(response);
  return response.json();
}

async function createWithContent(token, name, folderId, value) {
  const boundary = `shipmentflow_${randomUUID().replaceAll('-', '')}`;
  const metadata = JSON.stringify({ name, parents: [folderId] });
  const body = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    metadata,
    `--${boundary}`,
    'Content-Type: application/json',
    '',
    JSON.stringify(value),
    `--${boundary}--`,
    ''
  ].join('\r\n');
  const response = await fetch(`${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id,name`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`
    },
    body,
    cache: 'no-store',
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw await driveError(response);
  return response.json();
}

async function listFolderFiles(token, folderId) {
  const query = `'${folderId}' in parents and trashed=false`;
  const files = [];
  let pageToken = '';
  do {
    const page = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
    const response = await request(token, `files?q=${encodeURIComponent(query)}&pageSize=100&fields=files(id,name),nextPageToken${page}`);
    const body = await response.json();
    if (Array.isArray(body.files)) files.push(...body.files);
    pageToken = body.nextPageToken || '';
  } while (pageToken);
  return files;
}

async function findAnywhere(token, name) {
  // Apps Script stored its JSON files at Drive root. Try those files as a
  // migration source, but never make a central copy of the user's data.
    const query = `name='${name.replaceAll("'", "\\'")}' and trashed=false and 'root' in parents`;
  try {
    const response = await request(token, `files?q=${encodeURIComponent(query)}&pageSize=5&fields=files(id,name,parents)`);
    const body = await response.json();
    return body.files?.[0] || null;
  } catch {
    // drive.file can hide files created by another app. A missing legacy
    // file is not an error; a new per-user file will be created in ShipmentFlow.
    return null;
  }
}

async function readFile(token, file) {
  const response = await request(token, `files/${encodeURIComponent(file.id)}?alt=media`);
  const text = await response.text();
  if (!text.trim()) throw new Error(`${file.name} is empty. Repair or remove it in your Drive before continuing.`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${file.name} is not valid JSON. Repair it in your Drive before continuing.`);
  }
}

/**
 * A small, request-scoped Drive JSON store. The legacy Apps Script functions
 * were synchronous; this store keeps the Vercel implementation asynchronous
 * while preserving the same per-user JSON files and formats.
 */
export class LegacyDriveStore {
  constructor(token, folderId, records) {
    this.token = token;
    this.folderId = folderId;
    this.records = records;
  }

  static async load(token, names) {
    const folderId = await ensureDriveFolder(token);
    const localFiles = await listFolderFiles(token, folderId);
    const uniqueNames = [...new Set(names)];
    const records = {};

    await Promise.all(uniqueNames.map(async name => {
      const localFile = localFiles.find(item => item.name === name) || null;
      const sourceFile = localFile || await findAnywhere(token, name);
      let data = defaultValue(name);
      if (sourceFile) data = await readFile(token, sourceFile);
      // A legacy file is a read-only migration source. If it is changed, create
      // a new file in ShipmentFlow instead of overwriting the original root file.
      records[name] = { id: localFile?.id || null, name, data, dirty: false };
    }));

    return new LegacyDriveStore(token, folderId, records);
  }

  get(name, fallback) {
    const record = this.records[name];
    if (!record) throw new Error(`Legacy Drive file was not loaded: ${name}`);
    return clone(record.data === undefined || record.data === null ? (fallback ?? defaultValue(name)) : record.data);
  }

  set(name, value) {
    const record = this.records[name];
    if (!record) throw new Error(`Legacy Drive file was not loaded: ${name}`);
    record.data = clone(value);
    record.dirty = true;
  }

  async flush() {
    const dirty = Object.values(this.records).filter(record => record.dirty);
    for (const record of dirty) {
      let fileId = record.id;
      if (!fileId) {
        // Create metadata and content in one Drive request. A metadata-only
        // create followed by a failed upload would leave an empty JSON file
        // that prevents the next dashboard request from recovering.
        const file = await createWithContent(this.token, record.name, this.folderId, record.data);
        if (!file?.id) throw new Error(`Google Drive did not confirm the new ${record.name} file.`);
        record.id = file.id;
        record.dirty = false;
        continue;
      }
      await upload(this.token, fileId, record.data);
      record.dirty = false;
    }
  }
}

export async function loadLegacyStore(token, names) {
  if (!token || typeof token !== 'string') throw new Error('Connect your Google Drive first.');
  return LegacyDriveStore.load(token, names);
}
