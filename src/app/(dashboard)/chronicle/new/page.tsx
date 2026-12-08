import { redirect } from "next/navigation";
import { NewChronicleForm } from "@/components/workspace/new-chronicle-form";
import {
  getSetupOpen,
  requireMunicipalityId,
} from "../../require-municipality";

export default async function NewChroniclePage() {
  await requireMunicipalityId();
  // While the municipality is being set up, the setup chat founds the first chronicle.
  if (await getSetupOpen()) redirect("/");
  return <NewChronicleForm />;
}
