"use client";

import React, {
  useState,
  useRef,
  useEffect,
  useCallback,
  useImperativeHandle,
  forwardRef,
  useMemo,
} from "react";
import {
  Stage,
  Layer,
  Image as KonvaImage,
  Text,
  Rect,
  Group,
  Line,
  Transformer,
} from "react-konva";
import Konva from "konva";
import {
  Trash2,
  Upload,
  Type,
  Eye,
  EyeOff,
  RotateCcw,
  Undo2,
  Redo2,
  Copy,
  ChevronUp,
  ChevronDown,
  Pencil,
  Shirt,
  Sparkles,
  Scissors,
  FlipHorizontal2,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Sticker,
} from "lucide-react";
import { canvasSafeImageUrl } from "@/lib/printful/catalog";
import type {
  DropshipProduct,
  DropshipVariant,
  PrintSurfaceSpec,
} from "@/lib/dropship/types";
import {
  STUDIO_VIRTUAL_SIZE,
  surfaceToStageBox,
  validateDesignPreflight,
  type StudioLayerLike,
  type SurfacePreflightResult,
} from "@/lib/dropship/placement-spec";
import { removeBackgroundLocally } from "@/lib/designs/image-cleanup";

const VIRTUAL = STUDIO_VIRTUAL_SIZE;

export type SurfaceLayersMap = Record<string, StudioLayerLike[]>;

export interface StickerStudioCanvasHandle {
  addLayerFromUrl: (
    url: string,
    type: StudioLayerLike["type"],
    name?: string
  ) => void;
  clearActiveSurface: () => void;
  clearAllSurfaces: () => void;
  getAllSurfaceLayers: () => SurfaceLayersMap;
  loadSurfaceLayers: (map: SurfaceLayersMap) => void;
  exportThumbnail: () => string | null;
  /**
   * Export exact-spec transparent print-ready PNG data URLs for EVERY surface
   * that currently has visible layers, clipped strictly to that surface's
   * canonical bounding box!
   */
  exportCompositePrintFiles: () => Promise<
    Array<{
      surfaceId: PrintSurfaceSpec["surfaceId"];
      vendorPlacementKey: string;
      dataUrl: string;
      layerCount: number;
      estimatedMinDpi: number | null;
    }>
  >;
}

interface StickerStudioCanvasProps {
  product: DropshipProduct;
  variant?: DropshipVariant | null;
  activeSurface: PrintSurfaceSpec;
  onSelectSurface: (surfaceId: PrintSurfaceSpec["surfaceId"]) => void;
  surfaceLayers: SurfaceLayersMap;
  onSurfaceLayersChange: (next: SurfaceLayersMap) => void;
  onPreflightChange?: (preflights: Record<string, SurfacePreflightResult>) => void;
}

const FONT_OPTIONS = [
  { label: "Heirloom Serif", value: "'EB Garamond', Georgia, serif" },
  { label: "Modern Sans", value: "'Plus Jakarta Sans', system-ui, sans-serif" },
  { label: "Editorial Bold", value: "Impact, 'Arial Black', sans-serif" },
  { label: "Café Script", value: "'Brush Script MT', 'Segoe Script', cursive" },
  { label: "Typewriter", value: "'Courier New', monospace" },
];

const TEXT_COLORS = [
  "#1B1C1A",
  "#FFFFFF",
  "#061B0E",
  "#8C7851",
  "#B4CDB8",
  "#C8553D",
  "#D9A441",
];

function useLoadedImage(url: string | undefined): HTMLImageElement | null {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!url) {
      setImage(null);
      return;
    }
    let cancelled = false;
    const img = new window.Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (!cancelled) setImage(img);
    };
    img.onerror = () => {
      if (!cancelled) setImage(null);
    };
    img.src = url;
    return () => {
      cancelled = true;
    };
  }, [url]);
  return image;
}

