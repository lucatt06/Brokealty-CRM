import { NextRequest, NextResponse } from "next/server";
import { runDueCampaigns } from "@/lib/jobs/run-campaigns";

export async function GET(req: NextRequest) {
  const auth = req.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const result = await runDueCampaigns();
  return NextResponse.json({ ok: true, ...result });
}
