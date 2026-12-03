interface TopbarProps {
  title: string;
  children?: React.ReactNode;
}

/** Cabecera de página. Notificaciones, búsqueda y la cuenta viven en el menú lateral (visibles en todas las páginas). */
export function Topbar({ title, children }: TopbarProps) {
  return (
    <header className="flex h-12 items-center justify-between border-b border-border bg-card px-4 shrink-0">
      <div className="flex items-center gap-3">
        <h1 className="text-[15px] font-semibold text-foreground">{title}</h1>
        {children}
      </div>
    </header>
  );
}
