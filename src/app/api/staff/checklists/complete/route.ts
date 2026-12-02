import { NextRequest, NextResponse } from "next/server";
import { requireTier } from "@/lib/auth/team";
import { supabaseAdmin } from "@/lib/supabase/admin";

/**
 * POST /api/staff/checklists/complete
 * Save checklist completion for today, including per-item timestamps
 * (`completed_item_ts`: Record<string, string> mapping item index -> ISO timestamp).
 */
export async function POST(req: NextRequest) {
  try {
    const team = await requireTier(req, "staff");
    if (!team) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const user = team.user;

    const body = await req.json();
    const { checklist_type, completed_items, checklist_id, completed_item_ts } = body;

    if (!checklist_type || !Array.isArray(completed_items)) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    const admin = supabaseAdmin();

    // Resolve the checklist row to get the id (if not provided)
    let clId = checklist_id;
    if (!clId) {
      const { data: cl } = await admin
        .from("checklists")
        .select("id")
        .eq("type", checklist_type)
        .limit(1)
        .single();
      clId = cl?.id;
    }

    const nowIso = new Date().toISOString();
    const todayISO = nowIso.split("T")[0];

    // Check for an existing completion today (tolerating missing completed_item_ts column)
    let existing: { id: string; completed_item_ts?: Record<string, string> | null } | null = null;
    const { data: existingWithTs, error: selErr } = await admin
      .from("checklist_completions")
      .select("id, completed_item_ts")
      .eq("completed_by", user.id)
      .eq("checklist_type", checklist_type)
      .gte("completed_at", `${todayISO}T00:00:00`)
      .maybeSingle();

    const hasTsColumn = !selErr || !selErr.message?.includes("completed_item_ts");
    if (hasTsColumn) {
      existing = existingWithTs as any;
    } else {
      const { data: fallbackRow } = await admin
        .from("checklist_completions")
        .select("id")
        .eq("completed_by", user.id)
        .eq("checklist_type", checklist_type)
        .gte("completed_at", `${todayISO}T00:00:00`)
        .maybeSingle();
      existing = fallbackRow as any;
    }

    // Build merged per-item timestamp map: preserve existing timestamps for still-checked
    // items, stamp newly-checked items with nowIso, and drop unchecked items.
    const prevTs =
      existing?.completed_item_ts && typeof existing.completed_item_ts === "object"
        ? existing.completed_item_ts
        : {};
    const clientTs =
      completed_item_ts && typeof completed_item_ts === "object"
        ? (completed_item_ts as Record<string, string>)
        : {};
    const nextItemTs: Record<string, string> = {};
    for (const idx of completed_items) {
      const k = String(idx);
      nextItemTs[k] = prevTs[k] || clientTs[k] || nowIso;
    }

    if (existing) {
      const updatePayload: Record<string, unknown> = {
        completed_items,
        completed_at: nowIso,
      };
      if (hasTsColumn) updatePayload.completed_item_ts = nextItemTs;

      const { error } = await admin
        .from("checklist_completions")
        .update(updatePayload)
        .eq("id", existing.id);

      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
    } else {
      const insertPayload: Record<string, unknown> = {
        checklist_type,
        checklist_id: clId ?? null,
        completed_by: user.id,
        completed_items,
        completed_at: nowIso,
      };
      if (hasTsColumn) insertPayload.completed_item_ts = nextItemTs;

      const { error } = await admin
        .from("checklist_completions")
        .insert(insertPayload);

      if (error) {
        if (error.message?.includes("does not exist") || error.message?.includes("relation")) {
          return NextResponse.json({ success: true, table_missing: true });
        }
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
    }

    return NextResponse.json({ success: true, completed_item_ts: nextItemTs });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
