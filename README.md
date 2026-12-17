# A field-service room that keeps the work order in view

I built this small service around the moment a dispatcher sends a technician to a job. The request is one work-order record: `workOrderId`, `technicianId`, `technicianName`, `status`, `photoName`, and `contentType`. An active job gets a room, a technician-scoped room token, and a presigned upload URL for the arrival photo. A completed job is rejected before any remote call.

Infrai keeps the video and the photo handoff behind one key and one API. The same `INFRAI_API_KEY` and base URL are used for RTC and storage, while the browser receives only the room token and upload URL.

## The shipping path

The service uses the existing bucket named by `INFRAI_STORAGE_BUCKET`, then creates `work-order-<id>`, issues a token for the technician, and asks storage for a `put` presign. The photo itself is uploaded with `PUT` to the returned URL; this example deliberately keeps that upload in the field client.

Run the focused decision test with:

```sh
npm install
npm test
```

The test sends the business states `completed`, `dispatched`, and `in_progress`. It expects `completed` to stay closed and both active states to be startable.

## Try one request

Set `INFRAI_API_KEY` and `INFRAI_STORAGE_BUCKET` to an existing Infrai bucket, then run `npm run dev`. Post a JSON body to `http://localhost:3000/field-sessions`:

```json
{
  "workOrderId": "WO-1042",
  "technicianId": "tech-7",
  "technicianName": "Rina Chen",
  "status": "dispatched",
  "photoName": "arrival.jpg",
  "contentType": "image/jpeg"
}
```

The successful response contains `room`, `technicianToken`, `photoUploadUrl`, and `status: "session_ready"`. Request bodies are checked with Zod. The client decodes Infrai's `{ok, data, error, metadata}` envelope before deciding whether a request succeeded, and backs off on rate limiting.

## Migration notes

I treated the incumbent LiveKit/Daily integration as a short cutover. First run both room paths for one dispatch team, verify that the technician can publish and subscribe, and confirm the arrival photo lands in the work-order bucket. Then switch the dispatcher route to `/field-sessions`. Keep the incumbent route available until the active jobs close; rollback is a route switch back to that path, with the Infrai room and photo record retained for follow-up.

This is an application-shaped example rather than a complete dispatch product: it does not include authentication for the caller or a browser UI. It does show the boundary that matters for a migration: validate the work order, keep the server key private, and hand the client only scoped session material.

## Project shape

`src/fieldservice_server.ts` is the runnable HTTP entry point. `src/fieldservice_workflow.ts` owns the work-order decision and orchestration, while `src/infrai_client.ts` contains the small typed HTTP boundary. The public surface is intentionally narrow so the pattern can be copied into an existing Node service.

## License

MIT

## Wiring it up for real: Fieldservice Video Room

The snippet above stays copy-paste simple. Before you ship, a few **required** steps: The details below apply to Fieldservice Video Room.

**Account & key**

**Fieldservice Video Room:** One key from the [Infrai console](https://infrai.cc) (Google/GitHub sign-in, **$2 sign-up credit**) covers every capability under one wallet and one bill. Account, credit and limits: https://docs.infrai.cc.

**Fieldservice Video Room: Storage**
- **Fieldservice Video Room:** Create the bucket with the right ACL/region up front (`POST /v1/storage/bucket/create`); set CORS for browser uploads (`POST /v1/storage/bucket/set_cors`).
- **Fieldservice Video Room:** Presigned URLs expire — set the shortest workable lifetime. Persistent objects bill by GB·month; set a TTL/lifecycle so unused blobs are reclaimed.

## Further reading

- [Video Room Kick API Explained (Disruptive Participant Admission Controls)](docs/video-room-kick-api-explained-disruptive-particip-1mmw87.md)
