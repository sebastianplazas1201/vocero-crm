import { EvoiaMark } from "@/components/brand-mark";
import { cn } from "@/lib/utils";

/**
 * «Creado por EVOIA.TECH»: la firma de la agencia, discreta. En escritorio
 * flota abajo a la izquierda, sobre el borde del menú, y se abre al pasar el
 * mouse; en el teléfono va pequeña a la derecha de la barra superior.
 */
export function EvoiaBurbuja({ movil = false }: { movil?: boolean }) {
  return (
    <a
      href="https://evoia.tech"
      target="_blank"
      rel="noopener"
      title="Creado por EVOIA.TECH"
      aria-label="Creado por EVOIA.TECH"
      className={cn(
        "group flex items-center gap-1.5 rounded-full border border-white/10 bg-[#0b0c11] text-[#eef0f5] shadow-lg transition-all duration-200 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        movil
          ? "ml-auto h-7 shrink-0 py-0.5 pl-0.5 pr-2.5 text-[10.5px] opacity-80"
          : "fixed bottom-[3px] left-[calc(var(--hueco)+24px)] z-30 hidden h-7 p-0.5 opacity-70 lg:flex"
      )}
    >
      <EvoiaMark className="h-6 w-6 shrink-0" />
      <span
        className={cn(
          "whitespace-nowrap font-medium tracking-wide",
          movil
            ? ""
            : "max-w-0 overflow-hidden text-[11px] transition-all duration-200 group-hover:max-w-[160px] group-hover:pr-2.5 group-focus-visible:max-w-[160px] group-focus-visible:pr-2.5"
        )}
      >
        {movil ? "by EVOIA" : <>Creado por <b className="text-[#c6ff3d]">EVOIA.TECH</b></>}
      </span>
    </a>
  );
}
