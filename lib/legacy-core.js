import { normalizeShopifyStore, shopifyAdminUrl } from './shopify.js';

export const POSTEX_BASE_URL = 'https://api.postex.pk/services/integration/api/order/v1';
export const ROCKET_TRACK_URL = 'https://client.rocketcourier.pk/trackingapi';
export const ROCKET_CHARGE_URL = 'https://client.rocketcourier.pk/charges';
export const DAY_MS = 86400000;
export const VALID_FULFILLMENT_STATUSES = new Set([
  'LABEL_PURCHASED', 'LABEL_PRINTED', 'CONFIRMED', 'IN_TRANSIT',
  'OUT_FOR_DELIVERY', 'DELIVERED', 'ATTEMPTED_DELIVERY', 'FAILURE', 'DELAYED'
]);

const POSTEX_STATUS_MAP = {
  Booked: 'IN_TRANSIT',
  'PostEx WareHouse': 'IN_TRANSIT',
  'Picked By PostEx': 'IN_TRANSIT',
  'En-Route to PostEx warehouse': 'IN_TRANSIT',
  'At PostEx. PostEx warehouse': 'IN_TRANSIT',
  'En-Route to Lahore warehouse': 'IN_TRANSIT',
  'En-Route to Islamabad warehouse': 'IN_TRANSIT',
  'Out For Delivery': 'OUT_FOR_DELIVERY',
  Delivered: 'DELIVERED',
  Attempted: 'ATTEMPTED_DELIVERY',
  'Delivery Under Review': 'ATTEMPTED_DELIVERY',
  'Waiting for Return': 'FAILURE',
  'Return Process Initiated': 'FAILURE',
  'Return Requested': 'FAILURE',
  Returned: 'FAILURE',
  'Out For Return': 'FAILURE'
};

const SHIPMENT_STATUS_MAP = {
  pending: 'LABEL_PURCHASED', label_printed: 'LABEL_PRINTED', picked: 'CONFIRMED',
  packed: 'CONFIRMED', ready: 'CONFIRMED', confirmed: 'CONFIRMED',
  carrier_picked_up: 'IN_TRANSIT', in_transit: 'IN_TRANSIT',
  out_for_delivery: 'OUT_FOR_DELIVERY', delivered: 'DELIVERED',
  attempted_delivery: 'ATTEMPTED_DELIVERY', failure: 'FAILURE'
};

const DELAY_BLOCK_MESSAGES = [
  'delivered to customer', 'waiting for return', 'return process initiated',
  'returned at merchant warehouse', 'return requested'
];
// The sync rules intentionally use the two exact legacy phrases. The
// complaint snapshot has a broader dispatch phrase of its own.
const DELAY_MESSAGES = ['departed to postex. warehouse', 'departed to postex warehouse'];
const COMPLAINT_DEPARTED_MESSAGE = 'departed to postex';
const RETURN_MESSAGES = ['return process initiated'];
const OFD_MESSAGES = ['out for delivery'];

// Keep the city list used by the original rule engine. The longer list also
// covers the smaller Delay Tracker city list without maintaining two engines.
const SINDH_CITY_LIST = `karachi,hyderabad,badin,dadu,jamshoro,matiari,sujawal,thatta,tando allahyar,tando muhammad khan,tando jam,tando bago,tando ghulam ali,hala,kotri,sehwan,matli,golarchi,bhan syedabad,sukkur,ghotki,khairpur,naushahro feroze,rohri,mirpur mathelo,daharki,deharki,pano akil,pano aqil,saleh pat,moro,kandiaro,bhiria,halani,gambat,kot diji,mirwah,sobhodero,thari mirwah,faiz ganj,khanpur mahar,obaro,larkana,jacobabad,kashmore,qambar shahdadkot,qambar,shikarpur,ratodero,kandhkot,shahdadkot,miro khan,warah,dokri,nasirabad,chanda,garhi yasin,lakhi ghulam shah,tangwani,ubauro,thul,garhi khairo,mehar,johi,khairpur nathan shah,mirpur khas,tharparkar,mithi,umerkot,sanghar,shahdadpur,sinjhoro,khipro,tando adam,pithoro,samaro,kunri,nagarparkar,chachro,diplo,islamkot,chhor,jhudo,sindhri,digri,shaheed benazirabad,nawabshah,sakrand,shahpur chakar,ranipur,bakrani,lakhi,talhar,mirpur bathoro,jati,gharo,makli,kingri`;
export const SINDH_CITIES = new Set(SINDH_CITY_LIST.split(','));

