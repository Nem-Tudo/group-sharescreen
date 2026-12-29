import { useAuth } from "@/lib/AuthContext";

// Custom avatars without a plan: for whoever has an account, the gallery and
// uploading a picture are free.
//
// The API decides, on every avatar gate (its server/avatarFreeExperiment.ts):
// what the picker offers comes back from /account/avatars already unlocked,
// with `freeGallery` / `freeUpload` saying it was not a plan that did it. The
// site only reads it here to stop *selling* what this person already has for
// free: the /pro perk lists (ProPanel, lib/planPerks).
//
// Site events (register in the feature's "site events"):
//   avatar_picker_open        opened the avatar picker (every group)
//   avatar_lock_click.gallery the "Disponível no Pro" link on the gallery row
//   avatar_lock_click.upload  the "Disponível no Pro Max" link by "Enviar"
// The API counts the rest (avatar_set.*, avatar_buyer.*, and every purchase
// and cancellation event).

/** NewBadge id on the free rows. */
export const AVATAR_FREE_BADGE = "avatar-free";

export const AVATAR_FREE_EVENTS = {
  pickerOpen: "avatar_picker_open",
  lockGallery: "avatar_lock_click.gallery",
  lockUpload: "avatar_lock_click.upload",
} as const;

export type AvatarFreeGrant = { gallery: boolean; upload: boolean };

/** What this person has without a plan, for the perk lists. */
export function useAvatarFree(): AvatarFreeGrant {
  const free = Boolean(useAuth().account);
  return { gallery: free, upload: free };
}
