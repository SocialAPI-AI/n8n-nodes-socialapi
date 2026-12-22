import { createHmac, timingSafeEqual } from 'node:crypto';

/** How far the signed timestamp may be from this machine's clock. */
const TOLERANCE_SECONDS = 300;

/**
 * Verify an `X-SocialAPI-Signature` header value (format `sha256=<hex>`) against
 * the raw request body using HMAC-SHA256 and constant-time comparison.
 */
export function verifySignature(
	rawBody: string | Buffer,
	signature: string,
	secret: string,
): boolean {
	if (!signature) return false;
	const expected = Buffer.from(
		'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex'),
	);
	const received = Buffer.from(signature);
	return expected.length === received.length && timingSafeEqual(expected, received);
}

/**
 * Verify a delivery's signature headers. The v2 signature covers
 * `<timestamp>.<raw body>`; v1 covers the body alone and counts only when the
 * request has no v2 header.
 */
export function verifyDelivery(
	rawBody: Buffer,
	headers: Record<string, unknown>,
	secret: string,
): boolean {
	const v2 = headers['x-socialapi-signature-v2'];
	if (v2 === undefined) {
		return verifySignature(rawBody, String(headers['x-socialapi-signature'] ?? ''), secret);
	}
	const timestamp = String(headers['x-socialapi-timestamp']);
	if (!/^\d+$/.test(timestamp)) return false;
	if (Math.abs(Date.now() / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) return false;
	const signed = Buffer.concat([Buffer.from(`${timestamp}.`), rawBody]);
	return verifySignature(signed, String(v2), secret);
}
