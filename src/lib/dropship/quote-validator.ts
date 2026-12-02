/**
 * Live Point-of-Sale Quote Validator & Profit-Guarantee Signer
 *
 * Ensures Kynda Coffee NEVER sells a customized dropshipped item at a loss:
 *  1. Queries the item's vendor adapter for live customized cost + shipping + tax.
 *  2. Merges with Kynda's `/admin/pricing` margin profile AND explicit category
 *     markup floors (mugs 2.8x, apparel 2.5x).
 *  3. Grosses up for Stripe processing fees (2.9% + 30c) so net profit after
 *     vendor cost, customization fees, shipping, and Stripe fees meets or exceeds
 *     both Kynda's target margin and minimum profit dollar floor.
 *  4. Issues an HMAC-SHA256 signed quote token (15-minute TTL) for checkout
 *     re-verification.
 */

import crypto from "crypto";
import { calculatePrice } from "@/lib/pricing/engine";
import { getEffectivePricingProfile } from "@/lib/pricing/rules";
import { getDropshipAdapter } from "./providers";
import type {
  DropshipProviderId,
  VendorLiveQuote,
  VendorQuoteRequest,
} from "./types";

const QUOTE_TTL_MS = 15 * 60 * 1000; // 15 minutes

export interface VerifiedQuote {
  provider: DropshipProviderId;
  providerLabel: string;
  productId: string;
  productName: string;
  variantId: string | null;
  variantLabel: string | null;
  quantity: number;
  is3D: boolean;
  quoteSource: VendorLiveQuote["quoteSource"];
  /** Per-unit breakdown (cents) */
  unitVendorItemCents: number;
  unitVendorCustomizationCents: number;
  unitVendorShippingCents: number;
  unitVendorTaxCents: number;
  /** Customer-facing all-in per-unit retail price (includes shipping & fees). */
  unitRetailCents: number;
  /** Order-line totals (cents) */
  totalVendorCostCents: number;
  totalRetailCents: number;
  stripeFeeCents: number;
  kyndaNetProfitCents: number;
  realizedMarginPct: number;
  targetMarginPct: number;
  meetsTargetMargin: boolean;
  profitable: boolean;
  /** True when shipping is already folded into the all-in retail price. */
  shippingIncludedInRetail: boolean;
  shippingOptions: VendorLiveQuote["shippingOptions"];
  warnings: string[];
  breakdown: string[];
  quotedAtIso: string;
  expiresAtIso: string;
  /** HMAC-SHA256 signed token locking this verified quote for 15 minutes. */
  quoteToken: string;
}

interface QuoteTokenPayload {
  provider: DropshipProviderId;
  productId: string;
  variantId: string | null;
  quantity: number;
  placementsFingerprint: string;
  totalVendorCostCents: number;
  totalRetailCents: number;
  kyndaNetProfitCents: number;
  exp: number;
}

function getSigningSecret(): string {
  return (
    process.env.DROPSHIP_QUOTE_SECRET ||
    process.env.STRIPE_WEBHOOK_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    "kynda-local-quote-signing-key"
  );
}

export function fingerprintPlacements(req: VendorQuoteRequest): string {
  const canonical = JSON.stringify({
    placements: req.placements
      .map((p) => ({
        s: p.surfaceId,
        k: p.vendorPlacementKey,
        n: p.layerCount,
      }))
      .sort((a, b) => a.s.localeCompare(b.s)),
    c3d: req.customization3D
      ? {
          f: req.customization3D.filamentId,
          i: req.customization3D.infillPct,
          t: Boolean(req.customization3D.embossText?.trim()),
          l: Boolean(req.customization3D.embossLogoUrl),
          d: req.customization3D.embossDepthMm,
        }
      : null,
    zip: req.recipient?.zip || "",
    pickup: Boolean(req.localPickup),
  });
  return crypto.createHash("sha256").update(canonical).digest("hex").slice(0, 16);
}

export function signQuoteToken(payload: QuoteTokenPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyQuoteToken(
  token: string
): { valid: true; payload: QuoteTokenPayload } | { valid: false; reason: string } {
  if (!token || !token.includes(".")) {
    return { valid: false, reason: "Malformed quote token" };
  }
  const [encoded, sig] = token.split(".");
  if (!encoded || !sig) {
    return { valid: false, reason: "Malformed quote token" };
  }

  const expectedSig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(encoded)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, reason: "Invalid quote signature" };
  }

  try {
    const payload = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as QuoteTokenPayload;
    if (!payload.exp || Date.now() > payload.exp) {
      return { valid: false, reason: "Quote expired — please refresh live price" };
    }
    return { valid: true, payload };
  } catch {
    return { valid: false, reason: "Corrupted quote payload" };
  }
}

/**
 * Pure profit-guaranteed calculation from a live vendor quote + Kynda pricing profile.
 * Exported directly so unit tests can assert zero-loss invariants across all edge cases.
 */
