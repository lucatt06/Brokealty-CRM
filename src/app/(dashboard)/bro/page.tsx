import { redirect } from "next/navigation";
import { Sparkles } from "lucide-react";
import { getActiveWorkspace } from "@/lib/auth/active-workspace";
import { BroPanel } from "@/components/bro/bro-panel";

export default async function BroPage() {
  const ctx = await getActiveWorkspace();
  if (!ctx) redirect("/login");

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-3 p-6">
      <div className="flex items-center gap-2">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-600"><Sparkles className="h-4 w-4 text-white" /></div>
        <div>
          <h1 className="text-lg font-semibold leading-tight">Habla con Bro</h1>
          <p className="text-xs text-muted-foreground">Tu asistente de IA: conoce tu workspace y puede abrir la ficha de cualquier cliente.</p>
        </div>
      </div>
      <div className="rounded-xl border border-gray-200 bg-white">
        <BroPanel leadId={null} conversationId={null} fullPage />
      </div>
    </div>
  );
}
