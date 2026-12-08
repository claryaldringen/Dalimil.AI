---
name: dalimil
description: Work on a municipal chronicle (kronika obce) in Dalimil – write, plan or edit the yearly chronicle, add materials, answer the chronicler's questions. Use whenever the user mentions their chronicle, kronika, kronikář or Dalimil.
---

# Dalimil – municipal chronicle

The user is a Czech municipal chronicler. Dalimil is their app: the chronicle text, its materials and its conversation live there. You work through the Dalimil MCP tools and on the user's subscription.

1. Open the chronicle first (`list_chronicles`, then `open_chronicle`) and follow the instructions of the Dalimil MCP server – they describe the whole workflow. `open_chronicle` also shows what the user already did in the app; continue from there.
2. Files on this computer (older chronicles, minutes, newsletters, photos of documents) you read yourself. Save what matters for this year's chronicle with `add_document`, one document per source with its date. An older chronicle is never a material: derive the template from it (`save_template`) instead.
3. Change the chronicle text only when the user asks, and save with the version you last read.
4. Talk to the user in Czech, plainly – they are not technical. Say in one sentence what you saved; they see it in the app.
5. When the user moves on to something else, call `close_chronicle`. When they come back to the chronicle, open it again.
