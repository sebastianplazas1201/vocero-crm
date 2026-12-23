"use client";

import { useCallback, useEffect, useState } from "react";
import { CALIFICACIONES, numeroFinal, rotuloDe, textoDeEncuesta, type Satisfaccion } from "@/lib/encuesta";
import type { FichaDto } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

type ContactoDePedido = { id: string; nombre: string | null; telefono: string | null; principal: boolean };

type PedidoDto = {
  id: string;
  numero: string;
  cliente: string;
  lineas: string[];
  entrega: string | null;
  contactos: ContactoDePedido[];
  fechaEntrega: string | null;
  total: number;
  abono: number;
  enviado: boolean;
  createdAt: string;
  imagenUrl: string;
  finalUrl: string | null;
  pagado: boolean;
  entregado: boolean;
  entregaFutura: boolean;
  encuestaAt: string | null;
  satisfaccion: Satisfaccion | null;
  comentario: string | null;
};

const txt = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const num = (v: unknown) => {
  const n = Number(String(v ?? "").replace(/[^\d]/g, ""));
  return Number.isFinite(n) && n > 0 ? String(n) : "";
};
const pesos = (n: number) => "$" + n.toLocaleString("es-CO");

/** *negrita* como la muestra WhatsApp. */
const conNegrita = (t: string) => t.split(/\*([^*\n]+)\*/).map((x, i) => (i % 2 ? <strong key={i}>{x}</strong> : x));

/**
 * Pedidos del contacto. En la bandeja (`conversationId`) el botón confirma el
 * abono y le envía al cliente el resumen en imagen; en el pipeline sirve para
 * registrar ventas cerradas por otro canal (y enviarlas si hay WhatsApp).
 * Se prellena con lo que Ana dejó en la ficha (`pedido_*`).
 */
