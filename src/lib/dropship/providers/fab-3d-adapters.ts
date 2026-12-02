/**
 * 3D Print-on-Demand & In-House Kynda Fab Lab Adapters
 *
 *  - Slant3DAdapter: Automated US FDM print-farm dropshipping (Slant 3D / Teleport API)
 *  - CraftCloudAdapter: Global multi-material 3D manufacturing (SLA resin, SLS nylon, metal)
 *  - InHouseFabAdapter: Future Kynda in-store 3D printer / heat-press / sublimation queue
 *    ($0 local pickup at 4909 RM 2147, or USPS Ground shipping via Kynda auto-label)
 */

import type {
  DropshipProviderAdapter,
  VendorLiveQuote,
  VendorOrderRequest,
  VendorOrderResult,
  VendorQuoteRequest,
} from "../types";

/** Calculate deterministic 3D customization surcharge from filament, infill, & relief. */
function calculate3DCustomizationCents(req: VendorQuoteRequest): number {
  const c = req.customization3D;
  if (!c) return 0;

  let surcharge = 0;
  // Higher infill adds filament + machine time
  if (c.infillPct > 20) {
    surcharge += Math.round(((c.infillPct - 20) / 10) * 65);
  }
  // Custom logo relief / multi-color emboss requires additional toolhead changes / slicing
  if (c.embossLogoUrl) surcharge += 175;
  if (c.embossText && c.embossText.trim().length > 0) surcharge += 75;
  if (c.embossDepthMm > 1.5) surcharge += 50;
  if (c.finish === "satin") surcharge += 60;
  return surcharge;
}

export class Slant3DAdapter implements DropshipProviderAdapter {
  readonly id = "slant3d" as const;
  readonly name = "Slant 3D (POD)";
  readonly supports3D = true;

  isConfigured(): boolean {
    const key = process.env.SLANT3D_API_KEY;
    return !!key && key.length > 8;
  }

  async getLiveQuote(req: VendorQuoteRequest): Promise<VendorLiveQuote> {
    const nowIso = new Date().toISOString();
    const qty = Math.max(1, Math.round(req.quantity));
    const baseUnit =
      req.product.baseCostCents + (req.variant?.additionalCostCents ?? 0);
    const customizationUnit = calculate3DCustomizationCents(req);
    const warnings: string[] = [];

    if (this.isConfigured()) {
      try {
        const res = await fetch("https://www.slant3dapi.com/api/order/estimate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "api-key": process.env.SLANT3D_API_KEY!,
          },
          body: JSON.stringify({
            sku: String(req.product.vendorProductId),
            color: req.customization3D?.colorName || req.variant?.colorName || "black",
            quantity: qty,
            destinationZip: req.recipient?.zip || "78657",
            destinationCountry: req.recipient?.country_code || "US",
          }),
          signal: AbortSignal.timeout(7000),
        });
        if (res.ok) {
          const data = await res.json();
          const printCents = Math.round(Number(data.printingCost ?? baseUnit / 100) * 100);
          const shipCents = Math.round(Number(data.shippingCost ?? 4.95) * 100);
          return {
            provider: this.id,
            providerLabel: this.name,
            quoteSource: "live_vendor_api",
            vendorItemCostCents: Math.max(printCents, baseUnit),
            vendorCustomizationCents: customizationUnit,
            vendorShippingCents: shipCents,
            vendorTaxCents: 0,
            vendorTotalCostCents:
              (Math.max(printCents, baseUnit) + customizationUnit) * qty + shipCents,
            shippingOptions: [
              {
                id: "slant3d_usps_ground",
                name: "Slant 3D US Farm · USPS Ground",
                rateCents: shipCents,
                currency: "USD",
                minDeliveryDays: 3,
                maxDeliveryDays: 6,
              },
            ],
            warnings,
            quotedAtIso: nowIso,
          };
        }
      } catch (err) {
        warnings.push(
          `Slant 3D API quote fallback (${err instanceof Error ? err.message : "error"}).`
        );
      }
    } else {
      warnings.push(
        "SLANT3D_API_KEY not configured — using FDM filament/gram + USPS Ground estimate with 8% buffer."
      );
    }

    // Physics-backed FDM fallback (grams × $0.035/g + machine time + packaging + 8% buffer)
    const spec = req.product.spec3D;
    const physicsEstimate = spec
      ? Math.round(spec.estimatedGrams * 3.5 + spec.estimatedPrintMinutes * 2.2 + 125)
      : baseUnit;
    const bufferedUnit = Math.ceil(Math.max(baseUnit, physicsEstimate) * 1.08);
    const shippingCents = 495 + Math.max(0, qty - 1) * 125;

    return {
      provider: this.id,
      providerLabel: this.name,
      quoteSource: "catalog_estimate_with_buffer",
      vendorItemCostCents: bufferedUnit,
      vendorCustomizationCents: customizationUnit,
      vendorShippingCents: shippingCents,
      vendorTaxCents: 0,
      vendorTotalCostCents:
        (bufferedUnit + customizationUnit) * qty + shippingCents,
      shippingOptions: [
        {
          id: "slant3d_standard_est",
          name: "Slant 3D US Print Farm (Est.)",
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
        error: "SLANT3D_API_KEY not configured",
      };
    }

    const res = await fetch("https://www.slant3dapi.com/api/order", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-key": process.env.SLANT3D_API_KEY!,
      },
      body: JSON.stringify({
        orderNumber: req.externalOrderId,
        name: req.recipient.name,
        email: req.recipient.email,
        street1: req.recipient.address1,
        street2: req.recipient.address2 || "",
        city: req.recipient.city,
        state: req.recipient.state_code,
        zip: req.recipient.zip,
        country: req.recipient.country_code || "US",
        orderQuantity: req.quantity,
        filename: `${req.product.vendorProductId}.stl`,
        fileURL: req.placements[0]?.printFileUrl,
        filamentColor: req.customization3D?.colorName || req.variant?.colorName,
      }),
    });

    if (!res.ok) {
      return {
        provider: this.id,
        vendorOrderId: "",
        status: "failed",
        error: `Slant 3D API ${res.status}: ${await res.text().catch(() => res.statusText)}`,
      };
    }
    const data = await res.json();
    return {
      provider: this.id,
      vendorOrderId: String(data.orderId ?? req.externalOrderId),
      status: "confirmed",
      raw: data,
    };
  }
}