export function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
}

export function isSindhCity(city) {
  return Boolean(city && SINDH_CITIES.has(String(city).trim().toLowerCase()));
}

export function pkDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(date);
  const get = type => parts.find(part => part.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function parseTimestamp(value) {
  if (value == null || value === '') return null;
  const text = String(value).trim();
  if (/^\d+(\.\d+)?$/.test(text)) {
    const number = Number(text);
    const date = new Date(number > 1e12 ? number : number * 1000);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})/);
  if (!match) {
    const date = new Date(text);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const zone = text.match(/([+-])(\d{2}):?(\d{2})$/);
  let offset = 0;
  if (zone) offset = (zone[1] === '-' ? -1 : 1) * (Number(zone[2]) * 60 + Number(zone[3]));
  const date = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3], +match[4], +match[5], +match[6]) - offset * 60000);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function normalizeSettings(value) {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const rawLimits = input.city_limits && typeof input.city_limits === 'object' && !Array.isArray(input.city_limits) ? input.city_limits : {};
  const city_limits = {};
  for (const [city, value] of Object.entries(rawLimits)) {
    const name = String(city).replace(/\s+/g, ' ').trim().toLowerCase();
    if (!name) continue;
    const parsed = parseInt(value, 10);
    city_limits[name] = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  }
  const parsedDefault = parseInt(input.default_limit, 10);
  return {
    city_limits,
    default_limit: Number.isFinite(parsedDefault) && parsedDefault >= 0 ? parsedDefault : 5
  };
}

export function normalizeComplaintDb(value) {
  const db = value && typeof value === 'object' && !Array.isArray(value) ? { ...value } : {};
  let migrated = false;
  for (const [tracking, entry] of Object.entries(db)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || 'complaint_date' in entry) continue;
    const oldDate = entry.date || '';
    const parsed = oldDate ? parseTimestamp(oldDate) : null;
    if (parsed) {
      db[tracking] = { complaint_date: pkDate(parsed) };
      migrated = true;
    } else {
      delete db[tracking];
      migrated = true;
    }
  }
  return { db, migrated };
}

export function complaintAgeGroup(value, today = pkDate()) {
  if (!value) return 'NEW';
  const date = String(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return 'NEW';
  const earlier = Date.parse(`${date}T00:00:00Z`);
  const current = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(earlier) || !Number.isFinite(current)) return 'NEW';
  return `${Math.max(0, Math.round((current - earlier) / DAY_MS))} Days`;
}

export function calendarDays(value) {
  const date = value instanceof Date ? value : parseTimestamp(value);
  if (!date) return null;
  const later = Date.parse(`${pkDate()}T00:00:00Z`);
  const earlier = Date.parse(`${pkDate(date)}T00:00:00Z`);
  return Math.round((later - earlier) / DAY_MS);
}

export function formatPK(value) {
  const date = value instanceof Date ? value : parseTimestamp(value);
  if (!date) return value ? String(value) : '';
  return `${new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Karachi', day: '2-digit', month: 'short', year: 'numeric',
    hour: 'numeric', minute: '2-digit', hour12: true
  }).format(date)} PKT`;
}

function truncateMessage(message, max = 200) {
  const text = String(message || '');
  return text.length <= max ? text : `${text.slice(0, max - 3)}...`;
}

function latestHistoryEntry(history) {
  let latest = null;
  for (const event of Array.isArray(history) ? history : []) {
    const date = parseTimestamp(event?.updatedAt);
    if (date && (!latest || date > latest.date)) latest = { date, event };
  }
  return latest;
}

function latestHistoryDate(history) {
  return latestHistoryEntry(history)?.date || null;
}

function historyHas(history, needles) {
  return (Array.isArray(history) ? history : []).some(event => {
    const message = String(event?.transactionStatusMessage || '').toLowerCase();
    return needles.some(needle => message.includes(needle));
  });
}