function CanvasLayerNode({
  layer,
  onSelect,
  onUpdate,
  onDragMoveCenterSnap,
  interactive,
}: {
  layer: StudioLayerLike;
  onSelect: () => void;
  onUpdate: (changes: Partial<StudioLayerLike>) => void;
  onDragMoveCenterSnap: (x: number, y: number) => { x: number; y: number };
  interactive: boolean;
}) {
  const image = useLoadedImage(layer.url);

  // Store natural dimensions on first load so DPI preflight is 100% real
  useEffect(() => {
    if (
      image &&
      image.naturalWidth > 0 &&
      (layer.naturalWidth !== image.naturalWidth ||
        layer.naturalHeight !== image.naturalHeight)
    ) {
      onUpdate({
        naturalWidth: image.naturalWidth,
        naturalHeight: image.naturalHeight,
      });
    }
  }, [image, layer.naturalWidth, layer.naturalHeight]);

  if (layer.visible === false) return null;

  const common = {
    id: layer.id,
    x: layer.x,
    y: layer.y,
    scaleX: layer.scaleX * (layer.flipX ? -1 : 1),
    scaleY: layer.scaleY * (layer.flipY ? -1 : 1),
    rotation: layer.rotation,
    opacity: layer.opacity,
    draggable: interactive,
    listening: interactive,
    onClick: onSelect,
    onTap: onSelect,
    onDragStart: onSelect,
    onDragMove: (e: Konva.KonvaEventObject<DragEvent>) => {
      const snapped = onDragMoveCenterSnap(e.target.x(), e.target.y());
      e.target.x(snapped.x);
      e.target.y(snapped.y);
    },
    onDragEnd: (e: Konva.KonvaEventObject<DragEvent>) => {
      onUpdate({ x: e.target.x(), y: e.target.y() });
    },
    onTransformEnd: (e: Konva.KonvaEventObject<Event>) => {
      const node = e.target;
      onUpdate({
        x: node.x(),
        y: node.y(),
        scaleX: Math.abs(node.scaleX()),
        scaleY: Math.abs(node.scaleY()),
        rotation: node.rotation(),
      });
    },
  };

  if (layer.type === "text") {
    return (
      <Text
        {...common}
        text={layer.text || ""}
        fontSize={layer.fontSize || 64}
        fontFamily={layer.fontFamily || FONT_OPTIONS[0].value}
        fill={layer.color || "#1B1C1A"}
        align="center"
      />
    );
  }

  if (!image) return null;

  return (
    <KonvaImage
      {...common}
      image={image}
      offsetX={image.naturalWidth / 2}
      offsetY={image.naturalHeight / 2}
    />
  );
}

export const StickerStudioCanvas = forwardRef<
  StickerStudioCanvasHandle,
  StickerStudioCanvasProps
