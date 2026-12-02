"use client";

import React, { useState, useCallback, useRef, useEffect, useMemo } from "react";
import Link from "next/link";
import type { Product } from "@/types";
import {
  Sparkles,
  Package,
  Wand2,
  ShoppingCart,
  Save,
  FolderOpen,
  Trash2,
  Check,
  Lock,
  Box,
  ShieldCheck,
  Loader2,
  AlertTriangle,
  Truck,
  Store,
  Sticker,
  Layers,
  ExternalLink,
  RefreshCw,
} from "lucide-react";
import {
  StickerStudioCanvas,
  type StickerStudioCanvasHandle,
  type SurfaceLayersMap,
} from "@/components/design-studio/StickerStudioCanvas";
import { Studio3DPreview } from "@/components/design-studio/Studio3DPreview";
import { useCartStore } from "@/hooks/useCart";
import { formatPrice } from "@/lib/utils";
import { DEFAULT_DESIGNS, KYND_LOGO } from "@/lib/printful/catalog";
import {
  DESIGN_RECOMMENDATIONS,
  type DesignTheme,
} from "@/lib/designs/recommendations";
import { getUnifiedDropshipCatalog } from "@/lib/dropship/providers";
import {
  remapLayersToSurface,
  type StudioLayerLike,
  type SurfacePreflightResult,
} from "@/lib/dropship/placement-spec";
import type {
  Customization3DSpec,
  DropshipProduct,
  DropshipProviderId,
  DropshipVariant,
  PrintSurfaceSpec,
  ProductCategoryGroup,
} from "@/lib/dropship/types";
import type { VerifiedQuote } from "@/lib/dropship/quote-validator";

type StudioTab = "catalog" | "stickers" | "generate" | "saved";

interface SavedStudioDesign {
  id: string;
  name: string;
  product_id: string;
  variant_id: string | null;
  surface_layers: SurfaceLayersMap;
  customization_3d?: Customization3DSpec | null;
  thumbnail_url: string | null;
  created_at: string;
  source: "cloud" | "session";
}

interface CuratedInspiration {
  id: string;
  name: string;
  image_url: string;
  tags?: string[];
  trending?: boolean;
}

interface ProviderStatus {
  id: DropshipProviderId;
  name: string;
  supports3D: boolean;
  configured: boolean;
}

const SESSION_KEY = "kynda_nextgen_studio_designs_v2";

function readLocalDesigns(): SavedStudioDesign[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalDesigns(list: SavedStudioDesign[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SESSION_KEY, JSON.stringify(list.slice(0, 12)));
  } catch {
    // ignore quota errors
  }
}

function default3DSpecFor(product: DropshipProduct): Customization3DSpec {
  const f = product.spec3D?.filaments[0];
  return {
    filamentId: f?.id ?? "matte-forest",
    material: f?.material ?? "Matte PLA",
    colorName: f?.colorName ?? "Kynda Forest Green",
    colorHex: f?.colorHex ?? "#1B3A26",
    embossText: "KYNDA COFFEE",
    embossDepthMm: 1.2,
    infillPct: 20,
    finish: "matte",
  };
}

