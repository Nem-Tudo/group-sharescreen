"use client";

import Link from "next/link";
import { FaDiscord } from "react-icons/fa";
import { translate } from "@/lib/i18n";

const DISCORD_URL = "https://discord.gg/nemtudo";

const pClass = "mt-2 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400";
const h2Class = "text-lg font-semibold text-zinc-950 dark:text-zinc-50";
const ulClass = "mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400";
const linkClass = "underline underline-offset-2 hover:text-zinc-900 dark:hover:text-zinc-100";

// Every string is a key in locales/*.json (support.*), like the terms page.
const SECTIONS: { title: string; items: string[]; link?: { href: string; label: string } }[] = [
  { title: "support.reportTitle", items: ["support.report1", "support.report2", "support.report3", "support.report4"] },
  {
    title: "support.proTitle",
    items: ["support.pro1", "support.pro2", "support.pro3"],
    link: { href: "/pro/cancelar", label: "support.proLink" },
  },
  { title: "support.accountTitle", items: ["support.account1", "support.account2"], link: { href: "/me/excluir", label: "support.accountLink" } },
  { title: "support.legalTitle", items: ["support.legal1"], link: { href: "/terms", label: "support.legalLink" } },
];

export function SupportContent() {
  return (
    <div className="flex flex-1 justify-center bg-zinc-50 px-4 py-16 dark:bg-black">
      <main className="w-full max-w-2xl">
        <Link href="/" className={`text-sm font-medium text-zinc-500 ${linkClass}`}>
          {translate("common.backToGolive")}
        </Link>

        <h1 className="mt-4 text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">{translate("support.title")}</h1>
        <p className={pClass}>{translate("support.intro")}</p>

        <a
          href={DISCORD_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-6 flex items-center gap-4 rounded-2xl bg-[#5865F2] p-5 text-white shadow-sm transition hover:bg-[#4752c4]"
        >
          <FaDiscord className="h-10 w-10 shrink-0" />
          <span className="min-w-0">
            <span className="block text-base font-semibold">{translate("support.discordTitle")}</span>
            <span className="block text-sm text-white/85">{translate("support.discordBody")}</span>
            <span className="mt-1 block text-sm font-semibold underline underline-offset-2">discord.gg/nemtudo</span>
          </span>
        </a>

        <div className="mt-8">
          {SECTIONS.map((section) => (
            <section key={section.title} className="mt-8 first:mt-0">
              <h2 className={h2Class}>{translate(section.title)}</h2>
              <ul className={ulClass}>
                {section.items.map((key) => (
                  <li key={key}>{translate(key)}</li>
                ))}
              </ul>
              {section.link && (
                <p className={pClass}>
                  <Link href={section.link.href} className={linkClass}>
                    {translate(section.link.label)}
                  </Link>
                </p>
              )}
            </section>
          ))}
        </div>
      </main>
    </div>
  );
}
