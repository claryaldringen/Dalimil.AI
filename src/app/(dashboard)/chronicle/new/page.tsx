import { Header } from "@/components/layout/header";
import { ChronicleWizard } from "@/components/chronicle/chronicle-wizard";

export default function NewChroniclePage() {
  return (
    <div>
      <Header
        title="Nový záznam"
        description="Vytvořte nový záznam v kronice pomocí AI"
      />
      <div className="p-6">
        <ChronicleWizard />
      </div>
    </div>
  );
}
