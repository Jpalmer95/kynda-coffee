/**
 * Unified Multi-Vendor Dropshipping & Custom Fabrication Types
 *
 * Abstracts 2D print-on-demand (Printful, Printify, Gelato), 3D print-on-demand
 * (Slant 3D / Teleport, Craftcloud), and future in-store Kynda fabrication
 * hardware (3D printers, sublimation, heat press) behind a single contract.
 */

export type DropshipProviderId =
  | "printful"
  | "printify"
  | "gelato"
  | "slant3d"
  | "craftcloud"
  | "in_house_fab";

export type ManufacturingTechnique =
  | "dtg"
  | "sublimation"
  | "embroidery"
  | "uv_print"
  | "dtf"
  | "fdm_3d"
  | "sla_3d";

export type ProductCategoryGroup =
  | "apparel"
  | "drinkware"
  | "accessories"
  | "wall-art"
  | "home-living"
  | "3d-printed";

/**
 * Canonical printable/customizable surface spec.
 *
 * Solves cross-vendor bounding box differences by storing:
 *  1. `previewBox`: normalized 0..1 coordinates inside the 1000×1000 studio preview
 *  2. Exact physical & pixel print dimensions (`printWidthPx` × `printHeightPx` @ `dpi`)
 *  3. Vendor placement key & surcharges (e.g., back print fee, embroidery digitization)
 */
export interface PrintSurfaceSpec {
  /** Logical surface id in the Kynda editor ("front", "back", "wrap", "emboss_top"). */
  surfaceId: "front" | "back" | "wrap" | "emboss_top";
  label: string;
  /** Exact placement key expected by the fulfillment provider API. */
  vendorPlacementKey: string;
  /** Normalized 0..1 bounding box overlaid on the product photo in the 1000×1000 stage. */
  previewBox: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  /** Target printfile pixel dimensions for crisp production output. */
  printWidthPx: number;
  printHeightPx: number;
  /** Minimum recommended DPI (typically 300 for 2D print, 150 for large wall art). */
  dpi: number;
  physicalWidthIn: number;
  physicalHeightIn: number;
  /** Extra bleed in pixels outside the safe print area. */
  bleedPx: number;
  /** Inner safe margin percentage (e.g., 0.05 = 5% inset from edge). */
  safeMarginPct: number;
  technique: ManufacturingTechnique;
  requiresTransparentBg: boolean;
  /** Optional max thread/ink color count (e.g. embroidery max 6 thread colors). */
  maxColors?: number;
  /** True if this surface is included in the product's base cost; false if it adds a placement fee. */
  includedInBaseCost: boolean;
  /** Fallback surcharge in cents when adding this extra placement (overridden by live vendor API). */
  extraPlacementSurchargeCents: number;
  /** One-time or per-order embroidery digitization/setup fee in cents if applicable. */
  digitizationFeeCents: number;
  /** Visual hint for cylindrical/curved surfaces (mugs, tumblers, caps). */
  curvedSurface?: boolean;
}

export interface FilamentOption {
  id: string;
  material: "PLA" | "Matte PLA" | "PETG" | "Wood-Fill PLA" | "Resin SLA";
  colorName: string;
  colorHex: string;
  costMultiplier: number;
  foodSafeNote?: string;
}

export interface DropshipVariant {
  id: string;
  /** Numeric vendor variant id when applicable (e.g. Printful variant_id). */
  vendorVariantId: number | string;
  name: string;
  size?: string;
  colorName: string;
  colorHex: string;
  additionalCostCents: number;
  imageUrl?: string;
  inStock: boolean;
}