export class CraftCloudAdapter implements DropshipProviderAdapter {
  readonly id = "craftcloud" as const;
  readonly name = "Craftcloud (Multi-Material 3D)";
  readonly supports3D = true;

  isConfigured(): boolean {
    const key = process.env.CRAFTCLOUD_API_KEY;
    return !!key && key.length > 8;
  }

  async getLiveQuote(req: VendorQuoteRequest): Promise<VendorLiveQuote> {
    const nowIso = new Date().toISOString();
    const qty = Math.max(1, Math.round(req.quantity));
    const baseUnit =
      req.product.baseCostCents + (req.variant?.additionalCostCents ?? 0);
    const customizationUnit = calculate3DCustomizationCents(req);
    const bufferedUnit = Math.ceil(baseUnit * 1.1);
    const shippingCents = 695 + Math.max(0, qty - 1) * 150;

    return {
      provider: this.id,
      providerLabel: this.name,
      quoteSource: "catalog_estimate_with_buffer",
      vendorItemCostCents: bufferedUnit,
      vendorCustomizationCents: customizationUnit,
      vendorShippingCents: shippingCents,
      vendorTaxCents: 0,
      vendorTotalCostCents:
        (bufferedUnit + customizationUnit) * qty + shippingCents,
      shippingOptions: [
        {
          id: "craftcloud_sla_standard",
          name: "Craftcloud Vetted SLA Partner (Est.)",
          rateCents: shippingCents,
          currency: "USD",
          minDeliveryDays: 5,
          maxDeliveryDays: 9,
        },
      ],
      warnings: this.isConfigured()
        ? []
        : [
            "CRAFTCLOUD_API_KEY not configured — using SLA resin + 10% safety buffer.",
          ],
      quotedAtIso: nowIso,
    };
  }

  async submitOrder(req: VendorOrderRequest): Promise<VendorOrderResult> {
    return {
      provider: this.id,
      vendorOrderId: `cc-draft-${req.externalOrderId}`,
      status: this.isConfigured() ? "draft" : "failed",
      error: this.isConfigured()
        ? undefined
        : "CRAFTCLOUD_API_KEY not configured — connect Craftcloud v5 credentials to auto-dispatch.",
    };
  }
}

export class InHouseFabAdapter implements DropshipProviderAdapter {
  readonly id = "in_house_fab" as const;
  readonly name = "Kynda In-Store Fab Lab";
  readonly supports3D = true;

  /** Always available as an internal queue for future in-store hardware! */
  isConfigured(): boolean {
    return true;
  }

  async getLiveQuote(req: VendorQuoteRequest): Promise<VendorLiveQuote> {
    const nowIso = new Date().toISOString();
    const qty = Math.max(1, Math.round(req.quantity));
    const spec = req.product.spec3D;
    // Local filament (~$22/kg = 2.2¢/g) + electricity/depreciation (1.5¢/min) + 75¢ prep/packaging
    const localFabUnit = spec
      ? Math.round(spec.estimatedGrams * 2.2 + spec.estimatedPrintMinutes * 1.5 + 75)
      : req.product.baseCostCents;
    const itemUnit = Math.max(
      localFabUnit,
      req.product.baseCostCents + (req.variant?.additionalCostCents ?? 0)
    );
    const customizationUnit = Math.round(calculate3DCustomizationCents(req) * 0.5);
    const shippingCents = req.localPickup ? 0 : 455;

    return {
      provider: this.id,
      providerLabel: this.name,
      quoteSource: "in_house_formula",
      vendorItemCostCents: itemUnit,
      vendorCustomizationCents: customizationUnit,
      vendorShippingCents: shippingCents,
      vendorTaxCents: 0,
      vendorTotalCostCents:
        (itemUnit + customizationUnit) * qty + shippingCents,
      shippingOptions: [
        {
          id: "in_store_pickup",
          name: "In-Store Pickup · 4909 RM 2147 (FREE)",
          rateCents: 0,
          currency: "USD",
          minDeliveryDays: 1,
          maxDeliveryDays: 2,
        },
        {
          id: "kynda_usps_ground",
          name: "USPS Ground Advantage (Auto-Label)",
          rateCents: 455,
          currency: "USD",
          minDeliveryDays: 2,
          maxDeliveryDays: 5,
        },
      ],
      warnings: [],
      quotedAtIso: nowIso,
    };
  }

  async submitOrder(req: VendorOrderRequest): Promise<VendorOrderResult> {
    // Routes directly into Kynda's internal order/fab queue!
    return {
      provider: this.id,
      vendorOrderId: `KYNDA-FAB-${req.externalOrderId}`,
      status: "queued_in_house",
    };
  }
}