export function applyRules(postexStatus, history, city) {
  const hist = Array.isArray(history) ? history : [];
  const blocked = historyHas(hist, DELAY_BLOCK_MESSAGES);
  if (!blocked) {
    const threshold = isSindhCity(city) ? 3 : 5;
    for (const event of hist) {
      const message = String(event?.transactionStatusMessage || '');
      const lower = message.toLowerCase();
      if (!DELAY_MESSAGES.some(needle => lower.includes(needle))) continue;
      const date = parseTimestamp(event.updatedAt);
      const days = calendarDays(date);
      if (days != null && days >= threshold) {
        const region = isSindhCity(city) ? 'Sindh' : 'Other';
        return ['DELAYED', truncateMessage(`DELAYED: ${message} (${days}d, ${region} ${threshold}d)`), 'DELAYED'];
      }
    }
    const latest = latestHistoryDate(hist);
    const stale = latest ? (Date.now() - latest.getTime()) / DAY_MS : null;
    if (stale != null && stale >= 2) {
      return ['DELAYED', truncateMessage(`DELAYED: '${postexStatus || 'Unknown'}' ${Math.round(stale)}d stale`), 'STALE'];
    }
  }
  if (historyHas(hist, RETURN_MESSAGES)) {
    const event = hist.find(item => RETURN_MESSAGES.some(needle => String(item?.transactionStatusMessage || '').toLowerCase().includes(needle)));
    return ['FAILURE', truncateMessage(`FAILED: ${event?.transactionStatusMessage || 'Return process initiated'}`), 'HISTORY'];
  }
  if (postexStatus === 'Delivered') return ['DELIVERED', 'PostEx: Delivered', 'STATUS'];
  if (postexStatus === 'Attempted') return ['ATTEMPTED_DELIVERY', 'PostEx: Attempted', 'ACTION'];
  if (postexStatus === 'Out For Delivery') {
    let ofdDate = null;
    for (const event of hist) {
      if (!OFD_MESSAGES.some(needle => String(event?.transactionStatusMessage || '').toLowerCase().includes(needle))) continue;
      const date = parseTimestamp(event.updatedAt);
      if (date && (!ofdDate || date > ofdDate)) ofdDate = date;
    }
    const age = ofdDate ? (Date.now() - ofdDate.getTime()) / DAY_MS : null;
    if (age != null && age >= 3) return ['ATTEMPTED_DELIVERY', truncateMessage(`OFD ${Math.round(age)}d -> attempted`), 'ACTION'];
    return ['OUT_FOR_DELIVERY', 'PostEx: OFD', 'ACTION'];
  }
  let status = POSTEX_STATUS_MAP[postexStatus];
  if (!status) {
    const lower = String(postexStatus || '').toLowerCase();
    if ((lower.includes('en-route to') || lower.includes('en route to')) && lower.includes('warehouse')) {
      return ['IN_TRANSIT', truncateMessage(`PostEx: ${postexStatus}`), 'MAPPED'];
    }
    status = 'IN_TRANSIT';
  }
  return [status, truncateMessage(`PostEx: ${postexStatus || 'Unknown'}`), 'MAPPED'];
}