export interface DropshipProduct {
  id: string;
  provider: DropshipProviderId;
  providerLabel: string;
  vendorProductId: number | string;
  name: string;
  description: string;
  category: ProductCategoryGroup;
  /** Maps into Kynda's `/admin/pricing` rules engine. */
  pricingProfileKey: string;
  /** Explicit minimum multiplier floor (mugs 2.8x, apparel 2.5x, etc.). */
  minMarkupMultiplier: number;
  baseCostCents: number;
  imageUrl: string;
  backImageUrl?: string;
  surfaces: PrintSurfaceSpec[];
  variants: DropshipVariant[];
  is3D?: boolean;
  /** 3D fabrication metadata (grams, dimensions, available filaments). */
  spec3D?: {
    estimatedGrams: number;
    estimatedPrintMinutes: number;
    dimensionsMm: { x: number; y: number; z: number };
    shapePreset: "scoop" | "coaster" | "tamper_dock" | "bag_clip" | "keychain";
    filaments: FilamentOption[];
    supportsEmbossText: boolean;
    supportsLogoRelief: boolean;
  };
  /** Estimated fulfillment lead time in business days. */
  leadTimeDays: { min: number; max: number };
  /** True if pickup at Kynda's physical shop is supported (e.g. in-house fab). */
  supportsLocalPickup?: boolean;
}

export interface Customization3DSpec {
  filamentId: string;
  material: FilamentOption["material"];
  colorName: string;
  colorHex: string;
  embossText?: string;
  embossLogoUrl?: string;
  embossDepthMm: number;
  infillPct: number;
  finish: "standard" | "matte" | "satin";
}

export interface PlacementPayload {
  surfaceId: PrintSurfaceSpec["surfaceId"];
  vendorPlacementKey: string;
  /** Public or signed URL to the composited print-ready 300-DPI PNG. */
  printFileUrl?: string;
  layerCount: number;
  hasText?: boolean;
  hasUpload?: boolean;
  estimatedMinDpi?: number;
}

export interface ShippingRecipient {
  name?: string;
  email?: string;
  phone?: string;
  address1?: string;
  address2?: string;
  city?: string;
  state_code?: string;
  zip?: string;
  country_code: string;
}

export interface VendorQuoteRequest {
  product: DropshipProduct;
  variant?: DropshipVariant | null;
  quantity: number;
  placements: PlacementPayload[];
  customization3D?: Customization3DSpec | null;
  recipient?: ShippingRecipient | null;
  localPickup?: boolean;
}

export interface VendorShippingOption {
  id: string;
  name: string;
  rateCents: number;
  currency: string;
  minDeliveryDays?: number;
  maxDeliveryDays?: number;
}

export interface VendorLiveQuote {
  provider: DropshipProviderId;
  providerLabel: string;
  /**
   * "live_vendor_api" = confirmed live against vendor pricing & shipping API.
   * "catalog_estimate_with_buffer" = vendor API key missing or no ZIP yet; includes safety buffer.
   * "in_house_formula" = calculated from local Kynda fab material + machine rates.
   */
  quoteSource: "live_vendor_api" | "catalog_estimate_with_buffer" | "in_house_formula";
  /** Per-unit wholesale/manufacturing base cost in cents. */
  vendorItemCostCents: number;
  /** Per-unit customization surcharges (back print, embroidery digitization, 3D filament/relief) in cents. */
  vendorCustomizationCents: number;
  /** Total shipping cost from vendor for the requested quantity in cents. */
  vendorShippingCents: number;
  /** Estimated vendor-charged tax/VAT (if any) in cents. */
  vendorTaxCents: number;
  /** All-in vendor cost for the line (item*qty + customization*qty + shipping + tax). */
  vendorTotalCostCents: number;
  shippingOptions: VendorShippingOption[];
  /** Non-fatal warnings surfaced to the admin/pricing inspector. */
  warnings: string[];
  quotedAtIso: string;
}

export interface VendorOrderRequest {
  externalOrderId: string;
  product: DropshipProduct;
  variant?: DropshipVariant | null;
  quantity: number;
  retailPriceCents: number;
  placements: PlacementPayload[];
  customization3D?: Customization3DSpec | null;
  recipient: ShippingRecipient;
  confirm?: boolean;
}

export interface VendorOrderResult {
  provider: DropshipProviderId;
  vendorOrderId: string;
  status: "draft" | "confirmed" | "queued_in_house" | "failed";
  raw?: unknown;
  error?: string;
}

export interface DropshipProviderAdapter {
  readonly id: DropshipProviderId;
  readonly name: string;
  readonly supports3D: boolean;
  isConfigured(): boolean;
  getLiveQuote(req: VendorQuoteRequest): Promise<VendorLiveQuote>;
  submitOrder(req: VendorOrderRequest): Promise<VendorOrderResult>;
}
