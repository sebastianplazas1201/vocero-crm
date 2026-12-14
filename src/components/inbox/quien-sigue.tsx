"use client";

import { useEffect, useState } from "react";
import type { MessageDto } from "@/lib/types";

/**
 * Quién atiende el chat: desde que alguien del equipo responde (en el CRM o en
 * el celular), arriba del chat se pregunta si sigue Ana o el equipo; con la IA
 * en pausa se ofrece devolvérselo a Ana. Así en el iPhone se gestiona con un
 * toque, sin abrir el panel del contacto.
 *
 * «Que Ana responda»: si el cliente escribió y nadie le contestó (p. ej. se
 * pausó y reactivó a Ana en medio), un toque le entrega a Ana lo pendiente.
 * «Devolver a Ana» hace lo mismo: reactiva y contesta lo que quedó esperando.
 */

/** Sin respuesta este rato = el cliente está esperando (Ana tarda ~30 s). */
const ESPERA_MS = 90_000;

export function QuienSigue({
  conversation,
  messages,
  decidido,
  onAnaContinua,
  onSigoYo,
  onAnaResponde,
}: {
  conversation: { id: string; aiEnabled?: boolean; handoffAt?: unknown; isTest?: boolean };
  messages: MessageDto[];
  decidido: string | undefined;
  onAnaContinua: (mensajeId: string) => void;
  onSigoYo: () => void;
  /** Reactiva a Ana y le entrega lo pendiente; devuelve el aviso para mostrar. */
  onAnaResponde: () => Promise<string>;
}) {
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<{ id: string; texto: string } | null>(null);
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setAhora(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

  if (conversation.isTest) return null;
  const pausada = conversation.aiEnabled === false || Boolean(conversation.handoffAt);
  const base = "flex flex-wrap items-center gap-2 border-b border-border px-4 py-2 text-sm";
  const boton = "min-h-9 rounded-full px-4 py-1.5 font-medium disabled:opacity-60";

  async function responder() {
    setOcupado(true);
    try {
      setAviso({ id: conversation.id, texto: await onAnaResponde() });
    } finally {
      setOcupado(false);
    }
  }
  const avisoVisible = aviso?.id === conversation.id ? aviso.texto : null;
  const lineaAviso = avisoVisible ? <span className="w-full text-xs text-text-3">{avisoVisible}</span> : null;

  if (pausada) {
    return (
      <div className={`${base} bg-surface-2`}>
        <span className="min-w-0 flex-1 text-text-2">
          {conversation.handoffAt ? "Ana pidió ayuda: atiende el equipo." : "Atiendes tú: Ana está en pausa."}
        </span>
        <button
          type="button"
          disabled={ocupado}
          onClick={() => void responder()}
          className={`${boton} bg-primary text-primary-foreground hover:opacity-90`}
        >
          {ocupado ? "Devolviendo…" : "Devolver a Ana"}
        </button>
        {lineaAviso}
      </div>
    );
  }

  const conversacion = messages.filter((m) => m.direction === "in" || m.direction === "out");
  const ultimo = conversacion.at(-1);

  // El cliente escribió y nadie le respondió: que Ana lo retome.
  if (ultimo?.direction === "in" && ahora - new Date(ultimo.createdAt).getTime() > ESPERA_MS) {
    return (
      <div className={`${base} border-warning-soft bg-warning-tint`}>
        <span className="min-w-0 flex-1 text-warning-text">El cliente escribió y nadie le ha respondido.</span>
        <button
          type="button"
          disabled={ocupado}
          onClick={() => void responder()}
          className={`${boton} bg-primary text-primary-foreground hover:opacity-90`}
        >
          {ocupado ? "Enviando a Ana…" : "Que Ana responda"}
        </button>
        {lineaAviso}
      </div>
    );
  }

  // Último saliente: si lo escribió una persona del equipo, se pregunta.
  const ultimoSaliente = [...conversacion].reverse().find((m) => m.direction === "out");
  const esDelEquipo =
    ultimoSaliente && !ultimoSaliente.aiGenerated && (ultimoSaliente.origin === "operator" || ultimoSaliente.origin === "manual");
  if (!ultimoSaliente || !esDelEquipo || decidido === ultimoSaliente.id) {
    return lineaAviso ? <div className={`${base} bg-surface-2`}>{lineaAviso}</div> : null;
  }

  return (
    <div className={`${base} bg-surface-2`}>
      <span className="min-w-0 flex-1 text-text-2">Respondió el equipo. ¿Quién sigue con este cliente?</span>
      <button
        type="button"
        onClick={() => onAnaContinua(ultimoSaliente.id)}
        className={`${boton} border border-border-strong hover:border-text-3`}
      >
        Ana continúa
      </button>
      <button type="button" onClick={onSigoYo} className={`${boton} bg-primary text-primary-foreground hover:opacity-90`}>
        Sigo yo
      </button>
    </div>
  );
}
