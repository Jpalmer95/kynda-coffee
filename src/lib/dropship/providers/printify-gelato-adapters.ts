/**
 * Printify & Gelato Multi-Vendor 2D POD Adapters
 *
 * Enables sourcing custom merch from Printify's 2,000+ blueprint marketplace
 * or Gelato's localized 32-country print network alongside Printful — all
 * feeding live cost + shipping into Kynda's profit-guaranteed pricing engine.
 */

import type {
  DropshipProviderAdapter,
  VendorLiveQuote,
  VendorOrderRequest,
  VendorOrderResult,
  VendorQuoteRequest,
} from "../types";

function computePlacementSurcharges(req: VendorQuoteRequest): number {
  let surcharge = 0;
  for (const p of req.placements) {
    if (p.layerCount <= 0) continue;
    const spec = req.product.surfaces.find((s) => s.surfaceId === p.surfaceId);
    if (!spec) continue;
    if (!spec.includedInBaseCost) surcharge += spec.extraPlacementSurchargeCents;
    surcharge += spec.digitizationFeeCents;
  }
  return surcharge;
}

export class PrintifyAdapter implements DropshipProviderAdapter {
  readonly id = "printify" as const;
  readonly name = "Printify";
  readonly supports3D = false;

  isConfigured(): boolean {
    const key = process.env.PRINTIFY_API_KEY;
    const shopId = process.env.PRINTIFY_SHOP_ID;
    return !!key && key.length > 8 && !!shopId;
  }

  async getLiveQuote(req: VendorQuoteRequest): Promise<VendorLiveQuote> {
    const nowIso = new Date().toISOString();
    const qty = Math.max(1, Math.round(req.quantity));
    const baseUnit =
      req.product.baseCostCents + (req.variant?.additionalCostCents ?? 0);
    const customizationUnit = computePlacementSurcharges(req);
    const warnings: string[] = [];

    if (this.isConfigured()) {
      try {
        const res = await fetch(
          `https://api.printify.com/v1/shops/${process.env.PRINTIFY_SHOP_ID}/orders/shipping.json`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${process.env.PRINTIFY_API_KEY!}`,
            },
            body: JSON.stringify({
              line_items: [
                {
                  blueprint_id: Number(req.product.vendorProductId),
                  variant_id: Number(
                    req.variant?.vendorVariantId ??
                      req.product.variants[0]?.vendorVariantId
                  ),
                  quantity: qty,
                },
              ],
              address_to: {
                country: req.recipient?.country_code || "US",
                region: req.recipient?.state_code || "TX",
                zip: req.recipient?.zip || "78657",
              },
            }),
            signal: AbortSignal.timeout(7000),
          }
        );

        if (res.ok) {
          const data = await res.json();
          const standardShipping =
            typeof data.standard === "number" ? data.standard : 475;
          return {
            provider: this.id,
            providerLabel: this.name,
            quoteSource: "live_vendor_api",
            vendorItemCostCents: baseUnit,
            vendorCustomizationCents: customizationUnit,
            vendorShippingCents: standardShipping,
            vendorTaxCents: 0,
            vendorTotalCostCents:
              (baseUnit + customizationUnit) * qty + standardShipping,
            shippingOptions: [
              {
                id: "printify_standard",
                name: "Printify Standard US",
                rateCents: standardShipping,
                currency: "USD",
                minDeliveryDays: 3,
                maxDeliveryDays: 6,
              },
              ...(typeof data.express === "number"
                ? [
                    {
                      id: "printify_express",
                      name: "Printify Express",
                      rateCents: data.express,
                      currency: "USD",
                      minDeliveryDays: 2,
                      maxDeliveryDays: 3,
                    },
                  ]
                : []),
            ],
            warnings,
            quotedAtIso: nowIso,
          };
        }
      } catch (err) {
        warnings.push(
          `Printify live shipping check failed (${err instanceof Error ? err.message : "error"}); using buffered estimate.`
        );
      }
    } else {
      warnings.push(
        "PRINTIFY_API_KEY / PRINTIFY_SHOP_ID not configured — showing buffered marketplace estimate."
      );
    }

    const bufferedBase = Math.ceil(baseUnit * 1.05);
    const shippingCents = 475 + Math.max(0, qty - 1) * 195;

    return {
      provider: this.id,
      providerLabel: this.name,
      quoteSource: "catalog_estimate_with_buffer",
      vendorItemCostCents: bufferedBase,
      vendorCustomizationCents: customizationUnit,
      vendorShippingCents: shippingCents,
      vendorTaxCents: 0,
      vendorTotalCostCents:
        (bufferedBase + customizationUnit) * qty + shippingCents,
      shippingOptions: [
        {
          id: "printify_standard_est",
          name: "Printify US Provider Standard (Est.)",
          rateCents: shippingCents,
          currency: "USD",
          minDeliveryDays: 3,
          maxDeliveryDays: 6,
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
        error: "PRINTIFY_API_KEY / PRINTIFY_SHOP_ID not configured",
      };
    }

    const hasFile = req.placements.some((p) => !!p.printFileUrl);
    if (!hasFile) {
      return {
        provider: this.id,
        vendorOrderId: "",
        status: "failed",
        error: "Printify order requires at least one uploaded printfile URL.",
      };
    }

    const res = await fetch(
      `https://api.printify.com/v1/shops/${process.env.PRINTIFY_SHOP_ID}/orders.json`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.PRINTIFY_API_KEY!}`,
        },
        body: JSON.stringify({
          external_id: req.externalOrderId,
          line_items: [
            {
              blueprint_id: Number(req.product.vendorProductId),
              variant_id: Number(
                req.variant?.vendorVariantId ??
                  req.product.variants[0]?.vendorVariantId
              ),
              quantity: req.quantity,
              print_areas: Object.fromEntries(
                req.placements
                  .filter((p) => p.printFileUrl)
                  .map((p) => [p.vendorPlacementKey, p.printFileUrl])
              ),
            },
          ],
          shipping_method: 1,
          send_shipping_notification: true,
          address_to: {
            first_name: req.recipient.name || "Kynda Customer",
            email: req.recipient.email,
            phone: req.recipient.phone,
            country: req.recipient.country_code || "US",
            region: req.recipient.state_code || "",
            address1: req.recipient.address1,
            address2: req.recipient.address2 || "",
            city: req.recipient.city,
            zip: req.recipient.zip,
          },
        }),
      }
    );

    if (!res.ok) {
      return {
        provider: this.id,
        vendorOrderId: "",
        status: "failed",
        error: `Printify API ${res.status}: ${await res.text().catch(() => res.statusText)}`,
      };
    }

    const data = await res.json();
    return {
      provider: this.id,
      vendorOrderId: String(data.id ?? ""),
      status: "confirmed",
      raw: data,
    };
  }
}