export default function NextGenDesignStudioPage() {
  const canvasRef = useRef<StickerStudioCanvasHandle>(null);
  const catalog = useMemo(() => getUnifiedDropshipCatalog(), []);

  const [activeTab, setActiveTab] = useState<StudioTab>("catalog");
  const [categoryFilter, setCategoryFilter] = useState<ProductCategoryGroup | "all">("all");
  const [providerFilter, setProviderFilter] = useState<DropshipProviderId | "all">("all");
  const [providers, setProviders] = useState<ProviderStatus[]>([]);

  const [selectedProduct, setSelectedProduct] = useState<DropshipProduct>(catalog[0]);
  const [selectedVariant, setSelectedVariant] = useState<DropshipVariant | null>(
    catalog[0]?.variants[0] ?? null
  );
  const [activeSurfaceId, setActiveSurfaceId] = useState<PrintSurfaceSpec["surfaceId"]>(
    catalog[0]?.surfaces[0]?.surfaceId ?? "front"
  );
  const [surfaceLayers, setSurfaceLayers] = useState<SurfaceLayersMap>({});
  const [preflights, setPreflights] = useState<Record<string, SurfacePreflightResult>>({});
  const [spec3D, setSpec3D] = useState<Customization3DSpec>(() =>
    default3DSpecFor(catalog.find((p) => p.is3D) ?? catalog[0])
  );
  const [logo3DUrl, setLogo3DUrl] = useState<string | null>(KYND_LOGO.url);

  // Quantity, destination ZIP test, and local pickup
  const [quantity, setQuantity] = useState(1);
  const [testZip, setTestZip] = useState("78657");
  const [localPickup, setLocalPickup] = useState(false);

  // Live verified quote from `/api/dropship/quote`
  const [liveQuote, setLiveQuote] = useState<VerifiedQuote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [showProfitBreakdown, setShowProfitBreakdown] = useState(true);

  // Community / curated inspiration
  const [curatedDesigns, setCuratedDesigns] = useState<CuratedInspiration[]>([]);
  const [ideaTheme, setIdeaTheme] = useState<DesignTheme>("kynda-brand");

  // AI generation
  const [prompt, setPrompt] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [generatedArt, setGeneratedArt] = useState<{ url: string; prompt: string } | null>(
    null
  );
  const [genError, setGenError] = useState<string | null>(null);

  // Saved designs & Cart action
  const [savedDesigns, setSavedDesigns] = useState<SavedStudioDesign[]>([]);
  const [addingToCart, setAddingToCart] = useState(false);
  const [cartFeedback, setCartFeedback] = useState<string | null>(null);
  const addItem = useCartStore((s) => s.addItem);

  const activeSurface = useMemo(() => {
    return (
      selectedProduct.surfaces.find((s) => s.surfaceId === activeSurfaceId) ??
      selectedProduct.surfaces[0]
    );
  }, [selectedProduct, activeSurfaceId]);

  // Load live provider readiness + curated studio inspiration + local saved designs
  useEffect(() => {
    setSavedDesigns(readLocalDesigns());
    fetch("/api/dropship/quote")
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.providers)) setProviders(d.providers);
      })
      .catch(() => {});

    fetch("/api/studio-designs")
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.designs)) setCuratedDesigns(d.designs);
      })
      .catch(() => {});
  }, []);

  // Active placements payload derived from current surface layers
  const activePlacementsSummary = useMemo(() => {
    if (selectedProduct.is3D) {
      const s = selectedProduct.surfaces[0];
      return s
        ? [
            {
              surfaceId: s.surfaceId,
              vendorPlacementKey: s.vendorPlacementKey,
              layerCount: spec3D.embossText?.trim() || logo3DUrl ? 1 : 0,
              hasText: Boolean(spec3D.embossText?.trim()),
              hasUpload: Boolean(logo3DUrl),
            },
          ]
        : [];
    }

    const list = selectedProduct.surfaces
      .map((s) => {
        const vis = (surfaceLayers[s.surfaceId] ?? []).filter(
          (l) => l.visible !== false
        );
        if (vis.length === 0) return null;
        return {
          surfaceId: s.surfaceId,
          vendorPlacementKey: s.vendorPlacementKey,
          layerCount: vis.length,
          hasText: vis.some((l) => l.type === "text"),
          hasUpload: vis.some((l) => l.type === "upload" || l.type === "sticker"),
          estimatedMinDpi: preflights[s.surfaceId]?.estimatedMinDpi ?? undefined,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    // Always include primary surface for base quote even before first sticker drops
    if (list.length === 0 && selectedProduct.surfaces[0]) {
      const s = selectedProduct.surfaces[0];
      return [
        {
          surfaceId: s.surfaceId,
          vendorPlacementKey: s.vendorPlacementKey,
          layerCount: 1,
        },
      ];
    }
    return list;
  }, [selectedProduct, surfaceLayers, preflights, spec3D, logo3DUrl]);

  // Fetch live verified quote whenever configuration changes (debounced 250ms)
  const fetchLiveQuote = useCallback(async () => {
    setQuoting(true);
    setQuoteError(null);
    try {
      const res = await fetch("/api/dropship/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          product_id: selectedProduct.id,
          variant_id: selectedVariant?.id,
          quantity,
          placements: activePlacementsSummary,
          customization_3d: selectedProduct.is3D
            ? { ...spec3D, embossLogoUrl: logo3DUrl ?? undefined }
            : null,
          recipient: testZip.trim()
            ? { zip: testZip.trim(), country_code: "US" }
            : null,
          local_pickup: Boolean(selectedProduct.supportsLocalPickup && localPickup),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setQuoteError(data.error || "Live quote failed");
      } else if (data.quote) {
        setLiveQuote(data.quote);
      }
    } catch {
      setQuoteError("Could not reach live pricing validator");
    } finally {
      setQuoting(false);
    }
  }, [
    selectedProduct,
    selectedVariant,
    quantity,
    activePlacementsSummary,
    spec3D,
    logo3DUrl,
    testZip,
    localPickup,
  ]);

  useEffect(() => {
    const t = setTimeout(() => {
      fetchLiveQuote();
    }, 250);
    return () => clearTimeout(t);
  }, [fetchLiveQuote]);

  // Switch product while smoothly remapping existing stickers into the new product's bounding box!
  const handleSelectProduct = (nextProduct: DropshipProduct) => {
    const prevPrimary = selectedProduct.surfaces[0];
    const nextPrimary = nextProduct.surfaces[0];

    if (!selectedProduct.is3D && !nextProduct.is3D && prevPrimary && nextPrimary) {
      const existingPrimaryLayers = surfaceLayers[prevPrimary.surfaceId] ?? [];
      if (existingPrimaryLayers.length > 0) {
        const remapped = remapLayersToSurface(
          existingPrimaryLayers,
          prevPrimary,
          nextPrimary
        );
        const nextMap: SurfaceLayersMap = {
          [nextPrimary.surfaceId]: remapped,
        };
        // Preserve back layers if both products support back printing
        const prevBack = selectedProduct.surfaces.find((s) => s.surfaceId === "back");
        const nextBack = nextProduct.surfaces.find((s) => s.surfaceId === "back");
        if (prevBack && nextBack && (surfaceLayers.back?.length ?? 0) > 0) {
          nextMap.back = remapLayersToSurface(surfaceLayers.back, prevBack, nextBack);
        }
        setSurfaceLayers(nextMap);
      }
    }

    setSelectedProduct(nextProduct);
    setSelectedVariant(nextProduct.variants[0] ?? null);
    setActiveSurfaceId(nextPrimary?.surfaceId ?? "front");
    setLocalPickup(Boolean(nextProduct.supportsLocalPickup));
    if (nextProduct.is3D) {
      setSpec3D(default3DSpecFor(nextProduct));
    }
    setCartFeedback(null);
  };

  const handleDropSticker = (url: string, name: string) => {
    if (selectedProduct.is3D) {
      setLogo3DUrl(url);
      return;
    }
    canvasRef.current?.addLayerFromUrl(url, "sticker", name);
  };

  // AI Artwork Generation
  const handleGenerateAI = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim()) return;
    setIsGenerating(true);
    setGenError(null);
    try {
      const res = await fetch("/api/designs/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: prompt.trim(),
          theme: ideaTheme,
          brand_aware: ideaTheme === "kynda-brand",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setGenError(data.message || data.error || "Generation failed");
      } else if (data.image_url) {
        setGeneratedArt({ url: data.image_url, prompt: prompt.trim() });
      }
    } catch {
      setGenError("AI generation request failed");
    } finally {
      setIsGenerating(false);
    }
  };

  // Save current studio session locally
  const handleSaveSession = () => {
    const thumb = selectedProduct.is3D ? null : canvasRef.current?.exportThumbnail() ?? null;
    const entry: SavedStudioDesign = {
      id: `local-${Date.now()}`,
      name: `${selectedProduct.name} · ${new Date().toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
      })}`,
      product_id: selectedProduct.id,
      variant_id: selectedVariant?.id ?? null,
      surface_layers: surfaceLayers,
      customization_3d: selectedProduct.is3D ? spec3D : null,
      thumbnail_url: thumb,
      created_at: new Date().toISOString(),
      source: "session",
    };
    const next = [entry, ...savedDesigns].slice(0, 12);
    setSavedDesigns(next);
    writeLocalDesigns(next);
    setCartFeedback("Design saved to your studio library!");
  };

  // Export & upload exact-spec printfile PNGs, then add to cart with verified quote token!
  const handleAddToCart = async () => {
    if (!liveQuote) return;
    setAddingToCart(true);
    setCartFeedback(null);

    try {
      const uploadedPlacements: Array<{
        surfaceId: PrintSurfaceSpec["surfaceId"];
        vendorPlacementKey: string;
        printFileUrl?: string;
        layerCount: number;
        estimatedMinDpi?: number;
      }> = [];

      let previewThumb = selectedProduct.imageUrl;

      if (!selectedProduct.is3D) {
        const composites =
          (await canvasRef.current?.exportCompositePrintFiles()) ?? [];
        if (composites.length === 0) {
          setCartFeedback("Add at least one sticker, uploaded photo, or text layer first!");
          setAddingToCart(false);
          return;
        }

        previewThumb = canvasRef.current?.exportThumbnail() || selectedProduct.imageUrl;

        for (const comp of composites) {
          let uploadedUrl: string | undefined;
          try {
            const upRes = await fetch("/api/designs/upload-printfile", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                product_id: selectedProduct.id,
                surface_id: comp.surfaceId,
                data_url: comp.dataUrl,
              }),
            });
            if (upRes.ok) {
              const upData = await upRes.json();
              uploadedUrl = upData.url;
            }
          } catch {
            // Best-effort upload; server checkout validates before vendor dispatch
          }

          uploadedPlacements.push({
            surfaceId: comp.surfaceId,
            vendorPlacementKey: comp.vendorPlacementKey,
            printFileUrl: uploadedUrl,
            layerCount: comp.layerCount,
            estimatedMinDpi: comp.estimatedMinDpi ?? undefined,
          });
        }
      } else {
        const s = selectedProduct.surfaces[0];
        if (s) {
          uploadedPlacements.push({
            surfaceId: s.surfaceId,
            vendorPlacementKey: s.vendorPlacementKey,
            printFileUrl: logo3DUrl || undefined,
            layerCount: 1,
          });
        }
      }

      const allLayersFlat: StudioLayerLike[] = Object.values(surfaceLayers).flat();

      const cartProduct: Product = {
        id: `custom-${selectedProduct.id}-${Date.now()}`,
        slug: `custom-${selectedProduct.id}`,
        name: `Custom ${selectedProduct.name}`,
        description: `${selectedProduct.providerLabel} · ${selectedVariant?.name ?? "Custom"}`,
        category: selectedProduct.pricingProfileKey as any,
        price_cents: liveQuote.unitRetailCents,
        images: [previewThumb],
        is_active: true,
        is_featured: false,
        in_stock: true,
        source: "design_studio",
        design_data: {
          product_id: selectedProduct.id,
          provider: selectedProduct.provider,
          variant_id: selectedVariant?.id,
          printful_product_id:
            selectedProduct.provider === "printful"
              ? Number(selectedProduct.vendorProductId)
              : undefined,
          printful_variant_id:
            selectedProduct.provider === "printful"
              ? Number(selectedVariant?.vendorVariantId)
              : undefined,
          variant_size: selectedVariant?.size,
          variant_color: selectedProduct.is3D
            ? `${spec3D.colorName} (${spec3D.material})`
            : selectedVariant?.colorName,
          placements: uploadedPlacements,
          customization_3d: selectedProduct.is3D
            ? { ...spec3D, embossLogoUrl: logo3DUrl ?? undefined }
            : null,
          quote_token: liveQuote.quoteToken,
          local_pickup: Boolean(selectedProduct.supportsLocalPickup && localPickup),
          layers: allLayersFlat,
          view: activeSurface.surfaceId,
        },
      } as any;

      addItem(cartProduct, quantity);
      setCartFeedback(
        `Added to cart at verified price ${formatPrice(liveQuote.totalRetailCents)}! Ready for test checkout.`
      );
    } catch (err) {
      setCartFeedback(
        err instanceof Error ? err.message : "Could not add custom order to cart."
      );
    } finally {
      setAddingToCart(false);
    }
  };

  const filteredCatalog = useMemo(() => {
    return catalog.filter((p) => {
      if (categoryFilter !== "all" && p.category !== categoryFilter) return false;
      if (providerFilter !== "all" && p.provider !== providerFilter) return false;
      return true;
    });
  }, [catalog, categoryFilter, providerFilter]);

  const totalLayerCount = useMemo(
    () =>
      Object.values(surfaceLayers).reduce(
        (sum, arr) => sum + arr.filter((l) => l.visible !== false).length,
        0
      ),
    [surfaceLayers]
  );

  return (
    <div className="space-y-5">
      {/* Private Lab Top Banner */}
      <div className="rounded-2xl border border-amber-500/30 bg-gradient-to-r from-[#061B0E] via-[#13291B] to-[#1D2F23] p-5 text-sand shadow-soft">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-400/15 border border-amber-400/30 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-amber-200 mb-2">
              <Lock className="h-3 w-3" /> Private Owner Lab · Hidden From Public Storefront
            </div>
            <h1 className="font-heading text-2xl sm:text-3xl font-bold text-white">
              Next-Gen Custom Studio — 2D Merch + 3D Fab Lab
            </h1>
            <p className="mt-1 text-xs sm:text-sm text-sand/80 max-w-2xl">
              Upload photos, strip backgrounds into layerable die-cut stickers, customize 3D-printed coffee gear,
              and verify live vendor cost + shipping + Kynda profit margin at point of sale.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/admin/pricing"
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-3 py-2 text-xs font-semibold text-white hover:bg-white/20"
            >
              Pricing Rules <ExternalLink className="h-3.5 w-3.5" />
            </Link>
            <Link
              href="/shop/merch/checkout"
              className="inline-flex items-center gap-1.5 rounded-lg bg-forest-300 px-3.5 py-2 text-xs font-bold text-[#061B0E] hover:bg-white transition"
            >
              <ShoppingCart className="h-3.5 w-3.5" /> Merch Checkout
            </Link>
          </div>
        </div>

        {/* Connected Multi-Vendor Readiness Strip */}
        {providers.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
            <span className="text-[11px] uppercase tracking-wider text-sand/60 mr-1">
              Fulfillment Network:
            </span>
            {providers.map((prov) => (
              <span
                key={prov.id}
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                  prov.configured
                    ? "bg-green-500/20 text-green-200 border border-green-400/30"
                    : "bg-white/10 text-sand/70 border border-white/15"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    prov.configured ? "bg-green-400" : "bg-amber-300"
                  }`}
                />
                {prov.name}
                {prov.supports3D && " · 3D"}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Main 3-Column Studio Workspace */}
      <div className="grid gap-5 xl:grid-cols-12 items-start">
        {/* LEFT RAIL (4 cols): Blanks, Stickers & Inspiration, AI Gen, Saved */}
        <div className="xl:col-span-4 rounded-2xl border border-latte/25 bg-card overflow-hidden">
          <div className="grid grid-cols-4 border-b border-latte/20 bg-background/60">
            {(
              [
                { id: "catalog", label: "Blanks", icon: Package },
                { id: "stickers", label: "Stickers", icon: Sticker },
                { id: "generate", label: "AI Art", icon: Wand2 },
                { id: "saved", label: "Saved", icon: FolderOpen },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`flex flex-col items-center justify-center gap-1 py-3 text-[11px] font-semibold transition border-b-2 min-h-[54px] ${
                  activeTab === t.id
                    ? "border-forest text-forest bg-card"
                    : "border-transparent text-mocha hover:text-espresso"
                }`}
              >
                <t.icon className="h-4 w-4" />
                {t.label}
              </button>
            ))}
          </div>

          <div className="p-4 max-h-[760px] overflow-y-auto space-y-4">
            {/* TAB 1: MULTI-VENDOR 2D & 3D CATALOG */}
            {activeTab === "catalog" && (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { key: "all", label: "All" },
                      { key: "apparel", label: "Apparel" },
                      { key: "drinkware", label: "Drinkware" },
                      { key: "3d-printed", label: "3D Printed" },
                      { key: "accessories", label: "Accessories" },
                      { key: "wall-art", label: "Wall Art" },
                    ] as const
                  ).map((cat) => (
                    <button
                      key={cat.key}
                      type="button"
                      onClick={() => setCategoryFilter(cat.key)}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                        categoryFilter === cat.key
                          ? "bg-forest text-white"
                          : "bg-background text-mocha border border-latte/30 hover:text-espresso"
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap gap-1">
                  {(
                    [
                      { key: "all", label: "All Vendors" },
                      { key: "printful", label: "Printful" },
                      { key: "printify", label: "Printify" },
                      { key: "gelato", label: "Gelato" },
                      { key: "slant3d", label: "Slant 3D" },
                      { key: "craftcloud", label: "Craftcloud" },
                      { key: "in_house_fab", label: "In-Store Fab" },
                    ] as const
                  ).map((prov) => (
                    <button
                      key={prov.key}
                      type="button"
                      onClick={() => setProviderFilter(prov.key)}
                      className={`rounded-md px-2 py-1 text-[10px] font-medium transition ${
                        providerFilter === prov.key
                          ? "bg-espresso text-white"
                          : "bg-muted/60 text-mocha hover:text-espresso"
                      }`}
                    >
                      {prov.label}
                    </button>
                  ))}
                </div>

                <div className="space-y-2">
                  {filteredCatalog.map((prod) => {
                    const active = prod.id === selectedProduct.id;
                    return (
                      <button
                        key={prod.id}
                        type="button"
                        onClick={() => handleSelectProduct(prod)}
                        className={`flex w-full items-center gap-3 rounded-xl border p-2.5 text-left transition ${
                          active
                            ? "border-forest bg-forest/10"
                            : "border-latte/25 bg-background hover:border-forest/40"
                        }`}
                      >
                        <div className="h-14 w-14 shrink-0 rounded-lg bg-white border border-latte/20 flex items-center justify-center overflow-hidden">
                          {prod.is3D ? (
                            <Box className="h-7 w-7 text-forest" />
                          ) : (
                            <img
                              src={prod.imageUrl}
                              alt={prod.name}
                              className="h-full w-full object-contain p-1"
                            />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-semibold text-espresso truncate">
                              {prod.name}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                            <span className="rounded bg-forest/15 px-1.5 py-0.5 font-semibold text-forest">
                              {prod.providerLabel}
                            </span>
                            {prod.is3D && (
                              <span className="rounded bg-purple-100 px-1.5 py-0.5 font-semibold text-purple-800">
                                3D
                              </span>
                            )}
                            <span className="text-mocha">
                              {prod.surfaces.length} zone{prod.surfaces.length > 1 ? "s" : ""} ·{" "}
                              {prod.leadTimeDays.min}–{prod.leadTimeDays.max}d
                            </span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Variant Picker for Active 2D Product */}
                {!selectedProduct.is3D && selectedProduct.variants.length > 0 && (
                  <div className="border-t border-latte/20 pt-3 space-y-2">
                    <p className="text-xs font-semibold text-espresso">
                      Size & Color — <span className="text-forest">{selectedVariant?.name}</span>
                    </p>
                    <div className="grid grid-cols-2 gap-1.5 max-h-48 overflow-y-auto pr-1">
                      {selectedProduct.variants.slice(0, 24).map((v) => {
                        const active = selectedVariant?.id === v.id;
                        return (
                          <button
                            key={v.id}
                            type="button"
                            onClick={() => setSelectedVariant(v)}
                            className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-[11px] transition ${
                              active
                                ? "border-forest bg-forest/10 font-semibold text-espresso"
                                : "border-latte/25 bg-background text-mocha hover:border-forest/40"
                            }`}
                          >
                            <span
                              className="h-3.5 w-3.5 rounded-full border border-black/20 shrink-0"
                              style={{ backgroundColor: v.colorHex }}
                            />
                            <span className="truncate">{v.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            )}

            {/* TAB 2: STICKERS, KYNDA LOGOS & COMMUNITY/SEASONAL INSPIRATION */}
            {activeTab === "stickers" && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-mocha mb-2">
                    Kynda Official Logos (1-Click Sticker)
                  </h3>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { name: "Kynda Emblem Black", url: KYND_LOGO.url, bg: "bg-white" },
                      {
                        name: "Kynda Emblem Cream",
                        url: "/images/logos/kynda-logo-cream.png",
                        bg: "bg-[#061B0E]",
                      },
                    ].map((logo) => (
                      <button
                        key={logo.name}
                        type="button"
                        onClick={() => handleDropSticker(logo.url, logo.name)}
                        className={`flex flex-col items-center gap-1.5 rounded-xl border border-latte/30 p-3 hover:border-forest transition ${logo.bg}`}
                      >
                        <img src={logo.url} alt={logo.name} className="h-14 w-14 object-contain" />
                        <span
                          className={`text-[11px] font-medium ${
                            logo.bg === "bg-white" ? "text-espresso" : "text-sand"
                          }`}
                        >
                          {logo.name}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Curated / Community / Seasonal Designs from Admin */}
                {curatedDesigns.length > 0 && (
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-mocha mb-2">
                      Community & Seasonal Specials
                    </h3>
                    <div className="grid grid-cols-2 gap-2">
                      {curatedDesigns.map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => handleDropSticker(d.image_url, d.name)}
                          className="group relative rounded-xl border border-latte/25 bg-background p-2 text-left hover:border-forest transition"
                        >
                          <img
                            src={d.image_url}
                            alt={d.name}
                            className="h-24 w-full rounded-lg object-contain bg-white p-1"
                          />
                          <p className="mt-1.5 text-[11px] font-medium text-espresso truncate">
                            {d.name}
                          </p>
                          {d.trending && (
                            <span className="absolute top-2 right-2 rounded-full bg-amber-500 px-1.5 py-0.5 text-[9px] font-bold text-white">
                              Trending
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Preset Starter Stickers */}
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-mocha mb-2">
                    Kynda Starter Sticker Pack
                  </h3>
                  <div className="grid grid-cols-2 gap-2">
                    {DEFAULT_DESIGNS.slice(0, 10).map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => handleDropSticker(d.imageUrl, d.name)}
                        className="rounded-xl border border-latte/25 bg-background p-2 text-left hover:border-forest transition"
                      >
                        <img
                          src={d.imageUrl}
                          alt={d.name}
                          className="h-20 w-full rounded-lg object-contain bg-white p-1"
                        />
                        <p className="mt-1 text-[11px] font-medium text-espresso truncate">
                          {d.name}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: AI STICKER & TRENDING ART GENERATOR */}
            {activeTab === "generate" && (
              <div className="space-y-4">
                <div>
                  <p className="text-xs font-semibold text-espresso mb-2">
                    Inspiration Packs (Seasonal, Memes, Hill Country, Trending)
                  </p>
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {(["kynda-brand", "local", "seasonal", "memes", "trending", "vintage"] as DesignTheme[]).map(
                      (theme) => (
                        <button
                          key={theme}
                          type="button"
                          onClick={() => setIdeaTheme(theme)}
                          className={`rounded-full px-2.5 py-1 text-[11px] font-semibold capitalize ${
                            ideaTheme === theme
                              ? "bg-forest text-white"
                              : "bg-background border border-latte/30 text-mocha"
                          }`}
                        >
                          {theme === "kynda-brand" ? "Kynda Brand" : theme}
                        </button>
                      )
                    )}
                  </div>
                  <div className="space-y-1">
                    {(
                      DESIGN_RECOMMENDATIONS.find((r) => r.theme === ideaTheme)?.prompts ?? []
                    ).map((ideaPrompt, idx) => (
                      <button
                        key={`${ideaTheme}-${idx}`}
                        type="button"
                        onClick={() => setPrompt(ideaPrompt)}
                        className="w-full rounded-lg border border-latte/25 bg-background px-2.5 py-2 text-left text-xs hover:border-forest transition"
                      >
                        <span className="text-[11px] text-espresso line-clamp-2">
                          {ideaPrompt}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                <form onSubmit={handleGenerateAI} className="space-y-2.5">
                  <textarea
                    rows={3}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    placeholder="Describe a sticker, coffee meme, Hill Country sunset, or emblem..."
                    className="w-full rounded-xl border border-latte/40 bg-background p-3 text-xs text-espresso focus:border-forest focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={isGenerating || !prompt.trim()}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-forest py-2.5 text-xs font-bold text-white hover:bg-forest/90 disabled:opacity-50 min-h-[44px]"
                  >
                    {isGenerating ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" /> Generating Artwork…
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-4 w-4" /> Generate Print-Ready Art
                      </>
                    )}
                  </button>
                </form>

                {genError && (
                  <p className="rounded-lg bg-red-50 border border-red-200 p-2.5 text-xs text-red-700">
                    {genError}
                  </p>
                )}

                {generatedArt && (
                  <div className="rounded-xl border border-forest/30 bg-background p-3 space-y-2">
                    <img
                      src={generatedArt.url}
                      alt={generatedArt.prompt}
                      className="w-full rounded-lg object-contain bg-white max-h-56"
                    />
                    <button
                      type="button"
                      onClick={() => handleDropSticker(generatedArt.url, "AI Sticker")}
                      className="w-full rounded-lg bg-forest py-2 text-xs font-semibold text-white hover:bg-forest/90"
                    >
                      Drop onto Product Canvas
                    </button>
                    <p className="text-[11px] text-mocha">
                      Tip: Click the layer on the canvas and hit <strong>Remove Background</strong> or{" "}
                      <strong>Make Die-Cut Sticker</strong> to clean edges cleanly!
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* TAB 4: SAVED STUDIO SESSIONS */}
            {activeTab === "saved" && (
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={handleSaveSession}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-forest bg-forest/10 py-2.5 text-xs font-semibold text-forest hover:bg-forest hover:text-white transition min-h-[44px]"
                >
                  <Save className="h-4 w-4" /> Save Current Design Snapshot
                </button>
                {savedDesigns.length === 0 ? (
                  <p className="text-xs text-mocha text-center py-8">
                    No saved studio snapshots yet.
                  </p>
                ) : (
                  savedDesigns.map((d) => (
                    <div
                      key={d.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-latte/25 bg-background p-2.5"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          const prod = catalog.find((p) => p.id === d.product_id);
                          if (prod) {
                            setSelectedProduct(prod);
                            setSelectedVariant(
                              prod.variants.find((v) => v.id === d.variant_id) ??
                                prod.variants[0] ??
                                null
                            );
                            setSurfaceLayers(d.surface_layers ?? {});
                            if (d.customization_3d) setSpec3D(d.customization_3d);
                          }
                        }}
                        className="text-left flex-1 min-w-0"
                      >
                        <p className="text-xs font-semibold text-espresso truncate">{d.name}</p>
                        <p className="text-[10px] text-mocha">
                          {new Date(d.created_at).toLocaleDateString()}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const next = savedDesigns.filter((x) => x.id !== d.id);
                          setSavedDesigns(next);
                          writeLocalDesigns(next);
                        }}
                        className="p-1.5 text-mocha hover:text-red-600"
                        title="Delete snapshot"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>

        {/* CENTER STAGE (5 cols): 2D Sticker Canvas OR 3D Interactive Preview */}
        <div className="xl:col-span-5">
          {selectedProduct.is3D ? (
            <Studio3DPreview
              product={selectedProduct}
              spec={spec3D}
              onChange={setSpec3D}
              logoPreviewUrl={logo3DUrl}
            />
          ) : (
            <StickerStudioCanvas
              ref={canvasRef}
              product={selectedProduct}
              variant={selectedVariant}
              activeSurface={activeSurface}
              onSelectSurface={setActiveSurfaceId}
              surfaceLayers={surfaceLayers}
              onSurfaceLayersChange={setSurfaceLayers}
              onPreflightChange={setPreflights}
            />
          )}
        </div>

        {/* RIGHT RAIL (3 cols): Live Point-of-Sale Quote & Profit Margin Validator */}
        <div className="xl:col-span-3 space-y-4">
          <div className="rounded-2xl border border-latte/30 bg-card p-4 space-y-4 shadow-soft">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-forest">
                  {selectedProduct.providerLabel}
                </p>
                <h2 className="font-heading text-xl font-bold text-espresso leading-tight">
                  {selectedProduct.name}
                </h2>
                <p className="text-xs text-mocha mt-0.5">
                  {selectedProduct.is3D
                    ? `${spec3D.colorName} · ${spec3D.material}`
                    : selectedVariant?.name}
                </p>
              </div>
              <button
                type="button"
                onClick={fetchLiveQuote}
                disabled={quoting}
                title="Re-verify live vendor price"
                className="rounded-lg border border-latte/30 p-2 text-mocha hover:text-espresso"
              >
                <RefreshCw className={`h-4 w-4 ${quoting ? "animate-spin" : ""}`} />
              </button>
            </div>

            {/* Customer All-In Price Hero */}
            <div className="rounded-xl bg-background border border-latte/25 p-3.5">
              <div className="flex items-baseline justify-between">
                <span className="text-xs font-medium text-mocha">Customer All-In Price</span>
                {liveQuote ? (
                  <span className="font-heading text-3xl font-bold text-espresso tabular-nums">
                    {formatPrice(liveQuote.totalRetailCents)}
                  </span>
                ) : (
                  <span className="text-sm text-mocha">Calculating…</span>
                )}
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[11px]">
                <span className="text-forest font-medium inline-flex items-center gap-1">
                  <Truck className="h-3.5 w-3.5" />
                  {localPickup && selectedProduct.supportsLocalPickup
                    ? "In-Store Pickup ($0)"
                    : "Verified shipping included"}
                </span>
                {liveQuote && (
                  <span
                    className={`rounded-full px-2 py-0.5 font-semibold ${
                      liveQuote.quoteSource === "live_vendor_api"
                        ? "bg-green-100 text-green-800"
                        : liveQuote.quoteSource === "in_house_formula"
                          ? "bg-blue-100 text-blue-800"
                          : "bg-amber-100 text-amber-800"
                    }`}
                  >
                    {liveQuote.quoteSource === "live_vendor_api"
                      ? "Live API"
                      : liveQuote.quoteSource === "in_house_formula"
                        ? "In-Store Fab"
                        : "Buffered Est."}
                  </span>
                )}
              </div>
            </div>

            {/* Quantity + Destination ZIP Validator + Optional Pickup */}
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-mocha mb-1">Quantity</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={quantity}
                  onChange={(e) =>
                    setQuantity(Math.max(1, Math.min(20, parseInt(e.target.value || "1", 10))))
                  }
                  className="w-full rounded-lg border border-latte/40 bg-background px-2.5 py-2 text-sm text-espresso tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-mocha mb-1">
                  Ship-To ZIP (Live Check)
                </label>
                <input
                  type="text"
                  maxLength={10}
                  value={testZip}
                  onChange={(e) => setTestZip(e.target.value)}
                  placeholder="78657"
                  className="w-full rounded-lg border border-latte/40 bg-background px-2.5 py-2 text-sm text-espresso tabular-nums"
                />
              </div>
            </div>

            {selectedProduct.supportsLocalPickup && (
              <label className="flex items-center gap-2 rounded-lg border border-forest/30 bg-forest/5 px-3 py-2 text-xs text-espresso cursor-pointer">
                <input
                  type="checkbox"
                  checked={localPickup}
                  onChange={(e) => setLocalPickup(e.target.checked)}
                  className="accent-forest"
                />
                <Store className="h-4 w-4 text-forest shrink-0" />
                <span>In-Store Pickup at 4909 RM 2147 ($0 freight)</span>
              </label>
            )}

            {/* Owner Profit & Margin Guarantee Inspector */}
            {liveQuote && (
              <div className="rounded-xl border border-forest/30 bg-forest/5 p-3 space-y-2">
                <button
                  type="button"
                  onClick={() => setShowProfitBreakdown((s) => !s)}
                  className="flex w-full items-center justify-between text-xs font-bold text-forest"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck className="h-4 w-4" />
                    Profit Lock: {formatPrice(liveQuote.kyndaNetProfitCents)} (
                    {(liveQuote.realizedMarginPct * 100).toFixed(1)}%)
                  </span>
                  <span className="text-[10px] underline">
                    {showProfitBreakdown ? "Hide" : "Details"}
                  </span>
                </button>

                {showProfitBreakdown && (
                  <div className="space-y-1 border-t border-forest/15 pt-2 text-[11px] text-espresso/85">
                    {liveQuote.breakdown.map((line, i) => (
                      <div key={i} className="leading-snug">
                        • {line}
                      </div>
                    ))}
                    {liveQuote.warnings.length > 0 && (
                      <div className="mt-2 space-y-1 border-t border-amber-300/40 pt-2 text-[10px] text-amber-800">
                        {liveQuote.warnings.map((w, idx) => (
                          <div key={idx} className="flex items-start gap-1">
                            <AlertTriangle className="h-3 w-3 shrink-0 mt-0.5" />
                            <span>{w}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {quoteError && (
              <p className="rounded-lg bg-red-50 border border-red-200 p-2 text-xs text-red-700">
                {quoteError}
              </p>
            )}

            {/* Primary Add to Cart CTA */}
            <button
              type="button"
              onClick={handleAddToCart}
              disabled={addingToCart || quoting || !liveQuote}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-forest py-3.5 text-sm font-bold text-white shadow-soft hover:bg-forest/90 disabled:opacity-50 transition min-h-[48px]"
            >
              {addingToCart ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Exporting Printfile & Adding…
                </>
              ) : (
                <>
                  <ShoppingCart className="h-4 w-4" /> Add Custom Order ·{" "}
                  {liveQuote ? formatPrice(liveQuote.totalRetailCents) : "…"}
                </>
              )}
            </button>

            {cartFeedback && (
              <div className="rounded-xl border border-forest/30 bg-forest/10 p-3 text-xs text-espresso space-y-2">
                <p className="flex items-center gap-1.5 font-medium text-forest">
                  <Check className="h-4 w-4 shrink-0" /> {cartFeedback}
                </p>
                <Link
                  href="/shop/merch/checkout"
                  className="inline-flex items-center gap-1 text-xs font-bold text-forest underline"
                >
                  Proceed to Verified Merch Checkout →
                </Link>
              </div>
            )}

            <div className="border-t border-latte/20 pt-3 text-[11px] text-mocha space-y-1">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1">
                  <Layers className="h-3.5 w-3.5" /> Active Design Layers
                </span>
                <span className="font-semibold text-espresso">
                  {selectedProduct.is3D ? "3D Parametric" : `${totalLayerCount} layer(s)`}
                </span>
              </div>
              <p className="text-[10px] text-mocha/80">
                Point-of-sale re-verification runs automatically at checkout so vendor pricing shifts
                or extra placements never erode Kynda&apos;s profit margin.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