export function buildReasoning(postexStatus, history, city) {
  const hist = Array.isArray(history) ? history : [];
  const sindh = isSindhCity(city);
  const threshold = sindh ? 3 : 5;
  const blockedEvent = hist.find(event => DELAY_BLOCK_MESSAGES.some(needle => String(event?.transactionStatusMessage || '').toLowerCase().includes(needle)));
  const blocked = Boolean(blockedEvent);
  const steps = [{
    title: 'City aur Limit check',
    detail: `City: ${city || 'N/A'} -> ${sindh ? 'Sindh' : 'Other'} region, Limit: ${threshold} din${sindh ? ' (Sindh special)' : ' (Non-Sindh / Other)'}`,
    outcome: 'info'
  }];
  steps.push({
    title: 'Delivered / Return block check',
    detail: blocked ? `History mein yeh message mila: "${blockedEvent.transactionStatusMessage}" — is liye DELAYED check rok diya gaya` : 'History mein Delivered / Return wala message nahi mila — DELAYED check aage badha',
    outcome: blocked ? 'skip' : 'pass'
  });
  let departed = null;
  if (!blocked) {
    departed = hist.find(event => {
      const lower = String(event?.transactionStatusMessage || '').toLowerCase();
      return DELAY_MESSAGES.some(needle => lower.includes(needle)) && parseTimestamp(event.updatedAt);
    }) || null;
  }
  if (blocked) steps.push({ title: 'Departed (PostEx ko diya) check', detail: 'Block ki wajah se check nahi hua', outcome: 'skip' });
  else if (departed) {
    const age = calendarDays(departed.updatedAt);
    steps.push({
      title: 'Departed (PostEx ko diya) check',
      detail: `"${departed.transactionStatusMessage}" — ${formatPK(departed.updatedAt)} | Age: ${age} din | Limit: ${threshold} din | ${age >= threshold ? 'DELAYED' : 'abhi DELAYED nahi'}`,
      outcome: age >= threshold ? 'pass' : 'fail'
    });
  } else steps.push({ title: 'Departed (PostEx ko diya) check', detail: "History mein 'Departed to PostEx' wala event nahi mila", outcome: 'fail' });
  const latestEntry = latestHistoryEntry(hist);
  const latest = latestEntry?.date || null;
  const staleDays = latest ? calendarDays(latest) : null;
  if (blocked) steps.push({ title: 'Stale (koi movement nahi) check', detail: 'Block ki wajah se check nahi hua', outcome: 'skip' });
  else if (latest) steps.push({
    title: 'Stale (koi movement nahi) check',
    detail: `Aakhri movement: ${formatPK(latest)} | ${staleDays} din pehle | Stale limit: 2 din | ${staleDays >= 2 ? 'DELAYED (STALE)' : 'stale nahi'}`,
    outcome: staleDays >= 2 ? 'pass' : 'fail'
  });
  else steps.push({ title: 'Stale (koi movement nahi) check', detail: 'History khali hai', outcome: 'fail' });
  const result = applyRules(postexStatus, hist, city);
  steps.push({
    title: 'Final faisla (Shopify status)',
    detail: `PostEx status: "${postexStatus || 'N/A'}" -> Shopify: ${result[0]} | Rule: ${result[2]} | Message: ${result[1]}`,
    outcome: result[0] === 'DELAYED' ? 'pass' : 'info'
  });
  return {
    city: city || '', sindh, region: sindh ? 'Sindh' : 'Other', threshold,
    today: pkDate(), departed: departed ? {
      msg: departed.transactionStatusMessage || '', time: departed.updatedAt || '',
      pkTime: formatPK(departed.updatedAt), date: pkDate(parseTimestamp(departed.updatedAt)), ageDays: calendarDays(departed.updatedAt)
    } : null,
    latest: latestEntry ? { msg: latestEntry.event?.transactionStatusMessage || '', pkTime: formatPK(latest), date: pkDate(latest), daysAgo: staleDays } : null,
    staleDays, blocked, blockMsg: blockedEvent?.transactionStatusMessage || '', steps
  };
}

export function normalizeConnection(input) {
  if (!input || typeof input !== 'object') return null;
  const storeUrl = normalizeShopifyStore(input.storeUrl);
  const accessToken = String(input.accessToken || '').trim();
  if (accessToken.length < 10 || accessToken.length > 500) throw new Error('Enter a valid Shopify Admin API access token.');
  return {
    storeUrl,
    accessToken,
    postexToken: String(input.postexToken || '').trim(),
    rocketClientId: String(input.rocketClientId || '').trim(),
    rocketToken: String(input.rocketToken || '').trim(),
    apiVersion: /^\d{4}-\d{2}$/.test(String(input.apiVersion || '')) ? String(input.apiVersion) : '2026-10'
  };
}

export function requireConnection(context) {
  const connection = normalizeConnection(context.connection);
  if (!connection) throw new Error('Shopify is not connected. Open Settings and save your encrypted connection first.');
  return connection;
}

export function requirePostex(connection) {
  if (!connection.postexToken) throw new Error('PostEx token is missing. Add it in Settings and save the encrypted connection again.');
  return connection.postexToken;
}

function apiBase(connection) {
  return shopifyAdminUrl(connection.storeUrl, '', connection.apiVersion).replace(/\/+$/, '');
}

async function responseJson(response) {
  const text = await response.text();
  if (!text) return {};
  try { return JSON.parse(text); } catch { return { raw: text.slice(0, 300) }; }
}

