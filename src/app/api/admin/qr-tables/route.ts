import { NextRequest, NextResponse } from "next/server";
import { requireTier } from "@/lib/auth/team";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { z } from "zod";

export const dynamic = "force-dynamic";

const createTableSchema = z.object({
  number: z.string().trim().min(1).max(32),
  label: z.string().trim().min(1).max(80).optional(),
  location: z.string().trim().min(1).max(80).optional(),
});

/**
 * GET /api/admin/qr-tables — List persisted QR tables (manager+).
 * Degrades gracefully if migration 059 has not been applied yet.
 */
export async function GET(req: NextRequest) {
  const team = await requireTier(req, "manager");
  if (!team) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const { data, error } = await supabaseAdmin()
      .from("qr_tables")
      .select("id, number, label, location, created_at")
      .order("number", { ascending: true });

    if (error) {
      if (error.code === "42P01" || error.message?.includes("does not exist")) {
        return NextResponse.json({ tables: [], storage_mode: "local_fallback" });
      }
      throw error;
    }

    return NextResponse.json({ tables: data ?? [], storage_mode: "database" });
  } catch (err) {
    console.error("[admin/qr-tables] GET error:", err);
    return NextResponse.json({ tables: [], storage_mode: "local_fallback" });
  }
}

/** POST /api/admin/qr-tables — Create a QR table entry. */
export async function POST(req: NextRequest) {
  const team = await requireTier(req, "manager");
  if (!team) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const body = await req.json();
    const parsed = createTableSchema.parse(body);

    const { data, error } = await supabaseAdmin()
      .from("qr_tables")
      .insert({
        number: parsed.number,
        label: parsed.label || `Table ${parsed.number}`,
        location: parsed.location || "Main Floor",
      })
      .select("id, number, label, location, created_at")
      .single();

    if (error) {
      if (error.code === "23505") {
        return NextResponse.json({ error: `Table ${parsed.number} already exists` }, { status: 409 });
      }
      if (error.code === "42P01" || error.message?.includes("does not exist")) {
        return NextResponse.json({ storage_mode: "local_fallback", table: null });
      }
      throw error;
    }

    return NextResponse.json({ table: data, storage_mode: "database" }, { status: 201 });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: "Invalid table entry" }, { status: 400 });
    }
    console.error("[admin/qr-tables] POST error:", err);
    return NextResponse.json({ error: "Failed to save table" }, { status: 500 });
  }
}

/** DELETE /api/admin/qr-tables?id=<uuid> — Delete a QR table entry. */
export async function DELETE(req: NextRequest) {
  const team = await requireTier(req, "manager");
  if (!team) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });

    const { error } = await supabaseAdmin().from("qr_tables").delete().eq("id", id);
    if (error && error.code !== "42P01") throw error;

    return NextResponse.json({ deleted: true });
  } catch (err) {
    console.error("[admin/qr-tables] DELETE error:", err);
    return NextResponse.json({ error: "Failed to delete table" }, { status: 500 });
  }
}
