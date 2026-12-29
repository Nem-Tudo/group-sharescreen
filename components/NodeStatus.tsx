"use client";

import { useState } from "react";
import { useFeature } from "@/lib/features";
import { NODE_SWITCH_FEATURE, switchNode } from "@/lib/nodeSwitch";
import { hasOtherHost } from "@/lib/signalingHosts";
import type { SignalingState } from "@/lib/signalingClient";
import { useT } from "@/lib/useI18n";
import { useSignalingSelector } from "@/lib/useSignalingSelector";

const selectNode = (s: SignalingState) => s.node;
const selectOpen = (s: SignalingState) => s.status === "open";

function useNode(from: "stats" | "settings") {
  const node = useSignalingSelector(selectNode);
  const open = useSignalingSelector(selectOpen);
  const [switching, setSwitching] = useState(false);
  // No node: an API that runs on a single machine, or one from before this.
  const { enabled } = useFeature(NODE_SWITCH_FEATURE, { track: node !== null });
  if (!enabled || !node) return null;
  return {
    name: node.name,
    switching,
    // Nowhere to go when it is the only one.
    canSwitch: hasOtherHost(node.address),
    ready: open && !switching,
    change: () => {
      setSwitching(true);
      void switchNode(from).finally(() => setSwitching(false));
    },
  };
}

/** The node's line in the stats panels of a tile. */
export function NodeStatsRow() {
  const t = useT();
  const node = useNode("stats");
  if (!node) return null;
  return (
    <div className="mb-1">
      <span className="font-sans text-zinc-400">{t("nodeSwitch.label")}: </span>
      {node.switching ? t("nodeSwitch.switching") : node.name}
      {node.canSwitch && !node.switching && (
        <button
          type="button"
          onClick={node.change}
          disabled={!node.ready}
          title={t("nodeSwitch.hint")}
          className="ml-1.5 rounded bg-white/10 px-1.5 py-px font-sans text-[11px] text-white hover:bg-white/20 disabled:opacity-50"
        >
          {t("nodeSwitch.switch")}
        </button>
      )}
    </div>
  );
}

/** The same, under the version at the foot of the settings. */
export function NodeLine() {
  const t = useT();
  const node = useNode("settings");
  if (!node) return null;
  return (
    <p className="-mt-2 text-center font-mono text-xs text-zinc-400 dark:text-zinc-600">
      {t("nodeSwitch.label")}: {node.switching ? t("nodeSwitch.switching") : node.name}
      {node.canSwitch && !node.switching && (
        <>
          {" · "}
          <button
            type="button"
            onClick={node.change}
            disabled={!node.ready}
            title={t("nodeSwitch.hint")}
            className="underline underline-offset-2 hover:text-zinc-700 disabled:opacity-50 dark:hover:text-zinc-300"
          >
            {t("nodeSwitch.switch")}
          </button>
        </>
      )}
    </p>
  );
}
