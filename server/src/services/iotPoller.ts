import crypto from 'crypto';
import { IotData, IIotHourEntry, IIotRow } from '../models/IotData';

const HOUR_KEYS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'h7', 'h8', 'h9', 'h10'];

let cachedCookieJar = '';
let cookieFetchedAt = 0;
let pollTimer: NodeJS.Timeout | null = null;
let isPolling = false;

function getConfig() {
  const baseUrl = (process.env.IOT_API_BASE_URL || 'http://182.71.80.9:5000').replace(/\/$/, '');
  const username = process.env.IOT_API_USERNAME || '';
  const password = process.env.IOT_API_PASSWORD || '';
  const unitName = process.env.IOT_UNIT_NAME || 'Esstee Unit-1';
  const floorNo = process.env.IOT_FLOOR_NO || 'floor1';
  const shiftType = process.env.IOT_SHIFT_TYPE || '1';
  const pollIntervalMs = Number(process.env.IOT_POLL_INTERVAL_MS) || 300000;
  return { baseUrl, username, password, unitName, floorNo, shiftType, pollIntervalMs };
}

function getSetCookies(res: Response): string[] {
  const anyHeaders = res.headers as any;
  if (typeof anyHeaders.getSetCookie === 'function') {
    return anyHeaders.getSetCookie();
  }
  const single = res.headers.get('set-cookie');
  return single ? [single] : [];
}

async function loginToFactovize(): Promise<string> {
  const { baseUrl, username, password } = getConfig();
  if (!username || !password) {
    throw new Error('IOT_API_USERNAME or IOT_API_PASSWORD is missing in server/.env');
  }

  const r1 = await fetch(`${baseUrl}/login/`, { signal: AbortSignal.timeout(12000) });
  if (!r1.ok) {
    throw new Error(`Factovize login page failed with HTTP ${r1.status}`);
  }
  const c1 = getSetCookies(r1);
  const csrfMatch = c1.join('; ').match(/csrftoken=([^;]+)/);
  const csrfToken = csrfMatch ? csrfMatch[1] : '';

  const formBody = new URLSearchParams({
    username,
    password,
    req_id: crypto.randomUUID(),
    csrfmiddlewaretoken: csrfToken,
  });

  const r2 = await fetch(`${baseUrl}/entry/login_check`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: csrfToken ? `csrftoken=${csrfToken}` : '',
      Referer: `${baseUrl}/login/`,
      'X-CSRFToken': csrfToken,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: formBody.toString(),
    signal: AbortSignal.timeout(12000),
  });

  const text2 = await r2.text();
  let json2: any = null;
  try {
    json2 = JSON.parse(text2);
  } catch {
    throw new Error('Unexpected login response from Factovize');
  }

  if (json2['bw-api-status'] !== 'Success') {
    throw new Error(json2.reason || 'Factovize login rejected credentials');
  }

  const c2 = getSetCookies(r2);
  const jarMap = new Map<string, string>();
  for (const cookie of [...c1, ...c2]) {
    const pair = cookie.split(';')[0].trim();
    const eq = pair.indexOf('=');
    if (eq > 0) jarMap.set(pair.slice(0, eq), pair.slice(eq + 1));
  }
  const jar = Array.from(jarMap.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');

  cachedCookieJar = jar;
  cookieFetchedAt = Date.now();
  return jar;
}

