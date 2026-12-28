// Every tab of /admin, by the id that is its address: /admin/<id>.
//
// On its own rather than read from ADMIN_SECTIONS because the server needs it
// (app/admin/[tab]/page.tsx builds one page per id) and the sections are client
// code. AdminSection.id is typed by this list, so a section missing here does
// not compile.
export const ADMIN_TAB_IDS = [
  "overview",
  "sales",
  "online-map",
  "broadcast",
  "quality",
  "users",
  "cosmetics",
  "groups",
  "bots",
  "moderation",
  "features",
  "site",
  "lite",
  "events",
  "ads",
  "store",
  "registros",
  "permissoes",
] as const;

export type AdminTabId = (typeof ADMIN_TAB_IDS)[number];

export function isAdminTabId(value: unknown): value is AdminTabId {
  return typeof value === "string" && (ADMIN_TAB_IDS as readonly string[]).includes(value);
}
