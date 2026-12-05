/** Lets any shop page open the chat widget, optionally with a draft message. */
export const OPEN_CHAT_EVENT = "dw:open-chat";

export function openChat(draft?: string) {
  window.dispatchEvent(new CustomEvent(OPEN_CHAT_EVENT, { detail: { draft } }));
}
