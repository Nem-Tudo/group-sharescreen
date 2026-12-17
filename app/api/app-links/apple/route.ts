import { NextResponse } from "next/server";
import { APP_ID, APP_LINK_EXACT_PATHS, APP_LINK_PATH_PREFIXES, appleTeamId } from "@/lib/appLinks";

// /.well-known/apple-app-site-association (next.config.ts rewrites it here):
// iOS's proof that the app may open golive.nemtudo.me links, and which ones —
// see lib/appLinks.ts. Apple's CDN fetches it, so it must answer 200 with
// JSON directly, no redirect.

export const dynamic = "force-dynamic";

export function GET() {
  const teamId = appleTeamId();
  // Without the team the file could only name an app that does not exist.
  if (!teamId) return new NextResponse("Not found", { status: 404 });

  const components = [
    ...APP_LINK_EXACT_PATHS.map((path) => ({ "/": path })),
    ...APP_LINK_PATH_PREFIXES.map((prefix) => ({ "/": `${prefix}*` })),
  ];
  const body = {
    applinks: {
      details: [{ appIDs: [`${teamId}.${APP_ID}`], components }],
    },
  };
  return NextResponse.json(body, {
    headers: { "Cache-Control": "public, max-age=3600" },
  });
}
