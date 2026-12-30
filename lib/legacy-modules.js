import { createHash, randomUUID } from 'node:crypto';
import { LEGACY_FILES } from './legacy-drive.js';
import {
  DAY_MS, POSTEX_BASE_URL, ROCKET_TRACK_URL, ROCKET_CHARGE_URL,
  applyRules, bulkTrack, calendarDays, checkShopifyToken, complaintAgeGroup,
  createFulfillmentEvent, dashboardLive, extractPostex, fetchOrders, fulfillmentId,
  isSindhCity, normalizeComplaintDb, normalizeConnection, normalizeSettings,
  parseTimestamp, pkDate, postexRequest, requireConnection,
  runDeliverySync, shopifyGraphQL, shopifyRequest, shipmentStatus,
  sleep, syncDelayToShopify, trackSingle
} from './legacy-core.js';

const F = LEGACY_FILES;
const TARGET_STATUSES = new Set(['FAILURE', 'DELIVERED', 'OUT_FOR_DELIVERY', 'IN_TRANSIT', 'ATTEMPTED_DELIVERY', 'DELAYED']);

function requireStore(store) {
  if (!store) throw new Error('Google Drive is required for this operation.');
  return store;
}

function emailList(value) {
  return String(value || '').split(/[;,\s]+/).map(item => item.trim()).filter(item => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(item));
}

function customerName(order) {
  const customer = order?.customer || {};
  return customer.display_name || customer.displayName || [customer.first_name || customer.firstName, customer.last_name || customer.lastName].filter(Boolean).join(' ') || '—';
}

function trackingOf(order) {
  const postex = extractPostex(order);
  if (postex?.[0]) return String(postex[0]);
  const fulfillment = (order?.fulfillments || []).find(item => item?.tracking_number || item?.trackingInfo?.[0]?.number);
  return String(fulfillment?.tracking_number || fulfillment?.trackingInfo?.[0]?.number || '');
}

async function sendEmail(recipients, subject, text) {
  const to = emailList(recipients);
  if (!to.length) return { ok: false, error: 'Enter at least one valid email address.' };
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.ALERT_FROM_EMAIL;
  if (!apiKey || !from) return { ok: false, error: 'Email delivery is not configured. Add RESEND_API_KEY and ALERT_FROM_EMAIL in Vercel, then try again.' };
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to, subject, text }),
      cache: 'no-store', signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) return { ok: false, error: `Email provider rejected the message (HTTP ${response.status}).` };
    return { ok: true, count: to.length };
  } catch {
    return { ok: false, error: 'Could not reach the email provider. Try again later.' };
  }
}

// ---- Complaint tracker, settings, cache and logo -------------------------

export async function getDashboardData(context) {
  const store = requireStore(context.store);
  const cache = store.get(F.cache, { cachedAt: '', rows: null });
  if (cache && cache.cachedAt && Array.isArray(cache.rows)) return cache.rows;
  const rows = await dashboardLive(context.connection, store);
  const cachedAt = new Date().toISOString();
  store.set(F.cache, { cachedAt, rows });
  return rows;
}

export async function autoRefreshRunNow(context) {
  try {
    const store = requireStore(context.store);
    const rows = await dashboardLive(context.connection, store);
    const cachedAt = new Date().toISOString();
    store.set(F.cache, { cachedAt, rows });
    return { ok: true, rows, cachedAt, count: rows.length };
  } catch (error) {
    return { ok: false, error: error.message || 'Refresh failed' };
  }
}

export async function getDashboardMeta(context) {
  const store = requireStore(context.store);
  const cache = store.get(F.cache, { cachedAt: '', rows: null });
  const cachedAt = cache?.cachedAt || '';
  const time = cachedAt ? new Date(cachedAt).getTime() : NaN;
  const ageMin = Number.isFinite(time) ? Math.max(0, Math.round((Date.now() - time) / 60000)) : null;
  return {
    cachedAt, ageMin, stale: ageMin == null || ageMin > 65,
    // Vercel cannot run a user's private Google/Shopify credentials in a
    // central cron. The browser refreshes while this dashboard is open.
    autoRefreshInstalled: false, autoRefreshMode: 'browser', intervalMin: 30
  };
}

export async function autoRefreshStatus(context) {
  const meta = await getDashboardMeta(context);
  return {
    complaint_trigger: 'browser refresh while dashboard is open',
    sync_trigger: 'manual Run Sync',
    cache_cached_at: meta.cachedAt || '(never)',
    cache_age_min: meta.ageMin,
    autoRefreshMode: 'browser'
  };
}

export async function manageComplaint(context, action, tracking, dateString) {
  const store = requireStore(context.store);
  if (!['add', 'delete', 'reset'].includes(action)) throw new Error('Unsupported complaint action.');
  const trackingNumbers = (Array.isArray(tracking) ? tracking : [tracking]).map(item => String(item || '').trim()).filter(Boolean);
  if (!trackingNumbers.length) throw new Error('Missing tracking number.');
  const complaintDb = normalizeComplaintDb(store.get(F.complaints, {}));
  const db = complaintDb.db;
  if (complaintDb.migrated) store.set(F.complaints, db);
  const today = pkDate();
  for (const trackingNumber of trackingNumbers) {
    if (action === 'add') {
      if (db[trackingNumber]?.complaint_date && !dateString) continue;
      db[trackingNumber] = { complaint_date: String(dateString || today).slice(0, 10) };
    } else if (action === 'delete') delete db[trackingNumber];
    else if (action === 'reset' && db[trackingNumber]) db[trackingNumber] = { complaint_date: today };
  }
  store.set(F.complaints, db);
  const cache = store.get(F.cache, { cachedAt: '', rows: null });
  if (Array.isArray(cache.rows)) {
    for (const row of cache.rows) {
      if (!trackingNumbers.includes(String(row.Tracking))) continue;
      if (action === 'delete') row.Group = 'NEW';
      else if (action === 'reset') row.Group = '0 Days';
      else row.Group = complaintAgeGroup(dateString || today, today);
    }
    store.set(F.cache, cache);
  }
  return 'Success';
}