>(function StickerStudioCanvas(
  {
    product,
    variant,
    activeSurface,
    onSelectSurface,
    surfaceLayers,
    onSurfaceLayersChange,
    onPreflightChange,
  },
  ref
) {
  const stageRef = useRef<Konva.Stage>(null);
  const trRef = useRef<Konva.Transformer>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [displaySize, setDisplaySize] = useState(520);
  const [mode, setMode] = useState<"design" | "preview">("design");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [snapGuides, setSnapGuides] = useState<{ v: boolean; h: boolean }>({
    v: false,
    h: false,
  });

  // Undo/redo stacks per session
  const [history, setHistory] = useState<SurfaceLayersMap[]>([]);
  const [future, setFuture] = useState<SurfaceLayersMap[]>([]);

  // Background removal / sticker cleanup state
  const [cleaningBg, setCleaningBg] = useState(false);
  const [cleanupNotice, setCleanupNotice] = useState<string | null>(null);
  const [bgTolerance, setBgTolerance] = useState(44);
  const [addStickerBorder, setAddStickerBorder] = useState(false);

  // Text editor bar state
  const [textDraft, setTextDraft] = useState("KYNDA COFFEE");
  const [textColor, setTextColor] = useState("#061B0E");
  const [textFont, setTextFont] = useState(FONT_OPTIONS[0].value);
  const [showTextAdder, setShowTextAdder] = useState(false);

  const activeLayers = useMemo(
    () => surfaceLayers[activeSurface.surfaceId] ?? [],
    [surfaceLayers, activeSurface.surfaceId]
  );

  const selectedLayer = useMemo(
    () => activeLayers.find((l) => l.id === selectedId) ?? null,
    [activeLayers, selectedId]
  );

  const box = useMemo(() => surfaceToStageBox(activeSurface, VIRTUAL), [activeSurface]);

  // Responsive stage scaling (rAF-coalesced to avoid ResizeObserver thrash)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let rafId = 0;
    const measure = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const w = el.clientWidth;
        if (w > 120) setDisplaySize(Math.min(580, Math.floor(w)));
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  // Attach Konva Transformer to selected layer
  useEffect(() => {
    const tr = trRef.current;
    const stage = stageRef.current;
    if (!tr || !stage) return;
    if (mode !== "design" || !selectedId) {
      tr.nodes([]);
      tr.getLayer()?.batchDraw();
      return;
    }
    const node = stage.findOne(`#${selectedId}`);
    if (node) {
      tr.nodes([node]);
      tr.getLayer()?.batchDraw();
    } else {
      tr.nodes([]);
    }
  }, [selectedId, activeLayers, mode, activeSurface.surfaceId]);

  // Compute live preflight across all surfaces
  const preflights = useMemo(() => {
    const out: Record<string, SurfacePreflightResult> = {};
    for (const s of product.surfaces) {
      out[s.surfaceId] = validateDesignPreflight(
        s,
        surfaceLayers[s.surfaceId] ?? [],
        VIRTUAL
      );
    }
    return out;
  }, [product.surfaces, surfaceLayers]);

  useEffect(() => {
    onPreflightChange?.(preflights);
  }, [preflights, onPreflightChange]);

  const activePreflight = preflights[activeSurface.surfaceId];

  // Product photo (proxied for clean CORS canvas export)
  const rawProductPhoto =
    activeSurface.surfaceId === "back" && product.backImageUrl
      ? product.backImageUrl
      : variant?.imageUrl || product.imageUrl;
  const safeProductPhotoUrl = canvasSafeImageUrl(rawProductPhoto);
  const productImage = useLoadedImage(safeProductPhotoUrl);

  const commitLayers = useCallback(
    (nextMap: SurfaceLayersMap, recordHistory = true) => {
      if (recordHistory) {
        setHistory((h) => [...h.slice(-40), surfaceLayers]);
        setFuture([]);
      }
      onSurfaceLayersChange(nextMap);
    },
    [surfaceLayers, onSurfaceLayersChange]
  );

  const updateActiveLayers = useCallback(
    (updater: (prev: StudioLayerLike[]) => StudioLayerLike[], recordHistory = true) => {
      const next = updater(surfaceLayers[activeSurface.surfaceId] ?? []);
      commitLayers(
        {
          ...surfaceLayers,
          [activeSurface.surfaceId]: next,
        },
        recordHistory
      );
    },
    [surfaceLayers, activeSurface.surfaceId, commitLayers]
  );

  const addLayerFromUrl = useCallback(
    (url: string, type: StudioLayerLike["type"], name?: string) => {
      const safeUrl = url.startsWith("data:") || url.startsWith("/") ? url : canvasSafeImageUrl(url);
      const img = new window.Image();
      img.crossOrigin = "anonymous";
      const finalize = (nw: number, nh: number) => {
        const targetW = box.width * 0.62;
        const targetH = box.height * 0.62;
        const scale = Math.min(targetW / Math.max(1, nw), targetH / Math.max(1, nh));
        const newLayer: StudioLayerLike = {
          id: `layer-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          type,
          url: safeUrl,
          name: name || "Sticker",
          x: box.x + box.width / 2,
          y: box.y + box.height / 2,
          scaleX: Number(scale.toFixed(4)),
          scaleY: Number(scale.toFixed(4)),
          rotation: 0,
          opacity: 1,
          visible: true,
          naturalWidth: nw,
          naturalHeight: nh,
        };
        updateActiveLayers((prev) => [...prev, newLayer]);
        setSelectedId(newLayer.id);
        setMode("design");
      };
      img.onload = () => finalize(img.naturalWidth || 512, img.naturalHeight || 512);
      img.onerror = () => finalize(512, 512);
      img.src = safeUrl;
    },
    [box, updateActiveLayers]
  );

  // Snap-to-center guides inside the active print bounding box
  const handleDragCenterSnap = useCallback(
    (x: number, y: number) => {
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      const snapV = Math.abs(x - cx) < 14;
      const snapH = Math.abs(y - cy) < 14;
      setSnapGuides({ v: snapV, h: snapH });
      return {
        x: snapV ? cx : x,
        y: snapH ? cy : y,
      };
    },
    [box]
  );

  // Handle user photo upload (with optional automatic background cleanup)
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      if (dataUrl) {
        addLayerFromUrl(dataUrl, "upload", file.name.replace(/\.[^.]+$/, ""));
      }
    };
    reader.readAsDataURL(file);
  };

  // Run 1-click AI (FAL BiRefNet) or instant Magic Eraser BG removal on selected layer!
  const handleCleanSelectedBackground = async (withBorder = addStickerBorder) => {
    if (!selectedLayer || !selectedLayer.url || selectedLayer.type === "text") return;
    setCleaningBg(true);
    setCleanupNotice(null);
    try {
      let resultUrl = selectedLayer.url;

      // Try AI BiRefNet first when image is an HTTPS URL (data URLs run locally instantaneously)
      if (selectedLayer.url.startsWith("http")) {
        try {
          const res = await fetch("/api/designs/remove-bg", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ image_url: selectedLayer.url }),
          });
          const data = await res.json();
          if (data.success && data.image_url) {
            resultUrl = canvasSafeImageUrl(data.image_url);
            setCleanupNotice("Background removed with AI BiRefNet.");
          } else {
            const local = await removeBackgroundLocally(selectedLayer.url, {
              tolerance: bgTolerance,
              addStickerOutline: withBorder,
              outlinePx: 14,
              outlineColor: "#FFFFFF",
            });
            resultUrl = local.dataUrl;
            setCleanupNotice(data.reason || "Instant Magic Eraser applied!");
          }
        } catch {
          const local = await removeBackgroundLocally(selectedLayer.url, {
            tolerance: bgTolerance,
            addStickerOutline: withBorder,
            outlinePx: 14,
            outlineColor: "#FFFFFF",
          });
          resultUrl = local.dataUrl;
          setCleanupNotice("Instant Magic Eraser applied!");
        }
      } else {
        const local = await removeBackgroundLocally(selectedLayer.url, {
          tolerance: bgTolerance,
          addStickerOutline: withBorder,
          outlinePx: 14,
          outlineColor: "#FFFFFF",
        });
        resultUrl = local.dataUrl;
        setCleanupNotice(
          withBorder
            ? "Background removed + die-cut sticker border added!"
            : "Background removed cleanly — ready to position as a sticker!"
        );
      }

      // If AI succeeded AND user wants a die-cut sticker border, apply border pass too
      if (withBorder && !resultUrl.startsWith("data:")) {
        const outlined = await removeBackgroundLocally(resultUrl, {
          tolerance: 0,
          trimTransparent: true,
          addStickerOutline: true,
          outlinePx: 14,
          outlineColor: "#FFFFFF",
        });
        resultUrl = outlined.dataUrl;
      }

      updateActiveLayers((prev) =>
        prev.map((l) =>
          l.id === selectedLayer.id
            ? {
                ...l,
                url: resultUrl,
                type: "sticker",
                stickerBorder: withBorder,
                name: l.name?.includes("Sticker") ? l.name : `${l.name || "Photo"} (Sticker)`,
              }
            : l
        )
      );
    } catch (err) {
      setCleanupNotice(
        err instanceof Error ? err.message : "Could not clean image background."
      );
    } finally {
      setCleaningBg(false);
    }
  };

  const handleAddText = () => {
    const clean = textDraft.trim();
    if (!clean) return;
    const newLayer: StudioLayerLike = {
      id: `text-${Date.now()}`,
      type: "text",
      text: clean,
      name: clean.slice(0, 18),
      fontSize: 64,
      fontFamily: textFont,
      color: textColor,
      x: box.x + box.width * 0.2,
      y: box.y + box.height * 0.45,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      opacity: 1,
      visible: true,
    };
    updateActiveLayers((prev) => [...prev, newLayer]);
    setSelectedId(newLayer.id);
    setShowTextAdder(false);
  };

  // Expose imperative handle (including real print-ready composite PNG export!)
  useImperativeHandle(
    ref,
    () => ({
      addLayerFromUrl,
      clearActiveSurface: () => {
        updateActiveLayers(() => []);
        setSelectedId(null);
      },
      clearAllSurfaces: () => {
        commitLayers({});
        setSelectedId(null);
      },
      getAllSurfaceLayers: () => surfaceLayers,
      loadSurfaceLayers: (map) => {
        commitLayers(map, false);
        setSelectedId(null);
      },
      exportThumbnail: () => {
        const stage = stageRef.current;
        if (!stage) return null;
        const prevSelected = selectedId;
        if (trRef.current) trRef.current.nodes([]);
        const dataUrl = stage.toDataURL({ pixelRatio: 0.7 });
        if (prevSelected) {
          const node = stage.findOne(`#${prevSelected}`);
          if (node && trRef.current) trRef.current.nodes([node]);
        }
        return dataUrl;
      },
      exportCompositePrintFiles: async () => {
        const results: Array<{
          surfaceId: PrintSurfaceSpec["surfaceId"];
          vendorPlacementKey: string;
          dataUrl: string;
          layerCount: number;
          estimatedMinDpi: number | null;
        }> = [];

        for (const surface of product.surfaces) {
          const layers = (surfaceLayers[surface.surfaceId] ?? []).filter(
            (l) => l.visible !== false
          );
          if (layers.length === 0) continue;

          const sBox = surfaceToStageBox(surface, VIRTUAL);
          // Cap browser composite canvas to 2400px max side while preserving exact aspect ratio
          const targetScale = Math.min(
            1,
            2400 / Math.max(surface.printWidthPx, surface.printHeightPx)
          );
          const outW = Math.max(600, Math.round(surface.printWidthPx * targetScale));
          const outH = Math.max(600, Math.round(surface.printHeightPx * targetScale));

          const outCanvas = document.createElement("canvas");
          outCanvas.width = outW;
          outCanvas.height = outH;
          const ctx = outCanvas.getContext("2d");
          if (!ctx) continue;

          const scaleX = outW / Math.max(1, sBox.width);
          const scaleY = outH / Math.max(1, sBox.height);

          for (const l of layers) {
            ctx.save();
            ctx.globalAlpha = l.opacity ?? 1;
            const lx = (l.x - sBox.x) * scaleX;
            const ly = (l.y - sBox.y) * scaleY;
            ctx.translate(lx, ly);
            ctx.rotate(((l.rotation || 0) * Math.PI) / 180);

            if (l.type === "text" && l.text) {
              ctx.scale(
                (l.scaleX || 1) * (l.flipX ? -1 : 1) * scaleX,
                (l.scaleY || 1) * (l.flipY ? -1 : 1) * scaleY
              );
              ctx.font = `${l.fontSize || 64}px ${l.fontFamily || "Georgia, serif"}`;
              ctx.fillStyle = l.color || "#1B1C1A";
              ctx.textBaseline = "top";
              ctx.fillText(l.text, 0, 0);
            } else if (l.url) {
              try {
                const img = await new Promise<HTMLImageElement>((resolve, reject) => {
                  const i = new window.Image();
                  i.crossOrigin = "anonymous";
                  i.onload = () => resolve(i);
                  i.onerror = () => reject(new Error("Layer image load failed"));
                  i.src = l.url!;
                });
                const drawW = img.naturalWidth * (l.scaleX || 1) * scaleX;
                const drawH = img.naturalHeight * (l.scaleY || 1) * scaleY;
                ctx.scale(l.flipX ? -1 : 1, l.flipY ? -1 : 1);
                ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
              } catch {
                // Skip unloadable layer cleanly
              }
            }
            ctx.restore();
          }

          const pf = preflights[surface.surfaceId];
          results.push({
            surfaceId: surface.surfaceId,
            vendorPlacementKey: surface.vendorPlacementKey,
            dataUrl: outCanvas.toDataURL("image/png"),
            layerCount: layers.length,
            estimatedMinDpi: pf?.estimatedMinDpi ?? null,
          });
        }

        return results;
      },
    }),
    [
      addLayerFromUrl,
      updateActiveLayers,
      commitLayers,
      surfaceLayers,
      selectedId,
      product.surfaces,
      preflights,
    ]
  );

  const stageScale = displaySize / VIRTUAL;

  return (
    <div className="space-y-3">
      {/* Top Toolbar: Surfaces + Mode + History + Upload/Text */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-latte/25 bg-card p-2.5">
        {/* Surface Tabs (Front / Back / Wrap) */}
        <div className="flex flex-wrap items-center gap-1.5">
          {product.surfaces.map((s) => {
            const count = (surfaceLayers[s.surfaceId] ?? []).filter(
              (l) => l.visible !== false
            ).length;
            const active = s.surfaceId === activeSurface.surfaceId;
            return (
              <button
                key={s.surfaceId}
                type="button"
                onClick={() => {
                  setSelectedId(null);
                  onSelectSurface(s.surfaceId);
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition min-h-[38px] ${
                  active
                    ? "bg-forest text-white"
                    : "bg-background text-mocha hover:text-espresso border border-latte/30"
                }`}
              >
                <span>{s.label}</span>
                {count > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                      active ? "bg-white/20 text-white" : "bg-forest/15 text-forest"
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Mode + Undo/Redo + Quick Actions */}
        <div className="flex items-center gap-1.5">
          <div className="flex rounded-lg border border-latte/30 bg-background p-0.5">
            <button
              type="button"
              onClick={() => setMode("design")}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
                mode === "design" ? "bg-forest text-white" : "text-mocha"
              }`}
            >
              <Pencil className="h-3.5 w-3.5" /> Edit
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedId(null);
                setMode("preview");
              }}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
                mode === "preview" ? "bg-forest text-white" : "text-mocha"
              }`}
            >
              <Shirt className="h-3.5 w-3.5" /> Preview
            </button>
          </div>

          <button
            type="button"
            disabled={history.length === 0}
            onClick={() => {
              const prev = history[history.length - 1];
              if (!prev) return;
              setFuture((f) => [surfaceLayers, ...f]);
              setHistory((h) => h.slice(0, -1));
              onSurfaceLayersChange(prev);
            }}
            title="Undo"
            className="rounded-lg border border-latte/30 p-2 text-mocha hover:text-espresso disabled:opacity-30"
          >
            <Undo2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={future.length === 0}
            onClick={() => {
              const next = future[0];
              if (!next) return;
              setHistory((h) => [...h, surfaceLayers]);
              setFuture((f) => f.slice(1));
              onSurfaceLayersChange(next);
            }}
            title="Redo"
            className="rounded-lg border border-latte/30 p-2 text-mocha hover:text-espresso disabled:opacity-30"
          >
            <Redo2 className="h-4 w-4" />
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={handleFileUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-forest/10 border border-forest/30 px-3 py-1.5 text-xs font-semibold text-forest hover:bg-forest hover:text-white transition min-h-[38px]"
          >
            <Upload className="h-3.5 w-3.5" /> Upload Photo
          </button>
          <button
            type="button"
            onClick={() => setShowTextAdder((s) => !s)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-latte/30 bg-background px-3 py-1.5 text-xs font-semibold text-espresso hover:border-forest/40 min-h-[38px]"
          >
            <Type className="h-3.5 w-3.5" /> Add Text
          </button>
        </div>
      </div>

      {/* Inline Text Composer */}
      {showTextAdder && (
        <div className="rounded-xl border border-forest/30 bg-card p-3 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={textDraft}
              onChange={(e) => setTextDraft(e.target.value)}
              placeholder="Enter custom text..."
              className="flex-1 min-w-[180px] rounded-lg border border-latte/40 bg-background px-3 py-2 text-sm text-espresso"
            />
            <select
              value={textFont}
              onChange={(e) => setTextFont(e.target.value)}
              className="rounded-lg border border-latte/40 bg-background px-2.5 py-2 text-xs text-espresso"
            >
              {FONT_OPTIONS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
            <div className="flex items-center gap-1">
              {TEXT_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setTextColor(c)}
                  className={`h-6 w-6 rounded-full border ${
                    textColor === c ? "ring-2 ring-forest ring-offset-1" : "border-black/20"
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={handleAddText}
              className="rounded-lg bg-forest px-3.5 py-2 text-xs font-semibold text-white"
            >
              Drop Text
            </button>
          </div>
        </div>
      )}

      {/* Selected Layer Sticker Cleanup & Controls Bar */}
      {selectedLayer && (
        <div className="rounded-xl border border-forest/30 bg-forest/5 p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-espresso">
              <Sticker className="h-4 w-4 text-forest" />
              <span>Selected: {selectedLayer.name || selectedLayer.text || "Layer"}</span>
              {selectedLayer.naturalWidth && (
                <span className="text-[11px] font-normal text-mocha">
                  ({selectedLayer.naturalWidth}×{selectedLayer.naturalHeight}px)
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {selectedLayer.type !== "text" && (
                <>
                  <button
                    type="button"
                    disabled={cleaningBg}
                    onClick={() => handleCleanSelectedBackground(false)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-forest px-3 py-1.5 text-xs font-semibold text-white hover:bg-forest/90 disabled:opacity-50"
                  >
                    {cleaningBg ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Scissors className="h-3.5 w-3.5" />
                    )}
                    Remove Background
                  </button>
                  <button
                    type="button"
                    disabled={cleaningBg}
                    onClick={() => {
                      setAddStickerBorder(true);
                      handleCleanSelectedBackground(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-forest/40 bg-card px-3 py-1.5 text-xs font-semibold text-forest hover:bg-forest/10 disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Make Die-Cut Sticker
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() =>
                  updateActiveLayers((prev) =>
                    prev.map((l) =>
                      l.id === selectedLayer.id ? { ...l, flipX: !l.flipX } : l
                    )
                  )
                }
                title="Flip Horizontal"
                className="rounded-lg border border-latte/30 bg-card p-1.5 text-mocha hover:text-espresso"
              >
                <FlipHorizontal2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  updateActiveLayers((prev) => {
                    const copy: StudioLayerLike = {
                      ...selectedLayer,
                      id: `layer-${Date.now()}`,
                      x: selectedLayer.x + 28,
                      y: selectedLayer.y + 28,
                    };
                    setSelectedId(copy.id);
                    return [...prev, copy];
                  })
                }
                title="Duplicate"
                className="rounded-lg border border-latte/30 bg-card p-1.5 text-mocha hover:text-espresso"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  updateActiveLayers((prev) =>
                    prev.filter((l) => l.id !== selectedLayer.id)
                  );
                  setSelectedId(null);
                }}
                title="Delete Layer"
                className="rounded-lg border border-red-300 bg-red-50 p-1.5 text-red-600 hover:bg-red-100"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-[11px] text-mocha">
            <label className="flex items-center gap-2">
              <span>Opacity</span>
              <input
                type="range"
                min={0.15}
                max={1}
                step={0.05}
                value={selectedLayer.opacity}
                onChange={(e) =>
                  updateActiveLayers(
                    (prev) =>
                      prev.map((l) =>
                        l.id === selectedLayer.id
                          ? { ...l, opacity: parseFloat(e.target.value) }
                          : l
                      ),
                    false
                  )
                }
                className="w-24 accent-forest"
              />
              <span className="tabular-nums">{Math.round(selectedLayer.opacity * 100)}%</span>
            </label>

            {selectedLayer.type !== "text" && (
              <label className="flex items-center gap-2">
                <span>Cutout Sensitivity</span>
                <input
                  type="range"
                  min={15}
                  max={95}
                  step={3}
                  value={bgTolerance}
                  onChange={(e) => setBgTolerance(parseInt(e.target.value, 10))}
                  className="w-24 accent-forest"
                />
                <span className="tabular-nums">{bgTolerance}</span>
              </label>
            )}
          </div>

          {cleanupNotice && (
            <p className="text-xs font-medium text-forest">{cleanupNotice}</p>
          )}
        </div>
      )}

      {/* Main Konva Stage Container */}
      <div
        ref={containerRef}
        className="relative flex flex-col items-center justify-center rounded-2xl border border-latte/25 bg-[#F2EFEA] dark:bg-[#1B1B1B] p-3 overflow-hidden"
      >
        {/* Surface Spec & Live DPI Preflight HUD */}
        <div className="mb-2 flex w-full flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="rounded-full bg-card border border-latte/30 px-2.5 py-1 text-mocha">
            {activeSurface.label} · {activeSurface.physicalWidthIn}&quot; ×{" "}
            {activeSurface.physicalHeightIn}&quot; ({activeSurface.printWidthPx}×
            {activeSurface.printHeightPx}px · {activeSurface.technique.toUpperCase()})
          </span>
          {activePreflight && activePreflight.layerCount > 0 ? (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold ${
                activePreflight.status === "ok"
                  ? "bg-green-100 text-green-800"
                  : "bg-amber-100 text-amber-800"
              }`}
            >
              {activePreflight.status === "ok" ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5" />
              )}
              {activePreflight.estimatedMinDpi
                ? `~${activePreflight.estimatedMinDpi} DPI`
                : "Vector / Text"}{" "}
              · {activePreflight.status === "ok" ? "Print-Ready" : "Check Guides"}
            </span>
          ) : (
            <span className="text-mocha/70">Drop stickers, uploads, or text inside the dashed print zone</span>
          )}
        </div>

        <div
          className="relative rounded-xl overflow-hidden shadow-soft bg-white"
          style={{ width: displaySize, height: displaySize }}
        >
          <Stage
            ref={stageRef}
            width={displaySize}
            height={displaySize}
            scaleX={stageScale}
            scaleY={stageScale}
            onMouseDown={(e) => {
              if (e.target === e.target.getStage() || e.target.name() === "bg-photo") {
                setSelectedId(null);
              }
            }}
            onTouchStart={(e) => {
              if (e.target === e.target.getStage() || e.target.name() === "bg-photo") {
                setSelectedId(null);
              }
            }}
          >
            {/* Base Product Photo Layer */}
            <Layer>
              <Rect x={0} y={0} width={VIRTUAL} height={VIRTUAL} fill="#F7F5F0" name="bg-photo" />
              {productImage && (
                <KonvaImage
                  name="bg-photo"
                  image={productImage}
                  x={0}
                  y={0}
                  width={VIRTUAL}
                  height={VIRTUAL}
                />
              )}
            </Layer>

            {/* Clipped Print Zone + Layers */}
            <Layer>
              <Group
                clipX={mode === "preview" ? box.x : 0}
                clipY={mode === "preview" ? box.y : 0}
                clipWidth={mode === "preview" ? box.width : VIRTUAL}
                clipHeight={mode === "preview" ? box.height : VIRTUAL}
              >
                {activeLayers.map((layer) => (
                  <CanvasLayerNode
                    key={layer.id}
                    layer={layer}
                    interactive={mode === "design"}
                    onSelect={() => setSelectedId(layer.id)}
                    onDragMoveCenterSnap={handleDragCenterSnap}
                    onUpdate={(changes) => {
                      setSnapGuides({ v: false, h: false });
                      updateActiveLayers((prev) =>
                        prev.map((l) => (l.id === layer.id ? { ...l, ...changes } : l))
                      );
                    }}
                  />
                ))}
              </Group>

              {/* Bounding Box & Safe Margin Guides (Design Mode Only) */}
              {mode === "design" && (
                <>
                  <Rect
                    x={box.x}
                    y={box.y}
                    width={box.width}
                    height={box.height}
                    stroke="#061B0E"
                    strokeWidth={3}
                    dash={[14, 10]}
                    opacity={0.65}
                    listening={false}
                  />
                  <Rect
                    x={box.x + box.width * activeSurface.safeMarginPct}
                    y={box.y + box.height * activeSurface.safeMarginPct}
                    width={box.width * (1 - activeSurface.safeMarginPct * 2)}
                    height={box.height * (1 - activeSurface.safeMarginPct * 2)}
                    stroke="#8C7851"
                    strokeWidth={1.5}
                    dash={[6, 8]}
                    opacity={0.45}
                    listening={false}
                  />
                  {snapGuides.v && (
                    <Line
                      points={[
                        box.x + box.width / 2,
                        box.y,
                        box.x + box.width / 2,
                        box.y + box.height,
                      ]}
                      stroke="#16A34A"
                      strokeWidth={2}
                      dash={[8, 6]}
                      listening={false}
                    />
                  )}
                  {snapGuides.h && (
                    <Line
                      points={[
                        box.x,
                        box.y + box.height / 2,
                        box.x + box.width,
                        box.y + box.height / 2,
                      ]}
                      stroke="#16A34A"
                      strokeWidth={2}
                      dash={[8, 6]}
                      listening={false}
                    />
                  )}
                  <Transformer
                    ref={trRef}
                    rotateEnabled
                    keepRatio
                    borderStroke="#061B0E"
                    anchorStroke="#061B0E"
                    anchorFill="#FFFFFF"
                    anchorSize={14}
                  />
                </>
              )}
            </Layer>
          </Stage>
        </div>

        {/* Preflight Notices */}
        {activePreflight && activePreflight.issues.length > 0 && (
          <div className="mt-2.5 w-full space-y-1">
            {activePreflight.issues.slice(0, 3).map((iss, idx) => (
              <div
                key={`${iss.code}-${idx}`}
                className={`rounded-lg px-3 py-1.5 text-xs ${
                  iss.severity === "warning"
                    ? "bg-amber-50 border border-amber-200 text-amber-800"
                    : "bg-forest/5 border border-forest/20 text-forest"
                }`}
              >
                {iss.message}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Compact Layer Stack */}
      {activeLayers.length > 0 && (
        <div className="rounded-xl border border-latte/25 bg-card p-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-mocha">
              Layers on {activeSurface.label} ({activeLayers.length})
            </span>
            <button
              type="button"
              onClick={() => {
                updateActiveLayers(() => []);
                setSelectedId(null);
              }}
              className="inline-flex items-center gap-1 text-xs text-mocha hover:text-red-600"
            >
              <RotateCcw className="h-3 w-3" /> Clear Surface
            </button>
          </div>
          <div className="space-y-1">
            {[...activeLayers].reverse().map((layer) => {
              const realIdx = activeLayers.findIndex((l) => l.id === layer.id);
              const isSel = layer.id === selectedId;
              return (
                <div
                  key={layer.id}
                  onClick={() => setSelectedId(layer.id)}
                  className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs cursor-pointer transition ${
                    isSel
                      ? "bg-forest/15 border border-forest/40 text-espresso font-medium"
                      : "hover:bg-background text-mocha border border-transparent"
                  }`}
                >
                  <span className="truncate flex items-center gap-2">
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase">
                      {layer.type}
                    </span>
                    <span className="truncate">{layer.name || layer.text || "Layer"}</span>
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        updateActiveLayers((prev) =>
                          prev.map((l) =>
                            l.id === layer.id
                              ? { ...l, visible: l.visible === false }
                              : l
                          )
                        );
                      }}
                      className="p-1 hover:text-espresso"
                      title="Toggle visibility"
                    >
                      {layer.visible === false ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={realIdx === activeLayers.length - 1}
                      onClick={(e) => {
                        e.stopPropagation();
                        updateActiveLayers((prev) => {
                          if (realIdx >= prev.length - 1) return prev;
                          const copy = [...prev];
                          [copy[realIdx], copy[realIdx + 1]] = [
                            copy[realIdx + 1],
                            copy[realIdx],
                          ];
                          return copy;
                        });
                      }}
                      className="p-1 hover:text-espresso disabled:opacity-30"
                      title="Bring forward"
                    >
                      <ChevronUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={realIdx === 0}
                      onClick={(e) => {
                        e.stopPropagation();
                        updateActiveLayers((prev) => {
                          if (realIdx <= 0) return prev;
                          const copy = [...prev];
                          [copy[realIdx], copy[realIdx - 1]] = [
                            copy[realIdx - 1],
                            copy[realIdx],
                          ];
                          return copy;
                        });
                      }}
                      className="p-1 hover:text-espresso disabled:opacity-30"
                      title="Send backward"
                    >
                      <ChevronDown className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
});
