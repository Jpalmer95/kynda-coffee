import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { requireTier } from "@/lib/auth/team";

export const dynamic = "force-dynamic";

const ALLOWED_WINDOWS = new Set(["7", "30", "90", "all"]);

export async function GET(req: NextRequest) {
  const team = await requireTier(req, "owner");
  if (!team) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const { searchParams } = new URL(req.url);
    const rawWindow = searchParams.get("days") ?? "30";
    const windowKey = ALLOWED_WINDOWS.has(rawWindow) ? rawWindow : "30";
    const cutoffIso =
      windowKey === "all"
        ? null
        : new Date(Date.now() - Number(windowKey) * 864e5).toISOString();

    const db = supabaseAdmin();

    // Revenue by day within window
    let revQuery = db
      .from("orders")
      .select("created_at, total_cents, items, status")
      .in("status", ["confirmed", "processing", "shipped", "delivered", "completed"]);
    if (cutoffIso) revQuery = revQuery.gte("created_at", cutoffIso);
    const { data: revenue } = await revQuery;

    const revenueByDay: Record<string, number> = {};
    let cafeRevenue = 0;
    let merchRevenue = 0;

    for (const row of revenue ?? []) {
      const day = row.created_at.split("T")[0];
      revenueByDay[day] = (revenueByDay[day] ?? 0) + (row.total_cents ?? 0);

      for (const item of row.items ?? []) {
        const cat = String(item.category || "");
        const isMerch = cat.includes("merch") || cat === "design_studio" || cat === "custom_merch";
        const lineCents = item.total_cents ?? (item.unit_price_cents ?? 0) * (item.quantity ?? 1);
        if (isMerch) {
          merchRevenue += lineCents;
        } else {
          cafeRevenue += lineCents;
        }
      }
    }

    // Orders by status (scoped to the same window)
    let statusQuery = db.from("orders").select("status");
    if (cutoffIso) statusQuery = statusQuery.gte("created_at", cutoffIso);
    const { data: statusCounts } = await statusQuery;

    const ordersByStatus: Record<string, number> = {};
    for (const row of statusCounts ?? []) {
      ordersByStatus[row.status] = (ordersByStatus[row.status] ?? 0) + 1;
    }

    // Top products (scoped to the same window)
    const productSales: Record<string, { name: string; units: number; revenue: number }> = {};
    for (const order of revenue ?? []) {
      for (const item of order.items ?? []) {
        const name = item.product_name ?? item.name ?? "Unknown";
        const qty = item.quantity ?? 1;
        const rev = item.total_cents ?? (item.unit_price_cents ?? 0) * qty;
        if (!productSales[name]) productSales[name] = { name, units: 0, revenue: 0 };
        productSales[name].units += qty;
        productSales[name].revenue += rev;
      }
    }

    const topProducts = Object.values(productSales)
      .sort((a, b) => b.units - a.units)
      .slice(0, 10);

    // Category breakdown
    const { data: products } = await db
      .from("products")
      .select("category, price_cents");

    const categoryCounts: Record<string, { count: number; value: number }> = {};
    for (const p of products ?? []) {
      if (!categoryCounts[p.category]) categoryCounts[p.category] = { count: 0, value: 0 };
      categoryCounts[p.category].count += 1;
      categoryCounts[p.category].value += p.price_cents ?? 0;
    }

    // New Customers within window
    let custQuery = db.from("profiles").select("created_at");
    if (cutoffIso) custQuery = custQuery.gte("created_at", cutoffIso);
    const { data: newCustomers } = await custQuery;

    const customersByDay: Record<string, number> = {};
    for (const row of newCustomers ?? []) {
      const day = row.created_at.split("T")[0];
      customersByDay[day] = (customersByDay[day] ?? 0) + 1;
    }

    return NextResponse.json({
      window: windowKey,
      revenue_by_day: revenueByDay,
      orders_by_status: ordersByStatus,
      top_products: topProducts,
      category_breakdown: categoryCounts,
      customers_by_day: customersByDay,
      cafe_revenue_30d: cafeRevenue,
      merch_revenue_30d: merchRevenue,
      total_revenue_30d: cafeRevenue + merchRevenue,
    });
  } catch (err) {
    console.error("Analytics error:", err);
    return NextResponse.json({ error: "Failed to load analytics" }, { status: 500 });
  }
}