export async function getSettings(context) {
  const store = requireStore(context.store);
  return normalizeSettings(store.get(F.settings, { city_limits: {}, default_limit: 5 }));
}

export async function saveSettings(context, cityLimits, defaultLimit) {
  const store = requireStore(context.store);
  const clean = {};
  if (cityLimits && typeof cityLimits === 'object' && !Array.isArray(cityLimits)) {
    for (const [city, value] of Object.entries(cityLimits)) {
      const name = String(city || '').trim();
      if (name) clean[name] = Math.max(0, parseInt(value, 10) || 0);
    }
  }
  const parsedLimit = parseInt(defaultLimit, 10);
  const limit = Number.isFinite(parsedLimit) && parsedLimit >= 0 ? parsedLimit : 5;
  store.set(F.settings, { city_limits: clean, default_limit: limit });
  store.set(F.cache, { cachedAt: '', rows: null });
  return 'Success';
}

export async function getDashboardLogo(context) {
  const store = requireStore(context.store);
  const logo = store.get(F.logo, {});
  return logo?.dataUrl ? logo : null;
}

export async function setDashboardLogo(context, dataUrl, fit, zoom) {
  const store = requireStore(context.store);
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/') || dataUrl.length > 3000000) throw new Error('Invalid or too large logo data.');
  store.set(F.logo, { dataUrl, fit: fit || 'cover', zoom: Math.max(0.1, Number(zoom) || 1), updatedAt: new Date().toISOString() });
  return { success: true };
}

export async function removeDashboardLogo(context) {
  const store = requireStore(context.store);
  store.set(F.logo, {});
  return { success: true };
}

// ---- Shopify failed orders and return SLA -------------------------------

