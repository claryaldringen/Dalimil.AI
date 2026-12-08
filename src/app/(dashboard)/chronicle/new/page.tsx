import { redirect } from "next/navigation";
import { NewChronicleForm } from "@/components/workspace/new-chronicle-form";
import { getSetupOpen, requireUser } from "../../current-user";

export default async function NewChroniclePage() {
  await requireUser();
  // While the municipality is being set up, the setup chat founds the first chronicle.
  if (await getSetupOpen()) redirect("/");
  return <NewChronicleForm />;
}
