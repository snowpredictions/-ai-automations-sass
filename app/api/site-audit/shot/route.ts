import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getCurrentTenantId } from "@/lib/supabase/tenant";

/** One page's phone screenshot from one audit, fetched only when somebody opens that page. */
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const supabase = await createClient();
  const tenantId = await getCurrentTenantId(supabase);
  if (!tenantId) return NextResponse.json({ ok: false, error: "Not signed in." }, { status: 401 });
  const params = new URL(req.url).searchParams;
  const { data } = await supabase
    .from("site_audit_shots")
    .select("jpeg_base64")
    .eq("tenant_id", tenantId)
    .eq("audit_id", params.get("audit") ?? "")
    .eq("url", params.get("url") ?? "")
    .limit(1)
    .maybeSingle();
  if (!data) return NextResponse.json({ ok: false, error: "No screenshot." }, { status: 404 });
  return NextResponse.json({ ok: true, image: `data:image/jpeg;base64,${data.jpeg_base64}` }, { headers: { "Cache-Control": "private, max-age=3600" } });
}
