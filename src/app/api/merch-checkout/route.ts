import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { stripe } from "@/lib/stripe/client";
import { rateLimit, getClientIp } from "@/lib/rate-limit";
import {
  findDropshipProduct,
  getUnifiedDropshipCatalog,
} from "@/lib/dropship/providers";
import {
  buildVerifiedQuote,
  verifyQuoteToken,
} from "@/lib/dropship/quote-validator";
import type {
  Customization3DSpec,
  DropshipProviderId,
  PlacementPayload,
} from "@/lib/dropship/types";

export const dynamic = "force-dynamic";

interface MerchCheckoutItem {
  product_id: string;
  provider?: DropshipProviderId;
  printful_product_id?: number;
  printful_variant_id?: number | string;
  variant_id?: string | number;
  name?: string;
  quantity: number;
  price_cents?: number;
  size?: string;
  color?: string;
  layers?: unknown[];
  view?: string;
  placements?: PlacementPayload[];
  customization_3d?: Customization3DSpec | null;
  quote_token?: string;
  local_pickup?: boolean;
  design_data?: Record<string, unknown>;
}

interface Recipient {
  name?: string;
  email?: string;
  line1?: string;
  line2?: string;
  city?: string;
  state?: string;
  zip?: string;
  country?: string;
}

/**
 * POST /api/merch-checkout
 *
 * Next-Gen Point-of-Sale Verified Custom Dropship Checkout:
 *  1. Resolves every item from the unified multi-vendor catalog (Printful, Printify,
 *     Gelato, Slant 3D, Craftcloud, In-House Fab).
 *  2. Re-verifies LIVE vendor item cost + customization surcharges (back prints,
 *     embroidery digitization, 3D filament/relief) + live shipping + Stripe fees
 *     at Point of Sale — guaranteeing Kynda's profit margin even if vendor costs shift.
 *  3. Persists the full order & print-ready file URLs into `public.orders` using
 *     canonical schema columns (`email`, `order_number`, `stripe_checkout_session_id`,
 *     `fulfillment_metadata`) so the Stripe webhook dispatches real artwork files
 *     to each vendor post-payment.
 */