const FAILED_ORDERS_QUERY = `query FailedOrders($search: String!, $after: String) {
  orders(first: 100, query: $search, after: $after, sortKey: CREATED_AT, reverse: true) {
    nodes {
      id legacyResourceId name
      totalPriceSet { shopMoney { amount currencyCode } }
      customer { displayName firstName lastName }
      returnStatus returns(first: 10) { nodes { status } }
      noteAttributes: customAttributes { name: key value }
      fulfillments { id status trackingInfo { number company } }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

function normalizeFailedOrder(node) {
  const returns = node.returns?.nodes || [];
  const fulfillments = (node.fulfillments || []).map(fulfillment => ({
    id: String(fulfillment.id || '').split('/').pop(),
    status: String(fulfillment.status || '').toLowerCase(),
    tracking_number: (fulfillment.trackingInfo || []).map(item => item.number).filter(Boolean)[0] || '',
    tracking_company: (fulfillment.trackingInfo || []).map(item => item.company).filter(Boolean)[0] || '',
    shipment_status: fulfillment.status || ''
  }));
  return {
    id: node.legacyResourceId || String(node.id || '').split('/').pop(),
    name: node.name,
    total_price: node.totalPriceSet?.shopMoney?.amount,
    currency: node.totalPriceSet?.shopMoney?.currencyCode,
    return_status: node.returnStatus,
    return_closed: returns.length > 0 && returns.every(item => String(item.status).toUpperCase() === 'CLOSED'),
    customer: node.customer ? { first_name: node.customer.firstName, last_name: node.customer.lastName, display_name: node.customer.displayName } : null,
    note_attributes: node.noteAttributes || [],
    fulfillments
  };
}

export async function fetchFailedOrders(connectionInput) {
  const connection = requireConnection({ connection: connectionInput });
  const search = '-return_status:"returned,in_progress,return_requested" delivery_status:"failure"';
  const orders = [];
  let after = null;
  for (let page = 0; page < 30; page += 1) {
    const data = await shopifyGraphQL(connection, FAILED_ORDERS_QUERY, { search, after });
    const connectionData = data.orders;
    if (!connectionData) throw new Error('Shopify returned no failed-order data.');
    orders.push(...(connectionData.nodes || []).map(normalizeFailedOrder));
    if (!connectionData.pageInfo?.hasNextPage) break;
    after = connectionData.pageInfo.endCursor;
  }
  return orders;
}

function returnEvent(history, closed = false) {
  const needles = closed
    ? ['returned at merchant warehouse']
    : ['en route to merchant warehouse', 'return to merchant warehouse'];
  return (Array.isArray(history) ? history : []).find(event => needles.some(needle => String(event?.transactionStatusMessage || '').toLowerCase().includes(needle)));
}

export async function failedDeliveryDashboardData(context, options) {
  const store = requireStore(context.store);
  const connection = requireConnection({ connection: context.connection });
  const orders = await fetchFailedOrders(connection);
  const active = orders.map(order => ({ order, info: extractPostex(order) })).filter(item => item.info);
  let tracked = {};
  try { tracked = await bulkTrack(connection, active.map(item => item.info[0])); } catch (error) {
    // The legacy failed-deliveries view still showed Shopify rows when the
    // optional PostEx timeline was unavailable. Only opt out explicitly.
    if (context.allowPartialTracking === false) throw error;
  }
  const stateFile = store.get(F.failed, { state: {}, hidden: [], emails: '', schedule: '00:00' });
  const state = stateFile.state || {};
  const hidden = new Set(stateFile.hidden || []);
  const sendAlerts = options === true || options?.sendAlerts === true;
  const now = Date.now();
  const output = [];
  const emailErrors = [];
  for (const { order, info } of active) {
    const trackingNumber = String(info[0]);
    if (hidden.has(trackingNumber)) continue;
    let trackingData = tracked[trackingNumber] || {};
    let history = Array.isArray(trackingData.transactionStatusHistory) ? trackingData.transactionStatusHistory : [];
    const haystack = `${trackingData.transactionStatus || ''} ${history.map(event => event.transactionStatusMessage || '').join(' ')}`.toLowerCase();
    if ((!returnEvent(history) || !returnEvent(history, true)) && /return|warehouse/.test(haystack)) {
      try {
        const single = await trackSingle(connection, trackingNumber);
        if (single && !single.error) {
          trackingData = { transactionStatus: single.status, transactionStatusHistory: (single.history || []).slice().reverse().map(event => ({ transactionStatusMessage: event.msg, updatedAt: event.time })) };
          history = trackingData.transactionStatusHistory;
        }
      } catch {
        // Keep the Shopify row when a detailed PostEx timeline is unavailable.
      }
    }
    const status = String(trackingData.transactionStatus || 'Shopify Failed delivery');
    const key = `${order.id}_${trackingNumber}`;
    const closedEvent = returnEvent(history, true);
    let startEvent = returnEvent(history);
    if (!startEvent && closedEvent) startEvent = closedEvent;
    if (startEvent && !state[key]) {
      const when = startEvent.updatedAt || startEvent.transactionStatusDate || startEvent.transactionDate || startEvent.date;
      const parsed = parseTimestamp(when);
      state[key] = {
        startedAt: parsed ? parsed.getTime() : now, alerted: false,
        order: order.name, tracking: trackingNumber, customer: customerName(order),
        amount: order.total_price, currency: order.currency, status
      };
    }
    const timer = state[key];
    if (timer) {
      timer.status = status;
      timer.closed = Boolean(order.return_closed || closedEvent);
      if (sendAlerts && !timer.closed && now - timer.startedAt >= DAY_MS) {
        const today = pkDate();
        if (timer.lastAlertDate !== today) {
          const sent = await sendEmail(stateFile.emails, `PostEx return overdue — ${order.name || trackingNumber}`, `PostEx return SLA exceeded 24 hours.\nOrder: ${order.name || ''}\nTracking: ${trackingNumber}\nCustomer: ${customerName(order)}\nCurrent courier status: ${status}\nTimer started: ${new Date(timer.startedAt).toISOString()}`);
          if (sent.ok) { timer.lastAlertDate = today; timer.alerted = true; }
          else emailErrors.push(sent.error);
        }
      }
    }
    const ageHours = timer?.startedAt ? Math.max(0, Math.floor((now - timer.startedAt) / 3600000)) : null;
    output.push({
      order: order.name || '', tracking: trackingNumber,
      returnAge: ageHours == null ? null : `${Math.floor(ageHours / 24)}d ${ageHours % 24}h`,
      customer: customerName(order), amount: `${order.total_price || '0'} ${order.currency || ''}`,
      status, startedAt: timer?.startedAt || null, deadline: timer ? timer.startedAt + DAY_MS : null,
      closed: Boolean(timer?.closed), alerted: Boolean(timer?.alerted)
    });
  }
  store.set(F.failed, { ...stateFile, state });
  const result = { orders: output, updatedAt: new Date().toISOString(), count: output.length };
  if (emailErrors.length) result.warning = [...new Set(emailErrors)].join(' ');
  return result;
}

export async function failedDeliveryHideOrder(context, tracking) {
  const store = requireStore(context.store);
  const trackingNumber = String(tracking || '').trim();
  if (!trackingNumber) throw new Error('Missing tracking number.');
  const file = store.get(F.failed, { state: {}, hidden: [], emails: '', schedule: '00:00' });
  const hidden = Array.isArray(file.hidden) ? file.hidden : [];
  if (!hidden.includes(trackingNumber)) hidden.push(trackingNumber);
  store.set(F.failed, { ...file, hidden });
  return { ok: true };
}

export async function failedDeliverySetAlertEmails(context, emails) {
  const store = requireStore(context.store);
  const clean = emailList(emails);
  if (!clean.length) return { error: 'Enter at least one valid email address.' };
  const file = store.get(F.failed, { state: {}, hidden: [], emails: '', schedule: '00:00' });
  store.set(F.failed, { ...file, emails: clean.join(',') });
  return { ok: true, count: clean.length };
}

export async function failedDeliveryGetAlertEmails(context) {
  const store = requireStore(context.store);
  return store.get(F.failed, {}).emails || '';
}

export async function failedDeliverySetAlertSchedule(context, timeText) {
  const store = requireStore(context.store);
  const value = String(timeText || '').trim();
  if (!/^([01]?[0-9]|2[0-3]):[0-5][0-9]$/.test(value)) return { error: 'Choose a valid time.' };
  const [hour, minute] = value.split(':');
  const normalized = `${String(Number(hour)).padStart(2, '0')}:${minute}`;
  const file = store.get(F.failed, { state: {}, hidden: [], emails: '', schedule: '00:00' });
  store.set(F.failed, { ...file, schedule: normalized });
  return { ok: true, time: normalized, scheduleMode: 'browser' };
}

export async function failedDeliveryGetAlertSchedule(context) {
  const store = requireStore(context.store);
  return store.get(F.failed, {}).schedule || '00:00';
}

export async function failedDeliverySendTestEmail(context) {
  const store = requireStore(context.store);
  const file = store.get(F.failed, {});
  return sendEmail(file.emails, 'Test alert — Failed Deliveries dashboard', 'Yeh test email Failed Deliveries dashboard se bheji gayi hai. Alert recipient settings kaam kar rahi hain.');
}

export async function failedDeliveryTabCount(context) {
  const store = requireStore(context.store);
  const file = store.get(F.failed, {});
  const hidden = new Set(file.hidden || []);
  const orders = await fetchFailedOrders(context.connection);
  return { count: orders.filter(order => {
    const info = extractPostex(order);
    const tracking = info?.[0] ? String(info[0]) : '';
    return tracking && !hidden.has(tracking);
  }).length };
}

// ---- Failed Delivery Radar ----------------------------------------------

function radarDefaults() {
  return { state: {}, log: [], emails: '', enabled: false, lastCheck: null };
}

function radarOrderRow(order, state) {
  const tracking = trackingOf(order) || '—';
  const key = tracking === '—' ? String(order.id) : tracking;
  const saved = state[key] || {};
  return {
    order: order.name || '', tracking, customer: customerName(order),
    amount: `${order.total_price || '0'} ${order.currency || ''}`,
    firstSeen: saved.firstSeen || null, emailed: Boolean(saved.emailed), emailedAt: saved.emailedAt || null
  };
}

export async function failedAlertDashboardData(context) {
  const store = requireStore(context.store);
  const orders = await fetchFailedOrders(context.connection);
  const file = store.get(F.radar, radarDefaults());
  const state = file.state || {};
  const now = Date.now();
  let dirty = false;
  const rows = orders.map(order => {
    const tracking = trackingOf(order) || '—';
    const key = tracking === '—' ? String(order.id) : tracking;
    if (!state[key]) {
      state[key] = { firstSeen: now, emailed: false, emailedAt: null, order: order.name || '', tracking, customer: customerName(order), amount: `${order.total_price || '0'} ${order.currency || ''}` };
      dirty = true;
    }
    return radarOrderRow(order, state);
  });
  if (dirty) store.set(F.radar, { ...file, state });
  return {
    orders: rows, alerts: file.log || [], emails: file.emails || '', enabled: Boolean(file.enabled),
    lastCheck: file.lastCheck || null, updatedAt: new Date().toISOString(), count: rows.length
  };
}

async function radarCheck(context) {
  const store = requireStore(context.store);
  const file = store.get(F.radar, radarDefaults());
  const now = Date.now();
  const lastCheck = new Date(now).toISOString();
  if (!file.enabled) {
    store.set(F.radar, { ...file, lastCheck });
    return { ok: true, skipped: 'alerts disabled', emailed: 0 };
  }
  const recipients = emailList(file.emails);
  if (!recipients.length) {
    store.set(F.radar, { ...file, lastCheck });
    return { ok: true, skipped: 'no emails saved', emailed: 0 };
  }
  const orders = await fetchFailedOrders(context.connection);
  const state = file.state || {};
  const log = Array.isArray(file.log) ? file.log : [];
  const currentKeys = new Set();
  let emailed = 0;
  const errors = [];
  for (const order of orders) {
    const tracking = trackingOf(order) || '—';
    const key = tracking === '—' ? String(order.id) : tracking;
    currentKeys.add(key);
    if (!state[key]) state[key] = { firstSeen: now, emailed: false, emailedAt: null };
    const saved = state[key];
    saved.order = order.name || saved.order;
    saved.tracking = tracking;
    saved.customer = customerName(order);
    saved.amount = `${order.total_price || '0'} ${order.currency || ''}`;
    if (!saved.emailed) {
      const sent = await sendEmail(recipients.join(','), `Failed Delivery Alert — ${order.name || tracking}`, `Failed Delivery Alert\n\nOrder: ${order.name || ''}\nTracking: ${tracking}\nCustomer: ${customerName(order)}\nAmount: ${saved.amount}\nStatus: Shopify delivery_status = failure\nPehli dafa detect: ${new Date(saved.firstSeen).toISOString()}\n\nDashboard kholo aur order follow up karo.`);
      if (sent.ok) {
        saved.emailed = true; saved.emailedAt = now; emailed += 1;
        log.unshift({ time: new Date(now).toISOString(), tracking, order: saved.order, customer: saved.customer, amount: saved.amount, to: recipients.join(', ') });
      } else errors.push(sent.error);
    }
  }
  for (const key of Object.keys(state)) {
    if (!currentKeys.has(key) && now - (state[key].firstSeen || now) > 7 * DAY_MS) delete state[key];
  }
  store.set(F.radar, { ...file, state, log: log.slice(0, 100), lastCheck });
  return { ok: true, checked: orders.length, emailed, ...(errors.length ? { error: [...new Set(errors)].join(' ') } : {}) };
}

export async function failedAlertCheck(context) { return radarCheck(context); }
export async function failedAlertRunNow(context) { return radarCheck(context); }

export async function failedAlertSetEmails(context, emails) {
  const store = requireStore(context.store);
  const clean = emailList(emails);
  if (!clean.length) return { error: 'Enter at least one valid email address.' };
  const file = store.get(F.radar, radarDefaults());
  store.set(F.radar, { ...file, emails: clean.join(',') });
  return { ok: true, count: clean.length };
}

export async function failedAlertGetEmails(context) {
  const store = requireStore(context.store);
  return store.get(F.radar, {}).emails || '';
}

export async function failedAlertSetEnabled(context, enabled) {
  const store = requireStore(context.store);
  const file = store.get(F.radar, radarDefaults());
  store.set(F.radar, { ...file, enabled: Boolean(enabled), scheduleMode: 'browser' });
  return { ok: true, enabled: Boolean(enabled), scheduleMode: 'browser' };
}

export async function failedAlertSendTestEmail(context) {
  const store = requireStore(context.store);
  return sendEmail(store.get(F.radar, {}).emails, 'Test alert — Failed Delivery Radar dashboard', 'Yeh test email Failed Delivery Radar tab se bheji gayi hai.');
}

export async function failedAlertSendManual(context, key) {
  const store = requireStore(context.store);
  const trackingKey = String(key || '').trim();
  if (!trackingKey) return { error: 'Missing tracking number.' };
  const file = store.get(F.radar, radarDefaults());
  const recipients = emailList(file.emails);
  if (!recipients.length) return { error: 'Settings mein pehle kam az kam ek valid alert email save karein.' };
  const orders = await fetchFailedOrders(context.connection);
  const order = orders.find(item => trackingOf(item) === trackingKey || String(item.name) === trackingKey);
  if (!order) return { error: 'Yeh order abhi failed list mein nahi mila. Refresh karke dekho.' };
  const tracking = trackingOf(order) || '—';
  const stateKey = tracking === '—' ? String(order.id) : tracking;
  const state = file.state || {};
  if (!state[stateKey]) state[stateKey] = { firstSeen: Date.now(), emailed: false, emailedAt: null };
  const saved = state[stateKey];
  saved.order = order.name || saved.order; saved.tracking = tracking;
  saved.customer = customerName(order); saved.amount = `${order.total_price || '0'} ${order.currency || ''}`;
  const sent = await sendEmail(recipients.join(','), `Failed Delivery Alert — ${order.name || tracking}`, `Failed Delivery Alert\n\nOrder: ${order.name || ''}\nTracking: ${tracking}\nCustomer: ${customerName(order)}\nAmount: ${saved.amount}\nStatus: Shopify delivery_status = failure`);
  if (!sent.ok) return sent;
  const now = Date.now(); saved.emailed = true; saved.emailedAt = now;
  const log = Array.isArray(file.log) ? file.log : [];
  log.unshift({ time: new Date(now).toISOString(), tracking, order: saved.order, customer: saved.customer, amount: saved.amount, to: recipients.join(', '), manual: true });
  store.set(F.radar, { ...file, state, log: log.slice(0, 100) });
  return { ok: true, count: recipients.length, tracking };
}

export async function failedAlertTabCount(context) {
  const orders = await fetchFailedOrders(context.connection);
  return { count: orders.length };
}

// ---- Reviewed manual override -------------------------------------------

function overrideKey(value) {
  const key = String(value || '').trim().replace(/^#/, '');
  return key && key.length <= 100 && !/[\x00-\x1f\x7f]/.test(key) ? key : '';
}

function overrideId(value) {
  const id = String(value || '');
  return /^[1-9]\d{0,19}$/.test(id) ? id : '';
}

function authorizeOverride(user) {
  const email = String(user?.email || '').trim().toLowerCase();
  if (!email) throw new Error('Could not verify your account for Manual Override.');
  // This is deliberately server-only. A browser-supplied connection object must
  // never be able to grant itself permission to change Shopify shipments.
  const allowed = String(process.env.SYNC_OVERRIDE_ALLOWED_EMAILS || '')
    .split(/[\s,;]+/).map(item => item.trim().toLowerCase()).filter(Boolean);
  if (!allowed.length) throw new Error('Manual Override is not configured. Ask your administrator to set SYNC_OVERRIDE_ALLOWED_EMAILS.');
  if (!allowed.includes(email)) throw new Error('Your account is not authorized for Manual Override.');
  return email;
}

async function findOverrideOrder(connection, key) {
  const candidates = [key, `#${key}`];
  for (const candidate of candidates) {
    const { data } = await shopifyRequest(connection, `/orders.json?name=${encodeURIComponent(candidate)}&status=any&limit=10`);
    const matches = (data.orders || []).filter(order => overrideKey(order.name) === key);
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) throw new Error('Order name matches more than one Shopify order. Nothing was changed.');
  }
  throw new Error('No exact Shopify order match. Check the order number; nothing was changed.');
}

