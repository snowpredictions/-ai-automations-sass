import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getCurrentTenantId } from "@/lib/supabase/tenant";

/** Hide a kind of finding from the to-do list, or bring it back. The score is not touched. */
export async function POST(req: Request) {
  const supabase = await createClient();
  const tenantId = await getCurrentTenantId(supabase);
  if (!tenantId) return NextResponse.json({ ok: false, error: "Not signed in." }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const checkId = typeof body?.checkId === "string" && /^[a-z0-9-]{2,60}$/.test(body.checkId) ? body.checkId : null;
  if (!checkId) return NextResponse.json({ ok: false, error: "Unknown finding." }, { status: 400 });
  const { error } = body.ignored
    ? await supabase.from("site_audit_ignores").upsert({ tenant_id: tenantId, check_id: checkId })
    : await supabase.from("site_audit_ignores").delete().eq("tenant_id", tenantId).eq("check_id", checkId);
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
