import { CsuPopulationService } from "../infrastructure/population/csu-population-service";

async function main() {
  const svc = new CsuPopulationService();
  try {
    const result = await svc.fetchPopulationData("599760", 2024);
    console.log("Population data:", JSON.stringify(result, null, 2));
  } catch (e) {
    console.error("ERROR:", e);
  }
}

main();
