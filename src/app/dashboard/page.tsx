import { redirect } from "next/navigation";

/**
 * Legacy /dashboard route superseded by /admin/command-center.
 * Kept as a clean redirect so old bookmarks and links never hit mock data.
 */
export default function LegacyDashboardRedirect() {
  redirect("/admin/command-center");
}