async function readOverrideOrder(connection, id) {
  if (!overrideId(id)) throw new Error('Invalid Shopify order reference.');
  const { data } = await shopifyRequest(connection, `/orders/${overrideId(id)}.json`);
  const order = data.order;
  const graphqlId = order?.admin_graphql_api_id?.match(/^gid:\/\/shopify\/Order\/([1-9]\d{0,19})$/)?.[1];
  if (!order || (graphqlId || overrideId(order.id)) !== overrideId(id)) throw new Error('Shopify returned inconsistent order details. Nothing was changed.');
  if (order.cancelled_at) throw new Error('This Shopify order has been cancelled; its status cannot be overridden here.');
  return order;
}

function overrideView(order) {
  const shipping = order.shipping_address || {};
  const customer = order.customer || {};
  const lines = Array.isArray(order.line_items) ? order.line_items.filter(Boolean) : [];
  const notes = Array.isArray(order.note_attributes) ? order.note_attributes : [];
  const noteTracking = notes.find(note => note?.name === 'hxs_courier_tracking');
  const text = (value, max = 160) => typeof value === 'string' || typeof value === 'number' ? String(value).trim().slice(0, max) : '';
  const shipments = (order.fulfillments || []).filter(item => item && !/^cancell?ed$/i.test(String(item.status || ''))).map(item => {
    const id = item.admin_graphql_api_id?.match(/^gid:\/\/shopify\/Fulfillment\/([1-9]\d{0,19})$/)?.[1] || overrideId(item.id);
    const tracking = [...new Set([...(Array.isArray(item.tracking_numbers) ? item.tracking_numbers : []), item.tracking_number].map(value => String(value || '').trim()).filter(Boolean))].sort();
    return { id, courier: text(item.tracking_company, 100), tracking, status: text(item.shipment_status, 80).toUpperCase() || 'UNKNOWN', updatedAt: text(item.updated_at, 80) };
  }).filter(item => item.id).sort((a, b) => a.id.localeCompare(b.id));
  const created = new Date(order.created_at || '');
  return {
    order: {
      name: text(order.name, 104),
      customer: [customer.first_name, customer.last_name].map(value => text(value, 80)).filter(Boolean).join(' ') || text(shipping.name),
      phone: [shipping.phone, order.phone, customer.phone].map(value => text(value, 80)).find(Boolean) || '',
      shippingCity: [shipping.city, shipping.province].map(value => text(value, 80)).filter(Boolean).join(', '),
      placedAt: Number.isFinite(created.getTime()) ? `${formatOverrideDate(created)} PKT` : '',
      total: text(order.current_total_price ?? order.total_price, 40), currency: text(order.currency, 12),
      paymentStatus: text(order.financial_status, 60), fulfillmentStatus: text(order.fulfillment_status, 60),
      noteTracking: text(noteTracking?.value, 120),
      items: lines.slice(0, 8).map(item => ({ name: text(item.name || item.title, 140) || 'Item', quantity: Number.isSafeInteger(item.quantity) && item.quantity > 0 ? item.quantity : null })),
      moreItems: Math.max(0, lines.length - 8)
    },
    shipments
  };
}

