/**
 * Printful Live Dropship Adapter
 *
 * Uses Printful's `/orders/estimate-costs` + `/shipping/rates` endpoints to get
 * REAL, customization-aware wholesale cost (including back-print surcharges,
 * embroidery digitization fees, live carrier shipping, and vendor tax) BEFORE
 * the customer pays — eliminating static-price margin erosion.
 *
 * On order submission, attaches the actual composited 300-DPI printfile URLs
 * (`files: [{ type: placement, url }]`) so Printful manufactures the real design.
 */

import type {
  DropshipProviderAdapter,
  VendorLiveQuote,
  VendorOrderRequest,
  VendorOrderResult,
  VendorQuoteRequest,
  VendorShippingOption,
} from "../types";

const PRINTFUL_API = "https://api.printful.com";
// Public Kynda fallback sample image used ONLY when estimating Printful cost
// before the user's final composite PNG has been uploaded to Storage.
const ESTIMATE_PLACEHOLDER_FILE_URL =
  "https://kyndacoffee.com/images/logos/kynda-logo-black.png";

function parseDollarsToCents(val: unknown): number {
  const n = typeof val === "number" ? val : parseFloat(String(val ?? "0"));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100);
}

function buildPrintfulFiles(req: Pick<VendorQuoteRequest, "product" | "placements">, forEstimate = false) {
  const activePlacements =
    req.placements.length > 0
      ? req.placements
      : req.product.surfaces.slice(0, 1).map((s) => ({
          surfaceId: s.surfaceId,
          vendorPlacementKey: s.vendorPlacementKey,
          printFileUrl: undefined,
          layerCount: 1,
        }));

  return activePlacements
    .map((p) => {
      const surface = req.product.surfaces.find((s) => s.surfaceId === p.surfaceId);
      const placementKey = p.vendorPlacementKey || surface?.vendorPlacementKey || "default";
      const url = p.printFileUrl || (forEstimate ? ESTIMATE_PLACEHOLDER_FILE_URL : undefined);
      if (!url) return null;
      return {
        type: placementKey,
        url,
      };
    })
    .filter((f): f is { type: string; url: string } => f !== null);
}

/** Deterministic placement & digitization surcharge fallback when live API is unavailable. */
function estimateFallbackSurchargesCents(req: VendorQuoteRequest): number {
  let surcharge = 0;
  for (const p of req.placements) {
    if (p.layerCount <= 0) continue;
    const spec = req.product.surfaces.find((s) => s.surfaceId === p.surfaceId);
    if (!spec) continue;
    if (!spec.includedInBaseCost) {
      surcharge += spec.extraPlacementSurchargeCents;
    }
    if (spec.digitizationFeeCents > 0) {
      surcharge += spec.digitizationFeeCents;
    }
  }
  return surcharge;
}

export class PrintfulAdapter implements DropshipProviderAdapter {
  readonly id = "printful" as const;
  readonly name = "Printful";
  readonly supports3D = false;

  isConfigured(): boolean {
    const key = process.env.PRINTFUL_API_KEY;
    return !!key && key.length > 8 && !key.startsWith("your_");
  }

  async getLiveQuote(req: VendorQuoteRequest): Promise<VendorLiveQuote> {
    const nowIso = new Date().toISOString();
    const qty = Math.max(1, Math.round(req.quantity));
    const variantId = Number(
      req.variant?.vendorVariantId ?? req.product.variants[0]?.vendorVariantId ?? 0
    );
    const catalogUnitBase =
      req.product.baseCostCents + (req.variant?.additionalCostCents ?? 0);
    const fallbackCustomization = estimateFallbackSurchargesCents(req);
    const warnings: string[] = [];

    // Default US shipping destination for pre-checkout live estimates when ZIP isn't entered yet
    const recipient = {
      address1: req.recipient?.address1 || "4909 RM 2147",
      city: req.recipient?.city || "Horseshoe Bay",
      state_code: req.recipient?.state_code || "TX",
      country_code: req.recipient?.country_code || "US",
      zip: req.recipient?.zip || "78657",
    };
    const usingDefaultZip = !req.recipient?.zip;

    if (this.isConfigured() && variantId > 0) {
      const apiKey = process.env.PRINTFUL_API_KEY!;
      const files = buildPrintfulFiles(req, true);

      // 1) Fetch live carrier shipping options
      let shippingOptions: VendorShippingOption[] = [];
      try {
        const shipRes = await fetch(`${PRINTFUL_API}/shipping/rates`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            recipient: {
              country_code: recipient.country_code,
              state_code: recipient.state_code,
              city: recipient.city,
              zip: recipient.zip,
            },
            items: [{ variant_id: variantId, quantity: qty }],
          }),
          signal: AbortSignal.timeout(7000),
        });

