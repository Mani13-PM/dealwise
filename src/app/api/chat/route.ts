import { handleChatPost } from "@/lib/storefront";
import { chatContext } from "@/server/chat";

/** The website chat: stores the buyer's message and streams the assistant's reply. */
export async function POST(request: Request) {
  return handleChatPost(request, await chatContext(request));
}

// Claude with tools can take a while; stay within the hosting plan's limit.
export const maxDuration = 60;
