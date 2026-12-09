# Short prompt, the user's choices and the chroniclers' guide

Approved by Martin in the chat on 2026-12-09 ("Ano").

## Intent

- Martin: the chat system prompt is far too long ("kurevsky dlouhý" – 11 700
  characters plus 13 500 of tool descriptions per request). AiSedlacek's chat
  prompt is about 1 200 characters: who the model is, what it has, the format.
  Dalimil's grew one paragraph per bug.
- Martin: "Tak to je snad na uživateli, aby řekl, jak se má stará kronika
  použít." An older chronicle is not always only a template: his Kronika2024 is
  the chronicle of the very year, and Dalimil refused to read the council
  members from it.
- Martin: "Co když bude chtít uživatel psát úplně jiným stylem." Public
  chronicles differ in everything – by themes or by months, official third
  person, "we" of the municipality, a personal voice with humour, literary
  (Bohumín, Tržek, Kunčina, Říčany, Štíty, Litoměřice …).
- The NIPOS guide for chroniclers (T. Hromádka, Kroniky obcí, 3rd ed. 2014):
  keep the predecessors' style unless the municipality wants otherwise; the
  introduction mentions national events only briefly and as they touched the
  municipality; weather records the extremes; personal data of living people
  only with consent (council members by name and function are fine).

## Decisions

1. **Short prompt.** The instructions shrink to about 1 500 characters: role,
   tone, truthfulness, the user decides, personal data, who writes the text.
   Then the chapters as they stand (the outline, or the template's chapters
   for an empty chronicle) and the paragraph about the municipality. The style
   of the template leaves the chat prompt – only the writer needs it.
2. **Guidance moves to where it is used.** What a tool is for and when to call
   it lives in its description or in its result; the hidden trigger notes
   (chronicle created, website read, files processed) say what to do next.
   Nothing is said twice.
3. **The start stays with Dalimil.** One sentence: at the start gather the
   sources that make sense for the year, then ask about what they do not say.
   No fixed sequence (Martin: "jak víš, že je to pevné pořadí?").
4. **The user decides how an older chronicle is used.** `useOlderChronicle`
   takes `take` (`"chapters-and-style"`, `"style"`, `"chapters"`) and
   `keepMaterials`. A file's materials stay when the user wants its content
   too. A new tool `useChronicleContent` turns the content of a chronicle that
   is already the template into materials, or takes it out again.
5. **Style is the user's choice.** From the older chronicle, from another
   chronicle given as a link (only its style or only its chapters), described
   in words (`saveTemplate` style fields), or picked from two or three short
   samples Dalimil writes from the materials. Without a choice the template's
   style stays (the guide: keep the predecessors' style).
6. **Personal data.** One shared rule for the chat, the writer and the MCP
   guide: no lists of living people with personal data (jubilees, births,
   newcomers, weddings, owners of houses) without their consent; council
   members by name and function are fine; deaths without speculation about
   illness or anything dishonouring.
7. **Default chapters follow the guide.** Úvod mentions national events
   briefly and as they touched the municipality; Počasí records the extremes;
   new chapters Školství and Sociální a zdravotní záležitosti. Only for
   municipalities without a template.

## Not changed

- The writing pipeline and the MCP workflow's steps (only the shared rules
  they quote get shorter).
- writeSection's level handling: the Račice chapter that lost "Volby" was
  broken by the earlier writeSection (before 5c68bdd), which wrote a
  subchapter as a chapter; the current one keeps the level.
