"use client";

import React, { useState } from "react";
import { Box, Layers, RotateCw, Sparkles, Sliders } from "lucide-react";
import type {
  Customization3DSpec,
  DropshipProduct,
  FilamentOption,
} from "@/lib/dropship/types";

interface Studio3DPreviewProps {
  product: DropshipProduct;
  spec: Customization3DSpec;
  onChange: (next: Customization3DSpec) => void;
  logoPreviewUrl?: string | null;
}

/**
 * Interactive 3D Object Customizer & Live Preview
 *
 * Gives users a tactile, drag-to-orbit 3D preview of Kynda's 3D-printed goods
 * (coasters, dosing scoops, 58mm tamper docks, bag clips, keychains) with live
 * filament color/material swatches, raised emboss text + sticker relief preview,
 * infill %, and finish controls — wired directly to live Slant 3D / Craftcloud /
 * In-House Fab quotes.
 */
export function Studio3DPreview({
  product,
  spec,
  onChange,
  logoPreviewUrl,
}: Studio3DPreviewProps) {
  const [rotX, setRotX] = useState(24);
  const [rotY, setRotY] = useState(-18);
  const [dragging, setDragging] = useState(false);
  const [dragOrigin, setDragOrigin] = useState({ x: 0, y: 0, rx: 24, ry: -18 });

  const spec3D = product.spec3D;
  const filaments: FilamentOption[] = spec3D?.filaments ?? [];
  const shape = spec3D?.shapePreset ?? "coaster";

  const handlePointerDown = (e: React.PointerEvent) => {
    setDragging(true);
    setDragOrigin({ x: e.clientX, y: e.clientY, rx: rotX, ry: rotY });
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragging) return;
    const dx = e.clientX - dragOrigin.x;
    const dy = e.clientY - dragOrigin.y;
    setRotY(Math.max(-55, Math.min(55, dragOrigin.ry + dx * 0.45)));
    setRotX(Math.max(-25, Math.min(55, dragOrigin.rx - dy * 0.45)));
  };

  const handlePointerUp = () => setDragging(false);

  // Subtle sheen based on selected finish / material
  const glossOverlay =
    spec.finish === "satin" || spec.material === "Resin SLA"
      ? "linear-gradient(135deg, rgba(255,255,255,0.35) 0%, rgba(255,255,255,0) 48%, rgba(0,0,0,0.28) 100%)"
      : spec.material === "Wood-Fill PLA"
        ? "repeating-linear-gradient(25deg, rgba(255,255,255,0.06) 0px, rgba(255,255,255,0.06) 3px, rgba(0,0,0,0.12) 3px, rgba(0,0,0,0.12) 6px)"
        : "linear-gradient(145deg, rgba(255,255,255,0.14) 0%, rgba(0,0,0,0.22) 100%)";

  const reliefShadow = `0 ${Math.round(spec.embossDepthMm * 2)}px ${Math.round(
    spec.embossDepthMm * 3
  )}px rgba(0,0,0,0.45), 0 -1px 1px rgba(255,255,255,0.25)`;

  return (
    <div className="space-y-4">
      {/* Interactive 3D Viewport */}
      <div
        className="relative rounded-2xl border border-latte/30 bg-gradient-to-b from-[#1A1C1A] via-[#222522] to-[#151715] p-6 overflow-hidden select-none cursor-grab active:cursor-grabbing"
        style={{ perspective: "900px", minHeight: "380px" }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
      >
        <div className="flex items-center justify-between text-xs text-sand/75 mb-4">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 font-medium">
            <Box className="h-3.5 w-3.5 text-forest-300" />
            3D Interactive Preview · Drag to Orbit
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setRotX(24);
              setRotY(-18);
            }}
            className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 hover:bg-white/20 transition-colors"
          >
            <RotateCw className="h-3 w-3" /> Reset View
          </button>
        </div>

        {/* 3D Object Stage */}
        <div className="flex items-center justify-center py-6">
          <div
            className="relative transition-transform duration-75"
            style={{
              transform: `rotateX(${rotX}deg) rotateY(${rotY}deg)`,
              transformStyle: "preserve-3d",
            }}
          >
            {shape === "coaster" && (
              <div
                className="relative flex items-center justify-center rounded-full shadow-2xl border-4 border-black/25"
                style={{
                  width: 240,
                  height: 240,
                  backgroundColor: spec.colorHex,
                  backgroundImage: glossOverlay,
                  boxShadow: `0 22px 0 rgba(0,0,0,0.45), 0 34px 42px rgba(0,0,0,0.6)`,
                }}
              >
                <div className="h-[82%] w-[82%] rounded-full border-2 border-white/15 flex flex-col items-center justify-center p-4 text-center">
                  {logoPreviewUrl && (
                    <img
                      src={logoPreviewUrl}
                      alt="3D embossed artwork"
                      className="max-h-24 max-w-24 object-contain drop-shadow-md mb-1 opacity-90"
                    />
                  )}
                  <span
                    className="font-heading text-lg font-bold tracking-wider uppercase text-white/90"
                    style={{ textShadow: reliefShadow }}
                  >
                    {spec.embossText?.trim() || "KYNDA COFFEE"}
                  </span>
                  <span className="mt-1 text-[10px] uppercase tracking-widest text-white/60">
                    {spec.embossDepthMm.toFixed(1)}mm Relief
                  </span>
                </div>
              </div>
            )}

            {shape === "tamper_dock" && (
              <div
                className="relative rounded-2xl border-2 border-black/30 p-5 flex flex-col justify-between"
                style={{
                  width: 300,
                  height: 175,
                  backgroundColor: spec.colorHex,
                  backgroundImage: glossOverlay,
                  boxShadow: `0 24px 0 rgba(0,0,0,0.48), 0 36px 46px rgba(0,0,0,0.6)`,
                }}
              >
                <div className="flex items-center justify-around">
                  <div className="h-14 w-14 rounded-full bg-black/45 border border-white/15 shadow-inner flex items-center justify-center text-[10px] text-white/50">
                    58mm
                  </div>
                  <div className="h-14 w-14 rounded-full bg-black/45 border border-white/15 shadow-inner flex items-center justify-center text-[10px] text-white/50">
                    Dist.
                  </div>
                  <div className="h-14 w-16 rounded-xl bg-black/45 border border-white/15 shadow-inner flex items-center justify-center text-[10px] text-white/50">
                    Portafilter
                  </div>
                </div>
                <div className="rounded-lg bg-black/20 border border-white/15 px-3 py-2 flex items-center justify-center gap-2">
                  {logoPreviewUrl && (
                    <img
                      src={logoPreviewUrl}
                      alt="Badge"
                      className="h-7 w-7 object-contain opacity-90"
                    />
                  )}
                  <span
                    className="font-heading text-base font-bold tracking-widest uppercase text-white/90"
                    style={{ textShadow: reliefShadow }}
                  >
                    {spec.embossText?.trim() || "KYNDA BARISTA"}
                  </span>
                </div>
              </div>
            )}

            {shape === "scoop" && (
              <div className="flex items-center">
                <div
                  className="h-24 w-24 rounded-full border-4 border-black/25 shadow-inner flex items-center justify-center"
                  style={{
                    backgroundColor: spec.colorHex,
                    backgroundImage: glossOverlay,
                    boxShadow: `0 16px 0 rgba(0,0,0,0.42), 0 28px 34px rgba(0,0,0,0.55)`,
                  }}
                >
                  <div className="h-16 w-16 rounded-full bg-black/30 shadow-inner" />
                </div>
                <div
                  className="-ml-3 h-11 w-52 rounded-r-full border-2 border-black/25 flex items-center justify-center gap-2 px-4"
                  style={{
                    backgroundColor: spec.colorHex,
                    backgroundImage: glossOverlay,
                    boxShadow: `0 12px 0 rgba(0,0,0,0.42), 0 22px 28px rgba(0,0,0,0.5)`,
                  }}
                >
                  {logoPreviewUrl && (
                    <img src={logoPreviewUrl} alt="Emblem" className="h-6 w-6 object-contain" />
                  )}
                  <span
                    className="font-heading text-xs font-bold tracking-widest uppercase text-white/90 truncate"
                    style={{ textShadow: reliefShadow }}
                  >
                    {spec.embossText?.trim() || "KYNDA 2 TBSP"}
                  </span>
                </div>
              </div>
            )}

            {(shape === "bag_clip" || shape === "keychain") && (
              <div
                className={
                  shape === "keychain"
                    ? "relative h-44 w-44 rounded-3xl border-4 border-black/25 flex flex-col items-center justify-center p-4"
                    : "relative h-24 w-72 rounded-2xl border-4 border-black/25 flex items-center justify-center gap-3 px-6"
                }
                style={{
                  backgroundColor: spec.colorHex,
                  backgroundImage: glossOverlay,
                  boxShadow: `0 16px 0 rgba(0,0,0,0.42), 0 28px 36px rgba(0,0,0,0.55)`,
                }}
              >
                {shape === "keychain" && (
                  <div className="absolute top-3 h-4 w-4 rounded-full bg-[#151715] border-2 border-white/25" />
                )}
                {logoPreviewUrl && (
                  <img
                    src={logoPreviewUrl}
                    alt="3D relief"
                    className={
                      shape === "keychain"
                        ? "h-20 w-20 object-contain drop-shadow"
                        : "h-12 w-12 object-contain drop-shadow"
                    }
                  />
                )}
                <span
                  className="font-heading text-base font-bold tracking-wider uppercase text-white/90 text-center"
                  style={{ textShadow: reliefShadow }}
                >
                  {spec.embossText?.trim() || "KYNDA"}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Dimensions & Print Specs HUD */}
        {spec3D && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3 text-[11px] text-sand/70">
            <span>
              Dimensions: {spec3D.dimensionsMm.x} × {spec3D.dimensionsMm.y} ×{" "}
              {spec3D.dimensionsMm.z} mm
            </span>
            <span>
              Est. Filament: ~{Math.round(spec3D.estimatedGrams * (0.8 + spec.infillPct / 100))}g ·{" "}
              {spec.material} · {spec.infillPct}% Infill
            </span>
          </div>
        )}
      </div>

      {/* 3D Customization Controls */}
      <div className="rounded-xl border border-latte/25 bg-card p-4 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-espresso">
          <Sliders className="h-4 w-4 text-forest" />
          3D Filament, Relief & Print Controls
        </div>

        {/* Filament Swatches */}
        <div>
          <label className="block text-xs font-medium text-mocha mb-2">
            Filament Material & Color — <span className="text-espresso">{spec.colorName} ({spec.material})</span>
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {filaments.map((f) => {
              const active = spec.filamentId === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() =>
                    onChange({
                      ...spec,
                      filamentId: f.id,
                      material: f.material,
                      colorName: f.colorName,
                      colorHex: f.colorHex,
                    })
                  }
                  className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition min-h-[44px] ${
                    active
                      ? "border-forest bg-forest/10 text-espresso font-semibold"
                      : "border-latte/30 bg-background text-mocha hover:border-forest/40"
                  }`}
                >
                  <span
                    className="h-5 w-5 rounded-full border border-black/20 shrink-0"
                    style={{ backgroundColor: f.colorHex }}
                  />
                  <span className="truncate">
                    <span className="block truncate text-espresso">{f.colorName}</span>
                    <span className="text-[10px] text-mocha">{f.material}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Custom Embossed Text */}
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium text-mocha mb-1">
              Raised Emboss Text (max 28 chars)
            </label>
            <input
              type="text"
              maxLength={28}
              value={spec.embossText ?? ""}
              onChange={(e) => onChange({ ...spec, embossText: e.target.value })}
              placeholder="e.g. KYNDA · HSB TX"
              className="w-full rounded-lg border border-latte/40 bg-background px-3 py-2 text-sm text-espresso focus:border-forest focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-mocha mb-1">
              Surface Finish
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {(["matte", "standard", "satin"] as const).map((fin) => (
                <button
                  key={fin}
                  type="button"
                  onClick={() => onChange({ ...spec, finish: fin })}
                  className={`rounded-lg border py-2 text-xs font-medium capitalize min-h-[40px] ${
                    spec.finish === fin
                      ? "border-forest bg-forest text-white"
                      : "border-latte/30 bg-background text-mocha"
                  }`}
                >
                  {fin}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Relief Depth & Infill Sliders */}
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="text-mocha flex items-center gap-1">
                <Sparkles className="h-3.5 w-3.5 text-forest" /> Emboss Relief Depth
              </span>
              <span className="font-semibold text-espresso tabular-nums">
                {spec.embossDepthMm.toFixed(1)} mm
              </span>
            </div>
            <input
              type="range"
              min={0.6}
              max={2.6}
              step={0.2}
              value={spec.embossDepthMm}
              onChange={(e) =>
                onChange({ ...spec, embossDepthMm: parseFloat(e.target.value) })
              }
              className="w-full accent-forest"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="text-mocha flex items-center gap-1">
                <Layers className="h-3.5 w-3.5 text-forest" /> Structural Infill
              </span>
              <span className="font-semibold text-espresso tabular-nums">
                {spec.infillPct}% {spec.infillPct >= 40 ? "(Heavy Duty)" : "(Standard)"}
              </span>
            </div>
            <input
              type="range"
              min={15}
              max={60}
              step={5}
              value={spec.infillPct}
              onChange={(e) =>
                onChange({ ...spec, infillPct: parseInt(e.target.value, 10) })
              }
              className="w-full accent-forest"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