function formatOverrideDate(date) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).format(date);
}

function overrideFingerprint(view) {
  return createHash('sha256').update(JSON.stringify(view)).digest('base64url');
}

function cleanReviews(reviews) {
  const output = {};
  for (const [key, review] of Object.entries(reviews || {})) {
    if (review && Number.isFinite(review.expiresAt) && review.expiresAt > Date.now()) output[key] = review;
  }
  return output;
}

export async function syncPreviewManualOverride(context, orderName, targetStatus) {
  const store = requireStore(context.store);
  const connection = requireConnection({ connection: context.connection });
  const email = authorizeOverride(context.user);
  const key = overrideKey(orderName);
  if (!key) return { error: 'Enter an exact Shopify order number or name.' };
  if (!TARGET_STATUSES.has(targetStatus)) return { error: 'Choose a supported target status.' };
  const found = await findOverrideOrder(connection, key);
  const order = await readOverrideOrder(connection, found.id);
  const view = overrideView(order);
  if (overrideKey(view.order.name) !== key) return { error: 'The order name changed during lookup. Review the order again.' };
  const canReview = view.shipments.some(item => item.tracking.length && item.status !== targetStatus);
  const reviews = cleanReviews(store.get(F.sync, {}).reviews);
  const reviewKey = canReview ? randomUUID() : '';
  if (reviewKey) {
    reviews[reviewKey] = {
      orderId: overrideId(found.id), orderName: view.order.name, status: targetStatus,
      by: email, shop: connection.storeUrl, hash: overrideFingerprint(view), expiresAt: Date.now() + 300000
    };
  }
  store.set(F.sync, { reviews });
  return {
    success: true, reviewKey, expiresInSeconds: canReview ? 300 : 0,
    order: view.order,
    shipments: view.shipments.map(item => ({ id: item.id, courier: item.courier, tracking: item.tracking, status: item.status })),
    targetStatus
  };
}