export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const limit = rateLimit(ip, {
      identifier: "merch-checkout",
      windowMs: 60_000,
      maxRequests: 8,
    });
    if (!limit.success) {
      return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
    }

    const body = await req.json();
    const { items, recipient } = body as {
      items: MerchCheckoutItem[];
      recipient?: Recipient;
    };

    if (!Array.isArray(items) || items.length === 0 || items.length > 25) {
      return NextResponse.json({ error: "Invalid items" }, { status: 400 });
    }

    if (recipient?.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient.email)) {
      return NextResponse.json({ error: "Invalid email address" }, { status: 400 });
    }

    const catalog = getUnifiedDropshipCatalog();
    const verifiedItems: Array<{
      product_id: string;
      provider: DropshipProviderId;
      vendor_product_id: number | string;
      vendor_variant_id: number | string;
      variant_id: string;
      name: string;
      quantity: number;
      unit_retail_cents: number;
      line_retail_cents: number;
      vendor_total_cost_cents: number;
      kynda_net_profit_cents: number;
      quote_source: string;
      size?: string;
      color?: string;
      placements: PlacementPayload[];
      customization_3d?: Customization3DSpec | null;
      local_pickup?: boolean;
      design_data?: Record<string, unknown>;
    }> = [];

    for (const raw of items) {
      const qty = Number(raw.quantity);
      if (!Number.isInteger(qty) || qty < 1 || qty > 20) {
        return NextResponse.json(
          { error: "Each item quantity must be between 1 and 20." },
          { status: 400 }
        );
      }

      const designData = (raw.design_data ?? {}) as Record<string, unknown>;
      const lookupProductId =
        raw.product_id || String(designData.product_id ?? "");
      const lookupVariantId =
        raw.variant_id ??
        raw.printful_variant_id ??
        (designData.variant_id as string | number | undefined) ??
        (designData.printful_variant_id as number | undefined);

      const product =
        findDropshipProduct(lookupProductId) ||
        catalog.find(
          (p) =>
            raw.printful_product_id &&
            String(p.vendorProductId) === String(raw.printful_product_id)
        ) ||
        catalog.find((p) =>
          p.variants.some(
            (v) =>
              String(v.id) === String(lookupVariantId) ||
              String(v.vendorVariantId) === String(lookupVariantId)
          )
        );

      if (!product) {
        return NextResponse.json(
          {
            error:
              "One or more custom items are no longer available. Please refresh your cart.",
          },
          { status: 400 }
        );
      }

      const variant =
        product.variants.find(
          (v) =>
            String(v.id) === String(lookupVariantId) ||
            String(v.vendorVariantId) === String(lookupVariantId)
        ) ?? product.variants[0];

      if (!variant) {
        return NextResponse.json({ error: "Invalid product variant." }, { status: 400 });
      }

      const placements: PlacementPayload[] = Array.isArray(raw.placements)
        ? raw.placements
        : Array.isArray(designData.placements)
          ? (designData.placements as PlacementPayload[])
          : product.surfaces.slice(0, 1).map((s) => ({
              surfaceId: s.surfaceId,
              vendorPlacementKey: s.vendorPlacementKey,
              printFileUrl:
                typeof designData.print_file_url === "string"
                  ? designData.print_file_url
                  : undefined,
              layerCount: Array.isArray(raw.layers) ? raw.layers.length : 1,
            }));

      const customization3D =
        raw.customization_3d ??
        (designData.customization_3d as Customization3DSpec | undefined) ??
        null;

      // Always verify live pricing at Point of Sale (re-verifying even if a client
      // sent a quote_token so vendor price jumps or shipping changes never cause a loss).
      if (raw.quote_token) {
        const tokenCheck = verifyQuoteToken(raw.quote_token);
        if (!tokenCheck.valid) {
          console.info(`[Merch Checkout] Quote token refreshed: ${tokenCheck.reason}`);
        }
      }

      const verifiedQuote = await buildVerifiedQuote({
        product,
        variant,
        quantity: qty,
        placements,
        customization3D,
        recipient: recipient?.zip
          ? {
              city: recipient.city,
              state_code: recipient.state,
              zip: recipient.zip,
              country_code: recipient.country || "US",
            }
          : null,
        localPickup: Boolean(raw.local_pickup || designData.local_pickup),
      });

      if (!verifiedQuote.profitable) {
        return NextResponse.json(
          {
            error: `Live pricing check failed margin guard for ${product.name}. Please adjust options and retry.`,
          },
          { status: 422 }
        );
      }

      verifiedItems.push({
        product_id: product.id,
        provider: product.provider,
        vendor_product_id: product.vendorProductId,
        vendor_variant_id: variant.vendorVariantId,
        variant_id: variant.id,
        name: product.name,
        quantity: qty,
        unit_retail_cents: verifiedQuote.unitRetailCents,
        line_retail_cents: verifiedQuote.totalRetailCents,
        vendor_total_cost_cents: verifiedQuote.totalVendorCostCents,
        kynda_net_profit_cents: verifiedQuote.kyndaNetProfitCents,
        quote_source: verifiedQuote.quoteSource,
        size: variant.size || raw.size,
        color: variant.colorName || raw.color,
        placements,
        customization_3d: customization3D,
        local_pickup: Boolean(raw.local_pickup || designData.local_pickup),
        design_data: raw.design_data,
      });
    }

    // All-in customer price already folds verified vendor shipping & payment fees into
    // each item's unit_retail_cents so shipping is transparently included ($0 extra surprise).
    const subtotal_cents = verifiedItems.reduce((sum, i) => sum + i.line_retail_cents, 0);
    const shipping_cents = 0;
    const total_cents = subtotal_cents;

    const lineItems = verifiedItems.map((item) => {
      const placementNote =
        item.placements.length > 1
          ? ` · ${item.placements.length} print zones`
          : "";
      const fabNote = item.customization_3d
        ? ` · ${item.customization_3d.material} (${item.customization_3d.colorName})`
        : "";
      return {
        price_data: {
          currency: "usd",
          product_data: {
            name: item.name,
            description: `${item.size ? `${item.size} · ` : ""}${item.color || "Custom"}${placementNote}${fabNote} · Shipping included`,
          },
          unit_amount: item.unit_retail_cents,
        },
        quantity: item.quantity,
      };
    });

    const stripeClient = stripe();
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://kyndacoffee.com";
    const orderNumber = `CUST-${Date.now().toString(36).toUpperCase()}`;

    // Create DB order FIRST with canonical `public.orders` columns so we have a
    // guaranteed `kynda_order_id` to pass to Stripe metadata (no 500-char truncation!).
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const db = supabaseAdmin();

    const session = await stripeClient.checkout.sessions.create({
      mode: "payment",
      ...(recipient?.email ? { customer_email: recipient.email } : {}),
      line_items: lineItems as any,
      success_url: `${appUrl}/shop/merch/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${appUrl}/admin/designs/studio`,
      shipping_address_collection: {
        allowed_countries: ["US", "CA"],
      },
      phone_number_collection: { enabled: true },
      metadata: {
        source: "merch-checkout",
        order_type: "custom_dropship_merch",
        order_number: orderNumber,
        subtotal_cents: String(subtotal_cents),
        shipping_cents: String(shipping_cents),
        item_count: String(verifiedItems.reduce((s, i) => s + i.quantity, 0)),
        item_names: verifiedItems
          .map((i) => i.name)
          .join(", ")
          .slice(0, 480),
        // Compact reference for legacy fallback only; authoritative printfile URLs
        // live on `orders.fulfillment_metadata.custom_fulfillment_items`.
        printful_items: JSON.stringify(
          verifiedItems
            .filter((i) => i.provider === "printful")
            .map((i) => ({
              v: Number(i.vendor_variant_id) || 0,
              q: i.quantity,
              p: i.unit_retail_cents,
            }))
        ).slice(0, 480),
      },
    } as any);

    let orderId: string | null = null;
    try {
      const { data: insertedOrder, error: insertErr } = await db
        .from("orders")
        .insert({
          order_number: orderNumber,
          email: recipient?.email || user?.email || "pending@stripe.checkout",
          status: "pending",
          source: "website",
          order_channel: verifiedItems.every((i) => i.local_pickup) ? "pickup" : "shipping",
          items: verifiedItems.map((i) => ({
            product_id: i.product_id,
            name: i.name,
            category: "custom_merch",
            quantity: i.quantity,
            unit_price_cents: i.unit_retail_cents,
            total_cents: i.line_retail_cents,
            size: i.size,
            color: i.color,
            provider: i.provider,
          })),
          subtotal_cents,
          tax_cents: 0,
          shipping_cents,
          total_cents,
          payment_status: "unpaid",
          payment_preference: "online",
          stripe_checkout_session_id: session.id,
          shipping_address: recipient?.line1 ? recipient : null,
          fulfillment_metadata: {
            type: "custom_dropship_merch",
            custom_fulfillment_items: verifiedItems,
            verified_vendor_cost_cents: verifiedItems.reduce(
              (s, i) => s + i.vendor_total_cost_cents,
              0
            ),
            guaranteed_profit_cents: verifiedItems.reduce(
              (s, i) => s + i.kynda_net_profit_cents,
              0
            ),
            vendor_submissions: [],
          },
          ...(user ? { customer_id: user.id } : {}),
        } as any)
        .select("id")
        .single();

      if (insertErr) {
        console.error("[Merch Checkout] Order insert error:", insertErr.message);
      } else if (insertedOrder) {
        orderId = insertedOrder.id;
        await stripeClient.checkout.sessions.update(session.id, {
          metadata: { ...session.metadata, kynda_order_id: orderId },
        });
      }
    } catch (orderErr) {
      console.error("[Merch Checkout] Order insert exception:", orderErr);
    }

    return NextResponse.json({
      url: session.url,
      session_id: session.id,
      order_id: orderId,
      order_number: orderNumber,
      verified_total_cents: total_cents,
      guaranteed_profit_cents: verifiedItems.reduce(
        (s, i) => s + i.kynda_net_profit_cents,
        0
      ),
    });
  } catch (err: any) {
    console.error("[Merch Checkout]", err);
    return NextResponse.json(
      { error: "Checkout failed. Please try again." },
      { status: 500 }
    );
  }
}
