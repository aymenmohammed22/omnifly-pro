import React from "react";
import { AdminLayout } from "@/components/admin-layout";
import { WhatsAppChatWorkspace } from "@/components/whatsapp/WhatsAppChatWorkspace";

export default function WhatsAppChatPage() {
  const initialPhone =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("phone") || undefined
      : undefined;

  return (
    <AdminLayout>
      <WhatsAppChatWorkspace initialPhone={initialPhone} />
    </AdminLayout>
  );
}
