import { createServer } from "node:http";
import { InfraiClient } from "./infrai_client.ts";
import { startFieldSession } from "./fieldservice_workflow.ts";

const apiKey = process.env.INFRAI_API_KEY;
if (!apiKey) throw new Error("Set INFRAI_API_KEY before starting the service");
const client = new InfraiClient(apiKey);

const server = createServer(async (request, response) => {
  if (request.method !== "POST" || request.url !== "/field-sessions") {
    response.writeHead(404).end();
    return;
  }
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const result = await startFieldSession(client, JSON.parse(Buffer.concat(chunks).toString("utf8")));
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(result));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Request rejected";
    response.writeHead(message.includes("completed") ? 409 : 400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: message }));
  }
});
server.listen(3000, () => console.log("field-service server listening on http://localhost:3000"));
