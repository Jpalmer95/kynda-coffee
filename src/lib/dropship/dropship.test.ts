import { describe, expect, it } from "vitest";
import {
  findDropshipProduct,
  getUnifiedDropshipCatalog,
  listDropshipProviders,
} from "./providers";
import {
  remapLayersToSurface,
  surfaceToStageBox,
  validateDesignPreflight,
  type StudioLayerLike,
} from "./placement-spec";
import {
  computeVerifiedRetailFromVendorQuote,
  signQuoteToken,
  verifyQuoteToken,
} from "./quote-validator";
import { InHouseFabAdapter, Slant3DAdapter } from "./providers/fab-3d-adapters";
import type { VendorLiveQuote } from "./types";

describe("Unified Multi-Vendor Dropship Catalog (2D + 3D)", () => {
  it("merges verified Printful blanks with Printify, Gelato, Slant 3D, Craftcloud, and In-House Fab", () => {
    const catalog = getUnifiedDropshipCatalog();
    expect(catalog.length).toBeGreaterThanOrEqual(18);

    const providersPresent = new Set(catalog.map((p) => p.provider));
    expect(providersPresent.has("printful")).toBe(true);
    expect(providersPresent.has("printify")).toBe(true);
    expect(providersPresent.has("gelato")).toBe(true);
    expect(providersPresent.has("slant3d")).toBe(true);
    expect(providersPresent.has("craftcloud")).toBe(true);
    expect(providersPresent.has("in_house_fab")).toBe(true);

    const providers = listDropshipProviders();
    expect(providers.some((p) => p.id === "slant3d" && p.supports3D)).toBe(true);
    expect(providers.some((p) => p.id === "in_house_fab" && p.configured)).toBe(true);
  });

  it("assigns explicit extra-placement surcharge on dual-sided tees and digitization on hats", () => {
    const catalog = getUnifiedDropshipCatalog();
    const tee = catalog.find((p) => p.provider === "printful" && p.category === "apparel");
    expect(tee).toBeDefined();
    const back = tee!.surfaces.find((s) => s.surfaceId === "back");
    expect(back).toBeDefined();
    expect(back!.includedInBaseCost).toBe(false);
    expect(back!.extraPlacementSurchargeCents).toBeGreaterThan(0);

    const hat = catalog.find((p) => p.id.includes("hat"));
    expect(hat).toBeDefined();
    expect(hat!.surfaces[0].technique).toBe("embroidery");
    expect(hat!.surfaces[0].digitizationFeeCents).toBeGreaterThan(0);
  });
});

describe("Canonical Bounding Box Preflight & Cross-Blank Remapping", () => {
  it("flags out-of-bounds and low-DPI image layers accurately", () => {
    const tee = getUnifiedDropshipCatalog().find(
      (p) => p.provider === "printful" && p.category === "apparel"
    )!;
    const front = tee.surfaces[0];
    const box = surfaceToStageBox(front);

    const lowResOutsideLayer: StudioLayerLike = {
      id: "l1",
      type: "upload",
      name: "Blurry Photo",
      x: 10, // way outside print box
      y: 10,
      scaleX: 2.0,
      scaleY: 2.0,
      rotation: 0,
      opacity: 1,
      naturalWidth: 200,
      naturalHeight: 200,
    };

    const result = validateDesignPreflight(front, [lowResOutsideLayer]);
    expect(result.status).toBe("warning");
    expect(result.issues.some((i) => i.code === "OUT_OF_BOUNDS")).toBe(true);
    expect(result.issues.some((i) => i.code === "LOW_DPI")).toBe(true);

    // High-res centered layer passes cleanly (3200px scaled to ~75% of 12" box -> ~350 DPI)
    const crispCentered: StudioLayerLike = {
      id: "l2",
      type: "sticker",
      name: "Crisp Logo",
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
      scaleX: 0.08,
      scaleY: 0.08,
      rotation: 0,
      opacity: 1,
      naturalWidth: 3200,
      naturalHeight: 3200,
    };
    const okResult = validateDesignPreflight(front, [crispCentered]);
    expect(okResult.status).toBe("ok");
    expect(okResult.estimatedMinDpi).toBeGreaterThan(250);
  });

  it("remaps stickers smoothly inside the target bounding box when switching Tee → Mug", () => {
    const catalog = getUnifiedDropshipCatalog();
    const tee = catalog.find((p) => p.provider === "printful" && p.category === "apparel")!;
    const mug = catalog.find((p) => p.provider === "printful" && p.category === "drinkware")!;
    const fromSurface = tee.surfaces[0];
    const toSurface = mug.surfaces[0];
    const fromBox = surfaceToStageBox(fromSurface);
    const toBox = surfaceToStageBox(toSurface);

    const layer: StudioLayerLike = {
      id: "sticker-1",
      type: "sticker",
      x: fromBox.x + fromBox.width * 0.5,
      y: fromBox.y + fromBox.height * 0.5,
      scaleX: 0.4,
      scaleY: 0.4,
      rotation: 0,
      opacity: 1,
    };

    const [remapped] = remapLayersToSurface([layer], fromSurface, toSurface);
    expect(remapped.x).toBeGreaterThanOrEqual(toBox.x);
    expect(remapped.x).toBeLessThanOrEqual(toBox.x + toBox.width);
    expect(remapped.y).toBeGreaterThanOrEqual(toBox.y);
    expect(remapped.y).toBeLessThanOrEqual(toBox.y + toBox.height);
  });
});