function parseFactovizePayload(payload: any): {
  rows: IIotRow[];
  hourlyTotals: IIotHourEntry[];
  grandTotalPcs: number;
  grandAvgEfficiencyPct: number;
} {
  const dataObj = payload?.data || {};
  const smvObj = payload?.['data-smv'] || {};
  const dataTotalObj = payload?.data_total || {};
  const rows: IIotRow[] = [];

  for (const [lineKey, stylesObj] of Object.entries<any>(dataObj)) {
    if (!stylesObj || typeof stylesObj !== 'object') continue;
    for (const [styleNo, entries] of Object.entries<any>(stylesObj)) {
      const hourBlob = Array.isArray(entries) ? entries[0] || {} : entries || {};
      const hours: IIotHourEntry[] = HOUR_KEYS.map((hk) => {
        const h = hourBlob?.[hk] || {};
        return {
          hour: hk,
          pcs: Number(h.pcs) || 0,
          effPct: Number((Number(h.eff) || 0).toFixed(2)),
          availableVal: Number(h.available_val) || 0,
          earnedVal: Number(h.earned_val) || 0,
        };
      });

      const computedTotalPcs = hours.reduce((s, h) => s + h.pcs, 0);
      const nonZeroEffHours = hours.filter((h) => h.effPct > 0);
      const computedAvgEff =
        nonZeroEffHours.length > 0
          ? Number(
              (
                nonZeroEffHours.reduce((s, h) => s + h.effPct, 0) / nonZeroEffHours.length
              ).toFixed(2)
            )
          : 0;

      const smvRaw =
        smvObj?.[lineKey]?.[styleNo] ??
        smvObj?.[lineKey] ??
        0;
      const smv = Number(typeof smvRaw === 'object' ? 0 : smvRaw) || 0;

      const totEntry = dataTotalObj?.[lineKey]?.[styleNo] || {};
      const totalPcs =
        totEntry.pcs !== undefined ? Number(totEntry.pcs) || 0 : computedTotalPcs;
      const avgEfficiencyPct =
        totEntry.eff !== undefined
          ? Number((Number(totEntry.eff) || 0).toFixed(2))
          : computedAvgEff;

      rows.push({
        line: String(lineKey),
        styleNo: String(styleNo),
        smv,
        hours,
        totalPcs,
        avgEfficiencyPct,
        overallTotalPcs: totalPcs,
      });
    }
  }

  // Sort numerically by Line number (1, 2, 3, 4, 6, 10...)
  rows.sort((a, b) => (Number(a.line) || 9999) - (Number(b.line) || 9999) || a.styleNo.localeCompare(b.styleNo));

  const apiTotals = payload?.total?.total || {};
  const hourlyTotals: IIotHourEntry[] = HOUR_KEYS.map((hk) => {
    const t = apiTotals?.[hk];
    if (t && typeof t === 'object') {
      return {
        hour: hk,
        pcs: Number(t.pcs) || 0,
        effPct: Number((Number(t.eff) || 0).toFixed(2)),
        availableVal: Number(t.available_val) || 0,
        earnedVal: Number(t.earned_val) || 0,
      };
    }
    const pcsSum = rows.reduce((s, r) => s + (r.hours.find((x) => x.hour === hk)?.pcs || 0), 0);
    const activeRows = rows.filter((r) => (r.hours.find((x) => x.hour === hk)?.effPct || 0) > 0);
    const effAvg =
      activeRows.length > 0
        ? Number(
            (
              activeRows.reduce((s, r) => s + (r.hours.find((x) => x.hour === hk)?.effPct || 0), 0) /
              activeRows.length
            ).toFixed(2)
          )
        : 0;
    return { hour: hk, pcs: pcsSum, effPct: effAvg };
  });

  const finalTotal = payload?.final_total || {};
  const grandTotalPcs =
    finalTotal.pcs !== undefined
      ? Number(finalTotal.pcs) || 0
      : rows.reduce((s, r) => s + r.totalPcs, 0);
  const grandAvgEfficiencyPct =
    finalTotal.eff !== undefined
      ? Number((Number(finalTotal.eff) || 0).toFixed(2))
      : rows.length > 0
      ? Number((rows.reduce((s, r) => s + r.avgEfficiencyPct, 0) / rows.length).toFixed(2))
      : 0;

  return { rows, hourlyTotals, grandTotalPcs, grandAvgEfficiencyPct };
}

