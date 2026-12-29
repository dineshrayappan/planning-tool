import crypto from 'crypto';
import { DevicePushToken } from '../models/DevicePushToken';

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

export interface FcmSendPayload {
  title: string;
  body: string;
  data?: Record<string, string>;
  severity?: 'critical' | 'warning' | 'info';
}

export interface FcmSendSummary {
  configured: boolean;
  projectId: string | null;
  totalTokens: number;
  sent: number;
  failed: number;
  deactivatedTokens: number;
  errors: string[];
}

let cachedServiceAccount: ServiceAccount | null | undefined;
let cachedAccessToken: { token: string; expiresAt: number } | null = null;

function parseServiceAccount(): ServiceAccount | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw || !raw.trim()) return null;

  let text = raw.trim();
  // Allow base64-encoded JSON if user prefers single-line env var encoding
  if (!text.startsWith('{')) {
    try {
      const decoded = Buffer.from(text, 'base64').toString('utf8').trim();
      if (decoded.startsWith('{')) text = decoded;
    } catch {
      return null;
    }
  }

  try {
    const parsed = JSON.parse(text) as Partial<ServiceAccount>;
    if (!parsed.project_id || !parsed.client_email || !parsed.private_key) {
      return null;
    }
    return {
      project_id: parsed.project_id,
      client_email: parsed.client_email,
      private_key: parsed.private_key.replace(/\\n/g, '\n'),
      token_uri: parsed.token_uri || 'https://oauth2.googleapis.com/token',
    };
  } catch {
    return null;
  }
}

export function getServiceAccountInfo(): { configured: boolean; projectId: string | null } {
  const sa = parseServiceAccount();
  cachedServiceAccount = sa;
  return {
    configured: Boolean(sa),
    projectId: sa?.project_id || null,
  };
}

export function isFcmConfigured(): boolean {
  return Boolean(parseServiceAccount());
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

async function getAccessToken(sa: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedAccessToken && cachedAccessToken.expiresAt > now + 120) {
    return cachedAccessToken.token;
  }

  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    })
  );

  const unsignedJwt = `${header}.${claimSet}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsignedJwt);
  signer.end();
  const signature = base64UrlEncode(signer.sign(sa.private_key));
  const assertion = `${unsignedJwt}.${signature}`;

  const tokenRes = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  const tokenData = (await tokenRes.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };

  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(
      tokenData.error_description || tokenData.error || `OAuth token request failed (${tokenRes.status})`
    );
  }

  cachedAccessToken = {
    token: tokenData.access_token,
    expiresAt: now + (Number(tokenData.expires_in) || 3600),
  };
  return tokenData.access_token;
}

function isUnregisteredTokenError(status: number, errBody: any): boolean {
  if (status === 404) return true;
  const details: any[] = errBody?.error?.details || [];
  const fcmCode = details.find((d) => d?.errorCode)?.errorCode;
  if (fcmCode === 'UNREGISTERED' || fcmCode === 'SENDER_ID_MISMATCH') return true;
  const msg = String(errBody?.error?.message || '').toUpperCase();
  return msg.includes('UNREGISTERED') || msg.includes('NOT A VALID FCM REGISTRATION TOKEN');
}

export async function sendFcmToTokens(
  tokens: string[],
  payload: FcmSendPayload
): Promise<FcmSendSummary> {
  const sa = cachedServiceAccount !== undefined ? cachedServiceAccount || parseServiceAccount() : parseServiceAccount();
  if (!sa) {
    return {
      configured: false,
      projectId: null,
      totalTokens: tokens.length,
      sent: 0,
      failed: 0,
      deactivatedTokens: 0,
      errors: ['FIREBASE_SERVICE_ACCOUNT_JSON is not set on this server.'],
    };
  }

  const uniqueTokens = Array.from(new Set(tokens.map((t) => String(t || '').trim()).filter(Boolean)));
  if (uniqueTokens.length === 0) {
    return {
      configured: true,
      projectId: sa.project_id,
      totalTokens: 0,
      sent: 0,
      failed: 0,
      deactivatedTokens: 0,
      errors: ['No active device tokens registered yet. Open the APK and tap Allow first.'],
    };
  }

  const accessToken = await getAccessToken(sa);
  const endpoint = `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`;

  const stringData: Record<string, string> = {};
  if (payload.data) {
    for (const [k, v] of Object.entries(payload.data)) {
      stringData[k] = String(v ?? '');
    }
  }

  let sent = 0;
  let failed = 0;
  const badTokens: string[] = [];
  const errors: string[] = [];

  for (const deviceToken of uniqueTokens) {
    const fcmMessage = {
      message: {
        token: deviceToken,
        notification: {
          title: payload.title,
          body: payload.body,
        },
        data: stringData,
        android: {
          priority: payload.severity === 'info' ? 'NORMAL' : 'HIGH',
          notification: {
            sound: 'default',
            default_vibrate_timings: true,
          },
        },
      },
    };

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(fcmMessage),
      });

      if (res.ok) {
        sent += 1;
      } else {
        failed += 1;
        const errBody = await res.json().catch(() => ({}));
        const errMsg = errBody?.error?.message || `FCM HTTP ${res.status}`;
        if (errors.length < 5) errors.push(errMsg);
        if (isUnregisteredTokenError(res.status, errBody)) {
          badTokens.push(deviceToken);
        }
      }
    } catch (err: any) {
      failed += 1;
      if (errors.length < 5) errors.push(err?.message || 'Network error calling FCM');
    }
  }

  let deactivatedTokens = 0;
  if (badTokens.length > 0) {
    const updateRes = await DevicePushToken.updateMany(
      { token: { $in: badTokens } },
      { $set: { active: false } }
    ).catch(() => null);
    deactivatedTokens = updateRes?.modifiedCount || badTokens.length;
  }

  return {
    configured: true,
    projectId: sa.project_id,
    totalTokens: uniqueTokens.length,
    sent,
    failed,
    deactivatedTokens,
    errors,
  };
}
