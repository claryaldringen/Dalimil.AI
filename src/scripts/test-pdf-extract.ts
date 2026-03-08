import { readFileSync } from "fs";
import { PDFParse } from "pdf-parse";

async function main() {
  const file = readFileSync(
    ".uploads/63b257fc-3616-49d6-a3cd-9e6c70103f20.pdf",
  );
  const parser = new PDFParse({ data: new Uint8Array(file) });

  try {
    const result = await parser.getText();
    console.log(`Text length: ${result.text.length}`);
    console.log(`First 500 chars:\n${result.text.slice(0, 500)}`);
  } catch (err) {
    console.error("Parse error:", err);
  } finally {
    await parser.destroy();
  }

  process.exit(0);
}

main();