export async function shopifyRequest(connection, path, options = {}) {
  const base = apiBase(connection);
  let url;
  if (/^https:\/\//i.test(path)) {
    url = new URL(path);
    if (url.origin !== new URL(base).origin) throw new Error('Shopify returned an unexpected API URL.');
  } else url = `${base}/${String(path).replace(/^\/+/, '')}`;
  const method = options.method || 'GET';
  let response;
  try {
    response = await fetch(url, {
      method,
      headers: {
        'X-Shopify-Access-Token': connection.accessToken,
        Accept: 'application/json',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {})
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      cache: 'no-store',
      signal: AbortSignal.timeout(options.timeout || 20000)
    });
  } catch {
    throw new Error('Could not reach Shopify. Check your connection and try again.');
  }
  const data = await responseJson(response);
  if (!response.ok) {
    const error = new Error(`Shopify request failed (HTTP ${response.status}). Check the connection and permissions.`);
    error.status = response.status;
    throw error;
  }
  return { data, response };
}

export async function shopifyGraphQL(connection, query, variables = {}) {
  const { data } = await shopifyRequest(connection, '/graphql.json', {
    method: 'POST', body: { query, variables }
  });
  if (Array.isArray(data.errors) && data.errors.length) {
    throw new Error(`Shopify GraphQL: ${data.errors.map(error => error.message).join('; ')}`);
  }
  return data.data || {};
}

export async function postexRequest(connection, path, options = {}) {
  const token = requirePostex(connection);
  let response;
  try {
    response = await fetch(`${POSTEX_BASE_URL}/${String(path).replace(/^\/+/, '')}`, {
      method: options.method || 'GET',
      headers: { token, Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
      body: options.body ? JSON.stringify(options.body) : undefined,
      cache: 'no-store', signal: AbortSignal.timeout(20000)
    });
  } catch {
    throw new Error('Could not reach PostEx. Try again shortly.');
  }
  const data = await responseJson(response);
  if (!response.ok) {
    const error = new Error(`PostEx request failed (HTTP ${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return data;
}

export async function fetchOrders(connection, { minDate, maxDate, fields, fulfillmentStatus = 'fulfilled', limit = 250, maxPages = 60, logs } = {}) {
  const params = new URLSearchParams({
    limit: String(limit), status: 'any', created_at_min: minDate || new Date(Date.now() - 200 * DAY_MS).toISOString()
  });
  if (maxDate) params.set('created_at_max', maxDate);
  if (fulfillmentStatus) params.set('fulfillment_status', fulfillmentStatus);
  if (fields) params.set('fields', fields);
  let path = `/orders.json?${params.toString()}`;
  const orders = [];
  for (let page = 0; page < maxPages && path; page += 1) {
    let result;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        result = await shopifyRequest(connection, path);
        break;
      } catch (error) {
        if (error.status !== 429 || attempt === 3) throw error;
        await sleep(12000);
      }
    }
    const batch = Array.isArray(result.data.orders) ? result.data.orders : [];
    orders.push(...batch);
    if (logs) logs.push(`  Page: +${batch.length} (total ${orders.length})`);
    const link = result.response.headers.get('link') || '';
    const next = link.split(',').find(part => part.includes('rel="next"'))?.match(/<([^>]+)>/)?.[1];
    path = next || null;
    if (path) await sleep(200);
  }
  return orders;
}

export function extractPostex(order) {
  const notes = Array.isArray(order?.note_attributes) ? order.note_attributes : [];
  let courier = null;
  let tracking = null;
  for (const note of notes) {
    if (note.name === 'hxs_courier_name') courier = note.value;
    if (note.name === 'hxs_courier_tracking') tracking = note.value;
  }
  if (courier && String(courier).includes('PostEx') && tracking) return [String(tracking), String(courier)];
  const fulfillment = (order?.fulfillments || [])[0];
  const trackingNumber = fulfillment?.tracking_number || fulfillment?.tracking_numbers?.[0];
  if (trackingNumber && String(fulfillment?.tracking_company || '').includes('PostEx')) return [String(trackingNumber), String(fulfillment.tracking_company)];
  return null;
}

export function shipmentStatus(order) {
  const fulfillment = (order?.fulfillments || [])[0];
  return fulfillment?.shipment_status ? (SHIPMENT_STATUS_MAP[fulfillment.shipment_status] || 'UNKNOWN') : 'UNKNOWN';
}

export function fulfillmentId(order) {
  const all = Array.isArray(order?.fulfillments) ? order.fulfillments.filter(Boolean) : [];
  const active = all.filter(item => !/^cancell?ed$/i.test(String(item.status || '')));
  // Match the legacy fallback: use the last active fulfillment, or the first
  // original fulfillment when every fulfillment is cancelled.
  const id = active.length ? active.at(-1)?.id : all[0]?.id;
  return id == null ? null : String(id);
}

export async function bulkTrack(connection, trackingNumbers) {
  const output = {};
  const unique = [...new Set((trackingNumbers || []).filter(Boolean).map(String))];
  requirePostex(connection);
  for (let index = 0; index < unique.length; index += 50) {
    const batch = unique.slice(index, index + 50);
    const body = await postexRequest(connection, `/track-bulk-order?TrackingNumbers=${encodeURIComponent(batch.join(','))}`);
    for (const item of Array.isArray(body.dist) ? body.dist : []) {
      if (item.trackingResponse) output[String(item.trackingNumber || '')] = item.trackingResponse;
    }
    if (index + 50 < unique.length) await sleep(500);
  }
  return output;
}

export async function createFulfillmentEvent(connection, id, status, message) {
  if (!VALID_FULFILLMENT_STATUSES.has(status)) return { ok: false, error: 'Unsupported fulfillment status.' };
  const mutation = 'mutation ApplyFulfillmentEvent($event: FulfillmentEventInput!) { fulfillmentEventCreate(fulfillmentEvent: $event) { fulfillmentEvent { id status } userErrors { field message } } }';
  try {
    const data = await shopifyGraphQL(connection, mutation, {
      event: {
        fulfillmentId: `gid://shopify/Fulfillment/${id}`,
        status,
        happenedAt: new Date().toISOString(),
        message: truncateMessage(message)
      }
    });
    const result = data.fulfillmentEventCreate;
    if (result?.userErrors?.length) return { ok: false, error: result.userErrors[0].message || 'Shopify rejected the event.' };
    if (!result?.fulfillmentEvent?.id || result.fulfillmentEvent.status !== status) return { ok: false, error: 'Shopify did not confirm the requested event status. Check the shipment before retrying.', uncertain: true };
    return { ok: true, eventId: result.fulfillmentEvent.id, status: result.fulfillmentEvent.status };
  } catch (error) {
    return { ok: false, error: error.message || 'Shopify update failed.', uncertain: true };
  }
}

