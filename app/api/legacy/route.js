import { cookies } from 'next/headers';
import { apiError, requireApiUser } from '@/lib/api-auth';
import { LEGACY_FILES, loadLegacyStore } from '@/lib/legacy-drive';
import { LEGACY_FUNCTIONS, dispatchLegacy } from '@/lib/legacy-modules';
import { decodeGoogleDriveHandoff, GOOGLE_DRIVE_HANDOFF_COOKIE } from '@/lib/google-drive-handoff';
import { heldFeatureResponse } from '@/lib/feature-hold';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const noStore = { 'Cache-Control': 'no-store' };

const STORE_FOR_FUNCTION = {
  getDashboardData: [LEGACY_FILES.complaints, LEGACY_FILES.settings, LEGACY_FILES.cache],
  autoRefreshRunNow: [LEGACY_FILES.complaints, LEGACY_FILES.settings, LEGACY_FILES.cache],
  getDashboardMeta: [LEGACY_FILES.cache],
  autoRefreshStatus: [LEGACY_FILES.cache],
  manageComplaint: [LEGACY_FILES.complaints, LEGACY_FILES.cache],
  getSettings: [LEGACY_FILES.settings],
  saveSettings: [LEGACY_FILES.settings, LEGACY_FILES.cache],
  getDashboardLogo: [LEGACY_FILES.logo],
  setDashboardLogo: [LEGACY_FILES.logo],
  removeDashboardLogo: [LEGACY_FILES.logo],
  failedDeliveryDashboardData: [LEGACY_FILES.failed],
  failedDeliveryHideOrder: [LEGACY_FILES.failed],
  failedDeliveryGetAlertEmails: [LEGACY_FILES.failed],
  failedDeliverySetAlertEmails: [LEGACY_FILES.failed],
  failedDeliveryGetAlertSchedule: [LEGACY_FILES.failed],
  failedDeliverySetAlertSchedule: [LEGACY_FILES.failed],
  failedDeliverySendTestEmail: [LEGACY_FILES.failed],
  failedDeliveryTabCount: [LEGACY_FILES.failed],
  failedAlertDashboardData: [LEGACY_FILES.radar],
  failedAlertCheck: [LEGACY_FILES.radar],
  failedAlertRunNow: [LEGACY_FILES.radar],
  failedAlertSetEmails: [LEGACY_FILES.radar],
  failedAlertGetEmails: [LEGACY_FILES.radar],
  failedAlertSetEnabled: [LEGACY_FILES.radar],
  failedAlertSendTestEmail: [LEGACY_FILES.radar],
  failedAlertSendManual: [LEGACY_FILES.radar],
  syncPreviewManualOverride: [LEGACY_FILES.sync],
  syncManualOverride: [LEGACY_FILES.sync]
};

// A single Node isolate can receive parallel tab requests. Serialize each
// user's Drive read/modify/write cycle to avoid lost JSON updates. This is a
// best-effort guard; Drive remains the source of truth across instances.
if (!globalThis.__shipmentflowLegacyLocks) globalThis.__shipmentflowLegacyLocks = new Map();
const locks = globalThis.__shipmentflowLegacyLocks;

async function serialize(userId, operation) {
  const previous = locks.get(userId) || Promise.resolve();
  const current = previous.catch(() => {}).then(operation);
  locks.set(userId, current);
  try {
    return await current;
  } finally {
    if (locks.get(userId) === current) locks.delete(userId);
  }
}

async function driveTokenFromRequest(body, userId) {
  const supplied = typeof body.driveToken === 'string' ? body.driveToken.trim() : '';
  if (supplied) return supplied;
  const cookieStore = await cookies();
  const raw = cookieStore.get(GOOGLE_DRIVE_HANDOFF_COOKIE)?.value;
  if (!raw) return '';
  const handoff = decodeGoogleDriveHandoff(raw);
  if (!handoff?.token || handoff.userId !== userId) return '';
  return handoff.token;
}

function errorMessage(error) {
  return String(error?.message || 'The dashboard request could not be completed.').slice(0, 500);
}

export async function POST(request) {
  // Phase 1 hold: the legacy operations dashboard API is disabled.
  const held = heldFeatureResponse('legacy-dashboard');
  if (held) return held;
  const auth = await requireApiUser();
  if (auth.response) return auth.response;

  let body;
  try {
    body = await request.json();
  } catch {
    return apiError('Invalid request body.', 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return apiError('Invalid request body.', 400);
  const fn = typeof body.fn === 'string' ? body.fn : '';
  if (!LEGACY_FUNCTIONS.has(fn)) return apiError('This dashboard action is not available.', 400);
  if (!Array.isArray(body.args) || body.args.length > 20) return apiError('Invalid dashboard arguments.', 400);

  const driveToken = await driveTokenFromRequest(body, auth.user.id);
  const names = STORE_FOR_FUNCTION[fn] || [];
  if (names.length && !driveToken) return apiError('Connect your Google Drive first.', 400);

  try {
    const result = await serialize(auth.user.id, async () => {
      const store = names.length ? await loadLegacyStore(driveToken, names) : null;
      let operationError = null;
      let result;
      try {
        result = await dispatchLegacy(fn, body.args, {
          connection: body.shopify || null,
          store,
          user: auth.user
        });
      } catch (error) {
        operationError = error;
      }
      // Save completed mutations even when the legacy function returns an
      // operational error (for example, an email provider failure).
      try {
        if (store) await store.flush();
      } catch (flushError) {
        if (!operationError) operationError = flushError;
      }
      if (operationError) {
        return {
          response: Response.json({ error: errorMessage(operationError) }, {
            status: operationError.status === 401 ? 401 : 400,
            headers: noStore
          })
        };
      }
      return { response: Response.json({ result: result ?? null }, { headers: noStore }) };
    });
    return result.response;
  } catch (error) {
    return Response.json({ error: errorMessage(error) }, { status: 400, headers: noStore });
  }
}
