import type { Metadata } from "next";
import { translate } from "@/lib/i18n";
import { SupportContent } from "./SupportContent";

// The support page the App Store listing points to (Apple's guideline 1.5
// wants a way to reach us there). Contact is the Discord server.
export const metadata: Metadata = {
  get title() { return translate("support.title"); },
  get description() { return translate("support.intro"); },
  alternates: {
    canonical: "/suporte",
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default function Page() {
  return <SupportContent />;
}