export function ConfirmarPedido({
  contactId,
  conversationId,
  contactName,
  ficha,
  onDone,
}: {
  contactId: string;
  conversationId?: string;
  contactName: string;
  ficha: FichaDto;
  onDone?: () => void;
}) {
  const [pedidos, setPedidos] = useState<PedidoDto[]>([]);
  const [abierto, setAbierto] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [enviarWa, setEnviarWa] = useState(Boolean(conversationId));
  const [aviso, setAviso] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  /** El pedido que se está editando; null = se está creando uno. */
  const [editando, setEditando] = useState<PedidoDto | null>(null);
  const [otros, setOtros] = useState<ContactoDePedido[]>([]);
  /** El pedido pagado que se está cerrando (vista previa de la encuesta). */
  const [cerrando, setCerrando] = useState<string | null>(null);

  const inicial = useCallback(() => {
    const total = num(ficha.pedido_total);
    return {
      cliente: txt(ficha.pedido_nombre) || contactName,
      lineas: txt(ficha.pedido_detalle),
      fechaEntrega: txt(ficha.pedido_fecha),
      entrega: txt(ficha.pedido_entrega),
      total,
      abono: num(ficha.pedido_abono) || (total ? String(Math.round(Number(total) / 2)) : ""),
    };
  }, [ficha, contactName]);
  const [f, setF] = useState(inicial);

  const cargar = useCallback(async () => {
    const r = await fetch(`/api/contacts/${contactId}/pedidos`).then((x) => (x.ok ? x.json() : null)).catch(() => null);
    setPedidos(r?.pedidos ?? []);
  }, [contactId]);
  useEffect(() => {
    void cargar();
  }, [cargar]);

  /** En la bandeja: la IA lee el chat y llena el pedido; la ficha es el respaldo. */
  async function abrir() {
    const base = inicial();
    setEditando(null);
    setOtros([]);
    setError(null);
    setF(base);
    setAbierto(true);
    if (!conversationId) return;
    setLeyendo(true);
    const r = await fetch(`/api/conversations/${conversationId}/borrador-pedido`)
      .then((x) => (x.ok ? x.json() : null))
      .catch(() => null);
    setLeyendo(false);
    const b = r?.borrador;
    if (!b) return;
    setF((actual) => ({
      cliente: b.cliente || actual.cliente,
      lineas: Array.isArray(b.lineas) && b.lineas.length ? b.lineas.join("\n") : actual.lineas,
      fechaEntrega: b.fechaEntrega || actual.fechaEntrega,
      entrega: b.entrega || actual.entrega,
      total: b.total ? String(Math.round(b.total)) : actual.total,
      abono: b.abono ? String(Math.round(b.abono)) : actual.abono || (b.total ? String(Math.round(b.total / 2)) : ""),
    }));
  }

  function editar(p: PedidoDto) {
    setEditando(p);
    setOtros(p.contactos.filter((c) => !c.principal));
    setError(null);
    setAviso(null);
    setF({
      cliente: p.cliente,
      lineas: p.lineas.join("\n"),
      fechaEntrega: p.fechaEntrega ?? "",
      entrega: p.entrega ?? "",
      total: String(p.total),
      abono: String(p.abono),
    });
    setAbierto(true);
  }

  async function guardarEdicion(p: PedidoDto) {
    setEnviando(true);
    setError(null);
    const res = await fetch(`/api/pedidos/${p.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...f,
        total: Number(f.total || 0),
        abono: Number(f.abono || 0),
        fechaEntrega: f.fechaEntrega || undefined,
        entrega: f.entrega || undefined,
        otrosContactos: otros.map((c) => c.id),
      }),
    }).catch(() => null);
    setEnviando(false);
    if (!res?.ok) {
      const j = await res?.json().catch(() => null);
      setError(j?.error?.message ?? "No se pudo actualizar el pedido");
      return;
    }
    const j = (await res.json().catch(() => null)) as { pedido?: PedidoDto } | null;
    setAviso(`Pedido ${p.numero} actualizado. No se le escribió al cliente.`);
    // Terminó de pagar: se ofrece la encuesta de una vez.
    if (j?.pedido?.pagado && !p.pagado && !j.pedido.encuestaAt) setCerrando(p.id);
    setAbierto(false);
    setEditando(null);
    void cargar();
    onDone?.();
  }

  async function guardar() {
    setEnviando(true);
    setError(null);
    setAviso(null);
    const datos = {
      ...f,
      total: Number(f.total || 0),
      abono: Number(f.abono || 0),
      fechaEntrega: f.fechaEntrega || undefined,
      entrega: f.entrega || undefined,
    };
    const res = await fetch(
      conversationId && enviarWa ? `/api/conversations/${conversationId}/confirmar-pedido` : `/api/contacts/${contactId}/pedidos`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(conversationId && enviarWa ? datos : { ...datos, enviar: enviarWa }),
      }
    ).catch(() => null);
    setEnviando(false);
    const j = await res?.json().catch(() => null);
    if (!res?.ok) {
      setError(j?.error?.message ?? "No se pudo guardar el pedido");
      return;
    }
    setAviso(j?.envioError ? `Guardado, pero no se envió: ${j.envioError}` : enviarWa ? "Pedido confirmado y enviado." : "Pedido guardado.");
    setAbierto(false);
    void cargar();
    onDone?.();
  }

  async function enviar(id: string) {
    setError(null);
    const res = await fetch(`/api/pedidos/${id}/enviar`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ conversationId }),
    }).catch(() => null);
    const j = (await res?.json().catch(() => null)) as { error?: { message?: string } } | null;
    if (!res?.ok) {
      setError(j?.error?.message ?? "No se pudo enviar");
      return;
    }
    setAviso("Confirmación enviada al cliente.");
    void cargar();
    onDone?.();
  }

  async function cerrar(p: PedidoDto, conEncuesta: boolean) {
    setEnviando(true);
    setError(null);
    setAviso(null);
    const res = await fetch(`/api/pedidos/${p.id}/encuesta`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ conversationId, enviar: conEncuesta }),
    }).catch(() => null);
    const j = (await res?.json().catch(() => null)) as { error?: { message?: string } } | null;
    setEnviando(false);
    if (res?.ok) {
      setAviso(conEncuesta ? "Encuesta enviada al cliente." : `Pedido ${p.numero} marcado como entregado.`);
      setCerrando(null);
    } else {
      setError(j?.error?.message ?? "No se pudo enviar la encuesta");
    }
    void cargar();
    onDone?.();
  }

  async function borrar(id: string) {
    if (!confirm("¿Eliminar este pedido? No se le avisa al cliente.")) return;
    await fetch(`/api/pedidos/${id}`, { method: "DELETE" });
    void cargar();
    onDone?.();
  }

  const campo = (k: keyof typeof f, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <label className="block text-[12px] text-text-3">
      {label}
      <Input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} className="mt-1" {...props} />
    </label>
  );

  return (
    <section className="border-b p-4">
      <p className="kicker mb-2">Pedidos</p>
      {pedidos.length > 0 && (
        <ul className="mb-3 space-y-2">
          {pedidos.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-[13px]">
              <a href={p.imagenUrl} target="_blank" rel="noreferrer" className="flex-1 hover:underline">
                <span className="font-[650]">N.º {p.numero}</span>
                {p.fechaEntrega ? ` · ${p.fechaEntrega}` : ""}
                <span className="block text-[12px] text-text-3">
                  {pesos(p.total)} · abono {pesos(p.abono)}
                  {p.entregado ? "" : p.enviado ? " · enviado" : " · NO enviado"}
                </span>
                {p.pagado && (
                  <span className="block text-[12px] font-medium text-brand-text">
                    Pagado 100%{p.entregado ? " · entregado" : ""}
                    {p.satisfaccion ? ` · ${rotuloDe(p.satisfaccion)}` : p.encuestaAt ? " · encuesta sin responder" : ""}
                  </span>
                )}
                {p.comentario && <span className="block text-[12px] text-text-2">«{p.comentario}»</span>}
                {p.contactos.length > 1 && (
                  <span className="block text-[12px] text-text-3">
                    Clientes: {p.contactos.map((c) => c.nombre ?? c.telefono ?? "sin nombre").join(" y ")}
                  </span>
                )}
              </a>
              {!p.enviado && !p.entregado && conversationId && (
                <button
                  onClick={() => void enviar(p.id)}
                  className="text-[12px] font-medium text-brand-text hover:underline"
                  aria-label={`Enviar al cliente el pedido ${p.numero}`}
                  title="La confirmación no le llegó al cliente. Si la ventana de 24 h está cerrada, primero envíale la plantilla de confirmación."
                >
                  Enviar al cliente
                </button>
              )}
              <button onClick={() => editar(p)} className="text-[12px] text-text-3 hover:text-foreground" aria-label={`Editar pedido ${p.numero}`}>
                Editar
              </button>
              <button onClick={() => void borrar(p.id)} className="text-[12px] text-text-3 hover:text-foreground" aria-label={`Eliminar pedido ${p.numero}`}>
                Eliminar
              </button>
              {p.finalUrl && cerrando !== p.id && (
                <a href={p.finalUrl} target="_blank" rel="noreferrer" className="w-full text-[12px] text-text-2 hover:underline">
                  Ver confirmación final N.º {numeroFinal(p.numero)}
                </a>
              )}
              {p.pagado && !p.satisfaccion && cerrando !== p.id && (
                <button
                  onClick={() => {
                    setError(null);
                    setCerrando(p.id);
                  }}
                  className="w-full text-left text-[12px] font-medium text-brand-text hover:underline"
                >
                  {p.encuestaAt ? "Reenviar encuesta" : p.entregado ? "Enviar encuesta" : "Entregado · enviar encuesta"}
                </button>
              )}
              {cerrando === p.id && (
                <div className="w-full space-y-2 border-t pt-2">
                  <p className="text-[12px] text-text-3">Le llegará la confirmación final y luego la encuesta:</p>
                  {p.finalUrl && (
                    <a href={p.finalUrl} target="_blank" rel="noreferrer" title="Abrir la confirmación final">
                      <img src={p.finalUrl} alt={`Confirmación final ${numeroFinal(p.numero)}`} className="w-40 rounded-md border" />
                    </a>
                  )}
                  <div className="whitespace-pre-line rounded-md bg-muted p-2 text-[12px] text-text-2">
                    {conNegrita(textoDeEncuesta(p.cliente, p.total))}
                    <span className="mt-1 block font-medium">{CALIFICACIONES.map((c) => c.rotulo).join(" · ")}</span>
                  </div>
                  {p.entregaFutura && !p.entregado && (
                    <p className="text-[12px] text-red-500">La entrega es el {p.fechaEntrega}. Envíala solo si la cena ya se entregó.</p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" disabled={enviando} onClick={() => void cerrar(p, true)}>
                      {enviando ? "Enviando…" : "Ya se entregó: enviar encuesta"}
                    </Button>
                    {!p.entregado && (
                      <Button size="sm" variant="ghost" disabled={enviando} onClick={() => void cerrar(p, false)}>
                        Solo marcar entregado
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => setCerrando(null)}>
                      Ahora no
                    </Button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {aviso && <p className="mb-2 text-[12px] text-brand-text">{aviso}</p>}
      {error && !abierto && <p className="mb-2 text-[12px] text-red-500">{error}</p>}
      {!abierto ? (
        <Button size="sm" onClick={() => void abrir()}>
          {conversationId ? "Confirmar pedido" : "Nuevo pedido"}
        </Button>
      ) : (
        <div className="space-y-2">
          {editando && <p className="text-[13px] font-[650]">Editar pedido {editando.numero}</p>}
          {leyendo && <p className="text-[12px] text-text-3">Leyendo el pedido del chat…</p>}
          {campo("cliente", "Nombre del cliente")}
          <label className="block text-[12px] text-text-3">
            Pedido (una línea por producto)
            <Textarea value={f.lineas} onChange={(e) => setF({ ...f, lineas: e.target.value })} rows={6} className="mt-1" />
          </label>
          {campo("fechaEntrega", "Fecha de entrega", { placeholder: "24 de diciembre" })}
          {campo("entrega", "Entrega", { placeholder: "Recoge / dirección, barrio, conjunto, torre y apto" })}
          <div className="grid grid-cols-2 gap-2">
            {campo("total", "Total", { inputMode: "numeric" })}
            {campo("abono", "Abono recibido", { inputMode: "numeric" })}
          </div>
          {editando ? (
            <OtrosClientes
              principal={editando.contactos.find((c) => c.principal) ?? null}
              otros={otros}
              onChange={setOtros}
            />
          ) : (
            <label className="flex items-center gap-2 text-[12px] text-text-2">
              <input type="checkbox" checked={enviarWa} onChange={(e) => setEnviarWa(e.target.checked)} />
              Enviar la confirmación al cliente por WhatsApp
            </label>
          )}
          {error && <p className="text-[12px] text-red-500">{error}</p>}
          <div className="flex gap-2 pt-1">
            <Button size="sm" disabled={enviando || !f.cliente || !f.lineas || !f.total} onClick={() => void (editando ? guardarEdicion(editando) : guardar())}>
              {enviando ? "Guardando…" : editando ? "Guardar cambios" : enviarWa ? "Confirmar y enviar" : "Guardar pedido"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => { setAbierto(false); setEditando(null); }}>
              Cancelar
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

/** Más de un cliente con el mismo pedido: se busca por nombre o teléfono. */
function OtrosClientes({
  principal,
  otros,
  onChange,
}: {
  principal: ContactoDePedido | null;
  otros: ContactoDePedido[];
  onChange: (c: ContactoDePedido[]) => void;
}) {
  const [q, setQ] = useState("");
  const [hallados, setHallados] = useState<ContactoDePedido[]>([]);

  useEffect(() => {
    const texto = q.trim();
    if (texto.length < 3) {
      setHallados([]);
      return;
    }
    let vigente = true;
    const t = setTimeout(async () => {
      const r = (await fetch(`/api/contacts?q=${encodeURIComponent(texto)}`)
        .then((x) => (x.ok ? x.json() : null))
        .catch(() => null)) as { contacts?: { id: string; name: string | null; phone: string | null }[] } | null;
      if (!vigente) return;
      setHallados((r?.contacts ?? []).slice(0, 6).map((c) => ({ id: c.id, nombre: c.name, telefono: c.phone, principal: false })));
    }, 250);
    return () => {
      vigente = false;
      clearTimeout(t);
    };
  }, [q]);

  const puestos = new Set([principal?.id, ...otros.map((c) => c.id)]);
  const libres = hallados.filter((c) => !puestos.has(c.id));
  return (
    <div className="text-[12px] text-text-3">
      <p>Clientes con este pedido</p>
      <ul className="mt-1 space-y-1">
        {principal && <li className="text-text-2">{principal.nombre ?? principal.telefono} (hizo el pedido)</li>}
        {otros.map((c) => (
          <li key={c.id} className="flex items-center gap-2 text-text-2">
            {c.nombre ?? c.telefono}
            <button type="button" className="hover:text-foreground" onClick={() => onChange(otros.filter((o) => o.id !== c.id))}>
              Quitar
            </button>
          </li>
        ))}
      </ul>
      <Input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Agregar otro cliente: nombre o teléfono"
        aria-label="Buscar otro cliente para este pedido"
        className="mt-1"
      />
      {libres.length > 0 && (
        <ul className="mt-1 rounded-md border">
          {libres.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className="w-full px-2 py-1.5 text-left text-text-2 hover:bg-muted"
                onClick={() => {
                  onChange([...otros, c]);
                  setQ("");
                }}
              >
                {c.nombre ?? "Sin nombre"} · {c.telefono ?? "sin teléfono"}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
