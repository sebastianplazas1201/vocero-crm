import { sql, type SQL } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { digitsOnly, fragmentoCon, MIN_BUSQUEDA_MENSAJES, terminos } from "@/lib/search";

/**
 * Buscar DENTRO de los chats: mensajes, lo que dicen las imágenes
 * y los audios (`media_asset.descripcion`) y las facturas. El nombre de Jorge no estaba en
 * ningún contacto: estaba en un mensaje y en la factura del chat de Caris.
 */

export type Hallazgo = {
  conversationId: string;
  fuente: "factura" | "imagen" | "audio" | "mensaje";
  fragmento: string;
  /** El mensaje al que saltar; null si la factura no se envió por el chat. */
  messageId: string | null;
  /** Cuántos mensajes del chat coinciden. */
  total: number;
};

const CON = "áàäâãéèëêíìïîóòöôõúùüûñç";
const SIN = "aaaaaeeeeiiiiooooouuuunc";
const plano = (x: SQL) => sql`translate(lower(${x}), ${CON}, ${SIN})`;

/** Cada palabra, al inicio de palabra, sin que el texto del usuario sea una expresión regular. */
export function patrones(query: string): string[] {
  return terminos(query).map((t) => {
    const literal = t.replace(/[^a-z0-9]/g, (c) => (/[\x21-\x7e]/.test(c) ? `\\${c}` : c));
    return /^[a-z0-9]/.test(t) ? `\\m${literal}` : literal;
  });
}

function coincide(texto: SQL, query: string): SQL {
  const todas = sql.join(patrones(query).map((p) => sql`${plano(texto)} ~ ${p}`), sql` and `);
  const digitos = digitsOnly(query);
  // Un celular se escribe de muchas formas: se compara por dígitos.
  if (digitos.length < 7 || /[a-z]/i.test(query)) return sql`(${todas})`;
  return sql`((${todas}) or regexp_replace(${texto}, '[^0-9]', '', 'g') like ${`%${digitos}%`})`;
}

export async function buscarEnChats(organizationId: string, query: string): Promise<Hallazgo[]> {
  if (query.trim().length < MIN_BUSQUEDA_MENSAJES || !terminos(query).length) return [];
  const db = getDb();

  const enMensaje = sql`concat_ws(' ', m.text, a.caption, a.descripcion, a.file_name)`;
  const mensajes = (await db.execute(sql`
    select * from (
      select m.conversation_id, m.id, m.text, a.kind, a.caption, a.descripcion, a.file_name, m.created_at,
        count(*) over (partition by m.conversation_id)::int as total,
        row_number() over (partition by m.conversation_id order by (m.direction = 'in') desc, m.created_at desc) as n
      from message m
      join conversation c on c.id = m.conversation_id and c.is_test = false
      left join media_asset a on a.id = m.media_asset_id
      where m.organization_id = ${organizationId} and ${coincide(enMensaje, query)}
    ) x where n = 1 order by created_at desc limit 200
  `)) as unknown as {
    conversation_id: string; id: string; text: string | null; kind: string | null; caption: string | null;
    descripcion: string | null; file_name: string | null; total: number;
  }[];

  const enPedido = sql`concat_ws(' ', p.numero, p.cliente, p.entrega, p.fecha_entrega, p.lineas::text)`;
  const facturas = (await db.execute(sql`
    select c.id as conversation_id, p.numero, p.cliente, p.entrega, p.fecha_entrega, p.lineas,
      (select m.id from message m join media_asset a on a.id = m.media_asset_id
        where m.organization_id = p.organization_id and m.conversation_id = c.id
          and a.file_name = 'pedido-' || p.numero || '.png'
        order by m.created_at desc limit 1) as message_id
    from pedido p
    join conversation c on c.organization_id = p.organization_id and c.is_test = false
      and (c.contact_id = p.contact_id
        or c.contact_id in (select pc.contact_id from pedido_contacto pc where pc.pedido_id = p.id))
    where p.organization_id = ${organizationId} and ${coincide(enPedido, query)}
    order by p.created_at desc limit 200
  `)) as unknown as {
    conversation_id: string; numero: string; cliente: string; entrega: string | null; fecha_entrega: string | null;
    lineas: string[]; message_id: string | null;
  }[];

  const salida = new Map<string, Hallazgo>();
  for (const f of facturas) {
    if (salida.has(f.conversation_id)) continue;
    const resto = [f.fecha_entrega, f.entrega, ...f.lineas].filter(Boolean).join(" · ");
    salida.set(f.conversation_id, {
      conversationId: f.conversation_id,
      fuente: "factura",
      fragmento: fragmentoCon(`${f.numero} · ${f.cliente} · ${resto}`, query),
      messageId: f.message_id,
      total: 0,
    });
  }
  for (const m of mensajes) {
    const factura = salida.get(m.conversation_id);
    if (factura) {
      factura.total = m.total;
      factura.messageId ??= m.id;
      continue;
    }
    const deImagen = m.kind === "image" || m.kind === "document";
    const textos = [m.text, m.caption, m.descripcion, m.file_name].filter((t): t is string => Boolean(t));
    salida.set(m.conversation_id, {
      conversationId: m.conversation_id,
      fuente: deImagen ? "imagen" : m.kind === "audio" ? "audio" : "mensaje",
      fragmento: fragmentoCon([...new Set(textos)].join(" · "), query),
      messageId: m.id,
      total: m.total,
    });
  }
  return [...salida.values()];
}
