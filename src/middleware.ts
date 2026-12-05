import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { SUPABASE_KEY, SUPABASE_URL, isSupabaseConfigured } from "@/lib/supabase/env";

/** Pages anyone can open without signing in (live mode). */
const PUBLIC_PREFIXES = [
  "/robots.txt",
  "/sitemap.xml",
  "/opengraph-image",
  "/login",
  "/auth",
  "/facturar",
  "/api/health",
  "/medicos",
  "/cita",
  "/privacidad",
];

const isDev = process.env.NODE_ENV === "development";

/** Origin of the Supabase project, or "" in demo mode or if the URL is invalid. */
function supabaseOrigin(): string {
  if (!isSupabaseConfigured) return "";
  try {
    return new URL(SUPABASE_URL.trim()).origin;
  } catch {
    return "";
  }
}

/** 128 random bits, base64: a fresh nonce for every page request. */
function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

/**
 * Content-Security-Policy for one response (see docs/equipo/entregas/T-007-seguridad.md).
 *
 * - Scripts: only those carrying this request's nonce (Next.js adds it to its own
 *   scripts) and what they load ('strict-dynamic'). Development adds 'unsafe-eval',
 *   which Next.js needs for fast refresh and error overlays.
 * - Styles: 'unsafe-inline' because server-rendered style attributes (components
 *   and charts) cannot carry a nonce. Scripts stay strict.
 * - Network: same origin; the Supabase project is allowed for future browser
 *   calls (today all Supabase traffic is server-side).
 * - No embedding in other sites, no plugins, no <base>, forms only to this site.
 */
function contentSecurityPolicy(nonce: string): string {
  const supabase = supabaseOrigin();
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(isDev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:"],
    "font-src": ["'self'"],
    "connect-src": ["'self'", ...(supabase ? [supabase] : []), ...(isDev ? ["ws:", "wss:"] : [])],
    "frame-src": ["'none'"],
    "worker-src": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'none'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  return Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(" ")}`)
    .join("; ");
}

/**
 * Live mode: refreshes the Supabase session cookie on every request and sends
 * signed-out visitors to /login. Demo mode: everything stays open.
 *
 * Every response gets a Content-Security-Policy with a per-request nonce. The
 * policy is also forwarded on the request so Next.js stamps the nonce on its
 * scripts (which is why pages render on demand; see the root layout).
 */
export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const nonce = createNonce();
  const csp = contentSecurityPolicy(nonce);

  /** Continue to the page, forwarding the current request headers plus the nonce. */
  const forward = () => {
    const headers = new Headers(request.headers);
    headers.set("x-nonce", nonce);
    headers.set("Content-Security-Policy", csp);
    return NextResponse.next({ request: { headers } });
  };
  const secure = (response: NextResponse) => {
    response.headers.set("Content-Security-Policy", csp);
    return response;
  };

  if (!isSupabaseConfigured) {
    // There are no accounts in the demo.
    if (["/login", "/onboarding", "/restablecer"].some((path) => pathname.startsWith(path))) {
      return secure(NextResponse.redirect(new URL("/dashboard", request.url)));
    }
    return secure(forward());
  }

  let response = forward();
  const supabase = createServerClient(SUPABASE_URL, SUPABASE_KEY, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = forward();
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
      },
    },
  });

  // getUser() validates the session with Supabase (do not trust the cookie alone).
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // "/" is the patient directory (marketplace).
  const isPublic = pathname === "/" || PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
  if (!user && !isPublic) {
    const url = new URL("/login", request.url);
    if (pathname !== "/dashboard") url.searchParams.set("next", pathname + request.nextUrl.search);
    return secure(NextResponse.redirect(url));
  }
  if (user && pathname.startsWith("/login")) {
    return secure(NextResponse.redirect(new URL("/dashboard", request.url)));
  }
  return secure(response);
}

export const config = {
  // Everything except Next.js internals and static files.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icons/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
