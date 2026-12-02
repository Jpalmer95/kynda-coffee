import { NextRequest, NextResponse } from "next/server";
import { PRODUCT_MARKUP } from "@/lib/printful/catalog";
import { findDropshipProduct } from "@/lib/dropship/providers";
import { buildVerifiedQuote } from "@/lib/dropship/quote-validator";

/**
 * POST /api/printful/estimate
 *
 * Upgraded to delegate to the live multi-vendor quote validator (`buildVerifiedQuote`),
 * verifying real Printful customization costs + live shipping while remaining 100%
 * backwards-compatible with existing response fields.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { product_id, variant_id, recipient, placements, quantity } = body;

    if (!product_id) {
      return NextResponse.json(
        { error: "product_id is required" },
        { status: 400 }
      );
    }

    const product = findDropshipProduct(String(product_id));
    if (!product) {
      return NextResponse.json({ error: "Product not found" }, { status: 404 });
    }

    const variant = variant_id
      ? product.variants.find(
          (v) =>
            v.id === String(variant_id) ||
            String(v.vendorVariantId) === String(variant_id)
        )
      : product.variants[0];

    const verified = await buildVerifiedQuote({
      product,
      variant: variant ?? null,
      quantity: Math.max(1, Number(quantity) || 1),
      placements: Array.isArray(placements) ? placements : [],
      recipient: recipient?.zip
        ? {
            country_code: recipient.country_code || "US",
            state_code: recipient.state_code || "",
            city: recipient.city || "",
            zip: recipient.zip,
          }
        : null,
    });

    const markup =
      (PRODUCT_MARKUP as Record<string, { multiplier: number }>)[product.category] ?? {
        multiplier: product.minMarkupMultiplier,
      };

    return NextResponse.json({
      product_id: product.id,
      product_name: product.name,
      provider: verified.provider,
      quote_source: verified.quoteSource,
      quote_token: verified.quoteToken,
      variant: variant
        ? { id: variant.vendorVariantId, size: variant.size, color: variant.colorName }
        : null,
      product_base_cents: verified.unitVendorItemCents,
      customization_cents: verified.unitVendorCustomizationCents,
      shipping_buffer_cents: verified.unitVendorShippingCents,
      retail_cents: verified.unitRetailCents,
      estimated_markup: markup.multiplier,
      estimated_profit_cents: Math.max(0, verified.kyndaNetProfitCents),
      shipping_options: verified.shippingOptions.map((o) => ({
        id: o.id,
        name: o.name,
        rate_cents: o.rateCents,
        currency: o.currency,
        min_delivery_days: o.minDeliveryDays,
        max_delivery_days: o.maxDeliveryDays,
      })),
      warnings: verified.warnings,
      pricing: {
        target_margin_pct: verified.targetMarginPct,
        realized_margin_pct: verified.realizedMarginPct,
        unit_cost_cents:
          verified.unitVendorItemCents +
          verified.unitVendorCustomizationCents +
          verified.unitVendorShippingCents,
        payment_fee_cents: verified.stripeFeeCents,
        meets_target: verified.meetsTargetMargin,
        profitable: verified.profitable,
        breakdown: verified.breakdown,
      },
    });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
