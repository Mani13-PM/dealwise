"use client";

import type { ReactNode } from "react";
import { openChat } from "./chat-events";

const STYLES = {
  outline: "inline-flex min-h-12 items-center justify-center rounded-full border border-[#1E1A17] bg-white px-6 text-[15px] font-semibold text-[#1E1A17]",
  chip: "inline-flex min-h-11 items-center rounded-full border border-[#1E1A17] bg-white px-5 text-[15px] font-semibold text-[#1E1A17]",
};

/** Opens the chat widget, optionally with a message ready to send. */
export function AskButton({ children, text, variant = "outline", className = "" }: { children: ReactNode; text?: string; variant?: keyof typeof STYLES; className?: string }) {
  return (
    <button type="button" className={`${STYLES[variant]} cursor-pointer ${className}`} onClick={() => openChat(text)}>
      {children}
    </button>
  );
}
