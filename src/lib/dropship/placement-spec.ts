/**
 * Canonical Placement Spec, Preflight Validator, & Cross-Product Layer Remapper
 *
 * Solves the cross-vendor bounding box problem:
 *   - Every product/vendor defines normalized `PrintSurfaceSpec` entries.
 *   - Layers live inside the 1000×1000 virtual canvas, and preflight validates
 *     them against the active surface's safe bounding box, DPI, and technique rules.
 *   - When switching blanks or vendors, `remapLayersToSurface()` translates every
 *     layer smoothly into the new product's safe print area so stickers never clip
 *     or vanish off-canvas.
 */

import type { PrintfulProduct } from "@/lib/printful/catalog";
import type {
  DropshipProduct,
  PrintSurfaceSpec,
  ProductCategoryGroup,
} from "./types";

export const STUDIO_VIRTUAL_SIZE = 1000;

export interface StudioLayerLike {
  id: string;
  type: "generated" | "sticker" | "upload" | "text" | "logo";
  url?: string;
  text?: string;
  fontSize?: number;
  fontFamily?: string;
  color?: string;
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
  opacity: number;
  name?: string;
  visible?: boolean;
  naturalWidth?: number;
  naturalHeight?: number;
  stickerBorder?: boolean;
  stickerBorderColor?: string;
  flipX?: boolean;
  flipY?: boolean;
}

export type PreflightSeverity = "ok" | "warning" | "error";

export interface PreflightIssue {
  severity: PreflightSeverity;
  code:
    | "EMPTY_SURFACE"
    | "OUT_OF_BOUNDS"
    | "NEAR_EDGE"
    | "LOW_DPI"
    | "EMBROIDERY_TEXT_SMALL"
    | "EXTRA_PLACEMENT_FEE"
    | "DIGITIZATION_FEE";
  message: string;
  layerId?: string;
}

export interface SurfacePreflightResult {
  surfaceId: PrintSurfaceSpec["surfaceId"];
  status: PreflightSeverity;
  estimatedMinDpi: number | null;
  layerCount: number;
  issues: PreflightIssue[];
}

/** Map Printful catalog category to Kynda pricing profile & minimum markup floor. */
export function categoryToPricingDefaults(category: ProductCategoryGroup): {
  pricingProfileKey: string;
  minMarkupMultiplier: number;
} {
  switch (category) {
    case "apparel":
      return { pricingProfileKey: "merch-apparel", minMarkupMultiplier: 2.5 };
    case "drinkware":
      return { pricingProfileKey: "merch-mugs", minMarkupMultiplier: 2.8 };
    case "accessories":
      return { pricingProfileKey: "merch-accessories", minMarkupMultiplier: 2.8 };
    case "wall-art":
      return { pricingProfileKey: "design-studio", minMarkupMultiplier: 2.8 };
    case "home-living":
      return { pricingProfileKey: "design-studio", minMarkupMultiplier: 2.6 };
    case "3d-printed":
      return { pricingProfileKey: "design-studio", minMarkupMultiplier: 2.8 };
  }
}

/**
 * Convert an existing verified `PrintfulProduct` into a canonical `DropshipProduct`
 * with explicit `PrintSurfaceSpec[]` bounding boxes, DPI targets, and surcharges.
 */
