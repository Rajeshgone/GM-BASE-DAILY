import { NextResponse } from "next/server";
import { supabaseRequest } from "@/lib/basegm-indexer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type LeaderboardRow = { wallet_address: string; total_gms: string | number };

export async function GET() {
  try {
    const rows = await supabaseRequest<LeaderboardRow[]>(
      "basegm_leaderboard?select=wallet_address,total_gms&order=total_gms.desc,wallet_address.asc&limit=10"
    );
    const entries = rows.map((row) => ({
      address: row.wallet_address,
      totalGMs: String(row.total_gms),
    }));
    return NextResponse.json(
      { entries },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  } catch (error) {
    console.error("BaseGM leaderboard read failed:", error);
    return NextResponse.json({ error: "Leaderboard temporarily unavailable." }, { status: 503 });
  }
}