export class GelatoAdapter implements DropshipProviderAdapter {
  readonly id = "gelato" as const;
  readonly name = "Gelato";
  readonly supports3D = false;

  isConfigured(): boolean {
    const key = process.env.GELATO_API_KEY;
    return !!key && key.length > 8;
  }

  async getLiveQuote(req: VendorQuoteRequest): Promise<VendorLiveQuote> {
    const nowIso = new Date().toISOString();
    const qty = Math.max(1, Math.round(req.quantity));
    const baseUnit =
      req.product.baseCostCents + (req.variant?.additionalCostCents ?? 0);
    const customizationUnit = computePlacementSurcharges(req);
    const warnings: string[] = [];

    if (this.isConfigured()) {
      try {
        const res = await fetch("https://order.gelatoapis.com/v4/orders:quote", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-API-KEY": process.env.GELATO_API_KEY!,
          },
          body: JSON.stringify({
            orderReferenceId: `quote-${Date.now()}`,
            customerReferenceId: "kynda-studio",
            currency: "USD",
            allowMultipleQuotes: false,
            recipient: {
              country: req.recipient?.country_code || "US",
              state: req.recipient?.state_code || "TX",
              city: req.recipient?.city || "Horseshoe Bay",
              postCode: req.recipient?.zip || "78657",
              addressLine1: req.recipient?.address1 || "4909 RM 2147",
              firstName: "Kynda",
              lastName: "Guest",
            },
            products: [
              {
                itemReferenceId: "item-1",
                productUid: String(req.product.vendorProductId),
                quantity: qty,
                files: req.placements
                  .filter((p) => p.printFileUrl)
                  .map((p) => ({ type: p.vendorPlacementKey, url: p.printFileUrl })),
              },
            ],
          }),
          signal: AbortSignal.timeout(7000),
        });

        if (res.ok) {
          const data = await res.json();
          const quote = data.quotes?.[0];
          const prodPrice = Math.round(
            Number(quote?.products?.[0]?.price ?? baseUnit / 100) * 100
          );
          const methods = (quote?.shipmentMethods ?? []).map((m: any) => ({
            id: String(m.shipmentMethodUid),
            name: String(m.name),
            rateCents: Math.round(Number(m.price ?? 4.99) * 100),
            currency: "USD",
            minDeliveryDays: m.minDeliveryDays,
            maxDeliveryDays: m.maxDeliveryDays,
          }));
          const cheapestShip =
            methods.length > 0
              ? Math.min(...methods.map((m: any) => m.rateCents))
              : 499;
          return {
            provider: this.id,
            providerLabel: this.name,
            quoteSource: "live_vendor_api",
            vendorItemCostCents: prodPrice,
            vendorCustomizationCents: customizationUnit,
            vendorShippingCents: cheapestShip,
            vendorTaxCents: 0,
            vendorTotalCostCents:
              (prodPrice + customizationUnit) * qty + cheapestShip,
            shippingOptions: methods,
            warnings,
            quotedAtIso: nowIso,
          };
        }
      } catch (err) {
        warnings.push(
          `Gelato live quote failed (${err instanceof Error ? err.message : "error"}); using local-hub estimate.`
        );
      }
    } else {
      warnings.push("GELATO_API_KEY not configured — showing buffered local-hub estimate.");
    }

    const bufferedBase = Math.ceil(baseUnit * 1.05);
    const shippingCents = 466 + Math.max(0, qty - 1) * 150;
    return {
      provider: this.id,
      providerLabel: this.name,
      quoteSource: "catalog_estimate_with_buffer",
      vendorItemCostCents: bufferedBase,
      vendorCustomizationCents: customizationUnit,
      vendorShippingCents: shippingCents,
      vendorTaxCents: 0,
      vendorTotalCostCents:
        (bufferedBase + customizationUnit) * qty + shippingCents,
      shippingOptions: [
        {
          id: "gelato_local_standard",
          name: "Gelato Local-Hub Standard (Est.)",
          rateCents: shippingCents,
          currency: "USD",
          minDeliveryDays: 2,
          maxDeliveryDays: 5,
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
        error: "GELATO_API_KEY not configured",
      };
    }

    const res = await fetch("https://order.gelatoapis.com/v4/orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-KEY": process.env.GELATO_API_KEY!,
      },
      body: JSON.stringify({
        orderType: req.confirm ? "order" : "draft",
        orderReferenceId: req.externalOrderId,
        customerReferenceId: req.recipient.email || "kynda-guest",
        currency: "USD",
        shippingAddress: {
          firstName: req.recipient.name || "Kynda Customer",
          addressLine1: req.recipient.address1,
          addressLine2: req.recipient.address2 || "",
          city: req.recipient.city,
          state: req.recipient.state_code || "",
          postCode: req.recipient.zip,
          country: req.recipient.country_code || "US",
          email: req.recipient.email,
        },
        items: [
          {
            itemReferenceId: `${req.externalOrderId}-1`,
            productUid: String(req.product.vendorProductId),
            quantity: req.quantity,
            files: req.placements
              .filter((p) => p.printFileUrl)
              .map((p) => ({ type: p.vendorPlacementKey, url: p.printFileUrl })),
          },
        ],
      }),
    });

    if (!res.ok) {
      return {
        provider: this.id,
        vendorOrderId: "",
        status: "failed",
        error: `Gelato API ${res.status}: ${await res.text().catch(() => res.statusText)}`,
      };
    }

    const data = await res.json();
    return {
      provider: this.id,
      vendorOrderId: String(data.id ?? ""),
      status: req.confirm ? "confirmed" : "draft",
      raw: data,
    };
  }
}
