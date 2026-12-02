import { NextRequest, NextResponse } from "next/server";
import { stripe } from "@/lib/stripe/client";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/send";
import { sendSms } from "@/lib/sms/twilio";
import { orderConfirmationSms, optInWelcomeSms } from "@/lib/sms/templates";
import Stripe from "stripe";

export const dynamic = "force-dynamic";

const endpointSecret = process.env.STRIPE_WEBHOOK_SECRET;

// Loyalty earning rate: 1 point per dollar spent
const POINTS_PER_DOLLAR = 1;

export async function POST(req: NextRequest) {
  if (!endpointSecret) {
    console.error("STRIPE_WEBHOOK_SECRET not set");
    return NextResponse.json({ error: "Webhook not configured" }, { status: 500 });
  }

  const payload = await req.text();
  const sig = req.headers.get("stripe-signature");

  if (!sig) {
    return NextResponse.json({ error: "Missing signature" }, { status: 400 });
  }

  let event: Stripe.Event;
  try {
    event = stripe().webhooks.constructEvent(payload, sig, endpointSecret);
  } catch (err: any) {
    console.error("Webhook signature verification failed:", err.message);
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  // Idempotency guard: ignore duplicate Stripe event deliveries once
  // stripe_webhook_events table (migration 058) is present.
  try {
    const { error: dedupErr } = await supabaseAdmin()
      .from("stripe_webhook_events")
      .insert({ event_id: event.id, event_type: event.type });
    if (dedupErr) {
      // Postgres unique violation (23505) = already processed
      if (dedupErr.code === "23505") {
        console.log(`[Stripe Webhook] Duplicate event ${event.id} ignored`);
        return NextResponse.json({ received: true, duplicate: true });
      }
      // If table doesn't exist yet (42P01), log and continue gracefully
      if (dedupErr.code !== "42P01") {
        console.warn("[Stripe Webhook] Idempotency insert warning:", dedupErr.message);
      }
    }
  } catch {
    // Non-fatal fallback
  }

  if (event.type === "checkout.session.completed") {
    const session = event.data.object as Stripe.Checkout.Session;
    if (session.mode === "subscription") {
      await handleSubscriptionCheckoutCompleted(session);
    } else {
      await handleCheckoutCompleted(session);
    }
  }

  if (event.type === "checkout.session.async_payment_succeeded") {
    const session = event.data.object as Stripe.Checkout.Session;
    if (session.mode === "subscription") {
      await handleSubscriptionCheckoutCompleted(session);
    } else {
      await handleCheckoutCompleted(session);
    }
  }

  if (event.type === "invoice.payment_succeeded") {
    const invoice = event.data.object as Stripe.Invoice;
    await handleInvoicePaymentSucceeded(invoice);
  }

  if (event.type === "customer.subscription.updated") {
    const subscription = event.data.object as Stripe.Subscription;
    await handleSubscriptionUpdated(subscription);
  }

  if (event.type === "customer.subscription.deleted") {
    const subscription = event.data.object as Stripe.Subscription;
    await handleSubscriptionDeleted(subscription);
  }

  return NextResponse.json({ received: true });
}

async function handleCheckoutCompleted(session: Stripe.Checkout.Session) {
  // Wallet payments (Apple Pay / Google Pay / Link) deliver the verified
  // email/name/phone via customer_details rather than the top-level
  // customer_email field, so prefer that.
  const details = session.customer_details;
  const email = session.customer_email || details?.email || null;
  if (!email) {
    console.error("No customer email in session", session.id);
    return;
  }

  // ── Mark the matching café / QR / menu order as PAID ──
  // Online orders are created `unpaid` then sent to Stripe. On successful
  // payment we flip the order to paid and backfill the customer's verified
  // name + phone from Stripe (these arrive automatically with Apple/Google
  // Pay, so the customer never had to type them up front).
  try {
    const db = supabaseAdmin();
    const { data: pendingOrder } = await db
      .from("orders")
      .select("id, order_number, fulfillment_metadata")
      .eq("stripe_checkout_session_id", session.id)
      .maybeSingle();

    if (pendingOrder) {
      const fm = (pendingOrder.fulfillment_metadata as Record<string, unknown>) || {};
      const verifiedName = details?.name?.trim();
      const verifiedPhone = details?.phone?.trim();
      const verifiedShipping = (session as any).shipping_details?.address
        ? {
            name: (session as any).shipping_details?.name ?? verifiedName ?? null,
            ...(session as any).shipping_details.address,
          }
        : null;
      await db
        .from("orders")
        .update({
          payment_status: "paid",
          payment_method: "stripe",
          paid_at: new Date().toISOString(),
          status: "confirmed",
          email,
          fulfillment_metadata: {
            ...fm,
            ...(verifiedName ? { customer_name: verifiedName } : {}),
            ...(verifiedPhone ? { customer_phone: verifiedPhone } : {}),
            ...(verifiedShipping ? { verified_shipping_address: verifiedShipping } : {}),
            // Preserve the sms_consent flag from the original order submission
            // so the KDS "ready" SMS only fires for customers who opted in.
            sms_consent: fm.sms_consent === true,
          },
          updated_at: new Date().toISOString(),
        })
        .eq("id", pendingOrder.id);
      console.log(`[Stripe Webhook] Marked order ${pendingOrder.id} paid (session ${session.id})`);

      // ── Customer SMS notifications (best-effort, never blocks) ──
      // Gated on the consent flag captured at checkout (A2P 10DLC). Sends:
      //  1. A one-time opt-in welcome text if this is the customer's first
      //     SMS consent (welcome flag flips so it never re-sends).
      //  2. The order confirmation text (approved campaign sample #1).
      if (fm.sms_consent === true && verifiedPhone) {
        const orderNumber = pendingOrder.order_number ?? "";
        // Confirmation text — fire and forget
        if (orderNumber) {
          sendSms({ to: verifiedPhone, body: orderConfirmationSms(orderNumber) })
            .catch((e) => console.error("[Stripe Webhook] Confirmation SMS failed:", e));
        }
        // One-time welcome text — only when the customer hasn't been welcomed yet
        if (fm.sms_welcomed !== true) {
          sendSms({ to: verifiedPhone, body: optInWelcomeSms() })
            .then(async (res) => {
              if (res.ok) {
                const { data: fresh } = await db
                  .from("orders")
                  .select("fulfillment_metadata")
                  .eq("id", pendingOrder.id)
                  .maybeSingle();
                const freshFm = (fresh?.fulfillment_metadata as Record<string, unknown>) ?? {};
                await db
                  .from("orders")
                  .update({ fulfillment_metadata: { ...freshFm, sms_welcomed: true } })
                  .eq("id", pendingOrder.id);
              }
            })
            .catch((e) => console.error("[Stripe Webhook] Welcome SMS failed:", e));
        }
      }

      // Persist SMS consent to the customer's profile now that we have their
      // real email from Stripe. The consent flag traveled with the order
      // metadata; now we can link it to an actual user account.
      if (fm.sms_consent === true && email) {
        const now = new Date().toISOString();
        // Persist SMS consent to profile + customer records (best-effort)
        (async () => {
          try {
            await db.from("profiles")
              .update({
                sms_opt_in: true,
                sms_opt_in_at: now,
                updated_at: now,
                ...(verifiedPhone ? { phone: verifiedPhone } : {}),
              })
              .eq("email", email.toLowerCase());
          } catch (e) {
            console.error("[Stripe Webhook] SMS consent profile persist failed:", e);
          }
          try {
            await db.from("customers")
              .update({ sms_opt_in: true, ...(verifiedPhone ? { phone: verifiedPhone } : {}) })
              .eq("email", email.toLowerCase());
          } catch (e) {
            console.error("[Stripe Webhook] SMS consent customer persist failed:", e);
          }
        })();
      }
    }
  } catch (orderErr) {
    console.error("[Stripe Webhook] Failed to mark order paid", orderErr);
    // Non-fatal — payment succeeded; admin can reconcile manually.
  }

  const metadata = session.metadata ?? {};

  // ── Gift card REDEMPTION: deduct balance after confirmed payment ──
  // When a customer uses a gift card at checkout, the discount was already
  // applied to the Stripe session. Now that payment succeeded, deduct the
  // actual balance from the gift card so it can't be reused.
  if (metadata.gift_card_redeem_id) {
    try {
      const db = supabaseAdmin();
      const { data: card } = await db
        .from("gift_cards")
        .select("id, balance_cents, status")
        .eq("id", metadata.gift_card_redeem_id)
        .single();

      if (card && card.status === "active") {
        const redeemAmount = parseInt(metadata.discount_cents ?? "0", 10) || card.balance_cents;
        const newBalance = Math.max(0, card.balance_cents - redeemAmount);
        await db
          .from("gift_cards")
          .update({
            balance_cents: newBalance,
            status: newBalance <= 0 ? "redeemed" : "active",
            redeemed_at: new Date().toISOString(),
          })
          .eq("id", card.id);
        console.log(`[Stripe Webhook] Redeemed gift card ${card.id}: ${card.balance_cents} → ${newBalance}`);
      }
    } catch (redeemErr) {
      console.error("[Stripe Webhook] Gift card redemption failed:", redeemErr);
    }
  }

  // ── Gift card purchase: activate on confirmed payment ──
  // Cards are created pending_payment; only a completed checkout makes them
  // spendable. The recipient gets their code by email on activation.
  if (metadata.gift_card_id) {
    try {
      const db = supabaseAdmin();
      const { data: card } = await db
        .from("gift_cards")
        .update({ status: "active", purchaser_email: email })
        .eq("id", metadata.gift_card_id)
        .in("status", ["pending_payment", "active"]) // idempotent
        .select("code, amount_cents, recipient_email, message")
        .maybeSingle();
      if (card) {
        console.log(`[Stripe Webhook] Activated gift card ${card.code}`);
        const to = card.recipient_email || email;
        sendEmail({
          to,
          subject: `You've received a $${(card.amount_cents / 100).toFixed(0)} Kynda Coffee gift card!`,
          html: `
            <div style="font-family:Georgia,serif;color:#2b2b2b">
              <h2 style="color:#b5572f">Kynda Coffee Gift Card</h2>
              <p>Value: <strong>$${(card.amount_cents / 100).toFixed(2)}</strong></p>
              <p style="font-size:24px;letter-spacing:3px"><strong>${card.code}</strong></p>
              ${card.message ? `<p style="white-space:pre-wrap;border-left:3px solid #e7ddcd;padding-left:12px">${String(card.message).replace(/</g, "&lt;")}</p>` : ""}
              <p>Redeem at checkout on kyndacoffee.com or in store.</p>
            </div>`,
        }).catch((e) => console.error("[Stripe Webhook] Gift card email failed:", e));
      }
    } catch (gcErr) {
      console.error("[Stripe Webhook] Gift card activation failed:", gcErr);
    }
  }

  const subtotalCents = parseInt(metadata.subtotal_cents ?? "0", 10);
  const loyaltyPointsRedeemed = parseInt(metadata.loyalty_points_redeemed ?? "0", 10);
  const loyaltyValueCents = parseInt(metadata.loyalty_value_cents ?? "0", 10);

  // ── Multi-Vendor Custom Dropship & Printful Fulfillment ──
  // Authoritative path: load `custom_fulfillment_items` (including uploaded 300-DPI
  // printfile URLs & 3D specs) from `orders.fulfillment_metadata` and dispatch each
  // item to its vendor adapter (Printful / Printify / Gelato / Slant 3D / Craftcloud /
  // In-House Fab) using the Stripe-verified shipping address.
  let handledByMultiVendor = false;
  if (metadata.source === "merch-checkout" || metadata.order_type === "custom_dropship_merch") {
    try {
      const db = supabaseAdmin();
      const orderLookup = metadata.kynda_order_id
        ? db
            .from("orders")
            .select("id, order_number, fulfillment_metadata")
            .eq("id", metadata.kynda_order_id)
            .maybeSingle()
        : db
            .from("orders")
            .select("id, order_number, fulfillment_metadata")
            .eq("stripe_checkout_session_id", session.id)
            .maybeSingle();

      const { data: customOrder } = await orderLookup;
      const fm = ((customOrder?.fulfillment_metadata as Record<string, unknown>) || {}) as Record<
        string,
        any
      >;
      const customItems = Array.isArray(fm.custom_fulfillment_items)
        ? fm.custom_fulfillment_items
        : [];

      const shipping = (session as any).shipping_details || (session as any).shipping;
      const addr = shipping?.address;

      if (customOrder && customItems.length > 0 && addr?.line1 && addr?.city && addr?.postal_code) {
        const { findDropshipProduct, getDropshipAdapter } = await import(
          "@/lib/dropship/providers"
        );
        const submissions: Array<Record<string, unknown>> = [];
        let firstPrintfulId: string | null = null;

        for (let idx = 0; idx < customItems.length; idx++) {
          const ci = customItems[idx];
          const product = findDropshipProduct(ci.product_id);
          if (!product) {
            submissions.push({
              product_id: ci.product_id,
              provider: ci.provider,
              status: "failed",
              error: "Catalog product not found",
            });
            continue;
          }
          const variant =
            product.variants.find(
              (v) =>
                v.id === ci.variant_id ||
                String(v.vendorVariantId) === String(ci.vendor_variant_id)
            ) ?? product.variants[0];

          const adapter = getDropshipAdapter(product.provider);
          const result = await adapter.submitOrder({
            externalOrderId: `${customOrder.order_number || customOrder.id}-${idx + 1}`,
            product,
            variant: variant ?? null,
            quantity: Number(ci.quantity) || 1,
            retailPriceCents: Number(ci.unit_retail_cents) || 0,
            placements: Array.isArray(ci.placements) ? ci.placements : [],
            customization3D: ci.customization_3d ?? null,
            confirm: true,
            recipient: {
              name: shipping.name || details?.name || email.split("@")[0],
              email,
              phone: details?.phone || undefined,
              address1: addr.line1,
              address2: addr.line2 || "",
              city: addr.city,
              state_code: addr.state || "",
              zip: addr.postal_code,
              country_code: addr.country || "US",
            },
          });

          if (product.provider === "printful" && result.vendorOrderId && !firstPrintfulId) {
            firstPrintfulId = result.vendorOrderId;
          }
          submissions.push({
            product_id: product.id,
            provider: result.provider,
            vendor_order_id: result.vendorOrderId,
            status: result.status,
            error: result.error ?? null,
            submitted_at: new Date().toISOString(),
          });
        }

        await db
          .from("orders")
          .update({
            status: "processing",
            payment_status: "paid",
            paid_at: new Date().toISOString(),
            ...(firstPrintfulId ? { printful_order_id: firstPrintfulId } : {}),
            shipping_address: {
              name: shipping.name || details?.name || null,
              ...addr,
            },
            fulfillment_metadata: {
              ...fm,
              vendor_submissions: submissions,
              confirmed_at: new Date().toISOString(),
            },
            updated_at: new Date().toISOString(),
          })
          .eq("id", customOrder.id);

        handledByMultiVendor = true;
        console.log(
          `[Stripe Webhook] Dispatched ${submissions.length} multi-vendor custom item(s) for order ${customOrder.order_number}`
        );

        try {
          const { sendEmail: sendMerchEmail } = await import("@/lib/email/service");
          await sendMerchEmail({
            to: email,
            subject: "Your Kynda custom order is confirmed! 🎨",
            template: "order-confirmation",
            data: {
              customer_name: details?.name || email.split("@")[0],
              order_type: "merch",
              printful_order_id: firstPrintfulId || customOrder.order_number,
            },
          });
        } catch (emailErr) {
          console.warn("[Stripe Webhook] Custom order confirmation email failed:", emailErr);
        }
      }
    } catch (mvErr) {
      console.error("[Stripe Webhook] Multi-vendor custom dispatch error:", mvErr);
    }
  }

  // Legacy Printful draft confirmation fallback (only if not handled above)
  const printfulDraftId = handledByMultiVendor ? "" : metadata.printful_draft_id;

  if (printfulDraftId) {
    try {
      const { confirmOrder, updateOrderRecipient } = await import("@/lib/printful/client");

      const shipping = (session as any).shipping_details || (session as any).shipping;
      const addr = shipping?.address;
      if (addr?.line1 && addr?.city && addr?.postal_code) {
        try {
          await updateOrderRecipient(Number(printfulDraftId), {
            name: shipping.name || details?.name || email.split("@")[0],
            address1: addr.line1,
            address2: addr.line2 || undefined,
            city: addr.city,
            state_code: addr.state || "",
            zip: addr.postal_code,
            country_code: addr.country || "US",
            email,
            phone: details?.phone || undefined,
          } as any);
        } catch (addrErr: any) {
          console.error(`[Stripe Webhook] Failed to sync shipping address to Printful ${printfulDraftId}:`, addrErr?.message);
        }
      }

      await confirmOrder(Number(printfulDraftId));
      console.log(`[Stripe Webhook] Confirmed legacy Printful order ${printfulDraftId}`);

      const kyndaOrderId = metadata.kynda_order_id;
      if (kyndaOrderId) {
        const db = supabaseAdmin();
        const { data: existing } = await db
          .from("orders")
          .select("fulfillment_metadata")
          .eq("id", kyndaOrderId)
          .maybeSingle();
        if (existing) {
          await db
            .from("orders")
            .update({
              status: "processing",
              payment_status: "paid",
              paid_at: new Date().toISOString(),
              printful_order_id: String(printfulDraftId),
              fulfillment_metadata: {
                ...((existing.fulfillment_metadata as Record<string, unknown>) || {}),
                printful_order_id: Number(printfulDraftId),
                confirmed_at: new Date().toISOString(),
              },
            })
            .eq("id", kyndaOrderId);
        }
      }

      try {
        const { sendEmail: sendLegacyEmail } = await import("@/lib/email/service");
        await sendLegacyEmail({
          to: email,
          subject: "Your Kynda merch order is confirmed! 🎨",
          template: "order-confirmation",
          data: {
            customer_name: metadata.customer_name || email.split("@")[0],
            order_type: "merch",
            printful_order_id: printfulDraftId,
          },
        });
      } catch (emailErr) {
        console.warn("[Stripe Webhook] Merch confirmation email failed:", emailErr);
      }
    } catch (pfErr: any) {
      console.error("[Stripe Webhook] Printful confirmation failed:", pfErr.message);
    }
  }

  // Calculate amount paid (after discounts, loyalty, etc.)
  const amountTotalCents = session.amount_total ?? 0;

  // Find or create customer
  let { data: customer } = await supabaseAdmin()
    .from("customers")
    .select("id, loyalty_points, loyalty_tier, total_spent_cents, total_orders")
    .eq("email", email)
    .single();

  if (!customer) {
    const { data: newCustomer } = await supabaseAdmin()
      .from("customers")
      .insert({
        email,
        loyalty_points: 0,
        loyalty_tier: "bronze",
      })
      .select("id, loyalty_points, loyalty_tier, total_spent_cents, total_orders")
      .single();
    customer = newCustomer;
  }

  if (!customer) {
    console.error("Could not find or create customer for loyalty", email);
    return;
  }

  const currentPoints = customer.loyalty_points ?? 0;
  let newPoints = currentPoints;
  const transactions: Array<{ points: number; type: string; description: string }> = [];

  // Deduct redeemed points
  if (loyaltyPointsRedeemed > 0) {
    newPoints -= loyaltyPointsRedeemed;
    transactions.push({
      points: -loyaltyPointsRedeemed,
      type: "redeemed",
      description: `Redeemed ${loyaltyPointsRedeemed} points at checkout`,
    });
  }

  // Award earned points based on amount actually paid (net of discounts)
  // We use amount_total because that's what the customer actually paid
  const earnedPoints = Math.floor((amountTotalCents / 100) * POINTS_PER_DOLLAR);
  if (earnedPoints > 0) {
    newPoints += earnedPoints;
    transactions.push({
      points: earnedPoints,
      type: "earned",
      description: `Earned ${earnedPoints} points from order #${session.id.slice(-8)}`,
    });
  }

  // Update customer
  const newTotalSpent = (customer.total_spent_cents ?? 0) + amountTotalCents;
  const newTotalOrders = (customer.total_orders ?? 0) + 1;

  // Determine tier
  const tier = computeTier(newPoints, newTotalSpent);

  await supabaseAdmin()
    .from("customers")
    .update({
      loyalty_points: newPoints,
      loyalty_tier: tier,
      total_spent_cents: newTotalSpent,
      total_orders: newTotalOrders,
      last_order_at: new Date().toISOString(),
    })
    .eq("id", customer.id);

  // Record transactions
  for (const tx of transactions) {
    await supabaseAdmin().from("loyalty_transactions").insert({
      customer_id: customer.id,
      customer_email: email,
      points: Math.abs(tx.points),
      type: tx.type,
      description: tx.description,
    });
  }

  console.log(`Loyalty updated for ${email}: ${currentPoints} -> ${newPoints} (tier: ${tier})`);
}

async function handleSubscriptionCheckoutCompleted(session: Stripe.Checkout.Session) {
  const email = session.customer_email;
  const metadata = session.metadata ?? {};
  const subscriptionId = session.subscription as string;

  if (!email || !subscriptionId) {
    console.error("Missing email or subscription id", session.id);
    return;
  }

  // Find or create customer
  let { data: customer } = await supabaseAdmin()
    .from("customers")
    .select("id")
    .eq("email", email)
    .single();

  if (!customer) {
    const { data: newCustomer } = await supabaseAdmin()
      .from("customers")
      .insert({ email })
      .select("id")
      .single();
    customer = newCustomer;
  }

  if (!customer) {
    console.error("Could not find/create customer for subscription", email);
    return;
  }

  // Insert subscription record
  const productId = metadata.kynda_product_id;
  const frequency = metadata.frequency || "monthly";
  const grind = metadata.grind || null;

  await supabaseAdmin()
    .from("subscriptions")
    .insert({
      customer_id: customer.id,
      product_id: productId,
      stripe_subscription_id: subscriptionId,
      status: "active",
      grind,
      frequency,
      next_delivery_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    });

  console.log(`Subscription created for ${email}: ${subscriptionId}`);
}

async function handleInvoicePaymentSucceeded(invoice: Stripe.Invoice) {
  const subscriptionId = invoice.subscription as string;
  if (!subscriptionId) return;

  // Update next delivery date based on invoice period end
  const periodEnd = invoice.lines?.data[0]?.period?.end;
  if (periodEnd) {
    await supabaseAdmin()
      .from("subscriptions")
      .update({
        next_delivery_at: new Date(periodEnd * 1000).toISOString(),
        status: "active",
      })
      .eq("stripe_subscription_id", subscriptionId);
  }
}

async function handleSubscriptionUpdated(subscription: Stripe.Subscription) {
  const statusMap: Record<string, string> = {
    active: "active",
    paused: "paused",
    canceled: "cancelled",
    unpaid: "past_due",
    trialing: "trialing",
  };

  const mappedStatus = statusMap[subscription.status] || subscription.status;

  await supabaseAdmin()
    .from("subscriptions")
    .update({
      status: mappedStatus,
      cancelled_at: subscription.canceled_at ? new Date(subscription.canceled_at * 1000).toISOString() : null,
    })
    .eq("stripe_subscription_id", subscription.id);
}

async function handleSubscriptionDeleted(subscription: Stripe.Subscription) {
  await supabaseAdmin()
    .from("subscriptions")
    .update({
      status: "cancelled",
      cancelled_at: new Date().toISOString(),
    })
    .eq("stripe_subscription_id", subscription.id);
}

function computeTier(points: number, totalSpentCents: number): string {
  // Tier based on total lifetime spend
  const totalSpentDollars = totalSpentCents / 100;
  if (totalSpentDollars >= 500) return "kynda-vip";
  if (totalSpentDollars >= 200) return "gold";
  if (totalSpentDollars >= 75) return "silver";
  return "bronze";
}
