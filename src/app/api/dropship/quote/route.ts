import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  findDropshipProduct,
  getUnifiedDropshipCatalog,
  listDropshipProviders,
} from "@/lib/dropship/providers";
import { buildVerifiedQuote } from "@/lib/dropship/quote-validator";
import { rateLimit, getClientIp } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const quoteRequestSchema = z.object({
  product_id: z.string().min(1),
  variant_id: z.union([z.string(), z.number()]).optional(),
  quantity: z.number().int().min(1).max(50).default(1),
  placements: z
    .array(
      z.object({
        surfaceId: z.enum(["front", "back", "wrap", "emboss_top"]),
        vendorPlacementKey: z.string().min(1),
        printFileUrl: z.string().url().optional(),
        layerCount: z.number().int().min(0),
        hasText: z.boolean().optional(),
        hasUpload: z.boolean().optional(),
        estimatedMinDpi: z.number().optional(),
      })
    )
    .default([]),
  customization_3d: z
    .object({
      filamentId: z.string(),
      material: z.enum(["PLA", "Matte PLA", "PETG", "Wood-Fill PLA", "Resin SLA"]),
      colorName: z.string(),
      colorHex: z.string(),
      embossText: z.string().max(40).optional(),
      embossLogoUrl: z.string().optional(),
      embossDepthMm: z.number().min(0.4).max(3.5).default(1.2),
      infillPct: z.number().int().min(10).max(100).default(20),
      finish: z.enum(["standard", "matte", "satin"]).default("matte"),
    })
    .nullable()
    .optional(),
  recipient: z
    .object({
      city: z.string().optional(),
      state_code: z.string().optional(),
      zip: z.string().optional(),
      country_code: z.string().default("US"),
    })
    .nullable()
    .optional(),
  local_pickup: z.boolean().optional(),
});

/**
 * GET /api/dropship/quote
 * Returns the unified multi-vendor catalog (2D + 3D) and live provider status.
 */
export async function GET() {
  return NextResponse.json({
    providers: listDropshipProviders(),
    catalog: getUnifiedDropshipCatalog(),
  });
}

/**
 * POST /api/dropship/quote
 * Computes a live, profit-guaranteed, HMAC-signed quote against the item's
 * dropship vendor (Printful / Printify / Gelato / Slant 3D / Craftcloud / In-House Fab).
 */
export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const limit = rateLimit(ip, {
      identifier: "dropship-quote",
      windowMs: 60_000,
      maxRequests: 40,
    });
    if (!limit.success) {
      return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
    }

    const body = await req.json();
    const parsed = quoteRequestSchema.parse(body);

    const product = findDropshipProduct(parsed.product_id);
    if (!product) {
      return NextResponse.json({ error: "Dropship product not found" }, { status: 404 });
    }

    const variant =
      parsed.variant_id !== undefined
        ? product.variants.find(
            (v) =>
              v.id === String(parsed.variant_id) ||
              String(v.vendorVariantId) === String(parsed.variant_id)
          ) ?? product.variants[0]
        : product.variants[0];

    const quote = await buildVerifiedQuote({
      product,
      variant: variant ?? null,
      quantity: parsed.quantity,
      placements: parsed.placements,
      customization3D: parsed.customization_3d ?? null,
      recipient: parsed.recipient ?? null,
      localPickup: parsed.local_pickup,
    });

    return NextResponse.json({ quote });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid quote request", details: err.flatten() },
        { status: 400 }
      );
    }
    console.error("[dropship/quote] error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to compute live quote" },
      { status: 500 }
    );
  }
}
