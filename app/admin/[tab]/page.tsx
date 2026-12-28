import { AdminTabContent } from "../AdminShell";
import { ADMIN_TAB_IDS } from "../tabs";

// One static page per tab, so the links in the bar are prefetched whole and
// switching is as quick as when the tabs were a piece of state. Any other
// address under /admin is a 404.
export const dynamicParams = false;

export function generateStaticParams() {
  return ADMIN_TAB_IDS.map((tab) => ({ tab }));
}

export default function AdminTabPage() {
  return <AdminTabContent />;
}
