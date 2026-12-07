import { NextRequest, NextResponse } from "next/server";
import { stripe, STORE_CONFIG } from "@/lib/stripe/client";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getPosCatalog, mapPosCatalogItemToProduct } from "@/lib/pos/catalog";
import { rateLimit, getClientIp } from "@/lib/rate-limit";
import { sanitizeSameOriginUrl } from "@/lib/auth/security";
import { z } from "zod";

export const dynamic = "force-dynamic";

const subscribeSchema = z.object({
  product_id: z.string().min(1),
  email: z.string().email(),
  frequency: z.enum(["weekly", "biweekly", "monthly"]),
  grind: z.string().optional(),
  success_url: z.string().url(),
  cancel_url: z.string().url(),
});

const FREQUENCY_DISCOUNTS: Record<"weekly" | "biweekly" | "monthly", number> = {
  weekly: 0.05,
  biweekly: 0.08,
  monthly: 0.1,
};

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const limit = rateLimit(ip, { identifier: "subscriptions-create", windowMs: 60_000, maxRequests: 10 });
    if (!limit.success) {
      return NextResponse.json({ error: "Too many requests. Please try again shortly." }, { status: 429 });
    }

    const body = await req.json();
    const parsed = subscribeSchema.parse(body);

    // Resolve product from either legacy `products` table (bare UUID) or POS catalog ("pos:<uuid>")
    let product: { id: string; name: string; price_cents: number } | null = null;
    if (!parsed.product_id.startsWith("pos:")) {
      const { data: legacyProduct } = await supabaseAdmin()
        .from("products")
        .select("id, name, price_cents")
        .eq("id", parsed.product_id)
        .eq("is_active", true)
        .maybeSingle();
      if (legacyProduct) {
        product = {
          id: (legacyProduct as any).id,
          name: (legacyProduct as any).name,
          price_cents: (legacyProduct as any).price_cents,
        };
      }
    }

    if (!product) {
      try {
        const catalog = await getPosCatalog({ channel: "shop", includeModifiers: false, limit: 500 });
        for (const item of catalog.items) {
          const mapped = mapPosCatalogItemToProduct(item);
          if (mapped.id === parsed.product_id) {
            product = { id: mapped.id, name: mapped.name, price_cents: mapped.price_cents };
            break;
          }
        }
      } catch (posErr) {
        console.error("Subscription: failed to load POS catalog", posErr);
      }
    }

    if (!product || product.price_cents <= 0) {
      return NextResponse.json({ error: "Product not found" }, { status: 404 });
    }

    // Find or create customer
    let { data: customer } = await supabaseAdmin()
      .from("customers")
      .select("id")
      .eq("email", parsed.email)
      .single();

    if (!customer) {
      const { data: newCustomer } = await supabaseAdmin()
        .from("customers")
        .insert({ email: parsed.email })
        .select("id")
        .single();
      customer = newCustomer;
    }

    if (!customer) {
      return NextResponse.json({ error: "Could not create customer" }, { status: 500 });
    }

    // Map frequency to Stripe interval
    const intervalMap: Record<string, { interval: "week" | "month"; interval_count: number }> = {
      weekly: { interval: "week", interval_count: 1 },
      biweekly: { interval: "week", interval_count: 2 },
      monthly: { interval: "month", interval_count: 1 },
    };
    const stripeInterval = intervalMap[parsed.frequency];

    const basePriceCents = product.price_cents ?? 0;
    const discountRate = FREQUENCY_DISCOUNTS[parsed.frequency] ?? 0;
    const priceCents = Math.max(50, Math.round(basePriceCents * (1 - discountRate)));
    const productName = product.name ?? "Coffee Club";
    const productDescription = `${parsed.frequency} subscription${parsed.grind ? ` · ${parsed.grind}` : ""}`;

    // Create Stripe price for subscription
    const stripePrice = await stripe().prices.create({
      currency: STORE_CONFIG.currency,
      unit_amount: priceCents,
      recurring: {
        interval: stripeInterval.interval,
        interval_count: stripeInterval.interval_count,
      },
      product_data: {
        name: `${productName} — ${productDescription}`,
      },
    } as any);

    const safeSuccessBase = sanitizeSameOriginUrl(parsed.success_url, "/account/subscriptions?subscribed=true");
    const successSep = safeSuccessBase.includes("?") ? "&" : "?";
    const safeCancelUrl = sanitizeSameOriginUrl(parsed.cancel_url, "/shop");

    // Create checkout session in subscription mode
    const session = await stripe().checkout.sessions.create({
      mode: "subscription",
      customer_email: parsed.email,
      shipping_address_collection: {
        allowed_countries: ["US"],
      },
      line_items: [
        {
          price: stripePrice.id,
          quantity: 1,
        },
      ],
      success_url: `${safeSuccessBase}${successSep}session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: safeCancelUrl,
      metadata: {
        kynda_product_id: parsed.product_id,
        kynda_customer_id: customer.id,
        frequency: parsed.frequency,
        grind: parsed.grind ?? "",
        source: "kynda-subscription",
      },
      subscription_data: {
        metadata: {
          kynda_product_id: parsed.product_id,
          kynda_customer_id: customer.id,
          frequency: parsed.frequency,
          grind: parsed.grind ?? "",
        },
      },
    } as any);

    return NextResponse.json({ url: session.url, session_id: session.id });
  } catch (err) {
    console.error("Subscription checkout error:", err);
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: "Invalid subscription request." }, { status: 400 });
    }
    return NextResponse.json({ error: "Subscription creation failed" }, { status: 500 });
  }
}