export async function fetchAndStoreIotData(opts?: {
  date?: string;
  date2?: string;
  unitName?: string;
  floorNo?: string;
  shiftType?: string;
  source?: 'live' | 'poll';
}) {
  const cfg = getConfig();
  const today = new Date().toISOString().slice(0, 10);
  const date = opts?.date || today;
  const date2 = opts?.date2 || date;
  const unitName = opts?.unitName || cfg.unitName;
  const floorNo = opts?.floorNo || cfg.floorNo;
  const shiftType = opts?.shiftType || cfg.shiftType;
  const source = opts?.source || 'live';

  const doFetch = async (cookieJar: string) => {
    const url =
      `${cfg.baseUrl}/garments_settings/get_floor_wise_details` +
      `?date=${encodeURIComponent(date)}` +
      `&unit_name=${encodeURIComponent(unitName)}` +
      `&floor_no=${encodeURIComponent(floorNo)}` +
      `&date2=${encodeURIComponent(date2)}` +
      `&shift_type=${encodeURIComponent(shiftType)}`;

    return fetch(url, {
      headers: { Cookie: cookieJar, 'X-Requested-With': 'XMLHttpRequest' },
      signal: AbortSignal.timeout(15000),
    });
  };

  try {
    // Reuse session cookie for up to 20 min, else log in fresh
    if (!cachedCookieJar || Date.now() - cookieFetchedAt > 20 * 60 * 1000) {
      await loginToFactovize();
    }

    let res = await doFetch(cachedCookieJar);
    let contentType = res.headers.get('content-type') || '';

    // Session expired? Re-login once and retry cleanly
    if (res.status === 401 || res.status === 403 || contentType.includes('text/html')) {
      await loginToFactovize();
      res = await doFetch(cachedCookieJar);
      contentType = res.headers.get('content-type') || '';
    }

    if (!res.ok) {
      throw new Error(`API returned HTTP ${res.status}`);
    }
    if (!contentType.includes('application/json')) {
      throw new Error('API returned non-JSON response (authentication may have failed)');
    }

    const payload = await res.json();
    if (payload?.['bw-api-status'] && payload['bw-api-status'] !== 'Success') {
      throw new Error(payload.reason || 'API reported failure status');
    }

    const parsed = parseFactovizePayload(payload);

    const saved = await IotData.create({
      date,
      date2,
      unitName,
      floorNo,
      shiftType,
      fetchedAt: new Date(),
      source,
      status: 'ok',
      rows: parsed.rows,
      hourlyTotals: parsed.hourlyTotals,
      grandTotalPcs: parsed.grandTotalPcs,
      grandAvgEfficiencyPct: parsed.grandAvgEfficiencyPct,
      rawResponse: payload,
    });

    return saved;
  } catch (err: any) {
    // Persist error log in IOT-Data for auditability without crashing the server
    try {
      await IotData.create({
        date,
        date2,
        unitName,
        floorNo,
        shiftType,
        fetchedAt: new Date(),
        source,
        status: 'error',
        errorMessage: err?.message || 'API connection is failed',
        rows: [],
        hourlyTotals: [],
        grandTotalPcs: 0,
        grandAvgEfficiencyPct: 0,
      });
    } catch {
      // Ignore secondary DB log errors
    }
    throw err;
  }
}

export function startIotPoller(): void {
  if (pollTimer) return;
  const { pollIntervalMs } = getConfig();

  const runTick = async () => {
    if (isPolling) return;
    isPolling = true;
    try {
      const snap = await fetchAndStoreIotData({ source: 'poll' });
      console.log(
        `[IoT Poller] Saved ${snap.rows.length} row(s), ${snap.grandTotalPcs} pcs into IOT-Data (${snap.unitName} / ${snap.floorNo})`
      );
    } catch (err: any) {
      console.warn(`[IoT Poller] Fetch failed: ${err?.message || 'API connection is failed'}`);
    } finally {
      isPolling = false;
    }
  };

  // Run immediately once on startup (non-blocking), then every 5 minutes
  setTimeout(runTick, 3000);
  pollTimer = setInterval(runTick, pollIntervalMs);
  console.log(`[IoT Poller] Started — fetching live IoT data every ${Math.round(pollIntervalMs / 60000)} min into "IOT-Data"`);
}