describe("Live POS Quote Validator & Zero-Loss Profit Guarantee", () => {
  it("guarantees healthy profit even when a vendor surges cost + adds back print + embroidery fees", () => {
    const tee = getUnifiedDropshipCatalog().find(
      (p) => p.provider === "printful" && p.category === "apparel"
    )!;

    const surgedVendorQuote: VendorLiveQuote = {
      provider: "printful",
      providerLabel: "Printful",
      quoteSource: "live_vendor_api",
      vendorItemCostCents: 1850, // surged wholesale
      vendorCustomizationCents: 1245, // back print + embroidery digitization
      vendorShippingCents: 799,
      vendorTaxCents: 180,
      vendorTotalCostCents: 1850 + 1245 + 799 + 180,
      shippingOptions: [],
      warnings: [],
      quotedAtIso: new Date().toISOString(),
    };

    const verified = computeVerifiedRetailFromVendorQuote(
      {
        product: tee,
        variant: tee.variants[0],
        quantity: 1,
        placements: [
          { surfaceId: "front", vendorPlacementKey: "front", layerCount: 2 },
          { surfaceId: "back", vendorPlacementKey: "back", layerCount: 1 },
        ],
      },
      surgedVendorQuote,
      {
        targetMarginPct: 0.45,
        minProfitCents: 500,
        rounding: "charm_99",
        shippingBufferCents: 500,
      }
    );

    expect(verified.profitable).toBe(true);
    expect(verified.kyndaNetProfitCents).toBeGreaterThanOrEqual(500);
    // Retail must strictly exceed vendor total + Stripe fees
    expect(verified.totalRetailCents).toBeGreaterThan(
      verified.totalVendorCostCents + verified.stripeFeeCents
    );
    // Token verifies cleanly
    const check = verifyQuoteToken(verified.quoteToken);
    expect(check.valid).toBe(true);
  });

  it("rejects tampered or expired quote tokens", () => {
    const expired = signQuoteToken({
      provider: "printful",
      productId: "tee",
      variantId: "v1",
      quantity: 1,
      placementsFingerprint: "abc",
      totalVendorCostCents: 1500,
      totalRetailCents: 4299,
      kyndaNetProfitCents: 2500,
      exp: Date.now() - 10_000,
    });
    expect(verifyQuoteToken(expired).valid).toBe(false);

    const valid = signQuoteToken({
      provider: "printful",
      productId: "tee",
      variantId: "v1",
      quantity: 1,
      placementsFingerprint: "abc",
      totalVendorCostCents: 1500,
      totalRetailCents: 4299,
      kyndaNetProfitCents: 2500,
      exp: Date.now() + 60_000,
    });
    const tampered = valid.slice(0, -4) + "XXXX";
    expect(verifyQuoteToken(tampered).valid).toBe(false);
  });

  it("quotes 3D dropshipped (Slant 3D) and In-Store Fab ($0 pickup) goods accurately", async () => {
    const coaster = findDropshipProduct("slant3d-coaster-set")!;
    const slant = new Slant3DAdapter();
    const slantQuote = await slant.getLiveQuote({
      product: coaster,
      variant: coaster.variants[0],
      quantity: 1,
      placements: [{ surfaceId: "emboss_top", vendorPlacementKey: "emboss_top", layerCount: 1 }],
      customization3D: {
        filamentId: "matte-forest",
        material: "Matte PLA",
        colorName: "Kynda Forest Green",
        colorHex: "#1B3A26",
        embossText: "KYNDA",
        embossDepthMm: 1.6,
        infillPct: 35,
        finish: "matte",
      },
    });
    expect(slantQuote.vendorItemCostCents).toBeGreaterThan(0);
    expect(slantQuote.vendorCustomizationCents).toBeGreaterThan(0);
    expect(slantQuote.vendorShippingCents).toBeGreaterThan(0);

    const clip = findDropshipProduct("inhouse-bag-clip-pickup")!;
    const fab = new InHouseFabAdapter();
    const pickupQuote = await fab.getLiveQuote({
      product: clip,
      variant: clip.variants[0],
      quantity: 1,
      placements: [],
      localPickup: true,
    });
    expect(pickupQuote.quoteSource).toBe("in_house_formula");
    expect(pickupQuote.vendorShippingCents).toBe(0);
  });
});
