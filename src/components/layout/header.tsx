"use client";

import { SidebarToggle } from "@/components/workspace/app-sidebar";

interface HeaderProps {
  title: string;
  description?: React.ReactNode;
  children?: React.ReactNode;
}

export function Header({ title, description, children }: HeaderProps) {
  return (
    <div className="flex items-center justify-between gap-3 border-b px-4 py-4 sm:px-6">
      <div className="flex min-w-0 items-center gap-2">
        <SidebarToggle className="-ml-2" />
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold">{title}</h1>
          {description && (
            <div className="text-muted-foreground text-sm">{description}</div>
          )}
        </div>
      </div>
      {children && <div className="flex items-center gap-2">{children}</div>}
    </div>
  );
}
