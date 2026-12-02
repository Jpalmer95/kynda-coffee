import { NextRequest, NextResponse } from "next/server";
import { rateLimit, getClientIp } from "@/lib/rate-limit";
import { requireTier } from "@/lib/auth/team";

export const dynamic = "force-dynamic";

/**
 * POST /api/designs/remove-bg
 *
 * Generative AI background removal using FAL BiRefNet (`fal-ai/birefnet/v2`)
 * when `FAL_KEY` is configured and active. If FAL is unavailable or returns
 * 401/403, responds cleanly with `{ fallback_client: true }` so the Design
 * Studio automatically runs its instant local Magic Eraser cutout tool.
 */
export async function POST(req: NextRequest) {
  try {
    const team = await requireTier(req, "owner");
    if (!team) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const ip = getClientIp(req);
    const limit = rateLimit(ip, {
      identifier: "designs-remove-bg",
      windowMs: 60_000,
      maxRequests: 15,
    });
    if (!limit.success) {
      return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
    }

    const body = await req.json();
    const imageUrl = String(body.image_url ?? "").trim();
    if (!imageUrl) {
      return NextResponse.json({ error: "image_url is required" }, { status: 400 });
    }

    const falKey = process.env.FAL_KEY;
    if (!falKey || falKey.startsWith("your_")) {
      return NextResponse.json({
        success: false,
        fallback_client: true,
        reason: "FAL_KEY not configured — using instant in-browser background remover.",
      });
    }

    // Call FAL synchronous BiRefNet v2 background-removal endpoint
    const res = await fetch("https://fal.run/fal-ai/birefnet/v2", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Key ${falKey}`,
      },
      body: JSON.stringify({
        image_url: imageUrl,
        model: "General Use (Light)",
        operating_resolution: "1024x1024",
        output_format: "png",
        refine_foreground: true,
      }),
      signal: AbortSignal.timeout(25_000),
    });

    if (!res.ok) {
      console.warn(`[designs/remove-bg] FAL returned ${res.status}, signaling client fallback`);
      return NextResponse.json({
        success: false,
        fallback_client: true,
        reason: `AI background removal temporarily unavailable (HTTP ${res.status}) — applied instant local cutout instead.`,
      });
    }

    const data = await res.json();
    const outUrl = data.image?.url;
    if (!outUrl) {
      return NextResponse.json({
        success: false,
        fallback_client: true,
        reason: "AI returned empty image — applied instant local cutout instead.",
      });
    }

    return NextResponse.json({
      success: true,
      fallback_client: false,
      image_url: outUrl,
      width: data.image?.width,
      height: data.image?.height,
    });
  } catch (err) {
    console.warn("[designs/remove-bg] error, falling back to client cutout:", err);
    return NextResponse.json({
      success: false,
      fallback_client: true,
      reason: "AI background removal timed out — applied instant local cutout instead.",
    });
  }
}
