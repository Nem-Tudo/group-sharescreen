import { NextResponse } from "next/server";
import { APP_ID, androidCertFingerprints } from "@/lib/appLinks";

// /.well-known/assetlinks.json (next.config.ts rewrites it here): Android's
// proof that the app may open golive.nemtudo.me links — see lib/appLinks.ts.
// Android fetches it when the app is installed or updated; a fingerprint
// missing here means links keep opening in the browser, nothing worse.

export const dynamic = "force-dynamic";

export function GET() {
  const body = [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: APP_ID,
        sha256_cert_fingerprints: androidCertFingerprints(),
      },
    },
  ];
  return NextResponse.json(body, {
    headers: { "Cache-Control": "public, max-age=3600" },
  });
}