export async function trackSingle(connection, trackingNumber) {
  const clean = String(trackingNumber || '').trim();
  if (!clean) throw new Error('Enter a tracking number.');
  const body = await postexRequest(connection, `/track-order/${encodeURIComponent(clean)}`);
  const data = body.dist;
  if (!data) return { error: 'No tracking data found.' };
  const history = Array.isArray(data.transactionStatusHistory) ? data.transactionStatusHistory : [];
  const city = data.city || data.cityName || '';
  const rule = applyRules(data.transactionStatus || '', history, city);
  const reasoning = buildReasoning(data.transactionStatus || '', history, city);
  const timeline = history.slice().reverse().map(event => {
    const message = event.transactionStatusMessage || '';
    const lower = message.toLowerCase();
    const date = parseTimestamp(event.updatedAt);
    const departed = DELAY_MESSAGES.some(needle => lower.includes(needle));
    const blocked = DELAY_BLOCK_MESSAGES.some(needle => lower.includes(needle));
    const ofd = OFD_MESSAGES.some(needle => lower.includes(needle));
    let note = '';
    if (departed && reasoning.departed?.msg === message) note = `Yeh wohi event hai jis se Age gini jati hai. Age ${reasoning.departed.ageDays} din, Limit ${reasoning.threshold} din.`;
    else if (blocked) note = 'Yeh message DELAYED check ko rokta hai (Delivered / Return).';
    else if (ofd) note = 'Out For Delivery wala event.';
    return {
      msg: message, time: event.updatedAt || '', pkTime: date ? formatPK(date) : (event.updatedAt || ''),
      date: date ? pkDate(date) : '', ageDays: date ? calendarDays(date) : null,
      isDeparted: departed, isBlockedMsg: blocked, isOFD: ofd, note
    };
  });
  return {
    tracking: clean, status: data.transactionStatus, name: data.customerName,
    phone: data.customerPhone, address: data.deliveryAddress, cod: data.invoicePayment,
    city, sindh: reasoning.sindh, shopify_status: rule[0], rule: rule[2], message: rule[1],
    reasoning, history: timeline, historyCount: timeline.length
  };
}

function excludedComplaintStatus(status) {
  const normalized = String(status || '').trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  return /(^|\s)(cancelled|canceled)(\s|$)/.test(normalized) || /\bun[\s-]?assigned\b/.test(normalized) || normalized === 'booking cancelled by merchant' || normalized === 'booking cancelled by customer';
}

