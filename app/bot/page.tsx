import { redirect } from "next/navigation";

const BOT_INVITE_URL = "https://discord.com/oauth2/authorize?client_id=1540460243270635600";

export default function BotInvitePage() {
  redirect(BOT_INVITE_URL);
}