export async function syncManualOverride(context, reviewKey, selectedFulfillmentId) {
  const store = requireStore(context.store);
  const connection = requireConnection({ connection: context.connection });
  const email = authorizeOverride(context.user);
  if (typeof reviewKey !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(reviewKey)) return { error: 'Review the order before confirming an override.' };
  const selectedId = overrideId(selectedFulfillmentId);
  if (!selectedId) return { error: 'Select the shipment you want to update.' };
  const file = store.get(F.sync, {});
  const reviews = cleanReviews(file.reviews);
  const review = reviews[reviewKey];
  if (!review || review.by !== email || !TARGET_STATUSES.has(review.status)) return { error: 'This review has expired or is no longer available. Open a new review; nothing was changed.' };
  if (review.shop !== connection.storeUrl) return { error: 'The Shopify configuration changed. Open a new review.' };
  const order = await readOverrideOrder(connection, review.orderId);
  const view = overrideView(order);
  if (view.order.name !== review.orderName || overrideFingerprint(view) !== review.hash) return { error: 'Order or shipment details changed after preview. Open a new review; nothing was changed.' };
  const matchingShipments = view.shipments.filter(item => item.id === selectedId);
  if (matchingShipments.length !== 1 || !matchingShipments[0].tracking.length) return { error: 'This shipment is not uniquely verifiable with its tracking number. Nothing was changed.' };
  const shipment = matchingShipments[0];
  if (shipment.status === review.status) return { error: 'This shipment already has the requested status.' };
  delete reviews[reviewKey];
  store.set(F.sync, { reviews });
  const written = await createFulfillmentEvent(connection, shipment.id, review.status, `Manual override: ${review.status}`);
  if (!written.ok) return written;
  return { success: true, order: view.order.name, status: review.status, fulfillmentId: shipment.id, tracking: shipment.tracking, eventId: written.eventId };
}

