"use client";

import { useEffect, useState } from "react";
import { Sparkles } from "lucide-react";

/**
 * «Que Ana responda», siempre a mano en la cabecera del chat: reactiva a Ana
 * (si estaba en pausa) y le pide leer la conversación completa y responder
 * desde donde va, aunque lo último lo haya escrito el equipo.
 */
export function BotonAnaResponde({
  conversationId,
  onAnaResponde,
}: {
  conversationId: string;
  onAnaResponde: () => Promise<string>;
}) {
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);

  // El aviso es de este chat: al cambiar de conversación se va.
  useEffect(() => setAviso(null), [conversationId]);
  useEffect(() => {
    if (!aviso) return;
    const t = setTimeout(() => setAviso(null), 8000);
    return () => clearTimeout(t);
  }, [aviso]);

  async function pulsar() {
    setOcupado(true);
    try {
      setAviso(await onAnaResponde());
    } finally {
      setOcupado(false);
    }
  }

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={() => void pulsar()}
        disabled={ocupado}
        aria-label="Que Ana responda"
        title="Ana lee toda la conversación y responde desde donde va (la reactiva si estaba en pausa)"
        className="flex min-h-9 items-center gap-1.5 rounded-full border border-border-strong px-3 py-1.5 text-[13px] font-medium transition-colors hover:border-text-3 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Sparkles className="h-4 w-4 text-primary" strokeWidth={1.8} />
        {/* En el iPhone la cabecera es angosta: el nombre del cliente manda. */}
        <span className="hidden sm:inline">{ocupado ? "Enviando a Ana…" : "Que Ana responda"}</span>
        <span className="sm:hidden">{ocupado ? "…" : "Ana"}</span>
      </button>
      {aviso && (
        <p
          role="status"
          className="absolute right-0 top-full z-20 mt-1.5 w-64 rounded-md border border-border bg-surface p-2 text-xs text-text-2 shadow-md"
        >
          {aviso}
        </p>
      )}
    </div>
  );
}
