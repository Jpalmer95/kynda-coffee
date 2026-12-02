import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { rateLimit, getClientIp } from "@/lib/rate-limit";
import { requireTier } from "@/lib/auth/team";

export const dynamic = "force-dynamic";

const MAX_BYTES = 18 * 1024 * 1024; // 18 MB max print-ready 300-DPI PNG

/**
 * POST /api/designs/upload-printfile
 *
 * Accepts a composited 300-DPI print-ready transparent PNG (base64 data URL)
 * from the Design Studio and stores it in Supabase Storage (`custom-print-files`,
 * falling back to `marketing-images` if bucket not migrated yet), returning a
 * public HTTPS URL ready to attach to Printful / Printify / Gelato / 3D orders.
 */
export async function POST(req: NextRequest) {
  try {
    // Keep strictly owner-gated while Design Studio is private
    const team = await requireTier(req, "owner");
    if (!team) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const ip = getClientIp(req);
    const limit = rateLimit(ip, {
      identifier: "upload-printfile",
      windowMs: 60_000,
      maxRequests: 20,
    });
    if (!limit.success) {
      return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
    }

    const body = await req.json();
    const dataUrl = String(body.data_url ?? "");
    const surfaceId = String(body.surface_id ?? "front").replace(/[^a-z0-9_-]/gi, "");
    const productId = String(body.product_id ?? "custom").replace(/[^a-z0-9_-]/gi, "");

    const match = dataUrl.match(/^data:image\/(png|webp|jpeg);base64,(.+)$/);
    if (!match) {
      return NextResponse.json(
        { error: "Invalid image data URL (expected PNG, WebP, or JPEG base64)" },
        { status: 400 }
      );
    }

    const ext = match[1] === "jpeg" ? "jpg" : match[1];
    const buffer = Buffer.from(match[2], "base64");
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_BYTES) {
      return NextResponse.json(
        { error: "Print file exceeds 18 MB limit" },
        { status: 413 }
      );
    }

    const db = supabaseAdmin();
    const filePath = `printfiles/${productId}/${surfaceId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const contentType = `image/${match[1]}`;

    // Try dedicated `custom-print-files` bucket first; gracefully fall back to `marketing-images`
    let bucket = "custom-print-files";
    let uploadRes = await db.storage.from(bucket).upload(filePath, buffer, {
      contentType,
      upsert: false,
    });

    if (uploadRes.error && uploadRes.error.message?.toLowerCase().includes("bucket")) {
      bucket = "marketing-images";
      uploadRes = await db.storage.from(bucket).upload(filePath, buffer, {
        contentType,
        upsert: false,
      });
    }

    if (uploadRes.error) {
      console.error("[upload-printfile] storage error:", uploadRes.error);
      return NextResponse.json(
        { error: `Storage upload failed: ${uploadRes.error.message}` },
        { status: 500 }
      );
    }

    const { data: pub } = db.storage.from(bucket).getPublicUrl(filePath);
    return NextResponse.json({
      url: pub.publicUrl,
      bucket,
      path: filePath,
      bytes: buffer.byteLength,
    });
  } catch (err) {
    console.error("[upload-printfile] error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Upload failed" },
      { status: 500 }
    );
  }
}
