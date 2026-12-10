import { createServerClient } from "@supabase/ssr"
import { NextResponse, type NextRequest } from "next/server"
import { getRole, homePathForRole } from "@/lib/auth"
import { founderDemoRoutes, isPlaygroundWorkspacePath, safeReturnPath, signInHref, workspaceForPath } from "@/lib/playground/routes"
import { getSupabaseEnv, isSupabaseConfigured } from "@/lib/supabase/config"

const publicDemoPaths = new Set<string>(Object.values(founderDemoRoutes).filter(path =>
  path !== founderDemoRoutes.dashboard && path !== founderDemoRoutes.pilots && path !== founderDemoRoutes.connections))
const LEGACY_LOGIN_PATH = "/student/login"

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname
  if (publicDemoPaths.has(path)) return NextResponse.next()
  const isWorkspace = isPlaygroundWorkspacePath(path)
  const isLoginPage = path === LEGACY_LOGIN_PATH
  const isStudentArea = /^\/student(?:\/|$)/.test(path) && !isLoginPage
  const isRecruiterArea = /^\/recruiter(?:\/|$)/.test(path)
  const isLegacyTool = /^\/(analyse-profile|candidates|chat|compare|interview-pack|interviews|job|job-brief|pm|results|settings\/legacy)(?:\/|$)/.test(path)
  if (!isWorkspace && !isLoginPage && !isStudentArea && !isRecruiterArea && !isLegacyTool) return NextResponse.next()

  const destination = signInHref(workspaceForPath(path), path + request.nextUrl.search)
  if (!isSupabaseConfigured()) {
    return isLoginPage || isWorkspace ? NextResponse.next() : NextResponse.redirect(new URL(destination, request.url))
  }

  let response = NextResponse.next({ request })
  const { url, anonKey } = getSupabaseEnv()

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll()
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
        response = NextResponse.next({ request })
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
      },
    },
  })

  const {
    data: { user },
  } = await supabase.auth.getUser()

  const role = getRole(user)
  if (!user && !isLoginPage && !isWorkspace) return redirectWithCookies(destination)

  if (user && isStudentArea && role === "recruiter") {
    return redirectWithCookies(homePathForRole(role))
  }

  if (user && isRecruiterArea && role !== "recruiter") {
    return redirectWithCookies(homePathForRole(role))
  }

  if (user && isLoginPage) {
    return redirectWithCookies(safeReturnPath(request.nextUrl.searchParams.get("next")) ?? homePathForRole(role))
  }

  return response

  function redirectWithCookies(destination: string) {
    const redirect = NextResponse.redirect(new URL(destination, request.url))
    response.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie))
    return redirect
  }
}

export const config = {
  // API handlers authenticate themselves. Public files and unrelated pages do not
  // need a proxy invocation, including font, PDF and JSON asset requests.
  matcher: [
    "/founder/:path*", "/tester/:path*", "/student/:path*", "/recruiter/:path*",
    "/settings/:path*", "/analyse-profile/:path*", "/candidates/:path*",
    "/chat/:path*", "/compare/:path*", "/interview-pack/:path*",
    "/interviews/:path*", "/job/:path*", "/job-brief/:path*",
    "/pm/:path*", "/results/:path*",
  ],
}
