import crypto from 'node:crypto';

const mpAccessToken = process.env.MERCADOPAGO_ACCESS_TOKEN || '';
const mpIntegratorId = process.env.MERCADOPAGO_INTEGRATOR_ID || '';
const mpWebhookSecret = process.env.MERCADOPAGO_WEBHOOK_SECRET || '';

// Note: Mercado Pago integration disabled for now
// Enable by setting environment variables and uncommenting code

const MP_API_BASE = 'https://api.mercadopago.com';

type PreferenceItem = {
  title: string;
  quantity: number;
  unit_price: number;
  currency_id: string;
  picture_url?: string;
};

type PreferencePayload = {
  items: PreferenceItem[];
  payer: {
    name?: string;
    email: string;
  };
  back_urls: {
    success: string;
    failure: string;
    pending: string;
  };
  /** Must be https and publicly reachable in production for MP to call it. */
  notification_url?: string;
  auto_return?: 'approved' | 'all';
  external_reference?: string;
  metadata?: Record<string, any>;
  sellerAccessToken?: string;
  marketplaceFee?: number;
};

export type PreferenceResponse = {
  id: string;
  init_point: string;
  sandbox_init_point?: string;
};

export type PaymentResponse = {
  id: number;
  status: 'approved' | 'pending' | 'rejected' | 'cancelled' | 'in_process';
  status_detail?: string;
  external_reference?: string;
  transaction_amount?: number;
  currency_id?: string;
  metadata?: {
    order_id?: string;
    buyer_email?: string;
    coupon_code?: string;
  } & Record<string, any>;
  transaction_details?: {
    total_paid_amount?: number;
  };
  payer?: {
    email?: string;
    first_name?: string;
    last_name?: string;
  };
};

type PaymentSearchResponse = {
  results?: PaymentResponse[];
};

function authHeadersFor(sellerAccessToken?: string) {
  const token = sellerAccessToken || mpAccessToken;
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    ...(mpIntegratorId ? { 'X-Integrator-Id': mpIntegratorId } : {}),
  };
}

function preferenceBodyFromPayload(payload: PreferencePayload): Record<string, unknown> {
  const body: Record<string, unknown> = {
    items: payload.items,
    payer: payload.payer,
    back_urls: payload.back_urls,
  };
  if (payload.external_reference) body.external_reference = payload.external_reference;
  if (payload.metadata && Object.keys(payload.metadata).length > 0) body.metadata = payload.metadata;
  if (payload.notification_url?.trim()) body.notification_url = payload.notification_url.trim();
  if (payload.auto_return) body.auto_return = payload.auto_return;
  if (payload.sellerAccessToken && payload.marketplaceFee != null && payload.marketplaceFee > 0) {
    body.marketplace_fee = payload.marketplaceFee;
  }
  return body;
}

export async function createPreference(payload: PreferencePayload): Promise<PreferenceResponse> {
  const res = await fetch(`${MP_API_BASE}/checkout/preferences`, {
    method: 'POST',
    headers: authHeadersFor(payload.sellerAccessToken),
    body: JSON.stringify(preferenceBodyFromPayload(payload)),
  });

  if (!res.ok) {
    throw new Error(`Mercado Pago preference request failed with status ${res.status}.`);
  }

  return res.json();
}

export type RefundResponse = { id: number; payment_id: number; amount: number; status?: string };

export async function createRefund(paymentId: string, amount?: number, sellerAccessToken?: string): Promise<RefundResponse> {
  const jsonBody = amount != null && amount > 0 ? JSON.stringify({ amount }) : JSON.stringify({});
  const res = await fetch(`${MP_API_BASE}/v1/payments/${encodeURIComponent(paymentId)}/refunds`, {
    method: 'POST',
    headers: authHeadersFor(sellerAccessToken),
    body: jsonBody,
  });

  if (!res.ok) {
    throw new Error(`Mercado Pago refund request failed with status ${res.status}.`);
  }

  return res.json();
}

export async function getPayment(paymentId: string, accessToken?: string): Promise<PaymentResponse> {
  const res = await fetch(`${MP_API_BASE}/v1/payments/${paymentId}`, {
    headers: authHeadersFor(accessToken),
  });

  if (!res.ok) {
    throw new Error(`Mercado Pago payment lookup failed with status ${res.status}.`);
  }

  return res.json();
}

export async function searchLatestPaymentByExternalReference(
  externalReference: string
): Promise<PaymentResponse | null> {
  const params = new URLSearchParams({
    external_reference: externalReference,
    sort: 'date_created',
    criteria: 'desc',
    limit: '1',
  });

  const res = await fetch(`${MP_API_BASE}/v1/payments/search?${params.toString()}`, {
    headers: authHeadersFor(),
  });

  if (!res.ok) {
    throw new Error(`Mercado Pago payment search failed with status ${res.status}.`);
  }

  const data = (await res.json()) as PaymentSearchResponse;
  return data.results?.[0] ?? null;
}

/**
 * Verify Mercado Pago webhook signature (HMAC SHA256).
 * @param rawBody Raw request body string
 * @param signatureHeader Header "x-signature" (expects ts=...,v1=...)
 * @param requestId Header "x-request-id"
 */
export function verifyWebhookSignature(
  paymentId: string,
  signatureHeader: string | null,
  requestId: string | null
): boolean {
  if (!mpWebhookSecret || !paymentId || !signatureHeader || !requestId) return false;

  const parts = new Map(
    signatureHeader.split(',').map((part) => {
      const separator = part.indexOf('=')
      return separator < 0
        ? ['', '']
        : [part.slice(0, separator).trim(), part.slice(separator + 1).trim()]
    }),
  )

  const ts = parts.get('ts')
  const v1 = parts.get('v1')

  if (!ts || !/^\d+$/.test(ts) || !v1 || !/^[0-9a-f]{64}$/i.test(v1)) return false

  const manifest = `id:${paymentId.toLowerCase()};request-id:${requestId};ts:${ts};`
  const expected = crypto.createHmac('sha256', mpWebhookSecret).update(manifest).digest()
  const received = Buffer.from(v1, 'hex')
  return expected.length === received.length && crypto.timingSafeEqual(expected, received)
}
