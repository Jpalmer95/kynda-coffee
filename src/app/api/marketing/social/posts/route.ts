import { NextRequest, NextResponse } from "next/server";
import { requireTier } from "@/lib/auth/team";
import { listSocialPosts, getPlatforms } from "@/lib/marketing/social/publisher";
import { supabaseAdmin } from "@/lib/supabase/admin";

export async function GET(req: NextRequest) {
  try {
    const team = await requireTier(req, "staff");
    if (!team) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    // Parse query params
    const { searchParams } = new URL(req.url);
    const status = searchParams.get("status") || undefined;
    const platform = searchParams.get("platform") || undefined;
    const limit = parseInt(searchParams.get("limit") || "50");
    const offset = parseInt(searchParams.get("offset") || "0");

    let postsResult;
    try {
      postsResult = await listSocialPosts({ status, platform, limit, offset });
    } catch (dbError) {
      // Graceful degradation: if the social_posts table doesn't exist or
      // query fails for any reason, return empty data instead of 500.
      // Admin sees "No posts yet" and can configure social features later.
      console.warn(
        "[social-posts] query failed, returning empty set:",
        dbError instanceof Error ? dbError.message : String(dbError)
      );
      return NextResponse.json({
        posts: [],
        total: 0,
        platforms: getPlatforms(),
        degraded: true,
      });
    }

    if (postsResult.error) {
      // Soft error (e.g., table not found) — return empty rather than 500
      console.warn("[social-posts] listSocialPosts error:", postsResult.error);
      return NextResponse.json({
        posts: [],
        total: 0,
        platforms: getPlatforms(),
        degraded: true,
        error_hint: postsResult.error,
      });
    }

    // Compute accurate per-status counts (fixes total-on-every-tab bug)
    const statusCounts: Record<string, number> = {
      all: 0,
      draft: 0,
      scheduled: 0,
      published: 0,
      failed: 0,
    };
    try {
      let countQuery = supabaseAdmin().from("social_posts").select("status");
      if (platform) countQuery = countQuery.eq("platform", platform);
      const { data: rows } = await countQuery;
      for (const r of rows ?? []) {
        statusCounts.all += 1;
        if (r.status in statusCounts) {
          statusCounts[r.status] += 1;
        }
      }
    } catch {
      statusCounts.all = postsResult.total;
    }

    return NextResponse.json({
      posts: postsResult.posts,
      total: postsResult.total,
      status_counts: statusCounts,
      platforms: getPlatforms(),
    });
  } catch (error) {
    // Catch-all: return empty set rather than 500 to prevent client re-render loops
    console.error("Error listing posts:", error);
    return NextResponse.json({
      posts: [],
      total: 0,
      platforms: [],
      degraded: true,
      error_hint: error instanceof Error ? error.message : "unknown",
    });
  }
}

