import { apiError, requireApiUser } from '@/lib/api-auth';
import { normalizeShopifyStore, sanitizeOrders, shopifyAdminUrl } from '@/lib/shopify';
import { heldFeatureResponse } from '@/lib/feature-hold';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  // Phase 1 hold: Shopify sync returns in Phase 2.
  const held = heldFeatureResponse('shopify-sync');
  if (held) return held;
  const auth = await requireApiUser();
  if (auth.response) return auth.response;

  let body;
  try {
    body = await request.json();
  } catch {
    return apiError('Invalid request body.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return apiError('Invalid request body.');

  let hostname;
  try {
    hostname = normalizeShopifyStore(body.storeUrl);
  } catch (error) {
    return apiError(error.message);
  }
  const accessToken = String(body.accessToken || '').trim();
  if (accessToken.length < 10 || accessToken.length > 500) {
    return apiError('Enter a valid Shopify Admin API access token.');
  }

  try {
    const response = await fetch(shopifyAdminUrl(hostname, 'orders.json?limit=10&status=any', body.apiVersion), {
      headers: { 'X-Shopify-Access-Token': accessToken, Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) {
      return apiError('Shopify could not sync orders. Check the connection and try again.', 502);
    }
    const data = await response.json();
    return Response.json({ orders: sanitizeOrders(data.orders) }, {
      headers: { 'Cache-Control': 'no-store' }
    });
  } catch {
    return apiError('Could not reach Shopify. Please try again.', 502);
  }
}