export function printfulProductToDropshipProduct(
  pf: PrintfulProduct
): DropshipProduct {
  const { pricingProfileKey, minMarkupMultiplier } = categoryToPricingDefaults(
    pf.category
  );

  const isHat = pf.id.includes("hat") || pf.id.includes("cap");
  const isMug = pf.category === "drinkware";
  const isSticker = pf.id.includes("sticker");
  const isWallArt = pf.category === "wall-art";
  const technique = isHat
    ? "embroidery"
    : isMug
      ? "sublimation"
      : isSticker || isWallArt
        ? "uv_print"
        : "dtg";

  // `pf.canvasPrintArea` is in virtual 1000×1000 coords ({ x, y, w, h }) — normalize to 0..1
  const frontArea = pf.canvasPrintArea
    ? {
        x: pf.canvasPrintArea.x / STUDIO_VIRTUAL_SIZE,
        y: pf.canvasPrintArea.y / STUDIO_VIRTUAL_SIZE,
        width: pf.canvasPrintArea.w / STUDIO_VIRTUAL_SIZE,
        height: pf.canvasPrintArea.h / STUDIO_VIRTUAL_SIZE,
      }
    : { x: 0.25, y: 0.22, width: 0.5, height: 0.52 };

  // `pf.printAreas.{front,back}.{width,height}` in catalog.ts are in INCHES!
  const targetDpi = isWallArt ? 200 : 300;
  const frontPhysicalW =
    pf.printAreas?.front?.width ?? (isHat ? 4 : isMug ? 9 : 12);
  const frontPhysicalH =
    pf.printAreas?.front?.height ?? (isHat ? 2 : isMug ? 3.5 : 16);
  const primaryWidthPx = Math.round(frontPhysicalW * targetDpi);
  const primaryHeightPx = Math.round(frontPhysicalH * targetDpi);

  const surfaces: PrintSurfaceSpec[] = [
    {
      surfaceId: isMug ? "wrap" : "front",
      label: isHat
        ? "Front Embroidery"
        : isMug
          ? "Wrap Print Area"
          : "Front Print",
      vendorPlacementKey: isHat
        ? "embroidery_front"
        : isMug || isSticker || isWallArt
          ? "default"
          : "front",
      previewBox: frontArea,
      printWidthPx: primaryWidthPx,
      printHeightPx: primaryHeightPx,
      dpi: targetDpi,
      physicalWidthIn: Number(frontPhysicalW.toFixed(1)),
      physicalHeightIn: Number(frontPhysicalH.toFixed(1)),
      bleedPx: isSticker || isWallArt ? 75 : 30,
      safeMarginPct: 0.06,
      technique,
      requiresTransparentBg: !isWallArt,
      maxColors: isHat ? 6 : undefined,
      includedInBaseCost: true,
      extraPlacementSurchargeCents: 0,
      // Printful charges ~$6.50 digitization on new embroidery designs
      digitizationFeeCents: isHat ? 650 : 0,
      curvedSurface: isMug || isHat,
    },
  ];

  // Add back surface for apparel / bags that support dual-sided printing
  if (pf.printAreas?.back) {
    const backPhysicalW = pf.printAreas.back.width || 12;
    const backPhysicalH = pf.printAreas.back.height || 16;
    const backW = Math.round(backPhysicalW * 300);
    const backH = Math.round(backPhysicalH * 300);
    const backArea = {
      x: frontArea.x,
      y: Math.max(0.16, frontArea.y - 0.02),
      width: frontArea.width,
      height: frontArea.height,
    };
    surfaces.push({
      surfaceId: "back",
      label: "Back Print (+extra placement)",
      vendorPlacementKey: "back",
      previewBox: backArea,
      printWidthPx: backW,
      printHeightPx: backH,
      dpi: 300,
      physicalWidthIn: Number(backPhysicalW.toFixed(1)),
      physicalHeightIn: Number(backPhysicalH.toFixed(1)),
      bleedPx: 30,
      safeMarginPct: 0.06,
      technique: "dtg",
      requiresTransparentBg: true,
      includedInBaseCost: false,
      // Printful adds ~$5.95–$6.00 for a second DTG print placement (verified live via API)
      extraPlacementSurchargeCents: 595,
      digitizationFeeCents: 0,
      curvedSurface: false,
    });
  }

  return {
    id: pf.id,
    provider: "printful",
    providerLabel: "Printful",
    vendorProductId: pf.printfulId,
    name: pf.name,
    description: pf.description,
    category: pf.category,
    pricingProfileKey,
    minMarkupMultiplier,
    baseCostCents: pf.basePriceCents,
    imageUrl: pf.mockupImages?.front || pf.imageUrl,
    backImageUrl: pf.mockupImages?.back,
    surfaces,
    variants: pf.variants.map((v) => ({
      id: `${pf.id}-${v.id}`,
      vendorVariantId: v.id,
      name: v.name,
      size: v.size,
      colorName: v.colorName || v.name,
      colorHex: v.color || "#222222",
      additionalCostCents: v.additionalPriceCents ?? 0,
      imageUrl: v.image,
      inStock: true,
    })),
    leadTimeDays: { min: 3, max: 7 },
  };
}

/** Convert a normalized 0..1 previewBox into 1000×1000 virtual stage pixels. */
export function surfaceToStageBox(
  surface: PrintSurfaceSpec,
  stageSize = STUDIO_VIRTUAL_SIZE
) {
  return {
    x: surface.previewBox.x * stageSize,
    y: surface.previewBox.y * stageSize,
    width: surface.previewBox.width * stageSize,
    height: surface.previewBox.height * stageSize,
  };
}

/**
 * Validate every visible layer on a surface against bounding-box, safe-margin,
 * DPI, and technique constraints. Runs synchronously in <1ms on every canvas edit.
 */
