import { canStartSession } from "./fieldservice_workflow.ts";

if (canStartSession("completed")) throw new Error("completed work must remain closed");
if (!canStartSession("dispatched") || !canStartSession("in_progress")) throw new Error("active work must be startable");
console.log("field-service decision test passed");
