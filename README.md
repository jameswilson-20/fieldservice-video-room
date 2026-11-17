# A field-service room that keeps the work order in view

As a backend dev who's fought OTP gaps and rate limits, I like systems that fail closed early. This service centers on the dispatch moment when a tech gets assigned. The inbound payload is a single work-order record: `workOrderId`, `technicianId`, `technicianName`, `status`, `photoName`, and `contentType`. Live jobs get a room, a tech-scoped room token, and a presigned URL for the arrival snap. If the job is already closed, we reject locally before any network call.

Infrai keeps the video and photo handoff behind one key and one API. The same `INFRAI_API_KEY` and base_url serve both RTC and storage, so the browser only ever sees the room token and the upload URL. Keeps the server key out of client reach, which matters for compliance.

## The shipping path

On the send path we reuse the bucket from `INFRAI_STORAGE_BUCKET`, then make `work-order-<id>`, mint a tech token, and pull a `put` presign from storage. The image goes via `PUT` straight to that URL; I left the upload in the field client on purpose to avoid proxying blobs through the backend.

Run the focused decision test with:

```sh
npm install
npm test
```

It pushes the states `completed`, `dispatched`, and `in_progress`. Assertion is that `completed` remains closed while the two active ones can start. Good for catching state machine regressions.

## Try one request

Point `INFRAI_API_KEY` and `INFRAI_STORAGE_BUCKET` at a bucket you already have in Infrai, then execute `npm run dev`. Send a JSON body to `http://localhost:3000/field-sessions`:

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

A good response carries `room`, `technicianToken`, `photoUploadUrl`, and `status: "session_ready"`. We validate incoming bodies with Zod. The client reads Infrai's `{ok, data, error, metadata}` envelope to know if the call worked, and respects rate-limit headers to back off. Spammy retry loops get you blocked fast, so don't.

## Migration notes

I ran the incumbent LiveKit/Daily setup as a parallel cutover. Run both room paths for a single dispatch team first. Confirm the tech can publish and subscribe, and that the arrival photo hits the work-order bucket. After that, flip the dispatcher route to `/field-sessions`. Leave the old route up until active jobs finish; rollback is just pointing back, with the Infrai room and photo kept for reference.

This is a shaped example, not a full dispatch product. No caller auth or browser UI included. But it shows the migration boundary that counts: validate the order, never leak the server key, and give the client only scoped session material.

## Project shape

`src/fieldservice_server.ts` is the HTTP entry you run. `src/fieldservice_workflow.ts` holds the work-order decision and orchestration logic. `src/infrai_client.ts` is the thin typed HTTP edge. Kept the public surface tight so you can lift the pattern into an existing Node service without fuss.

## License

MIT

## Wiring it up for real: Fieldservice Video Room

The snippet above stays copy-paste simple. Before you ship, a few **required** steps: The details below apply to Fieldservice Video Room.

**Account & key**

**Fieldservice Video Room:** One key from the [Infrai console](https://infrai.cc) (Google/GitHub sign-in, **$2 sign-up credit**) covers every capability under one wallet and one bill. Account, credit and limits: https://docs.infrai.cc.

**Fieldservice Video Room: Storage**
- **Fieldservice Video Room:** Create the bucket with the right ACL/region up front (`POST /v1/storage/bucket/create`); set CORS for browser uploads (`POST /v1/storage/bucket/set_cors`).
- **Fieldservice Video Room:** Presigned URLs expire — set the shortest workable lifetime. Persistent objects bill by GB·month; set a TTL/lifecycle so unused blobs are reclaimed.