export async function dashboardLive(connection, store) {
  const shopify = requireConnection({ connection });
  requirePostex(shopify);
  const settings = normalizeSettings(store.get('complaints_settings.json', { city_limits: {}, default_limit: 5 }));
  const complaintDb = normalizeComplaintDb(store.get('complaints_db.json', {}));
  const db = complaintDb.db;
  if (complaintDb.migrated) store.set('complaints_db.json', db);
  const orders = await fetchOrders(shopify, {
    fields: 'id,name,fulfillments', minDate: new Date(Date.now() - 200 * DAY_MS).toISOString(), maxPages: 120
  });
  const tracking = new Set();
  for (const order of orders) {
    for (const fulfillment of order.fulfillments || []) {
      if (fulfillment.shipment_status === 'delayed' && fulfillment.tracking_number) tracking.add(String(fulfillment.tracking_number).trim());
    }
  }
  if (!tracking.size) return [];
  const tracked = await bulkTrack(shopify, [...tracking]);
  const rows = [];
  const limits = settings.city_limits;
  const defaultLimit = settings.default_limit;
  for (const [trackingNumber, trackingData] of Object.entries(tracked)) {
    const history = Array.isArray(trackingData.transactionStatusHistory) ? trackingData.transactionStatusHistory : [];
    const rawStatus = trackingData.transactionStatus || '?';
    const status = history.length ? (history.at(-1).transactionStatusMessage || rawStatus) : rawStatus;
    if (excludedComplaintStatus(status) || excludedComplaintStatus(rawStatus)) continue;
    const departed = history.find(event => String(event.transactionStatusMessage || '').toLowerCase().includes(COMPLAINT_DEPARTED_MESSAGE));
    const departedDate = departed ? parseTimestamp(departed.updatedAt) : null;
    const age = departedDate ? calendarDays(departedDate) : -1;
    const city = String(trackingData.cityName || trackingData.city || 'N/A').trim();
    const cityKey = city.replace(/\s+/g, ' ').toLowerCase();
    const limit = limits[cityKey] ?? defaultLimit;
    if (age !== -1 && age < limit) continue;
    // Complaint age uses Pakistan calendar days, not elapsed hours.
    const complaintGroup = complaintAgeGroup(db[trackingNumber]?.complaint_date);
    rows.push({
      Tracking: trackingNumber, City: city, Status: status,
      Age: age === -1 ? 'NOT DEPARTED' : `${age} Days`, AgeVal: age,
      Group: complaintGroup, Address: trackingData.deliveryAddress || 'N/A'
    });
  }
  return rows;
}

