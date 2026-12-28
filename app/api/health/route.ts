// When this process began, so a deploy can tell the app that restarted from
// the one still going down, even with the same commit.
const STARTED_AT = Math.round(Date.now() - process.uptime() * 1000);

export async function GET() {
    return Response.json({
        status: "ok",
        commit: process.env.NEXT_PUBLIC_BUILD_COMMIT ?? "unknown",
        startedAt: STARTED_AT,
    });
}