export function validateDesignPreflight(
  surface: PrintSurfaceSpec,
  layers: StudioLayerLike[],
  stageSize = STUDIO_VIRTUAL_SIZE
): SurfacePreflightResult {
  const visible = layers.filter((l) => l.visible !== false);
  const issues: PreflightIssue[] = [];

  if (visible.length === 0) {
    return {
      surfaceId: surface.surfaceId,
      status: "ok",
      estimatedMinDpi: null,
      layerCount: 0,
      issues: [],
    };
  }

  const box = surfaceToStageBox(surface, stageSize);
  const safeInsetX = box.width * surface.safeMarginPct;
  const safeInsetY = box.height * surface.safeMarginPct;
  let minDpi: number | null = null;

  for (const layer of visible) {
    // 1) Bounds check against the print surface box
    const outsideBox =
      layer.x < box.x ||
      layer.x > box.x + box.width ||
      layer.y < box.y ||
      layer.y > box.y + box.height;

    if (outsideBox) {
      issues.push({
        severity: "warning",
        code: "OUT_OF_BOUNDS",
        layerId: layer.id,
        message: `"${layer.name || layer.text || "Layer"}" is positioned outside the ${surface.label} print zone and will be clipped.`,
      });
    } else {
      const nearEdge =
        layer.x < box.x + safeInsetX ||
        layer.x > box.x + box.width - safeInsetX ||
        layer.y < box.y + safeInsetY ||
        layer.y > box.y + box.height - safeInsetY;
      if (nearEdge) {
        issues.push({
          severity: "warning",
          code: "NEAR_EDGE",
          layerId: layer.id,
          message: `"${layer.name || layer.text || "Layer"}" is close to the edge of the safe print zone.`,
        });
      }
    }

    // 2) Resolution / DPI check for raster layers
    if (layer.type !== "text" && layer.naturalWidth && layer.naturalHeight) {
      const renderedStageWidth = Math.abs(layer.naturalWidth * layer.scaleX);
      const renderedStageHeight = Math.abs(layer.naturalHeight * layer.scaleY);
      const fracW = Math.max(0.01, renderedStageWidth / Math.max(1, box.width));
      const fracH = Math.max(0.01, renderedStageHeight / Math.max(1, box.height));
      const targetInchesW = fracW * surface.physicalWidthIn;
      const targetInchesH = fracH * surface.physicalHeightIn;
      const dpiW = layer.naturalWidth / Math.max(0.1, targetInchesW);
      const dpiH = layer.naturalHeight / Math.max(0.1, targetInchesH);
      const effectiveDpi = Math.round(Math.min(dpiW, dpiH));

      if (minDpi === null || effectiveDpi < minDpi) {
        minDpi = effectiveDpi;
      }

      if (effectiveDpi < 120) {
        issues.push({
          severity: "warning",
          code: "LOW_DPI",
          layerId: layer.id,
          message: `"${layer.name || "Image"}" prints at ~${effectiveDpi} DPI (below 150 DPI recommended). Scale it smaller or upload a sharper image.`,
        });
      }
    }

    // 3) Embroidery text height check
    if (surface.technique === "embroidery" && layer.type === "text") {
      const fontStagePx = (layer.fontSize ?? 64) * Math.abs(layer.scaleY || 1);
      const inchesTall = (fontStagePx / Math.max(1, box.height)) * surface.physicalHeightIn;
      if (inchesTall < 0.3) {
        issues.push({
          severity: "warning",
          code: "EMBROIDERY_TEXT_SMALL",
          layerId: layer.id,
          message: `Text "${layer.text || ""}" is ~${inchesTall.toFixed(2)}" tall — embroidery stitches read best at ≥ 0.35".`,
        });
      }
    }
  }

  // 4) Cost-impacting placement notices
  if (!surface.includedInBaseCost && surface.extraPlacementSurchargeCents > 0) {
    issues.push({
      severity: "ok",
      code: "EXTRA_PLACEMENT_FEE",
      message: `${surface.label} adds ~$${(surface.extraPlacementSurchargeCents / 100).toFixed(2)} vendor print cost (auto-included in live quote).`,
    });
  }

  if (surface.digitizationFeeCents > 0) {
    issues.push({
      severity: "ok",
      code: "DIGITIZATION_FEE",
      message: `Embroidery setup/digitization (~$${(surface.digitizationFeeCents / 100).toFixed(2)}) is factored into the live price.`,
    });
  }

  const hasError = issues.some((i) => i.severity === "error");
  const hasWarning = issues.some((i) => i.severity === "warning");

  return {
    surfaceId: surface.surfaceId,
    status: hasError ? "error" : hasWarning ? "warning" : "ok",
    estimatedMinDpi: minDpi,
    layerCount: visible.length,
    issues,
  };
}

/**
 * Remap layers smoothly when a user switches blanks (e.g., Tee → Mug or
 * Printful → Printify), preserving relative placement & proportional size
 * inside the new surface's bounding box.
 */
export function remapLayersToSurface<T extends StudioLayerLike>(
  layers: T[],
  fromSurface: PrintSurfaceSpec,
  toSurface: PrintSurfaceSpec,
  stageSize = STUDIO_VIRTUAL_SIZE
): T[] {
  const fromBox = surfaceToStageBox(fromSurface, stageSize);
  const toBox = surfaceToStageBox(toSurface, stageSize);

  const scaleRatio = Math.min(
    toBox.width / Math.max(1, fromBox.width),
    toBox.height / Math.max(1, fromBox.height)
  );

  return layers.map((layer) => {
    const relX = (layer.x - fromBox.x) / Math.max(1, fromBox.width);
    const relY = (layer.y - fromBox.y) / Math.max(1, fromBox.height);
    const clampedRelX = Math.min(0.92, Math.max(0.08, relX));
    const clampedRelY = Math.min(0.92, Math.max(0.08, relY));

    return {
      ...layer,
      x: toBox.x + clampedRelX * toBox.width,
      y: toBox.y + clampedRelY * toBox.height,
      scaleX: Number((layer.scaleX * scaleRatio).toFixed(4)),
      scaleY: Number((layer.scaleY * scaleRatio).toFixed(4)),
    };
  });
}
