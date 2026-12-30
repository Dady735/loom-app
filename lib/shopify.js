const SHOPIFY_HOST_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.myshopify\.com$/;

export function normalizeShopifyStore(value) {
  const input = String(value || '').trim();
  if (!input) throw new Error('Enter your Shopify store domain.');
  const withProtocol = input.includes('://') ? input : `https://${input}`;
  let url;
  try {
    url = new URL(withProtocol);
  } catch {
    throw new Error('Enter a valid Shopify store domain.');
  }
  const hostname = url.hostname.toLowerCase();
  if (
    url.protocol !== 'https:' ||
    !SHOPIFY_HOST_PATTERN.test(hostname) ||
    url.username || url.password ||
    url.pathname !== '/' || url.search || url.hash
  ) {
    throw new Error('Use a valid https://your-store.myshopify.com domain.');
  }
  return hostname;
}

export function shopifyAdminUrl(hostname, path, version = '2026-10') {
  const apiVersion = /^\d{4}-\d{2}$/.test(version) ? version : '2026-10';
  return `https://${hostname}/admin/api/${apiVersion}/${path}`;
}

export function sanitizeOrders(orders) {
  if (!Array.isArray(orders)) return [];
  return orders.map(order => ({
    id: order.id,
    name: order.name,
    created_at: order.created_at,
    financial_status: order.financial_status,
    fulfillment_status: order.fulfillment_status,
    total_price: order.total_price,
    currency: order.currency
  }));
}