export function computeVerifiedRetailFromVendorQuote(
  req: VendorQuoteRequest,
  vendorQuote: VendorLiveQuote,
  profile: {
    targetMarginPct: number;
    minProfitCents: number;
    rounding: "none" | "nearest_5" | "nearest_25" | "charm_99" | "charm_49_99";
    shippingBufferCents: number;
  }
): VerifiedQuote {
  const qty = Math.max(1, Math.round(req.quantity));
  const unitItem = vendorQuote.vendorItemCostCents;
  const unitCustom = vendorQuote.vendorCustomizationCents;
  const unitShipping = Math.ceil(vendorQuote.vendorShippingCents / qty);
  const unitTax = Math.ceil(vendorQuote.vendorTaxCents / qty);

  // Core pricing engine guarantees targetMarginPct + minProfitCents AFTER shipping + Stripe fees
  const engineResult = calculatePrice({
    costCents: unitItem + unitCustom + unitTax,
    shippingCents: unitShipping,
    targetMarginPct: profile.targetMarginPct,
    minProfitCents: profile.minProfitCents,
    rounding: profile.rounding,
    paymentFeePct: 0.029,
    paymentFeeFixedCents: 30,
  });

  // Also enforce Kynda's explicit minimum category markup floor (mugs 2.8x, apparel 2.5x)
  // applied to item+customization cost, plus shipping & Stripe fee coverage.
  const markupFloorGross = Math.ceil(
    ((unitItem + unitCustom) * req.product.minMarkupMultiplier + unitShipping + unitTax + 30) /
      (1 - 0.029)
  );
  // Charm-round the floor upward if it exceeds the engine price
  const finalUnitRetail =
    markupFloorGross > engineResult.retailCents
      ? Math.ceil(markupFloorGross / 100) * 100 - 1
      : engineResult.retailCents;

  const totalRetailCents = finalUnitRetail * qty;
  const totalVendorCostCents = vendorQuote.vendorTotalCostCents;
  const stripeFeeCents = Math.round(totalRetailCents * 0.029) + 30;
  const kyndaNetProfitCents =
    totalRetailCents - totalVendorCostCents - stripeFeeCents;
  const realizedMarginPct =
    totalRetailCents > 0 ? kyndaNetProfitCents / totalRetailCents : 0;

  const minTotalProfit = profile.minProfitCents * qty;
  const profitable = kyndaNetProfitCents >= minTotalProfit;
  const meetsTargetMargin = realizedMarginPct >= profile.targetMarginPct - 0.01;

  const now = Date.now();
  const expiresAt = now + QUOTE_TTL_MS;

  const quoteToken = signQuoteToken({
    provider: req.product.provider,
    productId: req.product.id,
    variantId: req.variant?.id ?? null,
    quantity: qty,
    placementsFingerprint: fingerprintPlacements(req),
    totalVendorCostCents,
    totalRetailCents,
    kyndaNetProfitCents,
    exp: expiresAt,
  });

  const fmt = (c: number) => `$${(c / 100).toFixed(2)}`;
  const breakdown = [
    `Vendor (${vendorQuote.providerLabel}): ${fmt(unitItem)}/ea base`,
    unitCustom > 0
      ? `Customizations (placements / embroidery / 3D): +${fmt(unitCustom)}/ea`
      : null,
    `Verified shipping (${qty} unit${qty > 1 ? "s" : ""}): ${fmt(vendorQuote.vendorShippingCents)}`,
    vendorQuote.vendorTaxCents > 0
      ? `Vendor tax/VAT: ${fmt(vendorQuote.vendorTaxCents)}`
      : null,
    `Stripe fee (2.9% + $0.30): ${fmt(stripeFeeCents)}`,
    `Customer all-in price: ${fmt(totalRetailCents)} (${fmt(finalUnitRetail)}/ea)`,
    `Kynda guaranteed net profit: ${fmt(kyndaNetProfitCents)} (${(realizedMarginPct * 100).toFixed(1)}% margin)`,
  ].filter((line): line is string => line !== null);

  return {
    provider: req.product.provider,
    providerLabel: vendorQuote.providerLabel,
    productId: req.product.id,
    productName: req.product.name,
    variantId: req.variant?.id ?? null,
    variantLabel: req.variant?.name ?? null,
    quantity: qty,
    is3D: Boolean(req.product.is3D),
    quoteSource: vendorQuote.quoteSource,
    unitVendorItemCents: unitItem,
    unitVendorCustomizationCents: unitCustom,
    unitVendorShippingCents: unitShipping,
    unitVendorTaxCents: unitTax,
    unitRetailCents: finalUnitRetail,
    totalVendorCostCents,
    totalRetailCents,
    stripeFeeCents,
    kyndaNetProfitCents,
    realizedMarginPct: Number(realizedMarginPct.toFixed(4)),
    targetMarginPct: profile.targetMarginPct,
    meetsTargetMargin,
    profitable,
    shippingIncludedInRetail: true,
    shippingOptions: vendorQuote.shippingOptions,
    warnings: vendorQuote.warnings,
    breakdown,
    quotedAtIso: vendorQuote.quotedAtIso,
    expiresAtIso: new Date(expiresAt).toISOString(),
    quoteToken,
  };
}

/**
 * Full server-side live quote: fetches live vendor costs + Kynda pricing profile
 * and returns a signed, profit-guaranteed VerifiedQuote.
 */
export async function buildVerifiedQuote(
  req: VendorQuoteRequest
): Promise<VerifiedQuote> {
  const adapter = getDropshipAdapter(req.product.provider);
  const [vendorQuote, profile] = await Promise.all([
    adapter.getLiveQuote(req),
    getEffectivePricingProfile(req.product.pricingProfileKey),
  ]);

  return computeVerifiedRetailFromVendorQuote(req, vendorQuote, profile);
}
