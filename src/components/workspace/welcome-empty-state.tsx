"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NewChronicleDialog } from "./new-chronicle-dialog";
import { SidebarToggle } from "./app-sidebar";

export function WelcomeEmptyState() {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex h-full flex-col">
      <div className="p-2 lg:hidden">
        <SidebarToggle />
      </div>
      <div className="mx-auto flex max-w-lg flex-1 flex-col justify-center px-6 pb-[10vh]">
        <h1 className="font-serif text-3xl font-semibold">
          Vítejte v Dalimilovi
        </h1>
        <p className="text-muted-foreground mt-3 text-[17px] leading-relaxed">
          Dalimil vám pomůže sepsat obecní kroniku. Založte kroniku za rok, o
          kterém chcete psát. Pak mu v rozhovoru řeknete, co se v obci dělo, a
          on stáhne veřejné údaje a text připraví.
        </p>
        <div>
          <Button className="mt-6" size="lg" onClick={() => setOpen(true)}>
            <Plus />
            Založit kroniku
          </Button>
        </div>
      </div>
      <NewChronicleDialog open={open} onOpenChange={setOpen} />
    </div>
  );
}