// ---- Logistics search ---------------------------------------------------

function classifyInput(query) {
  const upper = String(query || '').toUpperCase().trim();
  if (upper.startsWith('KI')) return 'rocket_tracking';
  if (/^PE/i.test(upper)) return 'postex_tracking';
  if (/^\d+$/.test(upper) && upper.length > 12) return 'postex_tracking';
  if (/^\d+$/.test(upper) && upper.length >= 7 && upper.length <= 10) return 'possible_rocket_tracking';
  if (/^\d+$/.test(upper) && upper.length <= 6) return 'order_number';
  if (upper.length > 10) return 'order_id';
  return 'unknown';
}

function detectCourier(order) {
  const info = { type: null, rocket_tracking: null, postex_tracking: null, company_name: null };
  for (const fulfillment of order?.fulfillments || []) {
    const tracking = String(fulfillment.tracking_number || fulfillment.tracking_numbers?.[0] || '').trim();
    if (!tracking) continue;
    const company = String(fulfillment.tracking_company || '').toLowerCase();
    const rocket = company.includes('rocket') || tracking.toUpperCase().startsWith('KI') || (/^\d+$/.test(tracking) && tracking.length >= 7 && tracking.length <= 10);
    const postex = company.includes('postex') || (/^\d+$/.test(tracking) && tracking.length > 12) || /^PE/i.test(tracking);
    if (rocket) Object.assign(info, { type: 'rocket', rocket_tracking: tracking, company_name: fulfillment.tracking_company || null });
    else if (postex) Object.assign(info, { type: 'postex', postex_tracking: tracking, company_name: fulfillment.tracking_company || null });
  }
  return info;
}

async function fetchShopifyOrder(connection, identifier, meta) {
  for (const candidate of [identifier, `#${identifier}`]) {
    try {
      const { data } = await shopifyRequest(connection, `/orders.json?name=${encodeURIComponent(candidate)}&status=any&limit=5`);
      if (data.orders?.length) { meta.shopify_lookup_method = `name:${candidate}`; return data.orders[0]; }
    } catch (error) { meta.shopify_error = error.message; }
  }
  if (/^\d+$/.test(identifier)) {
    try {
      const { data } = await shopifyRequest(connection, `/orders/${parseInt(identifier, 10)}.json`);
      if (data.order) { meta.shopify_lookup_method = `id:${identifier}`; return data.order; }
    } catch (error) { meta.shopify_error = error.message; }
  }
  return null;
}

async function fetchReturnStatus(connection, orderName, meta) {
  try {
    const query = 'query GetOrderReturns($query: String!) { orders(first: 1, query: $query) { edges { node { id name returns(first: 5) { nodes { id status name } } } } } }';
    const data = await shopifyGraphQL(connection, query, { query: `name:${orderName}` });
    const node = data.orders?.edges?.[0]?.node;
    const returns = node?.returns?.nodes || [];
    if (!returns.length) return { has_returns: false, status: null, message: 'No returns found for this order' };
    const latest = returns[0];
    const meanings = { CLOSED: 'Return is CLOSED / Completed', OPEN: 'Return is IN PROGRESS / Active', PENDING: 'Return is PENDING — Awaiting action', CANCELLED: 'Return is CANCELLED' };
    return { has_returns: true, status: latest.status, return_id: latest.id, return_name: latest.name, total_returns: returns.length, all_statuses: returns.map(item => item.status), meaning: meanings[latest.status] || `Return is in '${latest.status}' state`, _source: 'shopify_graphql_returns_api' };
  } catch (error) { meta.return_graphql_error = error.message; return null; }
}

async function fetchPostexSearch(connection, tracking, meta) {
  try {
    const body = await postexRequest(connection, `/track-order/${encodeURIComponent(tracking)}`);
    const data = body.dist || (body.statusCode === 200 ? body : null);
    if (data) return { ...data, _source: 'postex_api' };
    meta.postex_error = 'No PostEx data returned';
  } catch (error) { meta.postex_error = error.message; }
  return null;
}

async function fetchRocketSearch(connection, tracking, meta) {
  if (!connection.rocketClientId || !connection.rocketToken) {
    meta.rocket_error = 'Rocket credentials missing. Add them in Settings if you use Rocket.';
    return null;
  }
  try {
    const payload = { clients: connection.rocketClientId, token: connection.rocketToken, shipped_ref: String(tracking) };
    const [historyResponse, chargeResponse] = await Promise.all([
      fetch(ROCKET_TRACK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), cache: 'no-store', signal: AbortSignal.timeout(15000) }),
      fetch(ROCKET_CHARGE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), cache: 'no-store', signal: AbortSignal.timeout(15000) })
    ]);
    const history = await historyResponse.json().catch(() => ({}));
    const charges = await chargeResponse.json().catch(() => ({}));
    const financials = String(charges.success) === 'true' && Array.isArray(charges.data) && charges.data.length ? charges.data[0] : {};
    if (Object.keys(history || {}).length || Object.keys(financials).length) return { history, financials, _source: 'rocket_api' };
  } catch (error) { meta.rocket_error = error.message; }
  return null;
}