        if (shipRes.ok) {
          const data = await shipRes.json();
          shippingOptions = (data.result ?? []).map((opt: any) => ({
            id: String(opt.id),
            name: String(opt.name),
            rateCents: parseDollarsToCents(opt.rate),
            currency: String(opt.currency || "USD"),
            minDeliveryDays: opt.minDeliveryDays ?? opt.min_delivery_days,
            maxDeliveryDays: opt.maxDeliveryDays ?? opt.max_delivery_days,
          }));
        }
      } catch (err) {
        warnings.push(
          `Printful shipping rate lookup fell back to buffer (${err instanceof Error ? err.message : "timeout"})`
        );
      }

      // 2) Call Printful `/orders/estimate-costs` with actual variant + placement files
      //    This returns the true customized subtotal + digitization + additional fees + shipping + tax!
      try {
        const estRes = await fetch(`${PRINTFUL_API}/orders/estimate-costs`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            recipient,
            items: [
              {
                variant_id: variantId,
                quantity: qty,
                files,
              },
            ],
          }),
          signal: AbortSignal.timeout(8000),
        });

        if (estRes.ok) {
          const data = await estRes.json();
          const costs = data.result?.costs;
          if (costs) {
            const subtotalTotal = parseDollarsToCents(costs.subtotal);
            const digitizationTotal = parseDollarsToCents(costs.digitization);
            const additionalFeeTotal = parseDollarsToCents(costs.additional_fee);
            const fulfillmentFeeTotal = parseDollarsToCents(costs.fulfillment_fee);
            const shippingTotal =
              parseDollarsToCents(costs.shipping) ||
              (shippingOptions.length > 0
                ? Math.min(...shippingOptions.map((o) => o.rateCents))
                : 499);
            const taxTotal =
              parseDollarsToCents(costs.tax) + parseDollarsToCents(costs.vat);

            // Split subtotal into base item vs extra customization surcharges cleanly
            const perUnitSubtotal = Math.round(subtotalTotal / qty);
            const extraCustomizationPerUnit = Math.round(
              (digitizationTotal + additionalFeeTotal + fulfillmentFeeTotal) / qty
            );

            // Protect against any anomaly where subtotal is smaller than known base
            const effectiveItemUnit = Math.max(perUnitSubtotal, catalogUnitBase);
            const customizationUnit =
              effectiveItemUnit > catalogUnitBase
                ? effectiveItemUnit - catalogUnitBase + extraCustomizationPerUnit
                : extraCustomizationPerUnit;
            const cleanBaseUnit =
              effectiveItemUnit > catalogUnitBase ? catalogUnitBase : effectiveItemUnit;

            if (usingDefaultZip) {
              warnings.push(
                "Live Printful cost verified using TX destination estimate — final shipping re-verified at checkout."
              );
            }

            return {
              provider: this.id,
              providerLabel: this.name,
              quoteSource: "live_vendor_api",
              vendorItemCostCents: cleanBaseUnit,
              vendorCustomizationCents: customizationUnit,
              vendorShippingCents: shippingTotal,
              vendorTaxCents: taxTotal,
              vendorTotalCostCents:
                (cleanBaseUnit + customizationUnit) * qty + shippingTotal + taxTotal,
              shippingOptions,
              warnings,
              quotedAtIso: nowIso,
            };
          }
        } else {
          warnings.push(`Printful live cost check returned HTTP ${estRes.status}; using buffered catalog floor.`);
        }
      } catch (err) {
        warnings.push(
          `Printful live cost check unavailable (${err instanceof Error ? err.message : "error"}); using buffered catalog floor.`
        );
      }

      // If we got live shipping rates even when estimate-costs failed, still use live shipping!
      if (shippingOptions.length > 0) {
        const cheapestShipping = Math.min(...shippingOptions.map((o) => o.rateCents));
        // Add a conservative 5% wholesale drift safety buffer when estimate-costs didn't answer
        const bufferedBase = Math.ceil(catalogUnitBase * 1.05);
        return {
          provider: this.id,
          providerLabel: this.name,
          quoteSource: "catalog_estimate_with_buffer",
          vendorItemCostCents: bufferedBase,
          vendorCustomizationCents: fallbackCustomization,
          vendorShippingCents: cheapestShipping,
          vendorTaxCents: 0,
          vendorTotalCostCents:
            (bufferedBase + fallbackCustomization) * qty + cheapestShipping,
          shippingOptions,
          warnings,
          quotedAtIso: nowIso,
        };
      }
    } else {
      warnings.push("PRINTFUL_API_KEY not configured — using catalog cost + 5% safety buffer.");
    }

    // Fully offline/unconfigured fallback with conservative shipping + 5% cost buffer
    const bufferedBase = Math.ceil(catalogUnitBase * 1.05);
    const fallbackShipping =
      req.product.category === "accessories"
        ? 399
        : req.product.category === "drinkware"
          ? 599
          : 549;
    const totalShipping = fallbackShipping + Math.max(0, qty - 1) * 175;

    return {
      provider: this.id,
      providerLabel: this.name,
      quoteSource: "catalog_estimate_with_buffer",
      vendorItemCostCents: bufferedBase,
      vendorCustomizationCents: fallbackCustomization,
      vendorShippingCents: totalShipping,
      vendorTaxCents: 0,
      vendorTotalCostCents:
        (bufferedBase + fallbackCustomization) * qty + totalShipping,
      shippingOptions: [
        {
          id: "STANDARD_BUFFER",
          name: "Standard Printful Shipping (Buffered)",
          rateCents: totalShipping,
          currency: "USD",
          minDeliveryDays: req.product.leadTimeDays.min,
          maxDeliveryDays: req.product.leadTimeDays.max,
        },
      ],
      warnings,
      quotedAtIso: nowIso,
    };
  }

  async submitOrder(req: VendorOrderRequest): Promise<VendorOrderResult> {
    if (!this.isConfigured()) {
      return {
        provider: this.id,
        vendorOrderId: "",
        status: "failed",
        error: "PRINTFUL_API_KEY is not configured",
      };
    }

    const variantId = Number(
      req.variant?.vendorVariantId ?? req.product.variants[0]?.vendorVariantId ?? 0
    );
    const files = buildPrintfulFiles(req, false);

    if (files.length === 0) {
      return {
        provider: this.id,
        vendorOrderId: "",
        status: "failed",
        error:
          "Refusing to submit blank Printful order: at least one printfile URL is required.",
      };
    }

    const res = await fetch(`${PRINTFUL_API}/orders`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.PRINTFUL_API_KEY!}`,
      },
      body: JSON.stringify({
        external_id: req.externalOrderId,
        confirm: !!req.confirm,
        recipient: {
          name: req.recipient.name || "Kynda Customer",
          email: req.recipient.email,
          phone: req.recipient.phone,
          address1: req.recipient.address1,
          address2: req.recipient.address2 || "",
          city: req.recipient.city,
          state_code: req.recipient.state_code || "",
          zip: req.recipient.zip,
          country_code: req.recipient.country_code || "US",
        },
        items: [
          {
            variant_id: variantId,
            quantity: req.quantity,
            retail_price: (req.retailPriceCents / 100).toFixed(2),
            files,
          },
        ],
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      return {
        provider: this.id,
        vendorOrderId: "",
        status: "failed",
        error: `Printful API ${res.status}: ${errText}`,
      };
    }

    const data = await res.json();
    const orderId = String(data.result?.id ?? "");
    return {
      provider: this.id,
      vendorOrderId: orderId,
      status: req.confirm ? "confirmed" : "draft",
      raw: data.result,
    };
  }
}
