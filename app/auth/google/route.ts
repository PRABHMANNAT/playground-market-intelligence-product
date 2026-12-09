import { NextResponse, type NextRequest } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { isSupabaseConfigured } from "@/lib/supabase/config"
import { safeReturnPath, signInHref, workspaceForPath } from "@/lib/playground/routes"

// Start on the product origin so PKCE and session cookies stay host-only.
export async function GET(request: NextRequest) {
  const { origin, searchParams } = new URL(request.url)
  const next = safeReturnPath(searchParams.get("next")) || "/founder/start"
  const failure = new URL(signInHref(workspaceForPath(next), next), origin)
  failure.searchParams.set("error", "auth_callback_failed")
  const noStore = { "Cache-Control": "no-store" }
  if (!isSupabaseConfigured()) return NextResponse.redirect(failure, { headers: noStore })

  const callback = new URL("/auth/callback", origin)
  callback.searchParams.set("next", next)
  try {
    const supabase = await createClient()
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: callback.toString(), skipBrowserRedirect: true },
    })
    if (!error && data.url) return NextResponse.redirect(data.url, { headers: noStore })
  } catch {
    // Provider details and credentials are never exposed in the redirect.
  }
  return NextResponse.redirect(failure, { headers: noStore })
}
