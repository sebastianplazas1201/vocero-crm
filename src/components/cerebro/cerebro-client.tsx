"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Brain, Check, Loader2, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";

type Aprendizaje = {
  id: string;
  conversationId: string | null;
  pregunta: string;
  respuesta: string;
  evidencia: string | null;
  createdAt: string;
};
type Revision = {
  id: string;
  conversationId: string | null;
  veredicto: "corregir" | "esperar";
  borrador: string;
  final: string | null;
  motivo: string | null;
  createdAt: string;
  cliente: string | null;
};
type Datos = {
  revisor: { activo: boolean; modelo: string };
  pendientes: Aprendizaje[];
  aprobados: number;
  semana: Partial<Record<"aprobar" | "corregir" | "esperar" | "descartar" | "error", number>>;
  recientes: Revision[];
};

const fecha = (s: string) =>
  new Date(s).toLocaleString("es-CO", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

/**
 * El cerebro de Ana: lo que aprendió de las respuestas del equipo (por
 * aprobar) y lo que el revisor corrigió o frenó esta semana.
 */
export function CerebroClient() {
  const [d, setD] = useState<Datos | null>(null);
  const [aprendiendo, setAprendiendo] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    const r = await fetch("/api/cerebro");
    if (r.ok) setD((await r.json()) as Datos);
  }, []);
  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function aprenderAhora() {
    setAprendiendo(true);
    setAviso(null);
    try {
      const r = await fetch("/api/cerebro/aprender", { method: "POST" });
      const j = (await r.json()) as { nuevos?: number };
      setAviso(j.nuevos ? `${j.nuevos} aprendizaje(s) nuevo(s) por revisar.` : "No encontré nada nuevo por ahora.");
      await cargar();
    } finally {
      setAprendiendo(false);
    }
  }

  const s = d?.semana ?? {};
  const revisadas = (s.aprobar ?? 0) + (s.corregir ?? 0) + (s.esperar ?? 0);

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 sm:px-6 sm:py-4">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-[17px] font-bold tracking-tight">
            <Brain className="h-5 w-5" aria-hidden /> Cerebro de Ana
          </h2>
          <p className="text-xs text-text-3">Lo que aprende del equipo y cómo revisa cada respuesta antes de enviarla.</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void aprenderAhora()} disabled={aprendiendo}>
          {aprendiendo ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Aprender ahora
        </Button>
      </header>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-3 sm:p-6">
        {aviso && <p className="rounded-lg border bg-bg-subtle px-3 py-2 text-sm">{aviso}</p>}

        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["Respuestas revisadas (7 días)", revisadas],
            ["Corregidas antes de salir", s.corregir ?? 0],
            ["Frenadas para el equipo", s.esperar ?? 0],
            ["Aprendizajes en el cerebro", d?.aprobados ?? 0],
          ].map(([l, n]) => (
            <div key={l} className="rounded-lg border px-3 py-2">
              <div className="text-[20px] font-bold tabular-nums">{n}</div>
              <div className="text-xs text-text-3">{l}</div>
            </div>
          ))}
        </section>
        {d && (
          <p className="text-xs text-text-3">
            Revisor {d.revisor.activo ? "activo" : "apagado"} · modelo {d.revisor.modelo}
          </p>
        )}

        <section>
          <h3 className="mb-2 text-sm font-semibold">
            Por aprobar {d ? <span className="font-normal text-text-3">({d.pendientes.length})</span> : null}
          </h3>
          {!d ? (
            <p className="text-sm text-text-3">Cargando…</p>
          ) : d.pendientes.length === 0 ? (
            <p className="text-sm text-text-3">
              Nada por revisar. Cada 30 minutos el cerebro lee lo que contestó el equipo y propone lo que Ana debería saber.
            </p>
          ) : (
            <div className="space-y-3">
              {d.pendientes.map((a) => (
                <TarjetaAprendizaje key={a.id} a={a} onListo={cargar} />
              ))}
            </div>
          )}
        </section>

        <section>
          <h3 className="mb-2 text-sm font-semibold">Lo que el revisor cambió esta semana</h3>
          {d && d.recientes.length === 0 && <p className="text-sm text-text-3">Todavía nada: las respuestas salieron bien.</p>}
          <div className="space-y-3">
            {d?.recientes.map((r) => (
              <div key={r.id} className="rounded-lg border p-3 text-sm">
                <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs text-text-3">
                  <span>
                    <b className="text-text">{r.cliente ?? "Cliente"}</b> · {fecha(r.createdAt)} ·{" "}
                    {r.veredicto === "corregir" ? "Corregida" : "Frenada: se avisó al equipo"}
                  </span>
                  {r.conversationId && (
                    <Link className="underline" href={`/inbox?conversation=${r.conversationId}`}>
                      Ver chat
                    </Link>
                  )}
                </div>
                {r.motivo && <p className="mb-2 text-text-2">{r.motivo}</p>}
                <p className="whitespace-pre-wrap text-text-3 line-through decoration-1">{r.borrador}</p>
                {r.final && <p className="mt-1 whitespace-pre-wrap">{r.final}</p>}
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

function TarjetaAprendizaje({ a, onListo }: { a: Aprendizaje; onListo: () => Promise<void> }) {
  const [pregunta, setPregunta] = useState(a.pregunta);
  const [respuesta, setRespuesta] = useState(a.respuesta);
  const [ocupado, setOcupado] = useState(false);

  async function decidir(decision: "aprobar" | "descartar") {
    setOcupado(true);
    try {
      await fetch(`/api/cerebro/aprendizajes/${a.id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision, pregunta, respuesta }),
      });
      await onListo();
    } finally {
      setOcupado(false);
    }
  }

  return (
    <div className="rounded-lg border p-3">
      <input
        className="mb-2 w-full rounded-md border bg-transparent px-2 py-1.5 text-sm font-semibold"
        value={pregunta}
        onChange={(e) => setPregunta(e.target.value)}
        aria-label="Pregunta"
      />
      <textarea
        className="min-h-[90px] w-full rounded-md border bg-transparent px-2 py-1.5 text-sm"
        value={respuesta}
        onChange={(e) => setRespuesta(e.target.value)}
        aria-label="Respuesta"
      />
      {a.evidencia && <p className="mt-1 text-xs text-text-3">Lo dijo el equipo: «{a.evidencia}»</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => void decidir("aprobar")} disabled={ocupado}>
          <Check className="h-4 w-4" /> Aprobar
        </Button>
        <Button size="sm" variant="outline" onClick={() => void decidir("descartar")} disabled={ocupado}>
          <X className="h-4 w-4" /> Descartar
        </Button>
        {a.conversationId && (
          <Link className="ml-auto text-xs underline" href={`/inbox?conversation=${a.conversationId}`}>
            Ver chat
          </Link>
        )}
      </div>
    </div>
  );
}