async function findShopifyForRocket(connection, tracking, meta) {
  try {
    const orders = await fetchOrders(connection, {
      minDate: new Date(Date.now() - 90 * DAY_MS).toISOString(), fields: 'id,name,order_number,fulfillments', maxPages: 4,
      fulfillmentStatus: ''
    });
    const upper = String(tracking).toUpperCase();
    for (const order of orders) {
      for (const fulfillment of order.fulfillments || []) {
        const number = String(fulfillment.tracking_number || fulfillment.tracking_numbers?.[0] || '').toUpperCase();
        if (number === upper) {
          const { data } = await shopifyRequest(connection, `/orders/${order.id}.json`);
          return data.order || null;
        }
      }
    }
  } catch (error) { meta.rocket_lookup_error = error.message; }
  return null;
}

export async function searchMetadata(context, query) {
  const started = Date.now();
  const cleanQuery = String(query || '').replace(/#/g, '').trim();
  if (!cleanQuery) return { shopify: null, postex: null, rocket: null, return_status: null, _meta: { query: '', error: 'Enter a tracking or order number.' } };
  let connection;
  try { connection = requireConnection({ connection: context.connection }); } catch (error) {
    return { shopify: null, postex: null, rocket: null, return_status: null, _meta: { query: cleanQuery, query_type: classifyInput(cleanQuery), auth_status: 'Auth Failed', shopify_error: error.message, timing_ms: Date.now() - started } };
  }
  const type = classifyInput(cleanQuery);
  const meta = { query: cleanQuery, query_type: type, strategy: null, courier_detected: null, timing_ms: 0, auth_status: 'Success' };
  const result = { shopify: null, postex: null, rocket: null, return_status: null, _meta: meta };
  const loadCourier = async order => {
    const courier = detectCourier(order);
    meta.courier_detected = courier;
    if (courier.rocket_tracking) result.rocket = await fetchRocketSearch(connection, courier.rocket_tracking, meta);
    if (courier.postex_tracking) result.postex = await fetchPostexSearch(connection, courier.postex_tracking, meta);
  };
  if (type === 'order_number' || type === 'order_id') {
    meta.strategy = 'order_to_courier';
    result.shopify = await fetchShopifyOrder(connection, cleanQuery, meta);
    if (result.shopify) {
      result.return_status = await fetchReturnStatus(connection, result.shopify.name || cleanQuery, meta);
      await loadCourier(result.shopify);
    }
  } else if (type === 'rocket_tracking' || type === 'possible_rocket_tracking') {
    meta.strategy = 'rocket_to_shopify';
    meta.courier_detected = { type: 'rocket', tracking: cleanQuery };
    result.rocket = await fetchRocketSearch(connection, cleanQuery, meta);
    result.shopify = await findShopifyForRocket(connection, cleanQuery, meta);
  } else if (type === 'postex_tracking') {
    meta.strategy = 'postex_to_shopify';
    meta.courier_detected = { type: 'postex', tracking: cleanQuery };
    result.postex = await fetchPostexSearch(connection, cleanQuery, meta);
    const reference = String(result.postex?.orderRefNumber || '').replace(/#/g, '').trim();
    if (reference) result.shopify = await fetchShopifyOrder(connection, reference, meta);
  } else {
    meta.strategy = 'try_all_methods';
    result.shopify = await fetchShopifyOrder(connection, cleanQuery, meta);
    if (result.shopify) {
      result.return_status = await fetchReturnStatus(connection, result.shopify.name || cleanQuery, meta);
      await loadCourier(result.shopify);
    } else {
      result.rocket = await fetchRocketSearch(connection, cleanQuery, meta);
      result.postex = await fetchPostexSearch(connection, cleanQuery, meta);
      result.shopify = await findShopifyForRocket(connection, cleanQuery, meta);
    }
  }
  meta.timing_ms = Date.now() - started;
  return result;
}

// ---- Public dispatcher --------------------------------------------------

const HANDLERS = {
  getDashboardData, getDashboardMeta, autoRefreshRunNow, autoRefreshStatus,
  manageComplaint, getSettings, saveSettings, getDashboardLogo, setDashboardLogo, removeDashboardLogo,
  failedDeliveryDashboardData, failedDeliveryHideOrder, failedDeliveryGetAlertEmails,
  failedDeliverySetAlertEmails, failedDeliveryGetAlertSchedule, failedDeliverySetAlertSchedule,
  failedDeliverySendTestEmail, failedDeliveryTabCount,
  failedAlertDashboardData, failedAlertCheck, failedAlertRunNow, failedAlertSetEmails,
  failedAlertGetEmails, failedAlertSetEnabled, failedAlertSendTestEmail,
  failedAlertSendManual, failedAlertTabCount,
  syncPreviewManualOverride, syncManualOverride, searchMetadata
};

export const LEGACY_FUNCTIONS = new Set([
  ...Object.keys(HANDLERS),
  'syncRunSync', 'syncTrackSingle', 'syncCheckToken', 'delayTrackerSyncToShopify'
]);

export async function dispatchLegacy(fn, args, context) {
  if (!LEGACY_FUNCTIONS.has(fn)) throw new Error('This dashboard action is not available.');
  if (fn === 'syncRunSync') return runDeliverySync(context.connection, args[0]);
  if (fn === 'syncTrackSingle') return trackSingle(requireConnection({ connection: context.connection }), args[0]);
  if (fn === 'syncCheckToken') return checkShopifyToken(context.connection);
  if (fn === 'delayTrackerSyncToShopify') return syncDelayToShopify(context.connection, args[0]);
  const handler = HANDLERS[fn];
  if (!handler) throw new Error('This dashboard action is not available.');
  return handler(context, ...args);
}
