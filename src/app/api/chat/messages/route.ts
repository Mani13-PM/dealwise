import { handleChatMessages } from "@/lib/storefront";
import { chatContext } from "@/server/chat";

/** Messages for the visitor's chat: the latest 30, or those after ?after=<seq> (polling). */
export async function GET(request: Request) {
  return handleChatMessages(request, await chatContext(request));
}
