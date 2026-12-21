import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

// Tiempo máximo de la función: ver docs/equipo/decisiones/007-proteccion-en-el-borde.md
export const maxDuration = 15;

/**
 * Landing point of e-mail links (confirm account, recover password).
 * Accepts both formats Supabase can send: `?code=` (PKCE) and `?token_hash=&type=`.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const code = params.get("code");
  const tokenHash = params.get("token_hash");
  const type = params.get("type") as EmailOtpType | null;
  const next = params.get("next") ?? (type === "recovery" ? "/restablecer" : "/dashboard");
  const safeNext = next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";

  const supabase = await createSupabaseServerClient();
  let ok = false;
  if (code) {
    ok = !(await supabase.auth.exchangeCodeForSession(code)).error;
  } else if (tokenHash && type) {
    ok = !(await supabase.auth.verifyOtp({ token_hash: tokenHash, type })).error;
  }
  if (ok) return NextResponse.redirect(new URL(safeNext, request.url));
  return NextResponse.redirect(new URL("/login?error=link", request.url));
}
