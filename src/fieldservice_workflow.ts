import { z } from "zod";
import { InfraiClient } from "./infrai_client.ts";

export const workOrderSchema = z.object({
  workOrderId: z.string().min(1),
  technicianId: z.string().min(1),
  technicianName: z.string().min(1),
  status: z.enum(["dispatched", "in_progress", "completed"]),
  photoName: z.string().min(1),
  contentType: z.string().min(1)
});
export type WorkOrder = z.infer<typeof workOrderSchema>;

export function canStartSession(status: WorkOrder["status"]): boolean {
  return status === "dispatched" || status === "in_progress";
}

export async function startFieldSession(client: InfraiClient, input: unknown) {
  const workOrder = workOrderSchema.parse(input);
  if (!canStartSession(workOrder.status)) throw new Error("A completed work order cannot start a session");
  const bucket = process.env.INFRAI_STORAGE_BUCKET;
  if (!bucket) throw new Error("Set INFRAI_STORAGE_BUCKET to an existing Infrai bucket");
  const room = await client.createRoom({ name: `work-order-${workOrder.workOrderId}`, max_participants: 4, empty_timeout_s: 600, region: "us-east" });
  const token = await client.issueRoomToken({ room: room.name, identity: workOrder.technicianId, display_name: workOrder.technicianName, ttl_s: 3600, can_publish: true, can_subscribe: true });
  const photo = await client.presignPhoto(bucket, workOrder.photoName, workOrder.contentType);
  return { workOrderId: workOrder.workOrderId, room: room.name, technicianToken: token.token, photoUploadUrl: photo.url, status: "session_ready" };
}