export async function runDeliverySync(connectionInput, daysInput, logs = []) {
  const connection = requireConnection({ connection: connectionInput });
  requirePostex(connection);
  const days = Math.min(365, Math.max(1, parseInt(daysInput, 10) || 90));
  const started = Date.now();
  const result = { updated: 0, skipped: 0, errors: 0, breakdown: {}, elapsed: 0, active: 0, csv_row_count: 0, csv_rows: [], logs };
  const log = message => logs.push(`[${new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Karachi' })}] ${message}`);
  try {
    log(`Sync: ${days} days`);
    const now = new Date();
    const orders = await fetchOrders(connection, {
      minDate: new Date(now.getTime() - days * DAY_MS).toISOString(), maxDate: now.toISOString(),
      fulfillmentStatus: 'fulfilled', logs
    });
    log(`Fetched: ${orders.length} orders`);
    const active = orders.filter(order => extractPostex(order) && shipmentStatus(order) !== 'DELIVERED' && fulfillmentId(order));
    result.active = active.length;
    log(`Active PostEx: ${active.length}`);
    if (!active.length) { result.elapsed = Math.round((Date.now() - started) / 1000); result.msg = 'No active orders'; return result; }
    const tracked = await bulkTrack(connection, active.map(order => extractPostex(order)[0]));
    log(`PostEx data: ${Object.keys(tracked).length}`);
    for (const order of active) {
      const info = extractPostex(order);
      const trackingNumber = info[0];
      const trackingData = tracked[trackingNumber];
      if (!trackingData) {
        result.skipped += 1;
        result.csv_rows.push({ order: order.name || '?', tracking: trackingNumber, postex_status: 'N/A', shopify_status: 'N/A', message: 'No data', rule: 'SKIP' });
        continue;
      }
      const status = trackingData.transactionStatus || '';
      const history = Array.isArray(trackingData.transactionStatusHistory) ? trackingData.transactionStatusHistory : [];
      const city = trackingData.city || trackingData.cityName || '';
      const departed = history.some(event => DELAY_MESSAGES.some(needle => String(event.transactionStatusMessage || '').toLowerCase().includes(needle)));
      const id = fulfillmentId(order);
      if (!departed) {
        if (shipmentStatus(order) === 'LABEL_PURCHASED') { result.skipped += 1; continue; }
        const updated = await createFulfillmentEvent(connection, id, 'LABEL_PURCHASED', `NOT_DEPARTED: ${status}`);
        if (updated.ok) { result.updated += 1; result.breakdown.FIX_LABEL = (result.breakdown.FIX_LABEL || 0) + 1; }
        else result.errors += 1;
        continue;
      }
      const rule = applyRules(status, history, city);
      const [nextStatus, message, ruleName] = rule;
      if (nextStatus === shipmentStatus(order)) {
        result.skipped += 1;
        result.csv_rows.push({ order: order.name || '?', tracking: trackingNumber, postex_status: status, shopify_status: nextStatus, message, rule: `${ruleName}(skip)` });
        continue;
      }
      const updated = await createFulfillmentEvent(connection, id, nextStatus, message);
      if (!updated.ok) { result.errors += 1; continue; }
      result.updated += 1;
      let bucket = 'MAPPED';
      if (nextStatus === 'FAILURE') bucket = 'FAILED';
      else if (nextStatus === 'ATTEMPTED_DELIVERY') bucket = 'ATTEMPTED';
      else if (ruleName === 'DELAYED') bucket = 'DELAYED';
      else if (ruleName === 'STALE') bucket = 'STALE';
      else if (nextStatus === 'DELIVERED') bucket = 'DELIVERED';
      result.breakdown[bucket] = (result.breakdown[bucket] || 0) + 1;
      result.csv_rows.push({ order: order.name || '?', tracking: trackingNumber, postex_status: status, shopify_status: nextStatus, message, rule: ruleName });
      await sleep(80);
    }
    result.csv_row_count = result.csv_rows.length;
    result.elapsed = Math.round((Date.now() - started) / 1000);
    log(`DONE: ${result.elapsed}s | Upd:${result.updated} Skip:${result.skipped} Err:${result.errors}`);
  } catch (error) {
    log(`FATAL: ${error.message}`);
    result.error = error.message;
  }
  return result;
}

export async function syncDelayToShopify(connectionInput, items) {
  const connection = requireConnection({ connection: connectionInput });
  if (!Array.isArray(items) || !items.length) return { error: 'No orders to sync' };
  const results = [];
  let success = 0;
  for (const item of items) {
    const cleanName = String(item?.id || '').replace(/#/g, '').trim();
    const days = Math.max(0, parseInt(item?.days, 10) || 0);
    if (!cleanName) { results.push({ id: item?.id, ok: false, error: 'missing order id' }); continue; }
    try {
      const { data } = await shopifyRequest(connection, `/orders.json?name=${encodeURIComponent(cleanName)}&status=any&limit=10`);
      const orders = Array.isArray(data.orders) ? data.orders : [];
      const order = orders.find(candidate => String(candidate.name || '').replace(/#/g, '') === cleanName) || orders[0];
      if (!order) { results.push({ id: item.id, ok: false, error: 'not found' }); continue; }
      const id = fulfillmentId(order);
      if (!id) { results.push({ id: item.id, ok: false, error: 'no active fulfillment' }); continue; }
      const updated = await createFulfillmentEvent(connection, id, 'DELAYED', `Report Analysis: Delayed for ${days} days.`);
      if (updated.ok) { success += 1; results.push({ id: item.id, ok: true }); }
      else results.push({ id: item.id, ok: false, error: updated.error || 'fulfillmentEventCreate failed' });
      await sleep(200);
    } catch (error) { results.push({ id: item.id, ok: false, error: error.message }); }
  }
  return { success, total: items.length, results };
}

export async function checkShopifyToken(connectionInput) {
  try {
    const connection = requireConnection({ connection: connectionInput });
    await shopifyRequest(connection, '/shop.json');
    return { success: true, preview: 'Token verified' };
  } catch (error) {
    return { success: false, error: error.message };
  }
}
