// Server-side Phase 1 guard for held API routes.
// Returns a 503 response while PHASE1_ONLY is on, or null when the
// feature is allowed to run again in a later phase.
import { PHASE1_ONLY } from './features';

export function heldFeatureResponse(featureId) {
  if (!PHASE1_ONLY) return null;
  return Response.json(
    {
      error:
        'This feature is on hold. Phase 1 includes login and Google Drive only — this module returns in Phase 2.',
      code: 'FEATURE_ON_HOLD',
      feature: featureId || null
    },
    { status: 503, headers: { 'Cache-Control': 'no-store' } }
  );
}
